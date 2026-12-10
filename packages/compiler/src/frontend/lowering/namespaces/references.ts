/* Namespace references: a module-namespace expression's source file, a
 * qualified member reference's identifier, a writable qualified member
 * target, `import x = N.y` statements, and a namespace object used as a
 * value (its by-name fence, or Node's ReferenceError for an ambient one). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf, resolveImport } from "../../program.js";
import { F64, IrExpr, IrStmt, IrType } from "../../../ir/nodes.js";
import { ambientNsRootOf, ambientUndefReadType, nsUndefRead } from "./ambient-reads.js";
import { nsSymbolRuntimeKind, nsBlockKindOfSymbol } from "./collect.js";
import { fenceEarlyNsMemberRef, fenceCrossBlockNsRef } from "./order-fences.js";

/** The program SOURCE FILE a module-namespace expression denotes: the
 * receiver is an identifier (an `import * as ns` / `export * as ns`
 * binding — re-export chains resolve through getAliasedSymbol) or a
 * property access whose member itself names a module (`agg.ns` where agg
 * re-exports `* as ns`), and the alias chain lands on a module symbol
 * whose declaration is a NON-DECLARATION source file of this program.
 * Builtin/stdlib module namespaces (string-named ambient modules in
 * .d.ts files) and npm packages answer null — their own chokepoints and
 * fences keep ownership. */
export function moduleNsSourceFileOf(L: Lowerer, e: ts.Expression): ts.SourceFile | null {
  let sym: ts.Symbol | undefined;
  if (ts.isIdentifier(e)) {
    sym = L.checker.getSymbolAtLocation(e);
  } else if (
    ts.isPropertyAccessExpression(e) &&
    e.questionDotToken === undefined &&
    ts.isIdentifier(e.name)
  ) {
    sym = L.checker.getSymbolAtLocation(e.name);
  }
  if (!sym) return null;
  if (sym.flags & ts.SymbolFlags.Alias) sym = L.checker.getAliasedSymbol(sym);
  for (const d of L.checker.declarationsOf(sym)) {
    if (
      sym.flags & ts.SymbolFlags.ValueModule &&
      ts.isSourceFile(d) && !d.isDeclarationFile && L.fileTag.has(d)
    ) {
      return d;
    }
    // A symbol MERGED with type-world declarations (`export type Drink =
    // ...; export * as Drink from "./constants"`) does not alias-resolve
    // to the bare module symbol — but its namespace-import/export
    // declaration still names the module: resolve through the statement's
    // own specifier.
    if (ts.isNamespaceImport(d) || ts.isNamespaceExport(d)) {
      const stmt = ts.isImportClause(d.parent) ? d.parent.parent : d.parent;
      if (
        (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
        stmt.moduleSpecifier !== undefined &&
        ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        const dep = resolveImport(L.program, d.getSourceFile(), stmt.moduleSpecifier.text);
        if (dep && !dep.isDeclarationFile && L.fileTag.has(dep)) return dep;
      }
    }
  }
  return null;
}

/** The member identifier of a qualified namespace reference, when `access`
 * reads a member declared in a lowered (or type-only) namespace block —
 * or an EXPORT of a program module read through its namespace-import
 * binding (`import * as ns from "./m"; ns.f`): the checker binds the
 * member name to the exporter's own symbol either way. Callers delegate
 * the actual lowering to the identifier paths — the member NAME resolves
 * through resolveValueSymbol exactly like a bare reference (globals,
 * function values, classes, generic functions). Module-namespace member
 * reads are LIVE bindings in Node (the namespace object's properties
 * alias the exporter's storage), which is exactly what resolving to the
 * exporter's module global gives. */
export function nsMemberIdentOf(L: Lowerer, access: ts.PropertyAccessExpression): ts.Identifier | null {
  if (access.questionDotToken !== undefined) return null;
  if (!ts.isIdentifier(access.name)) return null;
  const memberSym = L.checker.getSymbolAtLocation(access.name);
  if (!memberSym) return null;
  if (nsBlockKindOfSymbol(L, memberSym) !== null) return access.name;
  if (moduleNsSourceFileOf(L, access.expression) !== null) return access.name;
  return null;
}

/** Assignment-target resolution for namespace-qualified writes
 * (`N.x = v`, `N.x += v`, `N.x++`): the member's module global — exported
 * `let` members are ordinary mutable globals (tsc already rejected writes
 * to consts/functions/classes through the qualifier). Null when `access`
 * is not a lowered-namespace member at all; a member whose declaration
 * never registered storage takes the blocked-binding cascade. */
export function nsWritableTarget(L: Lowerer, access: ts.PropertyAccessExpression): { id: string; type: IrType } | null {
  const nsMember = nsMemberIdentOf(L, access);
  if (!nsMember) return null;
  const memberSym = L.checker.getSymbolAtLocation(nsMember);
  if (memberSym) fenceEarlyNsMemberRef(L, access, memberSym);
  const resolved = L.resolveValueSymbol(nsMember);
  const g = resolved ? L.globalsBySymbol.get(resolved) : undefined;
  if (!g) {
    L.rejectUnresolved(nsMember, `assignment to namespace member '${nsMember.text}' (not a writable module global)`);
  }
  return { id: g.id, type: g.type };
}

/** lowerStmt's ImportEqualsDeclaration case. The RUNTIME require form
 * keeps its fence (preflight owns the top-level sites; namespace-internal
 * ones land here); `import type x = require(...)` is pure type surface and
 * lowers to nothing. The entity form is pure alias plumbing — references
 * resolve through the checker to the target's own registrations and the
 * statement emits nothing — EXCEPT aliases of MUTABLE bindings: Node's
 * transform emits `var x = N.y` (a snapshot at the alias statement), so
 * collection registered the alias its own const global (keyed by the
 * pre-alias symbol — resolveValueSymbol stops there) and this statement
 * assigns it from the target's storage, exactly when Node does. */
export function lowerImportEquals(L: Lowerer, stmt: ts.ImportEqualsDeclaration): IrStmt | null {
  if (stmt.isTypeOnly) return null;
  if (ts.isExternalModuleReference(stmt.moduleReference)) {
    L.unsupported("SC1013", stmt, "import = require(...) assignments");
  }
  // A BARE-identifier entity target (`import g = f` inside a block):
  // Node emits `var g = f` — the same cross-block bare-reference hole as
  // any other bare use; the shared fence applies at the alias statement.
  if (ts.isIdentifier(stmt.moduleReference)) {
    const refSym = L.checker.getSymbolAtLocation(stmt.moduleReference);
    if (refSym) fenceCrossBlockNsRef(L, stmt.moduleReference, refSym);
  }
  // Node's transform ALWAYS emits `var x = <entity>` — it never elides
  // type-only aliases the way tsc's emit does — so an alias whose entity
  // ROOT names an uninstantiated (type-only or ambient) namespace throws
  // ReferenceError AT THIS STATEMENT under the oracle. Reproduce it
  // exactly: the statement lowers to the undefRead throw and nothing
  // after it in this module's init runs, just like Node.
  {
    let root: ts.Node = stmt.moduleReference;
    while (ts.isQualifiedName(root)) root = root.left;
    if (ts.isIdentifier(root)) {
      let rootSym = L.checker.getSymbolAtLocation(root);
      if (rootSym && rootSym.flags & ts.SymbolFlags.Alias) {
        rootSym = L.checker.getAliasedSymbol(rootSym);
      }
      const kind = rootSym ? nsSymbolRuntimeKind(L, rootSym) : null;
      if (kind === "typeOnly" || kind === "ambient") {
        const loc = locOf(stmt);
        return {
          kind: "exprStmt",
          expr: nsUndefRead(L, root.text, stmt, F64),
          loc,
        };
      }
    }
  }
  const nameSym = L.checker.getSymbolAtLocation(stmt.name);
  const aliasG = nameSym ? L.globalsBySymbol.get(nameSym) : undefined;
  if (nameSym && aliasG) {
    // The snapshot assignment. The target is a mutable binding with its
    // own module global (a namespace `export var` member, a top-level
    // var reached through an alias chain); a target whose declaration
    // never registered storage takes the blocked-binding cascade.
    const target = L.checker.getAliasedSymbol(nameSym);
    const targetG = L.globalsBySymbol.get(target);
    if (!targetG) {
      L.rejectUnresolvedSymbol(
        target,
        stmt.name.text,
        stmt.name,
        `the alias target of '${stmt.name.text}' (no lowered storage)`,
      );
    }
    const loc = locOf(stmt);
    return {
      kind: "assign",
      localId: aliasG.id,
      value: { kind: "varRef", localId: targetG.id, type: targetG.type, loc },
      loc,
    };
  }
  return null;
}

/** The bare-identifier fence for namespace objects used as VALUES: the
 * namespace has no first-class runtime object here — members lower at
 * their qualified access sites. Ambient namespaces compile to Node's
 * ReferenceError instead when the use site's type maps (the object never
 * exists at runtime). Returns null when `ident` is not a namespace
 * reference at all. */
export function lowerNsIdentifierValue(L: Lowerer, ident: ts.Identifier): IrExpr | null {
  const sym = L.resolveValueSymbol(ident);
  if (!sym || !(sym.flags & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule))) {
    return null;
  }
  if (sym.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Function | ts.SymbolFlags.RegularEnum | ts.SymbolFlags.ConstEnum | ts.SymbolFlags.Variable)) {
    return null; // merged with a value declaration — its own paths and fences apply
  }
  const ambientRoot = ambientNsRootOf(L, ident);
  if (ambientRoot !== null) {
    const t = ambientUndefReadType(L, ident);
    if (t) return nsUndefRead(L, ambientRoot.text, ident, t);
  }
  if (L.isStdlibSymbol(sym)) return null; // stdlib namespaces keep their chokepoints
  // A MODULE namespace object as a first-class value (`import * as ns`
  // passed/stored/iterated): member accesses resolve statically, but the
  // object itself has no runtime representation — Node's frozen,
  // alphabetically-keyed namespace object is not materialized. Named
  // residual of the SC1013 lowering.
  // A MEMBER read that reached here (`p.default(...)`: no compiled binding
  // answers the member) names the member, not the namespace as a value.
  {
    const parent = ident.parent;
    const bound = L.checker.getSymbolAtLocation(ident);
    const nsImport = bound !== undefined && L.checker.rawDeclarationsOf(bound).some((d) => ts.isNamespaceImport(d));
    if (nsImport && parent !== undefined && ts.isPropertyAccessExpression(parent) && parent.expression === ident && ts.isIdentifier(parent.name)) {
      L.unsupported(
        "SC1013",
        parent,
        `reading the member '${parent.name.text}' through the namespace '${ident.text}' (no compiled binding answers it)`,
      );
    }
  }
  if (moduleNsSourceFileOf(L, ident) !== null) {
    L.unsupported(
      "SC1013",
      ident,
      `module namespace objects as first-class values (access '${ident.text}' members directly: ${ident.text}.<member>)`,
    );
  }
  L.unsupported(
    "SC1090",
    ident,
    `namespace objects as first-class values (access '${ident.text}' members directly: ${ident.text}.<member>)`,
  );
}

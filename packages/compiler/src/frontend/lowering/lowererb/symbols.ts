/* Lowerer part: declaration and symbol lookups: a function's declaration by its IR name,
 * narrowing aliases, a dynamic JSON value's root and a dynamic-arm-bound
 * parameter, qualified names, namespace member implementations, and
 * value-symbol, writable-binding, signature and global resolution.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { isRelativeSpecifier } from "../../shared.js";
import * as ts from "../../ts7/adapter.js";
import { isDtsMirrorPath } from "../../npm-static.js";
import type { IrGlobal, IrType } from "../../../ir/nodes.js";
import { npmStaticDepSf7, requireSpecOf, resolveImport } from "../../program.js";
import { FnSig } from "../calls/params.js";
import { ownedDefaultHop } from "../module-tdz.js";
import { fenceCrossBlockNsRef } from "../namespaces/order-fences.js";
import { moduleNsSourceFileOf } from "../namespaces/references.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwSymbolsPart = {
  declByFnName(name: string): { decl: ts.FunctionDeclaration; sig: FnSig } | undefined {
    const boxed = this.dynboxDecls.get(name);
    if (boxed !== undefined) return boxed;
    if (this.declByFnNameIndex === null || !this.declByFnNameIndex.has(name)) {
      const idx = new Map<string, { decl: ts.FunctionDeclaration; sig: FnSig }>();
      for (const [sym, sig] of this.fnSigsBySymbol) {
        const decl = this.checker.declarationsOf(sym).find((d): d is ts.FunctionDeclaration => ts.isFunctionDeclaration(d) && d.body !== undefined);
        if (decl !== undefined) idx.set(sig.name, { decl, sig });
      }
      this.declByFnNameIndex = idx;
    }
    return this.declByFnNameIndex.get(name);
  },

  /** Runs `fn` with the given aliased-typeof narrows applied (and restored
   * after) — the branch-scoping primitive. */
  narrowingAliases<T>(narrows: readonly { sym: ts.Symbol; tsArm: ts.Type }[], fn: () => T): T {
    if (narrows.length === 0) return fn();
    const saved = narrows.map((n) => [n.sym, this.aliasNarrowTypes.get(n.sym)] as const);
    for (const n of narrows) this.aliasNarrowTypes.set(n.sym, n.tsArm);
    try {
      return fn();
    } finally {
      for (const [sym, old] of saved) {
        if (old === undefined) this.aliasNarrowTypes.delete(sym);
        else this.aliasNarrowTypes.set(sym, old);
      }
    }
  },

  /** Is `node` the binding itself or a member/element read or call off it
   * — or an array literal of nothing else (`[a0, a1]`, the element list of
   * paperclip's `[a0, …] as AppDefinition[]`: one dynamic array of the
   * shared documents, so the cast takes the dynamic value's rules as a
   * whole instead of copying each document into the element type)? */
  dynJsonRooted(node: ts.Node): boolean {
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.length > 0 && node.elements.every((el) => !ts.isSpreadElement(el) && !ts.isOmittedExpression(el) && this.dynJsonRooted(el));
    }
    let n: ts.Node = node;
    for (;;) {
      if (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) n = n.expression;
      else if (ts.isCallExpression(n)) n = n.expression;
      else break;
    }
    if (!ts.isIdentifier(n)) return false;
    const p = n.parent;
    if (p !== undefined && ts.isPropertyAccessExpression(p) && p.name === n) return false;
    if (p !== undefined && (ts.isImportClause(p) || ts.isPropertyAssignment(p) && p.name === n)) return false;
    const s = p !== undefined && ts.isShorthandPropertyAssignment(p) ? this.checker.getShorthandAssignmentValueSymbol(p) : this.checker.getSymbolAtLocation(n);
    if (s === undefined) return false;
    if (this.dynJsonImportSyms.has(s)) return true;
    return (s.flags & ts.SymbolFlags.Alias) !== 0 && this.dynJsonTargets.has(this.checker.getAliasedSymbol(s));
  },

  /** Is `s` a per-call-site instance's parameter bound to a dynamic-arm
   * argument (S125 (a)'s instance with the argument's own type, `any`)? */
  dynArmBoundParam(s: ts.Symbol): boolean {
    if (!this.widthBoundParams.has(s) || this.implicitParamTypes === null) return false;
    const b = this.implicitParamTypes.get(s);
    return b !== undefined && (b.flags & ts.TypeFlags.Any) !== 0;
  },

  /** Program-wide qualified name for a top-level declaration. */
  qualify(sf: ts.SourceFile, name: string): string {
    return `${this.fileTag.get(sf) ?? ""}${name}`;
  },

  /** Follows import aliases to the original declaration's symbol. Every
   * value reference resolves through here, so it doubles as the flush
   * point for deferred collection diagnostics: resolving a reference to a
   * broken declaration reports what collection deferred. */
  /** `ns.name` where `ns` names a module namespace and the checker's answer
   * for `name` is declared in a viewed package's mirror: the export of that
   * name in the namespace's (JS) module, resolved through the redirect-aware
   * alias chain; null otherwise. */
  namespaceMemberImplementation(ident: ts.Identifier, symbol: ts.Symbol): ts.Symbol | null {
    const access = ident.parent;
    if (access === undefined || !ts.isPropertyAccessExpression(access) || access.name !== ident) return null;
    if (!this.checker.symbolDeclaredIn(symbol, isDtsMirrorPath)) return null;
    const sf = moduleNsSourceFileOf(this, access.expression);
    if (sf === null) return null;
    const mod = this.checker.getSymbolAtLocation(sf);
    if (mod === undefined) return null;
    const e = mod.getExports().get(ident.text as ts.__String) ?? this.checker.raw.getExportsOfModule(mod).find((x) => x.name === ident.text);
    if (e === undefined) return null;
    return e.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(e) : e;
  },

  resolveValueSymbol(ident: ts.Identifier): ts.Symbol | null {
    return this.valueSymbolOf(ident, true);
  },

  /** The symbol resolveValueSymbol answers, for a scan that only looks at
   * code (which may never run): nothing deferred is reported, no fence
   * throws, and no state of the lowering changes. */
  peekValueSymbol(ident: ts.Identifier): ts.Symbol | null {
    return this.valueSymbolOf(ident, false);
  },

  /** The two above; `reports`: the reference is being lowered, so its
   * fences and its declaration's deferred diagnostics apply. */
  valueSymbolOf(ident: ts.Identifier, reports: boolean): ts.Symbol | null {
    const reached = (s: ts.Symbol): ts.Symbol => {
      if (reports) this.flushDeferred(s);
      return s;
    };
    let symbol = this.checker.getSymbolAtLocation(ident);
    // A shorthand property's NAME resolves to the property symbol; the
    // VALUE binding it reads is the checker's shorthand-value symbol
    // (the option-object parsers lower `{ cwd }` through the identifier).
    if (ident.parent && ts.isShorthandPropertyAssignment(ident.parent) && ident.parent.name === ident) {
      symbol = this.checker.getShorthandAssignmentValueSymbol(ident.parent) ?? symbol;
    }
    // tsgo synthesizes no expando symbol at a CJS MEMBER-EXPORT use site
    // (`common.GREETING` where the exporter attached GREETING with
    // `module.exports.GREETING = ...` — 5.9.3 answered the expando
    // property symbol here), but the exporter's MODULE symbol still
    // carries the member in its exports table; resolve through it so both
    // ends of the export key one symbol identity, like 5.9.3's.
    if (!symbol && ident.parent && ts.isPropertyAccessExpression(ident.parent) && ident.parent.name === ident) {
      const recv = ident.parent.expression;
      if (ts.isIdentifier(recv) && this.cjsLocalModuleBindingOf(recv, reports)) {
        const recvSym = this.checker.getSymbolAtLocation(recv);
        const recvDecls = recvSym ? this.checker.declarationsOf(recvSym) : [];
        const recvDecl = recvDecls.find(ts.isImportClause) ?? recvDecls[0];
        if (recvDecl && ts.isVariableDeclaration(recvDecl) && recvDecl.initializer) {
          const spec = requireSpecOf(recvDecl.initializer);
          const dep =
            spec === null
              ? null
              : isRelativeSpecifier(spec)
                ? resolveImport(this.program, recvDecl.getSourceFile(), spec)
                : npmStaticDepSf7(this.program, recvDecl.getSourceFile(), spec, "require");
          if (dep) symbol = this.cjsModuleExportSymbol(dep, ident.text);
        } else if (recvDecl && ts.isImportClause(recvDecl)) {
          // The DEFAULT-import spelling of the same binding: the dep is
          // the import declaration's resolved CJS module.
          const dep = this.cjsDefaultImportDepOf(recvDecl);
          if (dep) symbol = this.cjsModuleExportSymbol(dep, ident.text);
        } else if (recvDecl && (ts.isImportSpecifier(recvDecl) || ts.isExportSpecifier(recvDecl))) {
          // The same binding reached through a named (re-)export of the
          // module's default (`export { default as pc } from "pkg"`).
          const dep = this.cjsDefaultDepOfSpecifier(recvDecl);
          if (dep) symbol = this.cjsModuleExportSymbol(dep, ident.text);
        }
      }
    }
    if (!symbol) return null;
    // Bare references across MERGED-namespace blocks fence here (Node's
    // transform throws ReferenceError where tsc's emit would qualify —
    // namespaces/order-fences.ts); a no-op for programs without namespaces.
    if (reports) fenceCrossBlockNsRef(this, ident, symbol);
    if (symbol.flags & ts.SymbolFlags.Alias) {
      if (reports) this.fenceCjsInteropDefault(ident, symbol);
      // SNAPSHOT aliases own storage keyed by the PRE-alias symbol
      // (`import x = N.y` of a mutable target — collectGlobals): the
      // reference reads the snapshot, never the live target, exactly like
      // Node's emitted `var x = N.y`. Only those aliases register this
      // way; every other alias resolves through to its declaration.
      if (this.globalsBySymbol.has(symbol)) return reached(symbol);
      // DEFAULT-SNAPSHOT storage lives on the EXPORTER'S default alias
      // symbol (`export default someLet` — collectGlobals registers the
      // Node-semantics snapshot there). getAliasedSymbol would resolve
      // PAST it to the live let (or to an ambient name, read off the
      // global object under the use's spelling); walk the alias hops,
      // renames and re-exports included, and stop at the first default
      // symbol carrying storage instead (module-tdz.ts ownedDefaultHop).
      const snap = ownedDefaultHop(this.checker, symbol, (s) => this.globalsBySymbol.has(s));
      if (snap) return reached(snap);
      // CJS MEMBER-EXPORT storage (GH #110): `exports.x = <entity name>`
      // binds an ALIAS in the checker, so getAliasedSymbol would chase a
      // named import of `x` through to the live local (`let level`) or to
      // a property symbol with no storage (`exports.x = obj.x`). Node's
      // named import reads the export table's VALUE, copied when the
      // statement ran — the export's own storage (collectGlobals).
      const member = this.cjsMemberSnapshotSymbolOf(symbol);
      if (member) return reached(member);
      symbol = this.checker.getAliasedSymbol(symbol);
    } else {
      // A member read through a NAMESPACE whose answer is a viewed package's
      // declaration (`pp.isCancel` over `import * as pp from "pprompts"`, or
      // a program module re-exporting it): the checker resolves the member to
      // the end of the declared alias chain, past a re-exporting package's
      // own export. Resolve it through the namespace's JS module instead, hop
      // by hop, as a named import does (GH #237).
      const viaModule = this.namespaceMemberImplementation(ident, symbol);
      // A viewed package's export reached without an alias hop (`z.iso.date`):
      // the implementation the declared-surface bridge maps it to (S133).
      symbol = viaModule ?? this.checker.implementationOf(symbol);
    }
    // CommonJS export plumbing: a binding that resolved to a PROPERTY of a
    // top-level `module.exports = { ... }` literal (shorthand, or a plain
    // identifier value — renames included) re-resolves to the local
    // declaration the property references. The export table is then pure
    // alias plumbing, exactly like an ESM export list: importers land on
    // the original function/const/class symbols and every existing
    // registry (globals, fn signatures, classes) applies unchanged.
    const cjsValue = this.cjsExportValueSymbol(symbol);
    if (cjsValue) symbol = cjsValue;
    return reached(symbol);
  },

  /** Assignment-target resolution: a function local (possibly captured) or
   * a module global. tsc has already rejected writes to consts. */
  resolveWritable(this: Lowerer, ident: ts.Identifier): { id: string; type: IrType } | null {
    const local = this.resolveLocal(ident);
    if (local?.type.kind === "caught") {
      // tsc admits writes (the binding types as `unknown`), but the
      // snapshot is read-only by design — bind a new local instead.
      this.unsupported("SC1090", ident, "assignments to catch bindings");
    }
    if (local) return { id: local.id, type: local.type };
    const g = this.globalOf(ident);
    if (g) return { id: g.id, type: g.type };
    return null;
  },

  fnSigOf(ident: ts.Identifier): FnSig | null {
    const symbol = this.resolveValueSymbol(ident);
    return symbol ? (this.fnSigsBySymbol.get(symbol) ?? null) : null;
  },

  globalOf(ident: ts.Identifier): IrGlobal | null {
    const symbol = this.resolveValueSymbol(ident);
    if (!symbol) return null;
    const g = this.globalsBySymbol.get(symbol);
    if (g) return g;
    for (const d of this.checker.declarationsOf(symbol)) {
      const byDecl = this.globalsByDeclNode.get(d);
      if (byDecl) return byDecl;
    }
    return null;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    declByFnName: (typeof lwSymbolsPart)["declByFnName"];
    narrowingAliases: (typeof lwSymbolsPart)["narrowingAliases"];
    dynJsonRooted: (typeof lwSymbolsPart)["dynJsonRooted"];
    dynArmBoundParam: (typeof lwSymbolsPart)["dynArmBoundParam"];
    qualify: (typeof lwSymbolsPart)["qualify"];
    namespaceMemberImplementation: (typeof lwSymbolsPart)["namespaceMemberImplementation"];
    resolveValueSymbol: (typeof lwSymbolsPart)["resolveValueSymbol"];
    peekValueSymbol: (typeof lwSymbolsPart)["peekValueSymbol"];
    valueSymbolOf: (typeof lwSymbolsPart)["valueSymbolOf"];
    resolveWritable: (typeof lwSymbolsPart)["resolveWritable"];
    fnSigOf: (typeof lwSymbolsPart)["fnSigOf"];
    globalOf: (typeof lwSymbolsPart)["globalOf"];
  }
}

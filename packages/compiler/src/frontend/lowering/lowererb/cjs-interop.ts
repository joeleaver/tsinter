/* Lowerer part: CommonJS interop: the symbols behind a CJS module's exports, members
 * and default import, the local module binding, and computed exports
 * (their expando forms and the fence on a whole-namespace use).
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { isRelativeSpecifier } from "../../shared.js";
import * as ts from "../../ts7/adapter.js";
import type { IrExpr } from "../../../ir/nodes.js";
import {
  cjsExportAssignmentOf,
  cjsExportDiscardReason,
  isCjsExportTableLiteral,
  isJsSourceFile,
  isModuleExportsAccess,
  isNodeEsmFile,
  locOf,
  npmStaticDepSf7,
  requireSpecOf,
  resolveImport,
} from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwCjsInteropPart = {
  /** The CJS member-export storage symbol a NAMED import/re-export alias
   * chain lands on, or null: the walk follows `{ x }` / `{ x as y }`
   * import specifiers and `export { x } from` re-export hops, and at a
   * JS module stops at that module's export-table member `x` when
   * collectGlobals registered storage for it (`exports.x = <expr>` /
   * `module.exports.x = <expr>` — a snapshot of the value at the
   * statement). Exports with no storage (class plumbing, table
   * shorthands) answer null and resolve as before. */
  cjsMemberSnapshotSymbolOf(alias: ts.Symbol): ts.Symbol | null {
    let sym: ts.Symbol | undefined = alias;
    for (let hop = 0; sym !== undefined && hop < 32; hop++) {
      const decls = this.checker.declarationsOf(sym);
      // `const { x } = require("./m.cjs")` — the checker's require alias.
      const be = decls.find(ts.isBindingElement);
      if (be && hop === 0) {
        const pat = be.parent;
        const vd = pat.parent;
        const key = be.propertyName ?? be.name;
        if (key === undefined) return null;
        if (!ts.isObjectBindingPattern(pat) || !ts.isVariableDeclaration(vd) || !vd.initializer || !ts.isIdentifier(key) || be.dotDotDotToken) return null;
        const rspec = requireSpecOf(vd.initializer);
        if (rspec === null || !isRelativeSpecifier(rspec)) return null;
        const dep = resolveImport(this.program, vd.getSourceFile(), rspec);
        const exp = dep && isJsSourceFile(dep) ? this.cjsModuleExportSymbol(dep, key.text) : undefined;
        return exp && this.globalsBySymbol.has(exp) ? exp : null;
      }
      const d = decls.find((x) => ts.isImportSpecifier(x) || ts.isExportSpecifier(x));
      if (d === undefined) return null;
      let spec: ts.Expression | undefined;
      if (ts.isImportSpecifier(d)) {
        const idecl: ts.Node = d.parent.parent.parent;
        if (ts.isImportDeclaration(idecl)) spec = idecl.moduleSpecifier;
      } else {
        const edecl: ts.Node = d.parent.parent;
        if (ts.isExportDeclaration(edecl)) spec = edecl.moduleSpecifier;
      }
      const name = (d.propertyName ?? d.name).text;
      if (spec === undefined || !ts.isStringLiteral(spec) || name === "default") return null;
      const dep = resolveImport(this.program, d.getSourceFile(), spec.text);
      if (!dep) return null;
      const exp = this.cjsModuleExportSymbol(dep, name);
      if (!exp) return null;
      if (isJsSourceFile(dep) && this.globalsBySymbol.has(exp)) return exp;
      sym = exp; // another re-export hop, or the walk ends at the next turn
    }
    return null;
  },

  /** A module's CJS export-table member symbol by NAME (the checker's
   * module-symbol exports map — present in tsgo even where no expando
   * property symbol exists at the attachment/use sites). */
  cjsModuleExportSymbol(sf: ts.SourceFile, name: string): ts.Symbol | undefined {
    const moduleSym = this.checker.getSymbolAtLocation(sf);
    return moduleSym?.getExports().get(name as ts.__String);
  },

  /** The local VALUE symbol behind a CJS export-table property symbol —
   * see resolveValueSymbol. Null when `symbol` is not such a property (or
   * the property's value is not a plain identifier reference). */
  cjsExportValueSymbol(symbol: ts.Symbol): ts.Symbol | null {
    const d = this.checker.declarationsOf(symbol)[0];
    if (!d) return null;
    // MEMBER-form class exports (`exports.C = C` — commander's error.js):
    // alias plumbing exactly like a table entry, so importers land on the
    // class declaration and the class registry applies unchanged (a class
    // VALUE global would fence — builtin-derived classes have no
    // first-class value form). Only CLASS targets re-resolve this way;
    // every other member export keeps its snapshot storage semantics.
    const memberClass = this.cjsMemberExportClassSymbol(d);
    if (memberClass) return memberClass;
    const isShorthand = ts.isShorthandPropertyAssignment(d);
    const isIdentProp = ts.isPropertyAssignment(d) && ts.isIdentifier(d.initializer);
    if (!isShorthand && !isIdentProp) return null;
    if (!ts.isObjectLiteralExpression(d.parent) || !isCjsExportTableLiteral(d.parent)) return null;
    let value = isShorthand
      ? this.checker.getShorthandAssignmentValueSymbol(d)
      : this.checker.getSymbolAtLocation((d as ts.PropertyAssignment).initializer as ts.Identifier);
    if (!value) return null;
    if (value.flags & ts.SymbolFlags.Alias) value = this.checker.getAliasedSymbol(value);
    return value;
  },

  /** The CLASS symbol a member-form CJS export declaration forwards to:
   * `d` (an export property symbol's declaration) sits in a top-level
   * `exports.C = <ident>` / `module.exports.C = <ident>` statement of a
   * JS module, the statement is not discarded by a later table, and the
   * identifier resolves to a class declaration. Null otherwise. */
  cjsMemberExportClassSymbol(d: ts.Node): ts.Symbol | null {
    const assign = ts.isBinaryExpression(d)
      ? d
      : ts.isPropertyAccessExpression(d) && d.parent !== undefined && ts.isBinaryExpression(d.parent)
        ? d.parent
        : null;
    if (!assign || assign.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return null;
    if (!ts.isIdentifier(assign.right)) return null;
    const stmt = assign.parent;
    if (!stmt || !ts.isExpressionStatement(stmt) || !ts.isSourceFile(stmt.parent)) return null;
    if (!isJsSourceFile(stmt.parent)) return null;
    const cjs = cjsExportAssignmentOf(stmt);
    if (cjs?.kind !== "member" || cjs.expr !== assign) return null;
    if (cjsExportDiscardReason(stmt) !== null) return null;
    let value = this.checker.getSymbolAtLocation(assign.right);
    if (!value) return null;
    if (value.flags & ts.SymbolFlags.Alias) value = this.checker.getAliasedSymbol(value);
    const isClass = this.checker
      .declarationsOf(value)
      .some((decl) => ts.isClassDeclaration(decl));
    return isClass ? value : null;
  },

  /** Board #279: the CommonJS JS module whose `default` an import alias
   * chain lands on — `import d from "./m.cjs"`, `import { default as d }`,
   * or an ESM re-export hop (`export { default } from "./m.cjs"`) — or
   * null. Node's ESM-imports-CJS rule binds that name to module.exports,
   * ALWAYS (cjs-module-lexer never exports a `default` name; the
   * `__esModule` stamp changes nothing for an ESM importer). The checker
   * models the bundler/tsc interop instead: an `__esModule`-stamped
   * module's default import types as `exports.default`. */
  cjsDefaultDepOfAlias(alias: ts.Symbol): ts.SourceFile | null {
    let sym: ts.Symbol | undefined = alias;
    for (let hop = 0; sym !== undefined && hop < 32; hop++) {
      const d = this.checker
        .declarationsOf(sym)
        .find((x) => ts.isImportClause(x) || ts.isImportSpecifier(x) || ts.isExportSpecifier(x));
      let spec: ts.Expression | undefined;
      let name: string | undefined;
      if (d && ts.isImportClause(d) && ts.isImportDeclaration(d.parent)) {
        spec = d.parent.moduleSpecifier;
        name = "default";
      } else if (d && ts.isImportSpecifier(d)) {
        const idecl: ts.Node = d.parent.parent.parent;
        if (ts.isImportDeclaration(idecl)) spec = idecl.moduleSpecifier;
        name = (d.propertyName ?? d.name).text;
      } else if (d && ts.isExportSpecifier(d)) {
        const edecl: ts.Node = d.parent.parent;
        if (ts.isExportDeclaration(edecl)) spec = edecl.moduleSpecifier;
        name = (d.propertyName ?? d.name).text;
      }
      if (d === undefined || spec === undefined || !ts.isStringLiteral(spec) || name === undefined) return null;
      const dep = isRelativeSpecifier(spec.text)
        ? resolveImport(this.program, d.getSourceFile(), spec.text)
        : npmStaticDepSf7(this.program, d.getSourceFile(), spec.text);
      if (!dep) return null;
      if (isJsSourceFile(dep) && !isNodeEsmFile(dep)) return name === "default" ? dep : null;
      const next = this.cjsModuleExportSymbol(dep, name);
      if (!next || !(next.flags & ts.SymbolFlags.Alias)) return null;
      sym = next;
    }
    return null;
  },

  /** Board #279's fence: a reference through an import alias that the
   * checker resolved to a CommonJS module's `exports.default` member (the
   * `__esModule` interop) — where Node binds module.exports. Reading the
   * member would be a silent wrong value, so the reference refuses by
   * name. Aliases resolving to the module itself (no stamp) keep the CJS
   * namespace machinery. */
  fenceCjsInteropDefault(this: Lowerer, node: ts.Node, alias: ts.Symbol): void {
    if (this.collecting || !(alias.flags & ts.SymbolFlags.Alias)) return;
    let hit = this.cjsInteropDefaultAliases.get(alias);
    if (hit === undefined) {
      const dep = this.cjsDefaultDepOfAlias(alias);
      const def = dep ? this.cjsModuleExportSymbol(dep, "default") : undefined;
      hit = def !== undefined && this.checker.getAliasedSymbol(alias) === def;
      this.cjsInteropDefaultAliases.set(alias, hit);
    }
    if (!hit) return;
    this.unsupported(
      "SC1090",
      node,
      `the default import of a CommonJS module that sets __esModule (Node binds it to module.exports, not to exports.default as TypeScript's interop types it)`,
      "import the members by name instead (import { x } from ...)",
    );
  },

  /** The CommonJS JS module a DEFAULT-import binding's declaration loads
   * (`import d from "./lib.cjs"`), or null: Node's ESM-CJS interop binds
   * the default to module.exports — exactly a require binding — so those
   * bindings ride the CJS namespace machinery below. ESM dependencies
   * (any .ts, ESM-syntax .js/.mjs) answer null and keep the ESM default
   * machinery. */
  cjsDefaultImportDepOf(clause: ts.ImportClause): ts.SourceFile | null {
    const importDecl = clause.parent;
    if (!ts.isImportDeclaration(importDecl) || !ts.isStringLiteral(importDecl.moduleSpecifier)) {
      return null;
    }
    const spec = importDecl.moduleSpecifier.text;
    // Bare specifiers resolve only for opted-in --npm-static packages —
    // their CJS entries take the same default-binding interop as a
    // relative require; every other bare import answers null and keeps
    // its own machinery.
    const dep = isRelativeSpecifier(spec)
      ? resolveImport(this.program, importDecl.getSourceFile(), spec)
      : npmStaticDepSf7(this.program, importDecl.getSourceFile(), spec);
    if (!dep || !isJsSourceFile(dep) || isNodeEsmFile(dep)) return null;
    return dep;
  },

  /** The CommonJS module whose `default` (its module.exports) an import
   * or re-export SPECIFIER binds, following the named hops through
   * facades: `import { pc } from "./facade"` over the facade's
   * `export { default as pc } from "picocolors"` answers picocolors'
   * entry, exactly as a default import of it would. Null otherwise. */
  cjsDefaultDepOfSpecifier(spec0: ts.ImportSpecifier | ts.ExportSpecifier): ts.SourceFile | null {
    let d: ts.ImportSpecifier | ts.ExportSpecifier = spec0;
    for (let hop = 0; hop < 32; hop++) {
      const stmt: ts.Node = ts.isImportSpecifier(d) ? d.parent.parent.parent : d.parent.parent;
      const specNode = ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt) ? stmt.moduleSpecifier : undefined;
      if (specNode === undefined || !ts.isStringLiteral(specNode)) return null;
      const from = stmt.getSourceFile();
      const dep = isRelativeSpecifier(specNode.text)
        ? resolveImport(this.program, from, specNode.text)
        : npmStaticDepSf7(this.program, from, specNode.text);
      if (!dep) return null;
      const name = (d.propertyName ?? d.name).text;
      if (name === "default") return isJsSourceFile(dep) && !isNodeEsmFile(dep) ? dep : null;
      const next = this.checker.getSymbolAtLocation(dep)?.getExports().get(name as ts.__String);
      const nd = next ? this.checker.declarationsOf(next).find((x) => ts.isExportSpecifier(x)) : undefined;
      if (nd === undefined || !ts.isExportSpecifier(nd)) return null;
      d = nd;
    }
    return null;
  },

  /** True when `expr` is an identifier bound by a top-level
   * `const x = require("./local")` of a RELATIVE module — the CommonJS
   * namespace binding — or of a bare specifier naming an opted-in
   * --npm-static package (its CJS entry is a program module, so the
   * binding is the same namespace over the same export table), or by a
   * DEFAULT import of a CommonJS JS module (`import d from "./lib.cjs"`:
   * Node binds d to module.exports, the same value require answers).
   * Member accesses on it resolve through the export table (property
   * symbols → resolveValueSymbol); the bare value keeps the
   * namespace-object fence, like ESM namespace imports of builtins.
   * `reports` false: the answer alone, without the interop fence (a scan
   * of code that may never run, peekValueSymbol). */
  cjsLocalModuleBindingOf(expr: ts.Expression, reports = true): boolean {
    if (!ts.isIdentifier(expr)) return false;
    const sym = this.checker.getSymbolAtLocation(expr);
    const decls = sym ? this.checker.declarationsOf(sym) : [];
    const decl = decls.find(ts.isImportClause) ?? decls[0];
    if (!decl) return false;
    if (ts.isImportClause(decl)) {
      if (decl.name === undefined || this.cjsDefaultImportDepOf(decl) === null) return false;
      if (sym && reports) this.fenceCjsInteropDefault(expr, sym);
    } else if (ts.isImportSpecifier(decl) || ts.isExportSpecifier(decl)) {
      if (this.cjsDefaultDepOfSpecifier(decl) === null) return false;
    } else {
      if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || !decl.initializer) {
        return false;
      }
      const spec = requireSpecOf(decl.initializer);
      if (spec === null) return false;
      if (
        !isRelativeSpecifier(spec) &&
        npmStaticDepSf7(this.program, decl.getSourceFile(), spec, "require") === null
      ) {
        return false;
      }
    }
    // SINGLE-VALUE exporters (`module.exports = Countdown` / `= double` /
    // `= 42`): the requirer's binding IS the exported value, not a
    // namespace over an export table — the alias resolves straight to the
    // class/function/const declaration (or the scalar export= statement)
    // and every ordinary identifier path applies (new, calls, bare value).
    // Exported-const TABLES (a VariableDeclaration whose initializer is
    // the object literal) keep the namespace reading — member accesses
    // resolve through the table's property symbols.
    if (sym && sym.flags & ts.SymbolFlags.Alias) {
      const d = this.checker.declarationsOf(this.checker.getAliasedSymbol(sym))[0];
      if (d && (ts.isClassDeclaration(d) || ts.isFunctionDeclaration(d))) return false;
      if (d && ts.isVariableDeclaration(d)) {
        let init = d.initializer;
        while (init && ts.isParenthesizedExpression(init)) init = init.expression;
        if (!init || !ts.isObjectLiteralExpression(init)) return false;
      }
      // The scalar-literal export= symbol declares AT the `module.exports
      // =` statement itself; table/Proxy replacements share that
      // declaration node, so only scalar RHS reads as a single value.
      if (d && ts.isBinaryExpression(d)) {
        let r: ts.Expression = d.right;
        while (ts.isParenthesizedExpression(r)) r = r.expression;
        const scalar =
          ts.isNumericLiteral(r) || ts.isStringLiteral(r) || ts.isNoSubstitutionTemplateLiteral(r) ||
          r.kind === ts.SyntaxKind.TrueKeyword || r.kind === ts.SyntaxKind.FalseKeyword ||
          (ts.isPrefixUnaryExpression(r) && r.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(r.operand));
        if (scalar) return false;
        // A COMPUTED whole export (`module.exports = createColors()`) is
        // one value too: member reads are reads of that value's properties.
        if (ts.isCallExpression(r) && this.globalsByDeclNode.has(d)) return false;
      }
    }
    return true;
  },

  /** The COMPUTED whole export (`module.exports = createColors()`, one
   * typed global — collectGlobals) a binding names, with the members its
   * module adds later (`module.exports.createColors = createColors`, each
   * with its own export storage): null for any other binding. A program
   * typed by the package's declarations reaches it through the
   * declared-surface redirect (`export = picocolors`). */
  computedExportOf(ident: ts.Identifier): { decl: ts.BinaryExpression; expandos: Set<string> } | null {
    // Side-effect free (no resolveValueSymbol: its fences and deferred
    // flushes belong to the read's own lowering): the alias chain only.
    let sym = this.checker.getSymbolAtLocation(ident);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = this.checker.getAliasedSymbol(sym);
    if (!sym) return null;
    for (const d of this.checker.declarationsOf(sym)) {
      // `module.exports = <call>` only (a member export `exports.k =
      // <call>` is a member, not the whole value).
      if (!ts.isBinaryExpression(d) || !isModuleExportsAccess(d.left) || !this.globalsByDeclNode.has(d)) continue;
      let r: ts.Expression = d.right;
      while (ts.isParenthesizedExpression(r)) r = r.expression;
      if (!ts.isCallExpression(r)) continue;
      const stmt = d.parent;
      const expandos = new Set<string>();
      for (const s of d.getSourceFile().statements) {
        if (s.pos < stmt.pos) continue;
        const other = cjsExportAssignmentOf(s);
        if (other?.kind === "member" && ts.isIdentifier(other.name)) expandos.add(other.name.text);
      }
      return { decl: d, expandos };
    }
    return null;
  },

  /** `m.k` where `m` names a computed whole export and `k` is a member its
   * module adds after the replacement: that member's own export storage
   * (Node reads the property the statement added), else null. */
  computedExportExpando(expr: ts.PropertyAccessExpression): IrExpr | null {
    if (expr.questionDotToken || !ts.isIdentifier(expr.expression) || !ts.isIdentifier(expr.name)) return null;
    const ce = this.computedExportOf(expr.expression);
    if (ce === null || !ce.expandos.has(expr.name.text)) return null;
    const exp = this.cjsModuleExportSymbol(ce.decl.getSourceFile(), expr.name.text);
    let g = exp ? this.globalsBySymbol.get(exp) : undefined;
    if (!g && exp) {
      for (const d of this.checker.declarationsOf(exp)) {
        g = this.globalsByDeclNode.get(d);
        if (g) break;
      }
    }
    if (!g) return null;
    // The receiver still evaluates (a binding read: no effects, but its
    // own TDZ/fence rules apply), then the member's storage answers.
    const recv = this.lowerExpr(expr.expression);
    const loc = locOf(expr);
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: recv, loc }], result: { kind: "varRef", localId: g.id, type: g.type, loc }, type: g.type, loc };
  },

  /** A binding of a computed whole export whose module adds members later
   * reads as that value only where the added members cannot be missed: as
   * a member read's receiver (`m.k`, the member's own storage for an added
   * one) and as an identity test's operand (`m === other`). Anything that
   * would see the value WHOLE — enumerate it, spread it, pass or store it
   * — would see it without the added members, so it refuses by name. */
  fenceComputedExportWholeUse(this: Lowerer, ident: ts.Identifier): void {
    let outer: ts.Node = ident;
    while (outer.parent !== undefined && ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
    const p = outer.parent;
    if (p === undefined) return;
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === outer) return;
    if (ts.isCallExpression(p) && p.expression === outer) return;
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      if (k === ts.SyntaxKind.EqualsEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsEqualsToken) return;
    }
    if (ts.isImportClause(p) || ts.isVariableDeclaration(p) && p.name === outer) return;
    const ce = this.computedExportOf(ident);
    if (ce === null || ce.expandos.size === 0) return;
    this.unsupported(
      "SC1090",
      ident,
      `the module value '${ident.text}' used whole while its module adds members to it after 'module.exports = …' (only its member reads and identity tests see them — SEMANTICS.md S133)`,
    );
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    cjsMemberSnapshotSymbolOf: (typeof lwCjsInteropPart)["cjsMemberSnapshotSymbolOf"];
    cjsModuleExportSymbol: (typeof lwCjsInteropPart)["cjsModuleExportSymbol"];
    cjsExportValueSymbol: (typeof lwCjsInteropPart)["cjsExportValueSymbol"];
    cjsMemberExportClassSymbol: (typeof lwCjsInteropPart)["cjsMemberExportClassSymbol"];
    cjsDefaultDepOfAlias: (typeof lwCjsInteropPart)["cjsDefaultDepOfAlias"];
    fenceCjsInteropDefault: (typeof lwCjsInteropPart)["fenceCjsInteropDefault"];
    cjsDefaultImportDepOf: (typeof lwCjsInteropPart)["cjsDefaultImportDepOf"];
    cjsDefaultDepOfSpecifier: (typeof lwCjsInteropPart)["cjsDefaultDepOfSpecifier"];
    cjsLocalModuleBindingOf: (typeof lwCjsInteropPart)["cjsLocalModuleBindingOf"];
    computedExportOf: (typeof lwCjsInteropPart)["computedExportOf"];
    computedExportExpando: (typeof lwCjsInteropPart)["computedExportExpando"];
    fenceComputedExportWholeUse: (typeof lwCjsInteropPart)["fenceComputedExportWholeUse"];
  }
}

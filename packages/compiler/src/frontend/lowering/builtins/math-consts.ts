/* A const that IS a variadic Math method: `const hypot = Math.hypot`, or a
 * const of such a const (GH #1105).
 *
 * max, min and hypot have no function value (builtins/math-values.ts), but
 * a const that the whole program only ever CALLS needs none: each call is
 * the direct Math call (island/method-calls.ts lowerKnownMathCall), and
 * the declaration stores nothing. Its initialization still counts, since a
 * call before it throws Node's ReferenceError:
 *  - at the top of a module the module-TDZ pass checks the early calls
 *    (module-tdz-file.ts gives the storageless binding a flag);
 *  - inside a function a call that may run early (from a hoisted function
 *    declaration, or a closure made before the const) reads a HOLDER, a
 *    local with no other purpose that the declaration fills. A const whose
 *    calls all come later has none.
 *
 * Any other use of the const anywhere in the program keeps the refusal
 * `Math methods as values`, reported at that use (mathValueBlame). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrStmt, type SrcLoc, STRING } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { own } from "../own.js";
import { STATIC_MATH_FNS } from "../surfaces/math-number.js";

interface ConstUses {
  /** The first use that is not a call, or null. */
  bad: ts.Node | null;
  /** The callee expressions that name the const. */
  calls: ts.Expression[];
}

interface Facts {
  uses: Map<ts.VariableDeclaration, ConstUses>;
  /** Every identifier of the program's own files, by its text. */
  byText: Map<string, ts.Identifier[]> | null;
  /** Every way a file takes a whole module: `import * as m`, `export * as
   * m`, `import x = require()`, `import()`, `require()`. */
  moduleTakes: { spec: ts.Expression; binding: ts.Identifier | null }[];
}

const factsByLowerer = new WeakMap<Lowerer, Facts>();

function factsOf(L: Lowerer): Facts {
  let facts = factsByLowerer.get(L);
  if (facts === undefined) factsByLowerer.set(L, (facts = { uses: new Map(), byText: null, moduleTakes: [] }));
  return facts;
}

/** The program's identifiers, collected once and only when a program has
 * such a const. */
function identifiersOf(L: Lowerer): Map<string, ts.Identifier[]> {
  const facts = factsOf(L);
  if (facts.byText !== null) return facts.byText;
  const byText = new Map<string, ts.Identifier[]>();
  const take = (spec: ts.Expression | undefined, binding: ts.Identifier | null): void => {
    if (spec !== undefined) facts.moduleTakes.push({ spec, binding });
  };
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    ts.walkPreorder(sf, (n) => {
      if (ts.isIdentifier(n)) {
        const known = byText.get(n.text);
        if (known === undefined) byText.set(n.text, [n]);
        else known.push(n);
      } else if (ts.isNamespaceImport(n)) {
        const decl = n.parent.parent;
        if (ts.isImportDeclaration(decl)) take(decl.moduleSpecifier, n.name);
      } else if (ts.isExportDeclaration(n) && n.exportClause !== undefined && ts.isNamespaceExport(n.exportClause)) take(n.moduleSpecifier, null);
      else if (ts.isExternalModuleReference(n)) take(n.expression, null);
      else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require"))) {
        take(n.arguments[0], null);
      }
      return undefined;
    });
  }
  return (facts.byText = byText);
}

function unparenthesized(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** The identifier an expression names a binding by: `hypot`, or `hypot` of
 * `m.hypot` where `m` is an `import * as m`. */
function namedBy(L: Lowerer, e: ts.Expression): ts.Identifier | null {
  if (ts.isIdentifier(e)) return e;
  if (!ts.isPropertyAccessExpression(e) || e.questionDotToken || !ts.isIdentifier(e.name) || !ts.isIdentifier(e.expression)) return null;
  const m = L.checker.getSymbolAtLocation(e.expression);
  return m !== undefined && L.checker.declarationsOf(m).some((d) => ts.isNamespaceImport(d)) ? e.name : null;
}

/** The untyped `const` with a plain name that `e` names, or null. */
export function plainConstNamed(L: Lowerer, e: ts.Expression): (ts.VariableDeclaration & { initializer: ts.Expression }) | null {
  const id = namedBy(L, e);
  const sym = id === null ? null : L.peekValueSymbol(id);
  const d = sym === null ? undefined : L.checker.valueDeclarationOf(sym);
  return d !== undefined && ts.isVariableDeclaration(d) && isPlainConst(d) ? d : null;
}

function isPlainConst(d: ts.VariableDeclaration): d is ts.VariableDeclaration & { initializer: ts.Expression } {
  return ts.isIdentifier(d.name) && d.type === undefined && d.initializer !== undefined &&
    ts.isVariableDeclarationList(d.parent) && (d.parent.flags & ts.NodeFlags.Const) !== 0;
}

/** The statement list that holds `d`'s statement: a module's or a block's.
 * Null for a namespace's, a switch clause's (its statements can be jumped
 * over) and a loop's head. */
function listOf(d: ts.VariableDeclaration): ts.SourceFile | ts.Block | null {
  const stmt = d.parent.parent;
  if (!ts.isVariableStatement(stmt)) return null;
  return ts.isSourceFile(stmt.parent) || ts.isBlock(stmt.parent) ? stmt.parent : null;
}

/** Whether `ref` can only run once `d`, a const of a block, holds its
 * value: it stands after the declarator, and not in a function declaration
 * of the same block, which is hoisted above it. */
export function runsAfterConst(d: ts.VariableDeclaration, ref: ts.Node): boolean {
  const list = listOf(d);
  if (list === null || !ts.isBlock(list) || ref.getSourceFile() !== list.getSourceFile() || ref.getStart() < d.end) return false;
  let at: ts.Node = ref;
  while (at.parent !== list) {
    if (at.parent === undefined || ts.isSourceFile(at.parent)) return false;
    at = at.parent;
  }
  while (ts.isLabeledStatement(at)) at = at.statement;
  return !ts.isFunctionDeclaration(at);
}

/** Whether `d` is a const of a module's own statement list, whose early
 * reads the module-TDZ pass checks. */
export function isModuleConst(d: ts.VariableDeclaration): boolean {
  const list = listOf(d);
  return list !== null && ts.isSourceFile(list);
}

/** The variadic Math method `d` is initialized with, directly or through
 * another such const, whatever its uses are. A const initialized from one
 * that may still be uninitialized there is none. */
function variadicInit(L: Lowerer, d: ts.VariableDeclaration, depth = 0): string | null {
  if (depth > 8 || !isPlainConst(d) || listOf(d) === null) return null;
  const init = unparenthesized(d.initializer);
  if (ts.isPropertyAccessExpression(init) && !init.questionDotToken) {
    const name = L.stdlibGlobalMember(init, "Math");
    if (name !== null) return own(STATIC_MATH_FNS, name)?.variadic === true ? name : null;
  }
  const from = plainConstNamed(L, init);
  if (from === null || from === d) return null;
  const name = variadicInit(L, from, depth + 1);
  return name !== null && (isModuleConst(from) || runsAfterConst(from, init)) ? name : null;
}

/** Every use of `d` in the program (and of the consts made from it). */
function usesOf(L: Lowerer, d: ts.VariableDeclaration): ConstUses {
  const facts = factsOf(L);
  const known = facts.uses.get(d);
  if (known !== undefined) return known;
  const uses: ConstUses = { bad: null, calls: [] };
  facts.uses.set(d, uses);
  const sym = L.checker.getSymbolAtLocation(d.name);
  if (sym === undefined) {
    uses.bad = d.name;
    return uses;
  }
  const byText = identifiersOf(L);
  // The names it goes by: an import or export may give it another.
  const names = new Set([(d.name as ts.Identifier).text]);
  const stmt = d.parent.parent;
  let exported = ts.isVariableStatement(stmt) && stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
  for (const name of names) {
    for (const n of byText.get(name) ?? []) {
      const p = n.parent;
      if (ts.isExportSpecifier(p) || ts.isImportSpecifier(p)) {
        exported ||= ts.isExportSpecifier(p);
        names.add(p.name.text);
      } else if (ts.isExportAssignment(p) && p.isExportEquals !== true) {
        exported = true;
        names.add("default");
        for (const { name: local } of defaultImports(byText)) names.add(local.text);
      }
    }
  }
  for (const name of names) {
    for (const n of byText.get(name) ?? []) {
      if (n === d.name || isPlumbing(n) || L.peekValueSymbol(n) !== sym) continue;
      const use = useOf(L, n, uses);
      if (use !== null) {
        uses.bad = use;
        return uses;
      }
    }
  }
  if (exported) uses.bad = wholeModuleUse(L, sym);
  return uses;
}

function defaultImports(byText: Map<string, ts.Identifier[]>): { name: ts.Identifier }[] {
  return [...byText.values()].flatMap((ids) => ids.flatMap((n) => (ts.isImportClause(n.parent) && n.parent.name === n ? [{ name: n }] : [])));
}

/** An identifier that renames or passes on a binding, or names its type,
 * without reading it. */
function isPlumbing(n: ts.Identifier): boolean {
  const p = n.parent;
  return ts.isExportSpecifier(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isTypeQueryNode(p) ||
    (ts.isExportAssignment(p) && p.isExportEquals !== true);
}

/** What the use `n` of a const makes of it: null for a call (recorded) and
 * for a const of the same kind whose own uses are calls; else the node to
 * blame. */
function useOf(L: Lowerer, n: ts.Identifier, uses: ConstUses): ts.Node | null {
  let e: ts.Expression = n;
  if (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) {
    if (namedBy(L, n.parent) !== n) return n;
    e = n.parent;
  }
  const callee = e;
  while (ts.isParenthesizedExpression(e.parent)) e = e.parent;
  const p = e.parent;
  if (ts.isCallExpression(p) && p.expression === e && p.questionDotToken === undefined) {
    uses.calls.push(callee);
    return null;
  }
  if (ts.isVariableDeclaration(p) && p.initializer === e && variadicInit(L, p) !== null) return usesOf(L, p).bad;
  return callee;
}

/** A place that takes a whole module exporting `sym`, other than an
 * `import * as m` that only ever reads `m.<name>`; null when none does. */
function wholeModuleUse(L: Lowerer, sym: ts.Symbol): ts.Node | null {
  const byText = identifiersOf(L);
  for (const { spec, binding } of factsOf(L).moduleTakes) {
    const mod = L.checker.getSymbolAtLocation(spec);
    if (mod === undefined) continue;
    const has = L.checker.raw.getExportsOfModule(mod).some((e) => (e.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(e) : e) === sym);
    if (!has) continue;
    if (binding === null) return spec;
    const m = L.checker.getSymbolAtLocation(binding);
    for (const n of byText.get(binding.text) ?? []) {
      if (n === binding || L.checker.getSymbolAtLocation(n) !== m || ts.isTypeQueryNode(n.parent) || ts.isQualifiedName(n.parent)) continue;
      if (!ts.isPropertyAccessExpression(n.parent) || n.parent.expression !== n || n.parent.questionDotToken) return n;
    }
  }
  return null;
}

/** The variadic Math method that `d` stands for, when it is a const the
 * program only calls. */
export function calledMathConst(L: Lowerer, d: ts.VariableDeclaration): string | null {
  const name = variadicInit(L, d);
  return name !== null && usesOf(L, d).bad === null ? name : null;
}

/** Whether `d` (a calledMathConst) needs a holder: a const of a function
 * with a call that may run before it. */
function needsHolder(L: Lowerer, d: ts.VariableDeclaration): boolean {
  return !isModuleConst(d) && usesOf(L, d).calls.some((c) => !runsAfterConst(d, c));
}

/** The declaration of a calledMathConst: nothing, or its holder's
 * initialization. Undefined for any other declaration. */
export function lowerMathConstDecl(L: Lowerer, d: ts.VariableDeclaration): IrStmt | null | undefined {
  if (calledMathConst(L, d) === null) return undefined;
  if (!needsHolder(L, d)) return null;
  const loc = locOf(d);
  const filled = { kind: "strLit" as const, value: "", type: STRING, loc };
  const sym = L.checker.getSymbolAtLocation(d.name)!;
  const pre = L.tdzPredeclared.get(sym);
  if (pre !== undefined) {
    L.tdzPredeclared.delete(sym);
    return { kind: "assign", localId: pre.id, value: filled, loc };
  }
  const local = L.declareLocal(d.name, (d.name as ts.Identifier).text, STRING, false);
  return { kind: "varDecl", localId: local.id, init: filled, loc };
}

/** What the call through `callee` of the calledMathConst `d` runs first:
 * the read of its holder, which throws while the const is uninitialized. */
export function mathConstCheck(L: Lowerer, d: ts.VariableDeclaration, callee: ts.Expression, loc: SrcLoc): IrStmt[] {
  if (isModuleConst(d) || runsAfterConst(d, callee)) return [];
  const local = ts.isIdentifier(callee) ? L.resolveLocal(callee) : null;
  if (local === null) L.unsupported("SC1090", callee, `Math methods as values (call '${calledMathConst(L, d)}' directly)`);
  return [{ kind: "exprStmt", expr: { kind: "varRef", localId: local.id, type: local.type, loc }, loc }];
}

/** The node a refused `Math.<name>` value is reported at: where the const
 * it initializes is used other than by a call, or itself. */
export function mathValueBlame(L: Lowerer, value: ts.PropertyAccessExpression): ts.Node {
  let e: ts.Expression = value;
  while (ts.isParenthesizedExpression(e.parent)) e = e.parent;
  const d = e.parent;
  if (!ts.isVariableDeclaration(d) || d.initializer !== e || variadicInit(L, d) === null) return value;
  const bad = usesOf(L, d).bad;
  // A JavaScript file's refusal belongs to its own statement, which stops
  // when it runs.
  return bad === null || isJsSourceFile(bad.getSourceFile()) || isJsSourceFile(value.getSourceFile()) ? value : bad;
}

/* A literal TYPE is not a constant. TypeScript types `k` as 'a' from what
 * it saw; by the time `m[k]` runs the value may be another one: a write
 * through a looser alias, a variable a call replaced, a cast. So a key is
 * the constant its type names only where the program text proves it
 * (constantValueOf); everywhere else the key is evaluated, once and in
 * Node's order, and compared with the constant. On a match the access is
 * the direct one the constant gives; otherwise the real key decides
 * (other-key.ts), or the program stops by name (SEMANTICS.md S162). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, F64, type IrExpr, type IrStmt, STRING, type SrcLoc } from "../../../ir/nodes.js";
import { bindingNeverReassigned } from "../calls/nullish-bindings.js";
import { droppableStatic, pureReemittable } from "./operands.js";
import { undefinedAsText } from "./undef-values.js";

/** The property-name spelling of a constant (ToPropertyKey). */
const spell = (v: string | number): string => String(v);

/** The value the program TEXT gives `node`, or null. Each case is proven
 * without trusting a type:
 *   - a literal, and a template or string concatenation of proven parts,
 *     spells its own value;
 *   - an enum member is fixed by its declaration (assigning to one is a
 *     compile error, and the enum object has no looser alias here);
 *   - a `const` with a proven initializer holds that value for ever (a
 *     read before the initializer ran throws, and never answers another
 *     value);
 *   - a cast, `!`, `satisfies` and parentheses answer their operand, so
 *     the operand's value counts and the type they claim does not.
 * Not proven: a `let`, a parameter, a property (`as const` only makes it
 * readonly, and a readonly property is assignable to a mutable one), a
 * call, and a type parameter bound to a literal (the instance is shared by
 * every argument of that type, stale ones too). */
export function constantValueOf(L: Lowerer, node: ts.Expression, depth = 0): string | number | null {
  if (depth > 32) return null;
  const inner = (e: ts.Expression): string | number | null => constantValueOf(L, e, depth + 1);
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertion(node)) return inner(node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) {
    const v = inner(node.operand);
    return typeof v === "number" ? -v : null;
  }
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      const v = inner(span.expression);
      if (v === null) return null;
      out += spell(v) + span.literal.text;
    }
    return out;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const l = inner(node.left);
    const r = l === null ? null : inner(node.right);
    if (l === null || r === null) return null;
    return typeof l === "number" && typeof r === "number" ? l + r : spell(l) + spell(r);
  }
  if (ts.isPropertyAccessExpression(node)) return memberOfFixedLiteral(L, node, depth);
  if (!ts.isIdentifier(node)) return null;
  const sym = symbolOf(L, node);
  if (!sym) return null;
  if ((sym.flags & ts.SymbolFlags.EnumMember) !== 0) {
    const t = L.checker.getTypeAtLocation(node);
    return t.isStringLiteralType() || t.isNumberLiteralType() ? t.value : null;
  }
  const decl = constDecl(L, sym);
  return decl === null ? null : inner(decl.initializer!);
}

export function symbolOf(L: Lowerer, node: ts.Node): ts.Symbol | undefined {
  const sym = L.checker.getSymbolAtLocation(node);
  return sym && (sym.flags & ts.SymbolFlags.Alias) !== 0 ? L.checker.getAliasedSymbol(sym) : sym;
}

/** The one declaration of `sym`, where it is a `const` with an initializer. */
export function constDecl(L: Lowerer, sym: ts.Symbol): ts.VariableDeclaration | null {
  const decls = L.checker.declarationsOf(sym);
  const decl = decls.length === 1 ? decls[0]! : null;
  if (decl === null || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || !decl.initializer ||
    !ts.isVariableDeclarationList(decl.parent) || (decl.parent.flags & ts.NodeFlags.Const) === 0) return null;
  return decl;
}

/** `K.A` (an enum member, or a member of an object literal no one can
 * change): `K` a module's own `const` bound to an object literal (through
 * `as const` and parentheses) whose every property is a plain one with a
 * proven value, and whose `A` is one of them; and every identifier spelled
 * `K` the object could be reached through is the receiver of a read of
 * one of those members (onlyMemberReads). Nothing else holds the object,
 * so nothing writes the member. Any other property or element access is
 * not proven, whatever its type says. */
function memberOfFixedLiteral(L: Lowerer, node: ts.PropertyAccessExpression, depth: number): string | number | null {
  const own = symbolOf(L, node.name);
  if (own && (own.flags & ts.SymbolFlags.EnumMember) !== 0) {
    const t = L.checker.getTypeAtLocation(node);
    return t.isStringLiteralType() || t.isNumberLiteralType() ? t.value : null;
  }
  if (!ts.isIdentifier(node.expression)) return null;
  const sym = symbolOf(L, node.expression);
  const decl = sym ? constDecl(L, sym) : null;
  if (!sym || decl === null || exported(decl)) return null;
  let lit: ts.Expression = decl.initializer!;
  while (ts.isParenthesizedExpression(lit) || ts.isAsExpression(lit) || ts.isSatisfiesExpression(lit)) {
    if (ts.isAsExpression(lit) && !(ts.isTypeReferenceNode(lit.type) && lit.type.getText() === "const")) return null;
    lit = lit.expression;
  }
  if (!ts.isObjectLiteralExpression(lit)) return null;
  // Only primitives inside: no method or function value whose `this` is
  // the object, no nested object a read could hand out.
  const members = new Map<string, string | number>();
  for (const p of lit.properties) {
    if (!ts.isPropertyAssignment(p) || (!ts.isIdentifier(p.name) && !ts.isStringLiteral(p.name)) || members.has(p.name.text)) return null;
    const v = constantValueOf(L, p.initializer, depth + 1);
    if (v === null) return null;
    members.set(p.name.text, v);
  }
  const value = members.get(node.name.text);
  return value === undefined || !onlyMemberReads(L, decl, members) ? null : value;
}

const exported = (decl: ts.VariableDeclaration): boolean => {
  const stmt = decl.parent.parent;
  return ts.isVariableStatement(stmt) && (stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false);
};

/** Is every identifier spelled like `decl`'s name, but the declaration's
 * own and those in type queries, the receiver of a read of one of the
 * literal's `members` that nothing writes? Identifiers are matched by
 * their text, not by what they resolve to, so a shorthand property, an
 * export specifier or any other way to name the object is a use that is
 * not such a read, and the member is unproven: sound by construction,
 * where a binding of the same name elsewhere only costs a compare. The
 * files searched are the declaration's, or every file of the program for
 * a script's top-level `const` (other scripts and modules see it). */
function onlyMemberReads(L: Lowerer, decl: ts.VariableDeclaration, members: ReadonlyMap<string, string | number>): boolean {
  const cached = fixedLiterals.get(decl);
  if (cached !== undefined) return cached;
  const name = (decl.name as ts.Identifier).text;
  const home = decl.getSourceFile();
  const shared = !ts.isExternalModule(home) && ts.isVariableStatement(decl.parent.parent) && ts.isSourceFile(decl.parent.parent.parent);
  const files = shared ? L.program.getSourceFiles().filter((sf) => !sf.isDeclarationFile) : [home];
  let ok = true;
  const visit = (n: ts.Node): void => {
    if (!ok || ts.isTypeQueryNode(n)) return;
    if (ts.isIdentifier(n) && n !== decl.name && n.text === name) {
      const p = n.parent;
      if (!ts.isPropertyAccessExpression(p) || p.expression !== n || !members.has(p.name.text) || written(p)) ok = false;
      return;
    }
    n.forEachChild(visit);
  };
  for (const sf of files) visit(sf);
  fixedLiterals.set(decl, ok);
  return ok;
}
const fixedLiterals = new WeakMap<ts.VariableDeclaration, boolean>();

/** Is the member access `p` written (assigned, updated, deleted)? */
export function written(p: ts.Expression): boolean {
  let e: ts.Node = p;
  while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
  const up = e.parent;
  if (ts.isBinaryExpression(up) && up.left === e &&
    up.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && up.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
  if ((ts.isPrefixUnaryExpression(up) || ts.isPostfixUnaryExpression(up)) &&
    (up.operator === ts.SyntaxKind.PlusPlusToken || up.operator === ts.SyntaxKind.MinusMinusToken)) return true;
  return ts.isDeleteExpression(up) || ts.isArrayLiteralExpression(up) || ts.isObjectLiteralExpression(up) ||
    ts.isPropertyAssignment(up) || ts.isSpreadElement(up) || ts.isForInStatement(up) || ts.isForOfStatement(up);
}

/** Is `node`'s value certainly the constant `name` spells? */
export const provenKey = (L: Lowerer, node: ts.Expression, name: string): boolean => {
  const v = constantValueOf(L, node);
  return v !== null && spell(v) === name;
};

export const strIs = (key: IrExpr, name: string, loc: SrcLoc): IrExpr =>
  ({ kind: "strEq", negated: false, left: key, right: { kind: "strLit", value: name, type: STRING, loc }, type: BOOL, loc });

/** Is the run-time key `key` the constant `name` spells? A number key is
 * compared as a number where the name is one's canonical spelling. */
export function keyIs(key: IrExpr, name: string, loc: SrcLoc): IrExpr {
  if (key.type.kind !== "f64") return strIs(key, name, loc);
  const n = Number(name);
  if (String(n) !== name) return { kind: "boolLit", value: false, type: BOOL, loc };
  return { kind: "bin", op: "===", left: key, right: { kind: "numLit", value: n, type: F64, loc }, type: BOOL, loc };
}

/** The run-time key as the string property name JavaScript uses. */
export function keyText(L: Lowerer, key: IrExpr, at: ts.Expression, loc: SrcLoc): IrExpr {
  return key.type.kind === "string" ? undefinedAsText(key, loc) : L.ensureString(key, at);
}

/** An unproven key's value, lowered: a number or a string. */
export function lowerKeyValue(L: Lowerer, node: ts.Expression): IrExpr {
  return keyValue(L, L.lowerExpr(node), node);
}

/** The value `key` of `node` as a number or a string. */
export function keyValue(L: Lowerer, key: IrExpr, node: ts.Expression): IrExpr {
  return key.type.kind === "f64" || key.type.kind === "string" ? key : L.ensureString(key, node);
}

/** Does `node` name a binding that keeps one value (a `const`, or a `let`
 * or parameter nothing writes)? Reading it again later is the same read. */
function fixedBinding(L: Lowerer, node: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
  if (!ts.isIdentifier(node)) return false;
  const sym = L.resolveValueSymbol(node);
  const decls = sym ? L.checker.declarationsOf(sym) : [];
  const decl = decls.length === 1 ? decls[0]! : null;
  if (!sym || !decl) return false;
  const scoped = ts.isParameter(decl) ||
    (ts.isVariableDeclaration(decl) && ts.isVariableDeclarationList(decl.parent) && (decl.parent.flags & ts.NodeFlags.BlockScoped) !== 0);
  return scoped && bindingNeverReassigned(L, sym, decl);
}

/** May the receiver `node` (lowered: `obj`) be read in place, after what
 * `later` evaluates? Only then does the access need no local for it. The
 * S125 pass counts a local as one more holder of the record, and would
 * refuse copies it accepts for the plain access. */
export const readableAfter = (L: Lowerer, node: ts.Expression, obj: IrExpr, later: readonly IrExpr[]): boolean =>
  pureReemittable(obj) && ((obj.kind === "varRef" && fixedBinding(L, node)) || later.every((e) => pureReemittable(e) || droppableStatic(e)));

/** `f` over the receiver and the key, each evaluated once, the receiver
 * first: one the key's evaluation could change is read into a local. */
export function receiverThenKey(L: Lowerer, at: ts.ElementAccessExpression, obj: IrExpr, key: IrExpr, f: (o: IrExpr, k: IrExpr) => IrExpr): IrExpr {
  const loc = locOf(at);
  const stmts: IrStmt[] = [];
  const bind = (label: string, e: IrExpr): IrExpr => {
    const t = L.declareHiddenLocal(label, e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  const o = readableAfter(L, at.expression, obj, [key]) ? obj : bind("%rko", obj);
  const k = pureReemittable(key) ? key : bind("%rkk", key);
  const result = f(o, k);
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: result.type, loc };
}

/** The text every key stop ends with; an argument's stop (literal-arg.ts)
 * has its own (S162 item 8). */
export const S162 = "(the key's type names one value, but the program holds another — SEMANTICS.md S162)";

/** The source line of `loc` (1-based), as a number the program passes to
 * a shared helper so that its stop names the read that called it. */
export function siteLine(L: Lowerer, loc: SrcLoc): IrExpr {
  const sf = L.program.getSourceFile(loc.file);
  const line = sf === undefined ? 0 : ts.getLineAndCharacterOfPosition(sf, loc.start).line + 1;
  return { kind: "numLit", value: line, type: F64, loc };
}

/** The stop by name in a helper shared by the reads of one file: it
 * names the line `line` (the helper's parameter) holds, the calling
 * read's (IR runtimeFence.line). `what` comes in pieces where a part of
 * it (a field's name, held by the key) varies between stops that share
 * the rest: the backend keeps each list of pieces, and each piece's
 * text, once per program (GH #751), S162's own text among them. */
export function literalKeyFence(what: string | readonly FencePart[], loc: SrcLoc, line: IrExpr, suffix = S162): IrStmt {
  const parts = [...(typeof what === "string" ? [what] : what), ` ${suffix}`];
  const message = parts.map((p) => (typeof p === "string" ? p : p.text)).join("");
  return { kind: "runtimeFence", code: "SC1090", message, parts, line, loc };
}

/** A piece of a stop's text (IR runtimeFence.parts). */
export type FencePart = string | { held: IrExpr; text: string };

/** The stop by name as a call of a function that only stops, for the
 * places that take an expression or a straight-line statement. One
 * function per message and file, passed the read's line. */
function stopCall(L: Lowerer, what: string, loc: SrcLoc, suffix: string): IrExpr {
  const key = suffix === S162 ? `${what}\0${loc.file}` : `${what}\0${loc.file}\0${suffix}`;
  let callee = L.keyStops.get(key);
  if (callee === undefined) {
    callee = `%key.stop.${L.keyStops.size}`;
    L.keyStops.set(key, callee);
    const line: IrExpr = { kind: "varRef", localId: "s.0", type: F64, loc };
    L.liftedFns.push({
      name: callee, params: [{ localId: "s.0", name: "line", type: F64 }], returnType: BOOL,
      locals: [{ id: "s.0", name: "line", type: F64, mutable: false }], body: [literalKeyFence(what, loc, line, suffix)], loc,
    });
  }
  return { kind: "call", callee, args: [siteLine(L, loc)], type: BOOL, loc };
}

/** `cond`, or the stop by name (ending with `suffix`). */
export const elseStop = (L: Lowerer, cond: IrExpr, what: string, loc: SrcLoc, suffix = S162): IrExpr =>
  ({ kind: "logical", op: "||", left: cond, right: stopCall(L, what, loc, suffix), type: BOOL, loc });

/** The stop by name as a statement a write used as a value can hold. */
export const stopStmt = (L: Lowerer, what: string, loc: SrcLoc): IrStmt => ({ kind: "exprStmt", expr: stopCall(L, what, loc, S162), loc });

/** The statements that stop the program unless `node` holds the constant
 * its type names, for a place whose answer is built around that constant
 * (a rest pattern, a class member's name). Empty where the value is
 * proven. */
export function constantGuard(L: Lowerer, node: ts.Expression, name: string, what: string): IrStmt[] {
  if (provenKey(L, node, name)) return [];
  const loc = locOf(node);
  return [{ kind: "exprStmt", expr: elseStop(L, keyIs(lowerKeyValue(L, node), name, loc), `${what} whose value is not '${name}'`, loc), loc }];
}

/** Is `name` a computed property name whose value may not be `spelled`? */
export const unprovenName = (L: Lowerer, name: ts.PropertyName | ts.BindingName, spelled: string): name is ts.ComputedPropertyName =>
  ts.isComputedPropertyName(name) && !provenKey(L, name.expression, spelled);

/* Writes of one environment variable (GH #864): `process.env.X` or
 * `process.env[k]` as the target of `=`, `op=`, `&&=` / `||=` / `??=`,
 * `++` / `--`, `delete` and a destructuring assignment, in statement and
 * value position.
 *
 * `process.env` as a VALUE is a fresh snapshot record (process-env.ts), so
 * a write lowered as an ordinary member write lands in a copy nothing reads
 * again. Every write form is therefore claimed here, ahead of the generic
 * member paths, and reaches the environment through process.envSet /
 * envUnset. The target is matched through parentheses and type-only
 * wrappers (`(process.env as any).X`, `process.env.X!`).
 *
 * Node's order: the key once, then (for an update) the read, then the right
 * side (for the logical three only where the test asks for it), then
 * ToString of the value, then the write. The expression's value is the
 * right side's own value, not the stored text. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { BOOL, DYN, IrExpr, IrStmt, IrType, STRING, SrcLoc, UNDEFINED_T, VOID, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { lowerBinaryValues } from "../exprs/binary.js";
import { lowerJsvalBinary } from "../exprs/binary-dynamic.js";
import { BINARY_TWIN, LOGICAL } from "../exprs/element-update.js";
import { anyIncDecSteps, asDynOperand } from "../exprs/unary.js";
import { undefinedAsText } from "../exprs/undef-values.js";
import { mayWriteBindings, stablePart } from "../stmts/expr-statement-helpers.js";

type EnvTarget = ts.PropertyAccessExpression | ts.ElementAccessExpression;

/** `e` without parentheses and type-only wrappers. */
function bare(e: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAssertionExpression(e) || ts.isSatisfiesExpression(e)
  ) e = e.expression;
  return e;
}

/** The environment variable `node` names, or null. */
export function envTargetOf(L: Lowerer, node: ts.Expression): EnvTarget | null {
  const t = bare(node);
  if (!ts.isPropertyAccessExpression(t) && !ts.isElementAccessExpression(t)) return null;
  return L.isProcessEnv(bare(t.expression)) ? t : null;
}

/** The variable's name, as the text Node's ToPropertyKey gives. */
function envKey(L: Lowerer, target: EnvTarget): IrExpr {
  if (ts.isPropertyAccessExpression(target)) {
    return { kind: "strLit", value: target.name.text, type: STRING, loc: locOf(target.name) };
  }
  const key = L.lowerExpr(target.argumentExpression);
  if (key.type.kind !== "string") {
    L.unsupported("SC1090", target.argumentExpression, "indexing process.env with non-string keys");
  }
  return undefinedAsText(key, key.loc);
}

/** The value as the text Node stores: its ToString. */
function envText(L: Lowerer, value: IrExpr, node: ts.Node): IrExpr {
  const { type, loc } = value;
  if (isUnitType(type) || type.kind === "void") {
    const text: IrExpr = { kind: "strLit", value: type.kind === "nullT" ? "null" : "undefined", type: STRING, loc };
    if (value.kind === "unitLit") return text;
    return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: value, loc }], result: text, type: STRING, loc };
  }
  return undefinedAsText(L.ensureString(value, node), loc);
}

function setStmt(key: IrExpr, text: IrExpr, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "libCall", fn: "process.envSet", args: [key, text], type: VOID, loc }, loc };
}

/** Emits `init` into a hidden local; the result reads it. */
function hold(L: Lowerer, out: IrStmt[], name: string, init: IrExpr, loc: SrcLoc): IrExpr {
  const t = L.declareHiddenLocal(name, init.type);
  out.push({ kind: "varDecl", localId: t.id, init, loc });
  return { kind: "varRef", localId: t.id, type: init.type, loc };
}

/** A value in a representation a local can hold: a bare unit has none, so
 * undefined rides the environment's own `string | undefined` and null the
 * dynamic value. */
function slotted(L: Lowerer, v: IrExpr): IrExpr {
  if (v.kind !== "unitLit") return v;
  if (v.unit === "undefined") return L.wrappedUndefined(L.envValueType(), v.loc) ?? v;
  return { kind: "dynFrom", value: v, type: DYN, loc: v.loc };
}

function asDyn(L: Lowerer, v: IrExpr, node: ts.Node): IrExpr {
  const d = v.type.kind === "jsval" ? asDynOperand(v) : L.coerceToExpected(v, DYN);
  if (d.type.kind !== "dyn") L.unsupported("SC1090", node, `an update of process.env with '${L.fmt(v.type)}' values (convert first: \`\${v}\`)`);
  return d;
}

type EnvWriteNode = ts.BinaryExpression | ts.PrefixUnaryExpression | ts.PostfixUnaryExpression | ts.DeleteExpression;

/** The write `expr` is, with the variable it names; null for anything else. */
function envWriteOf(L: Lowerer, expr: ts.Expression): { node: EnvWriteNode; target: EnvTarget } | null {
  let operand: ts.Expression;
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op < ts.SyntaxKind.FirstAssignment || op > ts.SyntaxKind.LastAssignment) return null;
    operand = expr.left;
  } else if (ts.isPrefixUnaryExpression(expr) || ts.isPostfixUnaryExpression(expr)) {
    if (expr.operator !== ts.SyntaxKind.PlusPlusToken && expr.operator !== ts.SyntaxKind.MinusMinusToken) return null;
    operand = expr.operand;
  } else if (ts.isDeleteExpression(expr)) {
    operand = expr.expression;
  } else {
    return null;
  }
  const target = envTargetOf(L, operand);
  return target === null ? null : { node: expr, target };
}

/** The write in statement position, or null when `expr` is not one. */
export function lowerProcessEnvWriteStmt(L: Lowerer, expr: ts.Expression): IrStmt | null {
  const w = envWriteOf(L, expr);
  if (w === null) return null;
  const loc = locOf(expr);
  const { node, target } = w;
  if (ts.isDeleteExpression(node)) return unsetStmt(L, target, loc);
  const stmts: IrStmt[] = [];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    let key = envKey(L, target);
    // GH #194: the key is read before a right side that may reassign it.
    if (ts.isElementAccessExpression(target) && mayWriteBindings(node.right) && !stablePart(L, target.argumentExpression)) {
      key = hold(L, stmts, "%env.key", key, loc);
    }
    const set = setStmt(key, envText(L, L.lowerExpr(node.right), node.right), loc);
    return stmts.length === 0 ? set : { kind: "block", body: [...stmts, set], loc };
  }
  const { key, old } = readForUpdate(L, stmts, target, loc);
  const logical = ts.isBinaryExpression(node) ? LOGICAL[node.operatorToken.kind] : undefined;
  if (logical !== undefined) {
    const right = (node as ts.BinaryExpression).right;
    const set = setStmt(key, envText(L, L.lowerExpr(right), right), loc);
    stmts.push({ kind: "if", cond: writeTest(L, logical, old, target, loc), then: [set], else_: null, loc });
  } else {
    stmts.push(setStmt(key, updated(L, stmts, node, old, loc).text, loc));
  }
  return { kind: "block", body: stmts, loc };
}

/** The write in value position, or null when `expr` is not one. */
export function lowerProcessEnvWriteValue(L: Lowerer, expr: ts.Expression): IrExpr | null {
  const w = envWriteOf(L, expr);
  if (w === null) return null;
  const loc = locOf(expr);
  const { node, target } = w;
  if (ts.isDeleteExpression(node)) {
    // Node's deleter answers true, whether or not the variable was set.
    return { kind: "seqExpr", stmts: [unsetStmt(L, target, loc)], result: { kind: "boolLit", value: true, type: BOOL, loc }, type: BOOL, loc };
  }
  const stmts: IrStmt[] = [];
  const answer = (result: IrExpr): IrExpr => ({ kind: "seqExpr", stmts, result, type: result.type, loc });
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const key = hold(L, stmts, "%env.key", envKey(L, target), loc);
    const right = L.lowerExpr(node.right);
    // A bare unit is its own value, as at the end of a comma expression.
    const value = right.kind === "unitLit" ? right : hold(L, stmts, "%env.val", valueOf(L, right, node.right), loc);
    stmts.push(setStmt(key, envText(L, value, node.right), loc));
    return answer(value);
  }
  const { key, old } = readForUpdate(L, stmts, target, loc);
  const logical = ts.isBinaryExpression(node) ? LOGICAL[node.operatorToken.kind] : undefined;
  if (logical === undefined) {
    const u = updated(L, stmts, node, old, loc);
    stmts.push(setStmt(key, u.text, loc));
    return answer(u.value);
  }
  // The value: the right side's own where it was written, else the old one.
  const right = (node as ts.BinaryExpression).right;
  const branch: IrStmt[] = [];
  const written = hold(L, branch, "%env.val", valueOf(L, L.lowerExpr(right), right), loc);
  branch.push(setStmt(key, envText(L, written, right), loc));
  const { kept, result } = joined(L, logical, old, written, right);
  return answer({
    kind: "ternary",
    cond: writeTest(L, logical, old, target, loc),
    then: { kind: "seqExpr", stmts: branch, result, type: result.type, loc },
    else_: kept,
    type: result.type,
    loc,
  });
}

/** A destructuring assignment's write of `target`: the key before the
 * element's value is read, as Node orders them. */
export function lowerProcessEnvTargetInto(L: Lowerer, out: IrStmt[], target: EnvTarget, valueOfElement: (t: IrType) => IrExpr, blame: ts.Node): void {
  const loc = locOf(target);
  const key = hold(L, out, "%env.key", envKey(L, target), loc);
  out.push(setStmt(key, envText(L, valueOfElement(L.envValueType()), blame), loc));
}

function unsetStmt(L: Lowerer, target: EnvTarget, loc: SrcLoc): IrStmt {
  return { kind: "exprStmt", expr: { kind: "libCall", fn: "process.envUnset", args: [envKey(L, target)], type: VOID, loc }, loc };
}

/** The right side as a value the expression can yield. */
function valueOf(L: Lowerer, value: IrExpr, right: ts.Expression): IrExpr {
  const v = slotted(L, value);
  if (isUnitType(v.type) || v.type.kind === "void") {
    L.unsupported("SC1090", right, `an assignment to process.env as an expression whose value is '${L.fmt(v.type)}' — write it as a statement`);
  }
  return v;
}

/** An update's key and old value, each evaluated once, in that order. */
function readForUpdate(L: Lowerer, out: IrStmt[], target: EnvTarget, loc: SrcLoc): { key: IrExpr; old: IrExpr } {
  const k = envKey(L, target);
  const key = k.kind === "strLit" ? k : hold(L, out, "%env.key", k, loc);
  const get: IrExpr = { kind: "libCall", fn: "process.envGet", args: [key], type: L.envValueType(), loc };
  return { key, old: hold(L, out, "%env.old", get, loc) };
}

/** Whether a logical assignment writes, over the old value. */
function writeTest(L: Lowerer, logical: "&&" | "||" | "??", old: IrExpr, target: EnvTarget, loc: SrcLoc): IrExpr {
  if (logical === "??") {
    const unionId = (old.type as IrType & { kind: "union" }).unionId;
    return { kind: "unionIsTag", unionId, tag: L.armTag(unionId, UNDEFINED_T), negated: false, value: old, type: BOOL, loc };
  }
  const truthy = L.ensureBool(old, target);
  return logical === "&&" ? truthy : { kind: "unary", op: "!", operand: truthy, type: BOOL, loc };
}

/** Both outcomes of a logical assignment in one type: a string where the
 * kept value is one (`??=` and `||=` keep only a set variable), the
 * environment's `string | undefined`, or the dynamic value. */
function joined(L: Lowerer, logical: "&&" | "||" | "??", old: IrExpr, written: IrExpr, right: ts.Expression): { kept: IrExpr; result: IrExpr } {
  const env = old.type as IrType & { kind: "union" };
  if (written.type.kind === "string" && logical !== "&&") {
    const kept: IrExpr = { kind: "unionNarrow", unionId: env.unionId, tag: L.armTag(env.unionId, STRING), value: old, type: STRING, loc: old.loc };
    return { kept, result: written };
  }
  const asEnv = written.type.kind === "string" ? L.coerceToExpected(written, env) : written;
  if (typeEquals(asEnv.type, env)) return { kept: old, result: asEnv };
  return { kept: asDyn(L, old, right), result: asDyn(L, written, right) };
}

/** The new value of `op=` / `++` / `--` over `old`: its text to store and
 * the expression's own value. A string right side of `+=` concatenates;
 * every other pairing takes the `any` operators, which answer for the
 * number, NaN or text the run-time kinds give (the bitwise ones refuse). */
function updated(L: Lowerer, out: IrStmt[], node: Exclude<EnvWriteNode, ts.DeleteExpression>, old: IrExpr, loc: SrcLoc): { text: IrExpr; value: IrExpr } {
  if (!ts.isBinaryExpression(node)) {
    const step = anyIncDecSteps(L, node, asDyn(L, old, node), node.operator === ts.SyntaxKind.PlusPlusToken);
    out.push(...step.stmts);
    return { text: envText(L, step.next, node), value: ts.isPrefixUnaryExpression(node) ? step.next : step.old };
  }
  const twin = BINARY_TWIN[node.operatorToken.kind];
  if (twin === undefined) L.unsupported("SC1043", node);
  const rhs = L.lowerExpr(node.right);
  const typed = twin === ts.SyntaxKind.PlusToken && rhs.type.kind === "string";
  const next = typed
    ? lowerBinaryValues(L, node, twin, loc, old, rhs)
    : lowerJsvalBinary(L, node, twin, loc, L.jsvalIn(old, node), rhs);
  const value = hold(L, out, "%env.new", next, loc);
  return { text: envText(L, value, node), value };
}

/* Uses of a value whose slot may hold undefined, for the types no other
 * guard covers (SEMANTICS.md S119 (a)): Map, Set, RegExp, typed arrays and
 * Buffer, ArrayBuffer, URL, symbol, bigint, generators, class values and
 * the library handles. Each use is marked with Node's TypeError (ir/
 * empty-use.ts), which the emitter throws where the slot is empty.
 *
 * The receiver, iterable or right operand of a use is found from the
 * source around the expression, in lowerExpr itself, so that no member's
 * own lowering has to remember the test. Uses whose test waits for other
 * operands (an index, an assigned value, constructor arguments) are marked
 * by their own lowering, through the functions below. */
import * as ts from "../../ts7/adapter.js";
import { emptyUse, withEmptyUse } from "../../../ir/empty-use.js";
import { type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { v8ArraySpreadMessage, v8Callee, v8ForOfMessage, v8Source } from "../calls/call-printer.js";
import { locOf } from "../../program.js";
import type { Lowerer } from "../lowerer.js";
import { isUndefExpr, lineOf, mayHoldSlotUndef, undefElse } from "./undef-values.js";
import { type EmptyArgument, emptyArgument } from "./empty-arguments.js";
import { undefThrowGuard } from "./undef-guards.js";
import { bindOnce } from "./operands.js";

/** Types another guard covers, and those with no slot undefined. (Of the
 * records and objects, those with run-time keys and the library's own
 * classes are this file's.) */
const OTHERWISE: ReadonlySet<IrType["kind"]> = new Set<IrType["kind"]>([
  "string", "array", "record", "object", "func", "union", "f64", "bool", "procStream", "promise",
  "dyn", "jsval", "caught", "void", "undefinedT", "nullT",
]);

/** Whether an undefined of type `t` is this file's to answer for. */
export function markedWhenEmpty(L: Lowerer, t: IrType): boolean {
  return !OTHERWISE.has(t.kind) || slotKind(t, (id) => L.shapes.get(id)?.indexValue !== undefined).endsWith("%");
}

/** The kind of slot `t` has: its type kind, the records with run-time keys
 * and the library's objects apart from the program's own. */
export function slotKind(t: IrType, keyed: (shapeId: string) => boolean): string {
  if (t.kind === "record") return keyed(t.shapeId) ? "record%" : "record";
  if (t.kind === "object") return t.className.startsWith("%") ? "object%" : "object";
  return t.kind;
}

const isMarked = (e: IrExpr): boolean => emptyUse(e).undefThrow !== undefined || emptyUse(e).undefStop !== undefined;

export const NOT_ITERABLE = "undefined is not iterable (cannot read property Symbol(Symbol.iterator))";

/** `node`'s lowering `e`, marked with the TypeError its use throws where
 * the slot is empty. */
export function markEmptyUse(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (e.type.kind === "array" && mayHoldSlotUndef(e)) return arrayArgument(L, node, e);
  if (!markedWhenEmpty(L, e.type) || isMarked(e) || !mayHoldSlotUndef(e)) return e;
  const argument = argumentOf(L, node, e.type);
  if (argument !== undefined) return "acts" in argument ? answerIfEmpty(L, e, e.loc, () => argument.acts, (read) => read) : throwIfEmpty(L, e, argument.throws, argument.code);
  const message = useMessage(node);
  if (message === undefined) return e;
  if (message === null) {
    return stopIfEmpty(L, e, "iterating a value holding undefined (Node throws a catchable TypeError: <the source> is not iterable — SEMANTICS.md S119 (a))");
  }
  return throwIfEmpty(L, e, message);
}

/** `e`, throwing the TypeError `message` where its slot is empty. */
export function throwIfEmpty(L: Lowerer, e: IrExpr, message: string, code?: string): IrExpr {
  if (!markedWhenEmpty(L, e.type) || isMarked(e) || !mayHoldSlotUndef(e)) return e;
  return withEmptyUse(e, { undefThrow: message, ...(code === undefined ? {} : { undefCode: code }) });
}

/** `e`, ending the program at the named fence `why` where its slot is
 * empty: Node goes on there with a value this tier's type cannot hold. */
export function stopIfEmpty(L: Lowerer, e: IrExpr, why: string): IrExpr {
  if (!markedWhenEmpty(L, e.type) || !mayHoldSlotUndef(e)) return e;
  return withEmptyUse(e, { undefStop: `${why} [SC1090 at ${e.loc.file}:${lineOf(L, e.loc)}]` });
}

/** `e`, or `onUndef` where its slot is empty (undefElse, for these types:
 * the test goes where no undefined can reach it). */
export function answerIfEmpty(L: Lowerer, e: IrExpr, loc: SrcLoc, onUndef: (t: IrType) => IrExpr, f: (read: IrExpr) => IrExpr): IrExpr {
  if (!markedWhenEmpty(L, e.type) || !mayHoldSlotUndef(e)) return f(e);
  return bindOnce(L, e, loc, (read) => {
    const body = f(read);
    return withEmptyUse<IrExpr>({ kind: "ternary", cond: isUndefExpr(read, false, loc), then: onUndef(body.type), else_: body, type: body.type, loc }, { undefAnswer: slotKind(e.type, (id) => L.shapes.get(id)?.indexValue !== undefined) });
  });
}

/** The parenthesis, assertion or `!` around `node`, if it is one. */
function erasedParent(node: ts.Node): ts.Expression | null {
  const p = node.parent;
  return ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertion(p) ? p : null;
}

/** An array argument whose library function has no test of its own. */
function arrayArgument(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  const argument = argumentOf(L, node, e.type);
  if (argument === undefined) return e;
  return "acts" in argument ? undefElse(L, e, e.loc, () => argument.acts, (read) => read) : undefThrowGuard(L, e, argument.throws, e.loc, argument.code);
}

/** What the library function `node` is an argument of does with an
 * undefined of type `t` (empty-arguments.ts). */
function argumentOf(L: Lowerer, node: ts.Expression, t: IrType): EmptyArgument | undefined {
  let child: ts.Expression = node;
  for (let up = erasedParent(child); up !== null; up = erasedParent(child)) child = up;
  const p = child.parent;
  // (`{...x}` copies nothing of an undefined)
  if (ts.isSpreadAssignment(p) && t.kind === "record" && L.shapes.get(t.shapeId)?.fields.length === 0) return { acts: { kind: "recordLit", fields: [], type: t, loc: locOf(node) } };
  return (ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression !== child ? emptyArgument(L, p, child, t, locOf(node)) : undefined;
}

/** The TypeError Node throws where `node` is undefined, by how it is used;
 * undefined where this use throws nothing or marks itself, null where V8's
 * text is not printed. */
function useMessage(node: ts.Expression): string | null | undefined {
  let child: ts.Expression = node;
  for (let up = erasedParent(child); up !== null; up = erasedParent(child)) child = up;
  const p = child.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === child) {
    return p.questionDotToken || assignedPlain(p) ? undefined : `Cannot read properties of undefined (reading '${p.name.text}')`;
  }
  if (ts.isForOfStatement(p) && p.expression === child) {
    return p.awaitModifier ? undefined : v8ForOfMessage(child) || (v8ForOfMessage(child) === null ? null : NOT_ITERABLE);
  }
  if (ts.isSpreadElement(p)) return spreadMessage(p, child);
  if (ts.isVariableDeclaration(p) && p.initializer === child && ts.isArrayBindingPattern(p.name)) {
    // V8 names a plain name and a plain call here, and nothing else.
    const src = p.initializer;
    if (ts.isIdentifier(src)) return `${src.text} is not iterable`;
    if (ts.isCallExpression(src) && ts.isIdentifier(src.expression)) return `${src.expression.text} is not a function or its return value is not iterable`;
    return NOT_ITERABLE;
  }
  if (ts.isYieldExpression(p) && p.asteriskToken !== undefined) {
    return ts.isIdentifier(p.expression!) ? NOT_ITERABLE : "yield* (intermediate value) is not iterable";
  }
  if (ts.isBinaryExpression(p)) {
    if (p.right !== child) return undefined;
    if (p.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) return "Right-hand side of 'instanceof' is not an object";
    if (p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isArrayLiteralExpression(p.left)) return NOT_ITERABLE;
  }
  return undefined;
}

function spreadMessage(p: ts.SpreadElement, child: ts.Expression): string | null | undefined {
  const list = p.parent;
  if (ts.isArrayLiteralExpression(list)) return v8ArraySpreadMessage(child);
  if (!ts.isCallExpression(list) && !ts.isNewExpression(list)) return undefined;
  // V8 collects the arguments into an array first where one follows the
  // spread, and then names no source.
  if (list.arguments?.at(-1) !== p) return NOT_ITERABLE;
  const src = v8Source(child);
  return src === null ? null : `${src} is not iterable (cannot read property undefined)`;
}

/** Whether `access` is what a plain `=` writes: Node evaluates the value
 * before it finds the receiver missing (lateWrite). */
function assignedPlain(access: ts.Expression): boolean {
  let e = access;
  for (let up = erasedParent(e); up !== null; up = erasedParent(e)) e = up;
  const p = e.parent;
  return ts.isBinaryExpression(p) && p.left === e && p.operatorToken.kind === ts.SyntaxKind.EqualsToken;
}

/** An element read or write `node` of `recv` at `index` (a number, or a
 * record's key): its receiver
 * tested once the index, and a written value, have run. */
export function lateIndexUse<T extends object>(node: T, recv: IrExpr, index: IrExpr, what: "reading" | "setting"): T {
  if (!mayHoldSlotUndef(recv)) return node;
  const of = what === "reading" ? "read" : "set";
  return withEmptyUse(node, {
    undefLate: index.kind === "numLit" || index.kind === "strLit" ? `Cannot ${of} properties of undefined (${what} '${index.value}')` : null,
  });
}

/** A write `node` of `recv`'s property `name`, tested the same way. */
export function lateWrite<T extends object>(node: T, recv: IrExpr, name: string): T {
  return mayHoldSlotUndef(recv) ? withEmptyUse(node, { undefLate: `Cannot set properties of undefined (setting '${name}')` }) : node;
}

/** The construction `node` through the class value `callee` of source
 * `src`, tested once the arguments have run. */
export function lateConstruct<T extends { callee: IrExpr }>(L: Lowerer, node: T, callee: IrExpr, src: ts.Expression): T {
  if (!mayHoldSlotUndef(callee)) return node;
  const name = v8Callee(src);
  if (name !== null) return withEmptyUse(node, { undefLate: `${name} is not a constructor` });
  return { ...node, callee: stopIfEmpty(L, callee, "constructing a class value holding undefined (Node throws a catchable TypeError: <the source> is not a constructor — SEMANTICS.md S119 (a))") };
}

/** `result`, the member `access` read off the class value it names, or a
 * call of it, answered from the class the value is typed as: preceded by
 * the test of a variable that may hold no class. */
export function testedClassValue(L: Lowerer, access: ts.PropertyAccessExpression, result: IrExpr | null): IrExpr | null {
  if (result === null || !ts.isIdentifier(access.expression)) return result;
  const symbol = L.resolveValueSymbol(access.expression);
  const decl = symbol ? L.checker.valueDeclarationOf(symbol) : undefined;
  if (decl === undefined || !(ts.isVariableDeclaration(decl) || ts.isParameter(decl)) || (ts.isVariableDeclaration(decl) && decl.initializer !== undefined && (decl.parent.flags & ts.NodeFlags.Const) !== 0)) return result;
  const value = L.lowerExpr(access.expression);
  if (value.type.kind !== "classval" || !isMarked(value)) return result;
  return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: value, loc: value.loc }], result, type: result.type, loc: result.loc };
}

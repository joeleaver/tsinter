/* A `() => void` call's value as an optional argument of a library method
 * (SEMANTICS.md S083): what the function returned, converted as the method
 * converts it, and the method's default where it returned undefined.
 *
 * Node evaluates the receiver and every argument, in order, and the method
 * then converts them, each in its turn: `[1].fill(9, f(), g())` calls `g`
 * before the `valueOf` of what `f` returned. So an argument is read as a
 * LibArgument, and the method is built by `withArguments`, which holds
 * every operand before it converts any. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, F64, STRING, type IrExpr, type IrStmt, type IrType, isUnitType, type SrcLoc, VOID } from "../../../ir/nodes.js";
import { ensureString } from "../exprs/to-string.js";
import { readableLater } from "../exprs/operand-hold.js";
import * as ts from "../../ts7/adapter.js";
import { defineHelper, type HelperFn } from "./helper-fn.js";
import { definesConversion, functionMayConvert } from "./conversion-facts.js";
import { readVoid } from "./void-narrow.js";

/** An operand of a library method: `value` is what its place evaluates,
 * and `convert`, where the method still has to convert that, gives the
 * method's operand from the value held. */
export interface LibArgument {
  value: IrExpr;
  convert?: (held: IrExpr) => IrExpr;
}

/** Set by a function of number-of-object.ts that cannot convert its object. */
const UNCONVERTED = "%g.%void.unconverted";
export const setUnconverted = (value: boolean, loc: SrcLoc): IrStmt => ({ kind: "assign", localId: UNCONVERTED, value: { kind: "boolLit", value, type: BOOL, loc }, loc });

const LENGTH_CHANGED = "a '() => void' function's result as an array method's argument, whose conversion to a number changed the array's length, is not supported yet [SC1090 at a read of the result]";

/** The voidResult `e`, lowered from the argument `node`, as an argument of
 * type `to`, or `absent` (a literal) where it is undefined. */
export function voidArgument(L: Lowerer, e: IrExpr, node: ts.Expression, to: IrType, absent: IrExpr): LibArgument {
  if (to.kind !== "f64" && to.kind !== "string") throw new Error(`void-argument: an argument of type '${to.kind}'`);
  const { loc } = e;
  const text = to.kind === "string";
  L.voidReads.stops = true;
  // Where the program had a build, a value this build cannot convert is the
  // method's default, as undefined is and as it was: the method may not look
  // at it, or answer the same.
  const asBefore = (fn: HelperFn, value: IrExpr, dflt: IrExpr): IrStmt[] => {
    if (!L.readsAsBefore) return [];
    const absentIf = (cond: IrExpr): IrStmt => ({ kind: "if", cond, then: [{ kind: "return", value: dflt, loc }], else_: null, loc });
    if (text) return [absentIf(textless(value))];
    if (!L.globalsList.some((g) => g.id === UNCONVERTED)) L.globalsList.push({ id: UNCONVERTED, name: UNCONVERTED.slice(3), type: BOOL, mutable: true });
    const local = fn.local("number", F64);
    return [
      ...(functionMayConvert(L) ? [absentIf({ kind: "dynTest", test: "function", value, type: BOOL, loc })] : []),
      setUnconverted(false, loc),
      { kind: "varDecl", localId: local.id, init: toNumber(value, false), loc },
      absentIf({ kind: "varRef", localId: UNCONVERTED, type: BOOL, loc }),
      { kind: "return", value: fn.ref(local), loc },
    ];
  };
  const toNumber = (value: IrExpr, own: boolean): IrExpr => ({ kind: "libCall", fn: "dyn.argNumber", args: [value, { kind: "boolLit", value: own, type: BOOL, loc }], type: F64, loc });
  const callee = defineHelper(L, `void.argument:${to.kind}`, loc, { params: [DYN, to], ret: to }, (fn, value, dflt) => [
    { kind: "if", cond: { kind: "dynTest", test: "undefined", value: value!, type: BOOL, loc }, then: [{ kind: "return", value: dflt!, loc }], else_: null, loc },
    ...asBefore(fn, value!, dflt!),
    {
      kind: "return",
      value: text
        ? ensureString(L, value!, node)
        : toNumber(value!, functionMayConvert(L)),
      loc,
    },
  ]);
  return { value: readVoid(L, e), convert: (held) => ({ kind: "call", callee, args: [held, absent], type: to, loc }) };
}

/** Whether the text of `node` goes straight to the console: develop printed
 * "undefined" there, so its answer was wrong for any other text. */
function textPrinted(node: ts.Node): boolean {
  let n = node;
  for (let p = n.parent; p !== undefined; n = p, p = n.parent) {
    if (ts.isCallExpression(p) && p.arguments.some((a) => a === n)) {
      const f = p.expression;
      if (ts.isPropertyAccessExpression(f) && ts.isIdentifier(f.expression) && f.expression.text === "console") return true;
      if (!(ts.isIdentifier(f) && f.text === "String")) return false;
    } else if (!(ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) && !ts.isTemplateSpan(p) && !ts.isTemplateExpression(p) && !ts.isParenthesizedExpression(p)) return false;
  }
  return false;
}

/** The text `text` makes of the voidResult `e`, lowered from `node`. A
 * function's or a formless value's text is one this build does not have, and
 * stops by name; but a program that builds with void mode off may never look
 * at it, so there it is the "undefined" it was (`readsAsBefore`), unless it is
 * printed as it is. */
export function voidText(L: Lowerer, e: IrExpr, node: ts.Node, text: (value: IrExpr) => IrExpr): IrExpr {
  const value = readVoid(L, e);
  if (textPrinted(node)) return text(value);
  const { loc } = e;
  const local = L.declareHiddenLocal("%voidtext", DYN);
  const held: IrExpr = { kind: "varRef", localId: local.id, type: DYN, loc };
  return {
    kind: "seqExpr",
    stmts: [{ kind: "varDecl", localId: local.id, init: value, loc }],
    result: textOrBefore(L, held, { kind: "strLit", value: "undefined", type: STRING, loc }, text(held)),
    type: STRING,
    loc,
  };
}

/** `text`, made of a void call's value `held` (a local's read), or in a program
 * that builds with void mode off `before`, where this build has no text for it. */
export function textOrBefore(L: Lowerer, held: IrExpr, before: IrExpr, text: IrExpr): IrExpr {
  L.voidReads.stops = true;
  if (!L.readsAsBefore) return text;
  return { kind: "ternary", cond: textless(held), then: before, else_: text, type: STRING, loc: text.loc };
}
const textless = (value: IrExpr): IrExpr => ({ kind: "libCall", fn: "dyn.textless", args: [value], type: BOOL, loc: value.loc });

/** The method `build` makes over `operands` (its receiver first), all of
 * them evaluated in order and then converted in order. Where none is
 * converted, `build` gets them as they were lowered.
 *
 * `length` reads the length of an array receiver, which the method takes
 * before it converts anything: a program whose conversion changes it stops
 * by name, as the method built here reads it when it runs. */
export function withArguments(
  L: Lowerer,
  operands: readonly LibArgument[],
  loc: SrcLoc,
  build: (values: IrExpr[]) => IrExpr,
  length?: (receiver: IrExpr) => IrExpr,
): IrExpr {
  if (operands.every((o) => o.convert === undefined)) return build(operands.map((o) => o.value));
  const stmts: IrStmt[] = [];
  const bind = (e: IrExpr): IrExpr => {
    const t = L.declareHiddenLocal("%libarg", e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  const hold = (e: IrExpr): IrExpr => {
    if (readableLater(L, e)) return e;
    if (!isUnitType(e.type)) return bind(e);
    stmts.push({ kind: "exprStmt", expr: e, loc });
    return { kind: "unitLit", unit: e.type.kind === "nullT" ? "null" : "undefined", type: e.type, loc };
  };
  const held = operands.map((o) => hold(o.value));
  // (Only a conversion of the program's own runs any of its code.)
  const before = length !== undefined && definesConversion(L) ? bind(length(held[0]!)) : null;
  const values = operands.map((o, i) => (o.convert === undefined ? held[i]! : bind(o.convert(held[i]!))));
  if (before !== null) {
    // (A function of its own: a stop is no part of an expression.)
    const callee = defineHelper(L, "void.length:", loc, { params: [F64, F64], ret: VOID }, (_, now, then) => [
      { kind: "if", cond: { kind: "bin", op: "!==", left: now!, right: then!, type: BOOL, loc }, then: [{ kind: "runtimeFence", code: "SC1090", message: LENGTH_CHANGED, loc }], else_: null, loc },
      { kind: "return", value: null, loc },
    ]);
    stmts.push({ kind: "exprStmt", expr: { kind: "call", callee, args: [length!(held[0]!), before], type: VOID, loc }, loc });
  }
  const result = build(values);
  return { kind: "seqExpr", stmts, result, type: result.type, loc };
}

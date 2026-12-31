/* Math.max, Math.min and Math.hypot with a spread among their arguments:
 * one call over the number[] of the argument values (math.maxArr,
 * math.minArr, math.hypotArr). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { F64, IrExpr, IrStmt, SrcLoc, arrayOf } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { v8ListSpreadMessage, v8Source } from "../calls/call-printer.js";
import { bindOnce } from "../exprs/operands.js";
import { spreadSourceArray } from "../exprs/spread-source.js";
import { undefFenceGuard, undefIterGuard, undefThrowGuard } from "../exprs/undef-guards.js";
import { toNumberCanon } from "../exprs/undef-values.js";
import { holdLengths, isLengthConstant } from "../tuple-length.js";
import { mathConvert, mathOperand } from "./method-calls.js";
import { afterStmts, testedNow } from "../exprs/carried-tests.js";

export type MathSpreadName = "max" | "min" | "hypot";

const FOLDS = { max: "math.maxArr", min: "math.minArr", hypot: "math.hypotArr" } as const;

/** `Math.<name>(...)` with at least one spread. The arguments evaluate left
 * to right and each spread is read out at its own place, into one fresh
 * number[]; a call whose one argument is a spread folds its source itself. */
export function lowerMathSpread(L: Lowerer, call: ts.CallExpression, name: MathSpreadName, loc: SrcLoc): IrExpr {
  const args = call.arguments;
  // V8 passes a spread that is the last argument, and the only one, to the
  // call as it is. Any other list it first builds as an array.
  const atCall = args.findIndex(ts.isSpreadElement) === args.length - 1;
  const raw = args.map((a) =>
    ts.isSpreadElement(a) ? spreadNumbers(L, a, name, atCall) : mathOperand(L, L.lowerExpr(a), a));
  const fold = (values: IrExpr): IrExpr => ({ kind: "libCall", fn: FOLDS[name], args: [values], type: F64, loc });
  // Unit U (SEMANTICS.md S119): an undefined element is NaN to the fold.
  if (args.length === 1) return toNumberCanon(L, fold(raw[0]!));

  const dynamic = raw.some((e) => e.type.kind === "dyn" || e.type.kind === "jsval");
  const stmts: IrStmt[] = [];
  const read = dynamic ? evaluateFirst(L, raw, stmts) : raw;
  const elems = read.map((e, i) => (ts.isSpreadElement(args[i]!) ? e : mathConvert(L, e)));
  const spreads = args.flatMap((a, i) => (ts.isSpreadElement(a) ? [i] : []));
  let result = toNumberCanon(L, fold({ kind: "arrayLit", elems, spreads, type: arrayOf(F64), loc }));
  // hypot of one value is its absolute value, a NaN's payload included; the
  // array V8 builds holds only the ordinary NaN.
  if (name === "hypot" && !atCall && !dynamic) {
    result = bindOnce(L, result, loc, (r) => ({
      kind: "ternary",
      cond: { kind: "libCall", fn: "num.isNaN", args: [r], type: { kind: "bool" }, loc },
      then: { kind: "numLit", value: NaN, type: F64, loc },
      else_: r,
      type: F64,
      loc,
    }));
  }
  return afterStmts(stmts, result, loc);
}

/** A dynamic argument's conversion can run user code (a valueOf), which
 * Node does only once every argument is evaluated and every spread read
 * out: each value into a hidden local, in order (`stmts`), a spread as a
 * copy. Answers the reads. */
function evaluateFirst(L: Lowerer, raw: IrExpr[], stmts: IrStmt[]): IrExpr[] {
  return raw.map((e): IrExpr => {
    if (e.kind === "numLit" || e.kind === "strLit" || e.kind === "boolLit") return testedNow(e, stmts);
    if (isLengthConstant(e)) return holdLengths(L, e, stmts, e.loc);
    const init: IrExpr = e.type.kind === "array" ? { kind: "arrayLit", elems: [e], spreads: [0], type: e.type, loc: e.loc } : e;
    const t = L.declareHiddenLocal("%mathArg", e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init, loc: e.loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc: e.loc };
  });
}

/** The number[] a spread argument gives: an array itself, or a tuple, a Set
 * or a typed array drained into one. A source that is missing at run time
 * throws V8's TypeError, whose text depends on `atCall`. */
function spreadNumbers(L: Lowerer, spread: ts.SpreadElement, name: MathSpreadName, atCall: boolean): IrExpr {
  const loc = locOf(spread);
  let node: ts.Expression = spread.expression;
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  if (ts.isArrayLiteralExpression(node) && node.elements.length === 0) {
    return { kind: "arrayLit", elems: [], type: arrayOf(F64), loc };
  }
  const src = L.lowerExpr(spread.expression);
  const spelled = v8Source(spread.expression);
  const message = !atCall ? v8ListSpreadMessage(spread.expression) : spelled === null ? null : `${spelled} is not iterable (cannot read property undefined)`;
  const guarded = (): IrExpr => {
    if (src.type.kind === "array" || src.type.kind === "bytes") return undefIterGuard(L, src, message, loc);
    if (message !== null) return undefThrowGuard(L, src, message, loc);
    return undefFenceGuard(L, src, "iterating a value holding undefined (Node throws a catchable TypeError: <the source> is not iterable — SEMANTICS.md S119 (a)) [SC1090 at an iteration]", loc);
  };
  const values =
    src.type.kind === "array" || src.type.kind === "set" || src.type.kind === "bytes" || src.type.kind === "record"
      ? spreadSourceArray(L, guarded(), F64, loc)
      : src;
  if (values.type.kind !== "array" || values.type.elem.kind !== "f64") {
    L.unsupported(
      "SC1090",
      spread,
      `spreading '${L.fmt(src.type)}' into Math.${name} (only a number[], a tuple of numbers, a Set of numbers or a typed array spreads)`,
    );
  }
  return values;
}

/* The source argument of `TypedArray.prototype.set(source, offset?)`.
 *
 * A same-kind typed array copies in as it is (bytesIntrinsic "setFrom").
 * A `number[]` (readonly or not) goes to "setFromArray", and so does an
 * array literal written at the call. A tuple whose positions are all
 * numbers (`[number, number, number]`, `readonly [1, number]`, a
 * tuple-returning call) is a fixed-shape record here, so it is
 * rebuilt as a fresh number[] of its positions in order (tupleAsArray). The
 * copy cannot be observed: `set` only reads its source, once, and keeps no
 * reference to it, so no write or identity test can reach the copy. */
import * as ts from "../ts7/adapter.js";
import type { IrExpr } from "../../ir/nodes.js";
import { arrayOf, F64 } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { tupleAsArray } from "./containers/tuple-receivers.js";
import type { Lowerer } from "./lowerer.js";

/** The lowered `set` source: a number tuple becomes a number[]; anything
 * else is the value as lowered (the caller checks its type). */
export function typedSetSource(L: Lowerer, node: ts.Expression): IrExpr {
  // An array literal written at the call is a number[] of its elements,
  // each lowered as a number (a non-number element refuses by name), the
  // way `new Float32Array([...])` lowers its literal. This also types
  // JavaScript's `[]`, which the checker leaves as `any[]`. A hole reads
  // as undefined in Node, whose ToNumber is NaN.
  if (ts.isArrayLiteralExpression(node) && !node.elements.some(ts.isSpreadElement)) {
    const elems = node.elements.map((el): IrExpr =>
      ts.isOmittedExpression(el) ? { kind: "numLit", value: NaN, type: F64, loc: locOf(el) } : L.lowerExprExpecting(el, F64),
    );
    return { kind: "arrayLit", elems, type: arrayOf(F64), loc: locOf(node) };
  }
  const src = L.lowerExpr(node);
  if (src.type.kind !== "record") return src;
  const shape = L.shapes.get(src.type.shapeId);
  if (shape?.tuple !== true || !shape.fields.every((f) => f.type.kind === "f64")) return src;
  return tupleAsArray(L, src, locOf(node), F64);
}

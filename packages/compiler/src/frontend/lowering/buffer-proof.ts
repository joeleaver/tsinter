/* What the source text proves about Buffers.
 *
 * Every byte array carries its class at run time, so dynamic code knows a
 * Buffer however it was made (backend/wasm/codeb/bytes-marks.ts, GH #901).
 * One question is still answered by an older, narrower knowledge: `k in v`
 * with a name only a Buffer has (dynb/buffer-names.ts). Read as a value,
 * those members are missing (GH #893, #985), so where `in` said true a
 * program with a fallback would leave the fallback for an error. `in`
 * therefore answers true only for a Buffer an expression proves to be one
 * (SEMANTICS.md S037), by two notes:
 *   - `bytes.proven`, on the value where it is made: a call of the global
 *     Buffer's factories, or a `subarray` / `slice` of a provable Buffer
 *     (Lowerer.provablyBuffer's call cases);
 *   - `provenBuffer`, on the crossing into a dynamic value of any
 *     expression that is provably a Buffer.
 * When those members exist, both go, and `in` asks the class. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import type { IrExpr } from "../../ir/nodes.js";

/** A call `node` (lowered to `e`) that provably makes a Buffer, noted as
 * one. Unchanged off the one-world lanes and for any other type. */
export function proveBufferCall(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (L.sharedDynamic !== true || e.type.kind !== "bytes" || e.type.elem !== "u8") return e;
  if (!ts.isCallExpression(node) || !L.provablyBuffer(node, 0)) return e;
  return { kind: "libCall", fn: "bytes.proven", args: [e], type: e.type, loc: e.loc };
}

/** `e`, a crossing of `node`'s value into a dynamic position, noted where
 * `node` provably makes a Buffer. A static `Buffer` type is no proof (an
 * `any` or a cast can carry a Uint8Array there). Every crossing that has
 * the source expression at hand goes through here: the generic one
 * (lowerExprExpecting) and a dynamic array literal's elements. */
export function proveBufferCrossing(L: Lowerer, node: ts.Node, e: IrExpr): IrExpr {
  if ((e.kind === "dynFrom" || e.kind === "jsMarshal") && e.value.type.kind === "bytes" && e.value.type.elem === "u8" && ts.isExpression(node) && L.provablyBuffer(node, 0)) {
    return { ...e, provenBuffer: true };
  }
  return e;
}

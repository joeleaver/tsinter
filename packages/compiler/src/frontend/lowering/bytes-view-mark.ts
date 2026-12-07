/* Buffer and DataView marks carried by the value itself (census item 10,
 * PR 2; SEMANTICS.md S037's and S014's item-10 PR 2 clauses).
 *
 * A Buffer, a DataView and a Uint8Array are one IR type, bytes<u8>, so
 * nothing in a static type can tell a dynamic reader which one a value
 * is. A mark applied where the value crosses into dynamic code covers
 * only a direct crossing: inside a record, an Array or a union the
 * crossing walker converts by IR type and the mark is lost. So on the
 * one-world WasmGC lanes the mark goes on the value where it is made,
 * with the `bytes.mark` libCall: the backend builds a marked `$bytes`
 * subtype (same storage, offset and length, plus the kind), and every
 * boxing into a dynamic value reads it (backend/wasm/bytes-mark.ts).
 *
 *   - a DataView is marked by `new DataView(...)`, the only place one is
 *     made;
 *   - a Buffer is marked where an expression proves it is one: a call of
 *     the global Buffer's factories, or a `subarray` / `slice` of a
 *     provable Buffer (Lowerer.provablyBuffer's call cases; a `const`
 *     read holds the already-marked value). */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { STRING, type IrExpr } from "../../ir/nodes.js";

export type BytesViewKind = "Buffer" | "DataView";

/** `e` (a bytes<u8> value just made) marked as a `kind`. Unchanged off
 * the one-world lanes and for any other type. */
export function markBytesView(L: Lowerer, e: IrExpr, kind: BytesViewKind): IrExpr {
  if (L.sharedDynamic !== true || e.type.kind !== "bytes" || e.type.elem !== "u8") return e;
  return { kind: "libCall", fn: "bytes.mark", args: [e, { kind: "strLit", value: kind, type: STRING, loc: e.loc }], type: e.type, loc: e.loc };
}

/** A call `node` (lowered to `e`) that makes a Buffer, marked as one. */
export function markBufferCall(L: Lowerer, node: ts.Expression, e: IrExpr): IrExpr {
  if (L.sharedDynamic !== true || e.type.kind !== "bytes" || e.type.elem !== "u8") return e;
  if (!ts.isCallExpression(node) || !L.provablyBuffer(node, 0)) return e;
  return markBytesView(L, e, "Buffer");
}

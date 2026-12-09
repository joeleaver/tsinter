/* SEMANTICS.md S156: integrity levels of typed Maps, Sets and byte arrays
 * (typed-freeze PR 4). lower-integrity.ts dispatches here for an operand
 * (or a union arm) of these kinds.
 *
 * Node v24 (V8), measured (typed-freeze-design.md §3):
 *   - A Map or Set has no own property, so freeze, seal and
 *     preventExtensions all leave it non-extensible, sealed and frozen.
 *     `set`, `add`, `delete` and `clear` still work (they touch internal
 *     slots, not properties), so nothing here guards a write. Typed code
 *     cannot give one an expando, and a typed Map or Set never crosses
 *     into dynamic code, so its level is read only by these queries.
 *   - A typed array (Uint8Array, Float64Array, a Buffer …): its elements
 *     are non-configurable properties, so after preventExtensions it is
 *     sealed (V8 answers isSealed true, kept) but frozen only without
 *     elements. Freeze or seal of one WITH elements throws "Cannot freeze
 *     array buffer views with elements" / "Cannot seal array buffer views
 *     with elements" (strict and sloppy alike: an operation's error, not a
 *     refused write) AFTER making it non-extensible; a seal of one already
 *     non-extensible (so already sealed) succeeds. An out-of-range element
 *     write is ignored whatever the level, as before.
 *   - A DataView has no elements: freeze and seal succeed, and it answers
 *     frozen once non-extensible.
 *
 * So one bit, "not extensible", answers everything. A byte array keeps it
 * in `$bytes`'s level field, which dynamic code shares (GH #382,
 * backend/wasm/dyn-typed-integrity.ts, the same 0/1 field); a Map or Set
 * in its struct's level slot (assembler/integrity/typed-containers.ts).
 *
 * A DataView and a Uint8Array are one IR type (bytes<u8>), so "has
 * elements" is decided from the operand's static type: a DataView never
 * has any, a typed array or Buffer has them when its length is not 0, and
 * a type that may be either (ArrayBufferView, a union of both) stops by
 * name. */
import * as ts from "../ts7/adapter.js";
import { BOOL, F64, typeKey, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../ir/nodes.js";
import { leveled, levelOf, lift } from "./integrity-helpers.js";
import { str } from "./integrity-messages.js";
import type { Lowerer } from "./lowerer.js";

/** Does a byte-array operand have elements: never (a DataView), or when its
 * length is not 0 (a typed array or Buffer)? */
export type BytesElems = "none" | "byLength";

/** The kinds this file answers. */
export const isContainer = (t: IrType): boolean => t.kind === "map" || t.kind === "set" || t.kind === "bytes";

/** The typed-array interfaces a bytes value's static type may name (the
 * kinds frontend/types.ts maps to bytes, Buffer included). */
const TYPED_ARRAYS = new Set(["Uint8Array", "Uint32Array", "Int32Array", "Float32Array", "Float64Array", "Buffer", "NonSharedBuffer"]);

const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const cmp = (op: "===" | ">=" | ">", left: IrExpr, n: number, loc: SrcLoc): IrExpr => ({ kind: "bin", op, left, right: num(n, loc), type: BOOL, loc });
const not = (e: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "unary", op: "!", operand: e, type: BOOL, loc });
const and = (left: IrExpr, right: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left, right, type: BOOL, loc });
const length = (r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "bytesIntrinsic", method: "length", receiver: r, args: [], type: F64, loc });

/** Whether the byte-array arms of `node`'s static type have elements, or
 * the stop's reason when that type may hold a DataView and a typed array
 * alike. */
export function bytesElemsOf(L: Lowerer, node: ts.Expression): BytesElems | string {
  const t = L.typeOf(node);
  const parts = t.isUnionType() ? t.getTypes() : [t];
  let dataView = false;
  let typed = false;
  for (const p of parts) {
    if ((p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) !== 0) continue;
    const sym = p.getSymbol();
    const name = sym !== undefined && L.isStdlibSymbol(sym) ? sym.name : null;
    if (name === "DataView") dataView = true;
    else if (name !== null && TYPED_ARRAYS.has(name)) typed = true;
    else {
      // Any other type holding a view (a type parameter, ArrayBufferView,
      // whose IR type is a union of the view kinds): only a u8 view can be
      // a DataView.
      const m = L.mapTypeOf(p);
      const arms = m === null ? [] : m.kind === "union" ? (L.unions.get(m.unionId)?.arms ?? []) : [m];
      const views = arms.filter((a): a is IrType & { kind: "bytes" } => a.kind === "bytes");
      if (views.some((a) => a.elem === "u8")) return `a '${L.checker.typeToString(p)}' value (it may be a DataView or a typed array)`;
      if (views.length > 0) typed = true;
    }
  }
  if (dataView && typed) return `a '${L.checker.typeToString(t)}' value (it may be a DataView or a typed array)`;
  return dataView ? "none" : "byLength";
}

/** Node's TypeError for a freeze or seal of a view with elements. */
function throwHasElements(member: "freeze" | "seal", loc: SrcLoc): IrStmt {
  const message = str(`Cannot ${member} array buffer views with elements`, loc);
  return { kind: "throw", value: { kind: "libCall", fn: "error.new", args: [message], type: { kind: "object", className: "%TypeError" }, loc }, loc };
}

/** Mutator `level` (0 preventExtensions, 1 seal, 2 freeze) over `r` (read
 * freely) of a Map, Set or byte array: the statements that raise its
 * level. A byte array's freeze or seal that may throw is a call of a
 * lifted helper (an expression's statements cannot throw). */
export function containerRaise(L: Lowerer, r: IrExpr, level: 0 | 1 | 2, elems: BytesElems, loc: SrcLoc): IrStmt[] {
  const raise = (v: IrExpr, lv: 0 | 1 | 2): IrStmt => ({ kind: "exprStmt", expr: { kind: "typedIntegrity", value: v, level: lv, type: v.type, loc }, loc });
  if (r.type.kind !== "bytes") return [raise(r, level)];
  if (level === 0 || elems === "none") return [raise(r, 0)];
  const t = r.type;
  const helper = lift(L, `ti.bytes:${typeKey(t)}:${level}`, [{ id: "o.0", type: t }], [{ id: "ne.0", type: BOOL }], BOOL, loc, () => {
    const o: IrExpr = { kind: "varRef", localId: "o.0", type: t, loc };
    const hasElems = cmp(">", length(o, loc), 0, loc);
    const done: IrStmt = { kind: "return", value: { kind: "boolLit", value: true, type: BOOL, loc }, loc };
    if (level === 2) return [raise(o, 0), { kind: "if", cond: hasElems, then: [throwHasElements("freeze", loc)], else_: null, loc }, done];
    // A seal of one already non-extensible (so already sealed) is done.
    const ne: IrExpr = { kind: "varRef", localId: "ne.0", type: BOOL, loc };
    return [
      { kind: "varDecl", localId: "ne.0", init: leveled(o, loc), loc },
      raise(o, 0),
      { kind: "if", cond: and(not(ne, loc), hasElems, loc), then: [throwHasElements("seal", loc)], else_: null, loc },
      done,
    ];
  });
  return [{ kind: "exprStmt", expr: { kind: "call", callee: helper, args: [r], type: BOOL, loc }, loc }];
}

/** Query `member` over `r` (read freely) of a Map, Set or byte array. */
export function containerQuery(member: string, r: IrExpr, elems: BytesElems, loc: SrcLoc): IrExpr {
  if (member === "isExtensible") return cmp("===", levelOf(r, loc), 0, loc);
  const closed = leveled(r, loc);
  if (r.type.kind !== "bytes" || member === "isSealed" || elems === "none") return closed;
  return and(closed, cmp("===", length(r, loc), 0, loc), loc);
}

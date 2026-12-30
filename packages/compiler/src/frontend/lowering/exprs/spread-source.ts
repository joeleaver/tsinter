/* The spread sources that are no array but have a fixed way of becoming
 * one: a Set, a Map, a typed array, a tuple. */
import type { Lowerer } from "../lowerer.js";
import { F64, IrExpr, IrType, SrcLoc, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { mapPairs } from "../containers/map.js";
import { bindOnce } from "./operands.js";
import { presentIterableObject } from "./present.js";

/** The spread source `src` as a fresh array of its elements, or `src`
 * itself where it is none of these:
 *  - a Set of `elem` drains in insertion order;
 *  - a Map whose `[key, value]` pair is exactly `elem` drains the same way;
 *  - a typed array gives its element values (not its bytes) as numbers;
 *  - a fixed tuple whose elements share one type gives its field reads in
 *    index order, the source read once, and tested where it may be missing
 *    (`message`: what V8 says of it then, or null; not given: the caller has
 *    tested it). */
export function spreadSourceArray(L: Lowerer, src: IrExpr, elem: IrType, loc: SrcLoc, message?: string | null): IrExpr {
  if (src.type.kind === "set" && typeEquals(src.type.elem, elem)) {
    return { kind: "setIntrinsic", method: "toArray", receiver: src, args: [], type: arrayOf(src.type.elem), loc };
  }
  if (src.type.kind === "map") {
    return mapPairs(L, src as IrExpr & { type: IrType & { kind: "map" } }, elem, loc) ?? src;
  }
  if (src.type.kind === "bytes") {
    return { kind: "bytesIntrinsic", method: "toArray", receiver: src, args: [], type: arrayOf(F64), loc };
  }
  if (src.type.kind === "record") {
    const { shapeId } = src.type;
    const shape = L.shapes.get(shapeId);
    const fields = shape?.tuple === true ? [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name)) : [];
    if (fields.length > 0 && fields.every((f) => typeEquals(f.type, fields[0]!.type))) {
      const type = arrayOf(fields[0]!.type);
      return bindOnce(L, src, loc, (r) => {
        const values: IrExpr = {
          kind: "arrayLit",
          elems: fields.map((f): IrExpr => ({ kind: "recordGet", obj: r, shapeId, field: f.name, type: f.type, loc })),
          type,
          loc,
        };
        const tested = message === undefined ? r : presentIterableObject(L, r, message);
        if (tested.kind !== "present") return values;
        return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: { ...tested, only: "test" }, loc }], result: values, type, loc };
      });
    }
  }
  return src;
}

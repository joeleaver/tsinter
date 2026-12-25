/* Assembler part: an opening tuple (record/tuple-open.ts) that goes through
 * dynamic code. A typed value is held there as a view of itself, marked with
 * its static type (SEMANTICS.md S115), and `jsUnview` gives a typed slot the
 * value back when the mark is the slot's type. A tuple and its array type
 * are one object, so the mark of either fits:
 *
 *   - a slot of the array type takes a view of the tuple, and opens it:
 *     code compiled for the array only ever holds opened values;
 *   - a slot of a tuple type that also holds plain arrays (`opens:
 *     "either"`) takes a view of the array as it is, whatever its length
 *     (a reader that counts on the arity checks it, S164).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, typeKey } from "../../../../ir/nodes.js";
import { I32 } from "../../module.js";
import { EQ_HEAP } from "../../dynb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import { openedArrayType } from "./tuple-open.js";

const tupleKey = (shape: IrRecordShape): string => typeKey({ kind: "record", shapeId: shape.id });

export const tupleViewsPart = {
  /** The tuple shapes that open as the array type `t`. */
  tuplesOver(t: IrType): IrRecordShape[] {
    if (!this.tuplesOpen || t.kind !== "array") return [];
    const key = typeKey(t);
    return [...this.recordShapes.values()].filter((s) => s.opens !== undefined && typeKey(openedArrayType(s)!) === key);
  },

  /** The type keys whose views fit a slot of type `t` beside its own. */
  tupleViewKeys(t: IrType): string[] {
    if (t.kind !== "record") return this.tuplesOver(t).map(tupleKey);
    const shape = this.recordShapes.get(t.shapeId);
    return shape?.opens === "either" ? [typeKey(openedArrayType(shape)!)] : [];
  },

  /** `%w.tup.unview.<array>`: (a fitting view's token, its mark) → the
   * array, a closed tuple opened. Null when no tuple opens as `t`. */
  tupleViewOpenFn(t: IrType): number | null {
    const shapes = this.tuplesOver(t);
    const vec = shapes.length === 0 || t.kind !== "array" ? null : this.vecInfoFor(t, undefined);
    if (vec === null) return null;
    const token = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    return this.tupleOpenFn(`unview:${typeKey(t)}`, [token, I32], [this.vecs.vecRef(vec)], (c) => {
      for (const shape of shapes) {
        const info = this.recordInfo(shape.id, undefined, false);
        if (info === null || !info.tuple || info.open === null) throw new Error(`wasm emitter bug: opening tuple ${shape.id} without its layout`);
        c.localGet(1);
        c.i32Const(this.viewSigId(tupleKey(shape)));
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.refCast(info.struct);
        c.call(this.tupleOpenHelper(info.open));
        c.return_();
        c.end();
      }
      c.localGet(0);
      c.refCast(vec.struct);
    });
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    tuplesOver: (typeof tupleViewsPart)["tuplesOver"];
    tupleViewKeys: (typeof tupleViewsPart)["tupleViewKeys"];
    tupleViewOpenFn: (typeof tupleViewsPart)["tupleViewOpenFn"];
  }
}

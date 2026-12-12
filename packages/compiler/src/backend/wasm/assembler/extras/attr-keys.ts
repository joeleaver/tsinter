/* Assembler part: the property attributes of an index-signature record
 * (frontend/lowering/record-attrs/ builds Object.defineProperty onto such
 * records, and every write and delete that has to honor them).
 *
 * A record shape whose values Object.defineProperty reaches carries an
 * extras slot (live.ts, extras.ts) like an array-extending interface's
 * core does; for an index-signature record it holds the record's
 * ATTRIBUTE TABLE: a dynamic object whose own properties are the overflow
 * keys that have attributes other than Node's assignment defaults
 * (writable, enumerable and configurable), each with those attributes
 * and no meaningful value (the value stays in the overflow map). A key the
 * table does not hold has the defaults. A non-enumerable key is one the
 * table keeps in its hidden table (om/entries.ts ownIdx's negative
 * codes).
 *
 * Here: every walk of the overflow's keys in JS order (recordOvfKeys,
 * and the ordered record walk behind JSON.stringify and the dynamic copy)
 * leaves out the non-enumerable ones, as Node's [[OwnPropertyKeys]]-then-
 * enumerable walks do; `recordOvfKeys` with `all` keeps them (a presence
 * test: `in`, the integrity queries, a write's present-or-absent answer).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrRecordShape } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import { EQ_HEAP } from "../../dynb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Per Assembler: `%w.rec.ovfVisible` per key vector. */
const visibleFns = new WeakMap<object, Map<string, number>>();

export const recordAttrKeysPart = {
  /** The attribute table's slot of an index-signature record shape (its
   * extras slot), or null when the shape carries none. */
  recordAttrSlot(shape: IrRecordShape): number | null {
    if (shape.tuple === true || shape.indexValue === undefined) return null;
    return this.recordExtrasSlot(shape);
  },

  /** `%w.rec.ovfVisible(keys, table) -> keys`: the keys of `keys` the
   * attribute table `table` (null: none) does not hold as non-enumerable,
   * in order, as a fresh vector (`keys` itself when there is no table). */
  ovfVisibleHelper(v: VecInfo): number {
    let fns = visibleFns.get(this);
    if (fns === undefined) visibleFns.set(this, (fns = new Map()));
    const hit = fns.get(v.key);
    if (hit !== undefined) return hit;
    const eq = { kind: "ref" as const, nullable: true, typeIndex: EQ_HEAP };
    const vecRef = this.vecs.vecRef(v);
    const idx = this.mb.declareFunc(this.mb.funcType([vecRef, eq], [vecRef]), `%w.rec.ovfVisible`);
    fns.set(v.key, idx);
    const objT = this.dyn.objT();
    const c = new Code();
    const K = 0;
    const T = 1;
    const N = 2;
    const I = 3;
    const O = 4;
    const OBJ = 5;
    c.localGet(T);
    c.refIsNull();
    c.ifVoid();
    c.localGet(K);
    c.return_();
    c.end();
    // The table is a dynamic object value (arrExtras stores the jsval).
    this.dyn.objPayload(c, (x) => {
      x.localGet(T);
      x.refCast(this.dyn.dynT());
    });
    c.localSet(OBJ);
    c.localGet(K);
    c.structGet(v.struct, 0);
    c.localSet(N);
    c.f64Const(0);
    c.call(this.vecs.newLen(v));
    c.localSet(O);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeS();
    c.brIf(1);
    // ownIdx <= -2: the key is in the table's hidden (non-enumerable) part.
    c.localGet(OBJ);
    c.localGet(K);
    c.structGet(v.struct, 1);
    c.localGet(I);
    this.vecs.emitElemRead(c, v);
    this.emitFlat(c);
    c.call(this.dyn.om.ownIdx());
    c.i32Const(-2);
    c.i32GtS();
    c.ifVoid();
    c.localGet(O);
    c.localGet(K);
    c.structGet(v.struct, 1);
    c.localGet(I);
    this.vecs.emitElemRead(c, v);
    c.call(this.vecs.pushOne(v));
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(O);
    this.mb.setBody(idx, [I32, I32, vecRef, { kind: "ref", nullable: false, typeIndex: objT }], c.bytes());
    return idx;
  },

  /** With an overflow key vector of `v` on the stack, keeps its visible
   * keys when `shape` carries an attribute table: `pushRecord` pushes the
   * record whose table it is (a struct of `struct`). */
  emitVisibleOvfKeys(c: Code, v: VecInfo, shape: IrRecordShape, struct: number, pushRecord: () => void): void {
    const slot = this.recordAttrSlot(shape);
    if (slot === null) return;
    pushRecord();
    c.structGet(struct, slot);
    c.call(this.ovfVisibleHelper(v));
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    recordAttrSlot: (typeof recordAttrKeysPart)["recordAttrSlot"];
    ovfVisibleHelper: (typeof recordAttrKeysPart)["ovfVisibleHelper"];
    emitVisibleOvfKeys: (typeof recordAttrKeysPart)["emitVisibleOvfKeys"];
  }
}

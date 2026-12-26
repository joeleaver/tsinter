/* Assembler part: a record's own keys in JS order: the overflow key
 * list's index / named parts (GH #227) and the ordered field walk
 * (GH #132).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, recordOrderFields, type SrcLoc } from "../../../../ir/nodes.js";
import type { VecInfo } from "../../arrays.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { PlainRecordInfo, RecordThere, WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const recordKeyWalkPart = {
  /** GH #227: `%w.rec.ovfPart:<part>(keys) -> keys` — of an overflow key
   * list in JS own-key order, the canonical array-index prefix ("index") or
   * the rest ("named"), as a fresh vector. */
  ovfKeysPartHelper(v: VecInfo, part: "index" | "named"): number {
    const key = `ovfPart:${part}:${v.key}`;
    const hit = this.ovfPartFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([this.vecs.vecRef(v)], [this.vecs.vecRef(v)]), `%w.rec.ovfPart:${part}`);
    this.ovfPartFns.set(key, idx);
    const c = new Code();
    const K = 0;
    const N = 1;
    const P = 2; // the index prefix length
    const I = 3;
    const O = 4;
    c.localGet(K);
    c.structGet(v.struct, 0);
    c.localSet(N);
    c.i32Const(0);
    c.localSet(P);
    c.block();
    c.loop();
    c.localGet(P);
    c.localGet(N);
    c.i32GeS();
    c.brIf(1);
    c.localGet(K);
    c.structGet(v.struct, 1);
    c.localGet(P);
    this.vecs.emitElemRead(c, v);
    this.emitFlat(c);
    c.call(this.dyn.idxKey());
    c.f64Const(0);
    c.f64Lt();
    c.brIf(1);
    c.localGet(P);
    c.i32Const(1);
    c.i32Add();
    c.localSet(P);
    c.br(0);
    c.end();
    c.end();
    c.f64Const(0);
    c.call(this.vecs.newLen(v));
    c.localSet(O);
    // [lo, hi): the index prefix, or the rest
    if (part === "index") {
      c.i32Const(0);
      c.localSet(I);
    } else {
      c.localGet(P);
      c.localSet(I);
    }
    c.block();
    c.loop();
    c.localGet(I);
    if (part === "index") c.localGet(P);
    else c.localGet(N);
    c.i32GeS();
    c.brIf(1);
    c.localGet(O);
    c.localGet(K);
    c.structGet(v.struct, 1);
    c.localGet(I);
    this.vecs.emitElemRead(c, v);
    c.call(this.vecs.pushOne(v));
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(O);
    this.mb.setBody(idx, [I32, I32, I32, this.vecs.vecRef(v)], c.bytes());
    return idx;
  },

  /** GH #132: a record key walk in a helper whose local 0 is the record:
   * `fast()` emits the declared-order walk; a record carrying an own-key
   * order (IR recordOrder — presence flags, then field numbers) instead
   * runs `one(f)` per stored field number, in order, through a br_table
   * on the number (recordOrderFields numbering). */
  emitOrderedRecordWalk(
    c: Code,
    w: WalkerCtx,
    info: PlainRecordInfo,
    shape: IrRecordShape,
    loc: SrcLoc | undefined,
    /** Why the record in local 0 is there. */
    there: RecordThere,
    fast: () => boolean,
    one: (f: IrRecordShape["fields"][number]) => boolean,
    /** GH #227: a hybrid's added keys — `one()` emits the key held in
     * local `okey` (a flat string). The walk then lists every own key: the
     * fast path (no order: it holds no index added key) its declared
     * fields, then every added key; an ordered record its index added keys,
     * then its declared fields and named added keys as created. */
    ovf?: { okey: number; one: () => boolean },
    /** The bodies can run user code that changes this record: the added
     * keys and the order are then copied before the first body runs, so the
     * walk visits the keys the record began with (a `delete` or a write
     * edits the order vector in place). */
    runsUser = false,
  ): boolean {
    let keys = -1;
    let kn = -1;
    let cur = -1;
    let keysVec: VecInfo | null = null;
    const merged = ovf !== undefined && info.overflow !== null;
    if (merged) {
      keysVec = this.vecInfoFor({ kind: "array", elem: { kind: "string" } }, loc);
      if (keysVec === null) return false;
      keys = this.wlocal(w, this.vecs.vecRef(keysVec));
      kn = this.wlocal(w, I32);
      cur = this.wlocal(w, I32);
    }
    /** keys := the overflow's keys in JS own-key order (one snapshot). */
    const snapshot = (): void => {
      c.localGet(0);
      c.structGet(info.struct, info.fieldIndex.size);
      c.call(this.maps.keysJsOrder(info.overflow!, keysVec!.struct, keysVec!.bufType));
      // Only the enumerable keys of an attribute-carrying record
      // (assembler/extras/attr-keys.ts).
      this.emitVisibleOvfKeys(c, keysVec!, shape, info.struct, () => c.localGet(0));
      c.localTee(keys);
      c.structGet(keysVec!.struct, 0);
      c.localSet(kn);
      c.i32Const(0);
      c.localSet(cur);
    };
    const emitKeyAtCur = (): boolean => {
      c.localGet(keys);
      c.structGet(keysVec!.struct, 1);
      c.localGet(cur);
      this.vecs.emitElemRead(c, keysVec!);
      this.emitFlat(c);
      c.localSet(ovf!.okey);
      if (!ovf!.one()) return false;
      c.localGet(cur);
      c.i32Const(1);
      c.i32Add();
      c.localSet(cur);
      return true;
    };
    /** while (cur < bound) emit — bound: a local. */
    const keyLoop = (bound: number): boolean => {
      c.block();
      c.loop();
      c.localGet(cur);
      c.localGet(bound);
      c.i32GeS();
      c.brIf(1);
      if (!emitKeyAtCur()) return false;
      c.br(0);
      c.end();
      c.end();
      return true;
    };
    /** The fast path: the fields, then every added key. */
    const fastAll = (): boolean => {
      if (merged && runsUser) snapshot();
      if (!fast()) return false;
      if (!merged) return true;
      if (!runsUser) snapshot();
      return keyLoop(kn);
    };
    if (info.order === null) return fastAll();
    const vec = this.vecInfoFor({ kind: "array", elem: { kind: "f64" } }, loc);
    if (vec === null) return false;
    const fields = recordOrderFields(shape);
    const nf = fields.length;
    const ord = this.wlocal(w, this.vecs.vecRef(vec));
    const k = this.wlocal(w, I32);
    const n = this.wlocal(w, I32);
    c.localGet(0);
    c.structGet(info.struct, info.order.of(there));
    c.localTee(ord);
    c.refIsNull();
    c.ifVoid();
    if (!fastAll()) return false;
    c.else_();
    if (runsUser) {
      c.localGet(ord);
      c.f64Const(0);
      c.localGet(ord);
      c.structGet(vec.struct, 0);
      c.f64ConvertI32U();
      c.call(this.vecs.slice(vec));
      c.localSet(ord);
    }
    if (merged) {
      // the index prefix, in place (keysJsOrder lists the index keys first)
      const p = this.wlocal(w, I32);
      snapshot();
      c.i32Const(0);
      c.localSet(p);
      c.block();
      c.loop();
      c.localGet(p);
      c.localGet(kn);
      c.i32GeS();
      c.brIf(1);
      c.localGet(keys);
      c.structGet(keysVec!.struct, 1);
      c.localGet(p);
      this.vecs.emitElemRead(c, keysVec!);
      this.emitFlat(c);
      c.call(this.dyn.idxKey());
      c.f64Const(0);
      c.f64Lt();
      c.brIf(1);
      c.localGet(p);
      c.i32Const(1);
      c.i32Add();
      c.localSet(p);
      c.br(0);
      c.end();
      c.end();
      if (!keyLoop(p)) return false;
    }
    c.localGet(ord);
    c.structGet(vec.struct, 0);
    c.localSet(n);
    c.i32Const(nf);
    c.localSet(k);
    c.block();
    c.loop();
    c.localGet(k);
    c.localGet(n);
    c.i32GeS();
    c.brIf(1);
    // GH #227: a marker (-1) — the next named added key
    c.localGet(ord);
    c.structGet(vec.struct, 1);
    c.localGet(k);
    this.vecs.emitElemRead(c, vec);
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    if (merged) {
      c.localGet(cur);
      c.localGet(kn);
      c.i32LtS();
      c.ifVoid();
      if (!emitKeyAtCur()) return false;
      c.end();
    }
    c.localGet(k);
    c.i32Const(1);
    c.i32Add();
    c.localSet(k);
    c.br(1); // the loop
    c.end();
    c.block(); // $next
    for (let j = 0; j < nf; j++) c.block();
    c.localGet(ord);
    c.structGet(vec.struct, 1);
    c.localGet(k);
    this.vecs.emitElemRead(c, vec);
    c.i32TruncF64S();
    c.brTable(fields.map((_, j) => j), nf);
    for (let j = 0; j < nf; j++) {
      c.end();
      if (!one(fields[j]!)) return false;
      c.br(nf - 1 - j);
    }
    c.end(); // $next
    c.localGet(k);
    c.i32Const(1);
    c.i32Add();
    c.localSet(k);
    c.br(0);
    c.end();
    c.end();
    // the named added keys not yet listed
    if (merged && !keyLoop(kn)) return false;
    c.end();
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    ovfKeysPartHelper: (typeof recordKeyWalkPart)["ovfKeysPartHelper"];
    emitOrderedRecordWalk: (typeof recordKeyWalkPart)["emitOrderedRecordWalk"];
  }
}

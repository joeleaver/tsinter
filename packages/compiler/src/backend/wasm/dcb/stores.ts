/* DcBuilder part: a channel's bound stores: bindStore and unbindStore.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { I32 } from "../module.js";
import { CH_ACTIVE, CH_SIDS, CH_SFNS } from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcStoresPart = {
  /** %w.dc.storeIndex(ids, id) → index or -1. */
  storeIndex(): number {
    return this.def("storeIndex", [this.i32ArrRef(), I32], [I32], (c, local) => {
      const I = local(I32);
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(0);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGet(this.i32ArrT());
      c.localGet(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(-1);
    });
  },

  /** %w.dc.bindStore(i, store, transform) — markActive, then
   * `this._stores.set(store, transform)` (a re-bind keeps its position). */
  bindStore(): number {
    return this.def("bindStore", [I32, I32, this.dynRef], [], (c, local) => {
      const chanT = this.chanT();
      const bufT = this.dynBufT();
      const idsT = this.i32ArrT();
      const CH = local(this.chanRef());
      const IDS = local(this.i32ArrRef());
      const FNS = local(this.dynBufRef());
      const NIDS = local(this.i32ArrRef());
      const NFNS = local(this.dynBufRef());
      const K = local(I32);
      c.localGet(0);
      c.call(this.chanAt());
      c.localTee(CH);
      c.call(this.markActive());
      c.localGet(CH);
      c.structGet(chanT, CH_SIDS);
      c.localSet(IDS);
      c.localGet(CH);
      c.structGet(chanT, CH_SFNS);
      c.localSet(FNS);
      c.localGet(IDS);
      c.localGet(1);
      c.call(this.storeIndex());
      c.localTee(K);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      // Replace the transform on a copy (a runStores in flight keeps its).
      c.localGet(FNS);
      c.arrayLen();
      c.arrayNewDefault(bufT);
      c.localTee(NFNS);
      c.i32Const(0);
      c.localGet(FNS);
      c.i32Const(0);
      c.localGet(FNS);
      c.arrayLen();
      c.arrayCopy(bufT, bufT);
      c.localGet(NFNS);
      c.localGet(K);
      c.localGet(2);
      c.arraySet(bufT);
      c.localGet(CH);
      c.localGet(NFNS);
      c.structSet(chanT, CH_SFNS);
      c.return_();
      c.end();
      this.appendCopy(c, idsT, IDS, NIDS, (x) => x.localGet(1));
      this.appendCopy(c, bufT, FNS, NFNS, (x) => x.localGet(2));
      c.localGet(CH);
      c.localGet(NIDS);
      c.structSet(chanT, CH_SIDS);
      c.localGet(CH);
      c.localGet(NFNS);
      c.structSet(chanT, CH_SFNS);
    });
  },

  /** %w.dc.unbindStore(i, store) → i32 found-ness. */
  unbindStore(): number {
    return this.def("unbindStore", [I32, I32], [I32], (c, local) => {
      const chanT = this.chanT();
      const CH = local(this.chanRef());
      const IDS = local(this.i32ArrRef());
      const FNS = local(this.dynBufRef());
      const NIDS = local(this.i32ArrRef());
      const NFNS = local(this.dynBufRef());
      const K = local(I32);
      c.localGet(0);
      c.call(this.chanAt());
      c.localTee(CH);
      c.structGet(chanT, CH_ACTIVE);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(CH);
      c.structGet(chanT, CH_SIDS);
      c.localTee(IDS);
      c.localGet(1);
      c.call(this.storeIndex());
      c.localTee(K);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(CH);
      c.structGet(chanT, CH_SFNS);
      c.localSet(FNS);
      this.removeCopy(c, this.i32ArrT(), IDS, K, NIDS);
      this.removeCopy(c, this.dynBufT(), FNS, K, NFNS);
      c.localGet(CH);
      c.localGet(NIDS);
      c.structSet(chanT, CH_SIDS);
      c.localGet(CH);
      c.localGet(NFNS);
      c.structSet(chanT, CH_SFNS);
      c.localGet(CH);
      c.call(this.maybeInactive());
      c.i32Const(1);
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    storeIndex: (typeof dcStoresPart)["storeIndex"];
    bindStore: (typeof dcStoresPart)["bindStore"];
    unbindStore: (typeof dcStoresPart)["unbindStore"];
  }
}

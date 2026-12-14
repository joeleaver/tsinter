/* HostEvBuilder part: stdin's globals (G2) and its 'data' / 'end'
 * listener lists: append, remove at an index and remove an entry.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { FLOW_NULL } from "./layout.js";
import { Fn } from "./fn.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevStdinListsPart = {
  /* ── stdin and readline (G2) ───────────────────────────────────────── */
  ig(): NonNullable<HostEvBuilder["inGField"]> {
    if (this.inGField === null) {
      const i32 = (v: number): number =>
        this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(v);
        });
      const nul = (t: number): number =>
        this.mb.addGlobal(this.ref(t), true, (w) => {
          w.u8(0xd0);
          w.sleb(t);
        });
      const promRef = this.deps.promRef();
      if (promRef.kind !== "ref") throw new Error("emitter bug: the promise type is not a reference");
      this.inGField = {
        flowing: i32(FLOW_NULL),
        ended: i32(0),
        reading: i32(0),
        waiter: nul(promRef.typeIndex),
        dl: nul(this.dArrT),
        dn: i32(0),
        el: nul(this.eArrT),
        en: i32(0),
        rlTab: nul(this.rlTabT),
        rlNext: i32(1),
      };
    }
    return this.inGField;
  },

  /** Append the element `push` leaves on the stack to the array held in
   * global `listG` (count in global `nG`), grown by copy. */
  emitAppendG(c: Code, f: Fn, arrT: number, listG: number, nG: number, push: () => void): void {
    const NL = f.local(this.ref(arrT));
    this.if_(c, () => {
      c.globalGet(listG);
      c.refIsNull();
    }, () => {
      c.i32Const(4);
      c.arrayNewDefault(arrT);
      c.globalSet(listG);
    });
    this.if_(c, () => {
      c.globalGet(nG);
      c.globalGet(listG);
      c.arrayLen();
      c.i32GeU();
    }, () => {
      c.globalGet(nG);
      c.i32Const(1);
      c.i32Shl();
      c.i32Const(4);
      c.i32Add();
      c.arrayNewDefault(arrT);
      c.localSet(NL);
      c.localGet(NL);
      c.i32Const(0);
      c.globalGet(listG);
      c.i32Const(0);
      c.globalGet(nG);
      c.arrayCopy(arrT, arrT);
      c.localGet(NL);
      c.globalSet(listG);
    });
    c.globalGet(listG);
    c.globalGet(nG);
    push();
    c.arraySet(arrT);
    c.globalGet(nG);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(nG);
  },

  /** `%w.hev.<name>(i)` — splice index i out of the global-held array. */
  removeAtG(name: string, arrT: number, elemT: number, listG: number, nG: number): number {
    return this.fn(name, [I32], [], (f) => {
      const c = f.c;
      const I = 0;
      const N = f.local(I32);
      c.globalGet(nG);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(N);
      this.if_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        c.globalGet(listG);
        c.localGet(I);
        c.globalGet(listG);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localGet(N);
        c.localGet(I);
        c.i32Sub();
        c.arrayCopy(arrT, arrT);
      });
      c.globalGet(listG);
      c.localGet(N);
      c.refNull(elemT);
      c.arraySet(arrT);
      c.localGet(N);
      c.globalSet(nG);
    });
  },

  dRemoveAt(): number {
    const g = this.ig();
    return this.removeAtG("stdinDataRemoveAt", this.dArrT, this.dEntT, g.dl, g.dn);
  },

  eRemoveAt(): number {
    const g = this.ig();
    return this.removeAtG("stdinEndRemoveAt", this.eArrT, this.eEntT, g.el, g.en);
  },

  /** Remove entry `ent` (by identity, from the end) from the global-held
   * list; a no-op when it is gone already. */
  emitRemoveEntry(c: Code, f: Fn, arrT: number, listG: number, nG: number, ent: number, removeAt: number): void {
    const J = f.local(I32);
    c.globalGet(nG);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(J);
    c.block();
    c.loop();
    c.localGet(J);
    c.i32Const(0);
    c.i32LtS();
    c.brIf(1);
    c.globalGet(listG);
    c.localGet(J);
    c.arrayGet(arrT);
    c.localGet(ent);
    c.refEq();
    c.ifVoid();
    c.localGet(J);
    c.call(removeAt);
    c.br(2);
    c.end();
    c.localGet(J);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(J);
    c.br(0);
    c.end();
    c.end();
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    ig: (typeof hevStdinListsPart)["ig"];
    emitAppendG: (typeof hevStdinListsPart)["emitAppendG"];
    removeAtG: (typeof hevStdinListsPart)["removeAtG"];
    dRemoveAt: (typeof hevStdinListsPart)["dRemoveAt"];
    eRemoveAt: (typeof hevStdinListsPart)["eRemoveAt"];
    emitRemoveEntry: (typeof hevStdinListsPart)["emitRemoveEntry"];
  }
}

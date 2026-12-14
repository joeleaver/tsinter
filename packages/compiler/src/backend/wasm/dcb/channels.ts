/* DcBuilder part: the channel registry (lookup, channel(name),
 * hasSubscribers, active and name, markActive / maybeMarkInactive),
 * the copy-on-write list edits, subscribe, unsubscribe and publish.
 *
 * Installed on DcBuilder.prototype by installPart (dc.ts). */
import { Code } from "../code.js";
import { DK } from "../dynb/layout.js";
import { I32 } from "../module.js";
import { CH_NAME, CH_ACTIVE, CH_SUBS, CH_SIDS, CH_SFNS } from "./layout.js";
import type { DcBuilder } from "../dc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dcChannelsPart = {
  /* ── the channel registry ─────────────────────────────────────────── */

  chansG(): number {
    return this.nullGlobal("chans", { kind: "ref", nullable: true, typeIndex: this.chanArrT() });
  },

  nChansG(): number {
    return this.i32Global("nchans");
  },

  /** %w.dc.chanAt(i) → the channel record. */
  chanAt(): number {
    return this.def("chanAt", [I32], [this.chanRef()], (c) => {
      c.globalGet(this.chansG());
      c.localGet(0);
      c.arrayGet(this.chanArrT());
    });
  },

  /** %w.dc.lookup(name) → index, or -1 (`channels.get(name)`). */
  lookup(): number {
    return this.def("lookup", [this.strRef], [I32], (c, local) => {
      const I = local(I32);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.nChansG());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.chansG());
      c.localGet(I);
      c.arrayGet(this.chanArrT());
      c.structGet(this.chanT(), CH_NAME);
      c.localGet(0);
      c.call(this.deps.strEq());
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

  /** %w.dc.channel(name) → index — `channel(name)`: the registered one,
   * or a new inactive channel. */
  channelIdx(): number {
    return this.def("channel", [this.strRef], [I32], (c, local) => {
      const arrT = this.chanArrT();
      const I = local(I32);
      const NB = local({ kind: "ref", nullable: true, typeIndex: arrT });
      c.localGet(0);
      c.call(this.lookup());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(I);
      c.return_();
      c.end();
      // Grow by doubling from 8.
      c.globalGet(this.chansG());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(8);
      c.arrayNewDefault(arrT);
      c.globalSet(this.chansG());
      c.end();
      c.globalGet(this.nChansG());
      c.globalGet(this.chansG());
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      c.globalGet(this.chansG());
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(arrT);
      c.localTee(NB);
      c.i32Const(0);
      c.globalGet(this.chansG());
      c.i32Const(0);
      c.globalGet(this.nChansG());
      c.arrayCopy(arrT, arrT);
      c.localGet(NB);
      c.globalSet(this.chansG());
      c.end();
      c.globalGet(this.chansG());
      c.globalGet(this.nChansG());
      c.localGet(0);
      c.i32Const(0);
      c.refNull(this.dynBufT());
      c.refNull(this.i32ArrT());
      c.refNull(this.dynBufT());
      c.structNew(this.chanT());
      c.arraySet(arrT);
      c.globalGet(this.nChansG());
      c.globalGet(this.nChansG());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.nChansG());
    });
  },

  /** %w.dc.hasSubscribersName(name) → i32 — the module-level
   * `hasSubscribers(name)`: false for a channel never created. */
  hasSubscribersName(): number {
    return this.def("hasSubscribersName", [this.strRef], [I32], (c, local) => {
      const I = local(I32);
      c.localGet(0);
      c.call(this.lookup());
      c.localTee(I);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(I);
      c.call(this.chanAt());
      c.structGet(this.chanT(), CH_ACTIVE);
      c.end();
    });
  },

  /** %w.dc.active(i) → i32 — `channel.hasSubscribers`. */
  active(): number {
    return this.def("active", [I32], [I32], (c) => {
      c.localGet(0);
      c.call(this.chanAt());
      c.structGet(this.chanT(), CH_ACTIVE);
    });
  },

  /** %w.dc.name(i) → the channel's name. */
  name(): number {
    return this.def("name", [I32], [this.strRef], (c) => {
      c.localGet(0);
      c.call(this.chanAt());
      c.structGet(this.chanT(), CH_NAME);
    });
  },

  /** markActive(channel), when the channel is still inactive. */
  markActive(): number {
    return this.def("markActive", [this.chanRef()], [], (c) => {
      const chanT = this.chanT();
      c.localGet(0);
      c.structGet(chanT, CH_ACTIVE);
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(0);
      c.i32Const(1);
      c.structSet(chanT, CH_ACTIVE);
      c.localGet(0);
      c.i32Const(0);
      c.arrayNewDefault(this.dynBufT());
      c.structSet(chanT, CH_SUBS);
      c.localGet(0);
      c.i32Const(0);
      c.arrayNewDefault(this.i32ArrT());
      c.structSet(chanT, CH_SIDS);
      c.localGet(0);
      c.i32Const(0);
      c.arrayNewDefault(this.dynBufT());
      c.structSet(chanT, CH_SFNS);
    });
  },

  /** maybeMarkInactive(channel). */
  maybeInactive(): number {
    return this.def("maybeInactive", [this.chanRef()], [], (c) => {
      const chanT = this.chanT();
      c.localGet(0);
      c.structGet(chanT, CH_SUBS);
      c.arrayLen();
      c.localGet(0);
      c.structGet(chanT, CH_SIDS);
      c.arrayLen();
      c.i32Or();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(0);
      c.i32Const(0);
      c.structSet(chanT, CH_ACTIVE);
      c.localGet(0);
      c.refNull(this.dynBufT());
      c.structSet(chanT, CH_SUBS);
      c.localGet(0);
      c.refNull(this.i32ArrT());
      c.structSet(chanT, CH_SIDS);
      c.localGet(0);
      c.refNull(this.dynBufT());
      c.structSet(chanT, CH_SFNS);
    });
  },

  /** Copy of `arr` (type `arrT`, local) with `push(c)` appended. */
  appendCopy(c: Code, arrT: number, arrLocal: number, outLocal: number, push: (c: Code) => void): void {
    c.localGet(arrLocal);
    c.arrayLen();
    c.i32Const(1);
    c.i32Add();
    c.arrayNewDefault(arrT);
    c.localSet(outLocal);
    c.localGet(outLocal);
    c.i32Const(0);
    c.localGet(arrLocal);
    c.i32Const(0);
    c.localGet(arrLocal);
    c.arrayLen();
    c.arrayCopy(arrT, arrT);
    c.localGet(outLocal);
    c.localGet(arrLocal);
    c.arrayLen();
    push(c);
    c.arraySet(arrT);
  },

  /** Copy of `arr` without element `idxLocal`. */
  removeCopy(c: Code, arrT: number, arrLocal: number, idxLocal: number, outLocal: number): void {
    c.localGet(arrLocal);
    c.arrayLen();
    c.i32Const(1);
    c.i32Sub();
    c.arrayNewDefault(arrT);
    c.localSet(outLocal);
    c.localGet(outLocal);
    c.i32Const(0);
    c.localGet(arrLocal);
    c.i32Const(0);
    c.localGet(idxLocal);
    c.arrayCopy(arrT, arrT);
    c.localGet(outLocal);
    c.localGet(idxLocal);
    c.localGet(arrLocal);
    c.localGet(idxLocal);
    c.i32Const(1);
    c.i32Add();
    c.localGet(arrLocal);
    c.arrayLen();
    c.localGet(idxLocal);
    c.i32Sub();
    c.i32Const(1);
    c.i32Sub();
    c.arrayCopy(arrT, arrT);
  },

  /** %w.dc.subscribe(i, fn) — Channel.subscribe / ActiveChannel.subscribe:
   * markActive, then validateFunction, then the copy-on-write push. */
  subscribe(): number {
    return this.def("subscribe", [I32, this.dynRef], [], (c, local) => {
      const chanT = this.chanT();
      const CH = local(this.chanRef());
      const A = local(this.dynBufRef());
      const NA = local(this.dynBufRef());
      c.localGet(0);
      c.call(this.chanAt());
      c.localTee(CH);
      c.call(this.markActive());
      this.kindOf(c, 1);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      this.throwNotFunctionArg(c, "subscription", 1);
      c.return_();
      c.end();
      c.localGet(CH);
      c.structGet(chanT, CH_SUBS);
      c.localSet(A);
      this.appendCopy(c, this.dynBufT(), A, NA, (x) => x.localGet(1));
      c.localGet(CH);
      c.localGet(NA);
      c.structSet(chanT, CH_SUBS);
    });
  },

  /** %w.dc.unsubscribe(i, fn) → i32 — found-ness, by strict equality. */
  unsubscribe(): number {
    return this.def("unsubscribe", [I32, this.dynRef], [I32], (c, local) => {
      const chanT = this.chanT();
      const bufT = this.dynBufT();
      const CH = local(this.chanRef());
      const A = local(this.dynBufRef());
      const NA = local(this.dynBufRef());
      const I = local(I32);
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
      c.structGet(chanT, CH_SUBS);
      c.localSet(A);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(A);
      c.arrayLen();
      c.i32GeS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(A);
      c.localGet(I);
      c.arrayGet(bufT);
      c.localGet(1);
      c.call(this.dyn.strictEq());
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.removeCopy(c, bufT, A, I, NA);
      c.localGet(CH);
      c.localGet(NA);
      c.structSet(chanT, CH_SUBS);
      c.localGet(CH);
      c.call(this.maybeInactive());
      c.i32Const(1);
    });
  },

  /** %w.dc.publish(i, message) — every subscriber of the list read at
   * entry, called (message, name) with this = undefined; a throw is
   * re-raised from a nextTick job and the loop goes on. Never leaves an
   * exception pending. */
  publish(): number {
    return this.def("publish", [I32, this.dynRef], [], (c, local) => {
      const chanT = this.chanT();
      const bufT = this.dynBufT();
      const CH = local(this.chanRef());
      const A = local(this.dynBufRef());
      const I = local(I32);
      const NAME = local(this.dynRef);
      const ARGS = local(this.vecRef);
      const F = local(this.dynRef);
      c.localGet(0);
      c.call(this.chanAt());
      c.localTee(CH);
      c.structGet(chanT, CH_ACTIVE);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(CH);
      c.structGet(chanT, CH_SUBS);
      c.localSet(A);
      this.dyn.boxStr(c, (x) => {
        x.localGet(CH);
        x.structGet(chanT, CH_NAME);
      });
      c.localSet(NAME);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(A);
      c.arrayLen();
      c.i32GeS();
      c.brIf(1);
      c.localGet(A);
      c.localGet(I);
      c.arrayGet(bufT);
      c.localSet(F);
      this.newVec(c);
      c.localSet(ARGS);
      c.localGet(ARGS);
      c.localGet(1);
      c.call(this.deps.vecPush());
      c.localGet(ARGS);
      c.localGet(NAME);
      c.call(this.deps.vecPush());
      this.callPlain(c, F, ARGS, "onMessage");
      c.drop();
      this.pending(c);
      c.ifVoid();
      c.call(this.deferUncaught());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** publish from a `finally`: a pending exception is held aside around
   * the publish and restored after it. */
  publishKeeping(): number {
    return this.def("publishKeeping", [I32, this.dynRef], [], (c, local) => {
      const S = local(this.snapRef());
      this.pending(c);
      c.ifVoid();
      this.snap(c);
      c.localSet(S);
      c.localGet(0);
      c.localGet(1);
      c.call(this.publish());
      this.restore(c, S);
      c.else_();
      c.localGet(0);
      c.localGet(1);
      c.call(this.publish());
      c.end();
    });
  },
} satisfies ThisType<DcBuilder> & PartMethods;

declare module "../dc.js" {
  interface DcBuilder {
    chansG: (typeof dcChannelsPart)["chansG"];
    nChansG: (typeof dcChannelsPart)["nChansG"];
    chanAt: (typeof dcChannelsPart)["chanAt"];
    lookup: (typeof dcChannelsPart)["lookup"];
    channelIdx: (typeof dcChannelsPart)["channelIdx"];
    hasSubscribersName: (typeof dcChannelsPart)["hasSubscribersName"];
    active: (typeof dcChannelsPart)["active"];
    name: (typeof dcChannelsPart)["name"];
    markActive: (typeof dcChannelsPart)["markActive"];
    maybeInactive: (typeof dcChannelsPart)["maybeInactive"];
    appendCopy: (typeof dcChannelsPart)["appendCopy"];
    removeCopy: (typeof dcChannelsPart)["removeCopy"];
    subscribe: (typeof dcChannelsPart)["subscribe"];
    unsubscribe: (typeof dcChannelsPart)["unsubscribe"];
    publish: (typeof dcChannelsPart)["publish"];
    publishKeeping: (typeof dcChannelsPart)["publishKeeping"];
  }
}

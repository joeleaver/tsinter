/* ChildAsyncBuilder part (INC-28 U3): the host's stream events as the
 * poll phase delivers them: a stream's 'end', the chunks held for a
 * resume_, and 'data'.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import {
  CH_OUT,
  CH_ERR,
  CH_OPEN,
  CH_FLUSHQ,
  S_FLOWING,
  S_EOF,
  S_RESUMED,
  S_ENDED,
  S_RESUME_PENDING,
  S_HELD,
  S_HELD_N,
} from "./layout.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaStreamEventsPart = {
  /** The child's stream `which` (1 or 2) — the named trap for a slot that
   * is not piped. */
  emitStreamOf(c: Code, CH: number, WHICH: number, ST: number): void {
    const childT = this.childType();
    c.localGet(WHICH);
    c.i32Const(1);
    c.i32Eq();
    c.ifResult(this.streamRef());
    c.localGet(CH);
    c.structGet(childT, CH_OUT);
    c.else_();
    c.localGet(WHICH);
    c.i32Const(2);
    c.i32Ne();
    c.ifVoid();
    this.trap(c);
    c.end();
    c.localGet(CH);
    c.structGet(childT, CH_ERR);
    c.end();
    c.localTee(ST);
    c.refIsNull();
    c.ifVoid();
    this.trap(c);
    c.end();
  },

  /** `%w.cpa.streamEnd(child, which, viaFlush)` — kind 5: the host's
   * 'end'. The stream stops holding the loop and 'end' is scheduled one
   * tick on, unless `viaFlush` (the end arrived in the same host scope as
   * this child's exit, for a stream nobody consumed): then the exit's own
   * flushStdio chain ends it. */
  streamEndEventHelper(): number {
    return this.cached("streamEnd", [this.childRef(), I32, I32], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const WHICH = 1;
      const VIA_FLUSH = 2;
      const ST = 3;
      const g = this.g();
      const childT = this.childType();
      const streamT = this.streamType();
      this.emitStreamOf(c, CH, WHICH, ST);
      c.localGet(ST);
      c.structGet(streamT, S_EOF);
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(ST);
      c.i32Const(1);
      c.structSet(streamT, S_EOF);
      c.localGet(CH);
      c.localGet(CH);
      c.structGet(childT, CH_OPEN);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(childT, CH_OPEN);
      c.globalGet(g.refLive);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(g.refLive);
      // 'end' one tick on (endReadable -> nextTick(endReadableNT)) — for a
      // consuming stream, and for a paused one that ended on its own (an
      // EMPTY stream ends without a consumer: read(0) at EOF). An end the
      // host saw inside the same child's exit scope came from that exit's
      // flushStdio chain instead: the queued flushTick and resumeTick end
      // it (resumeTick reads S_EOF), three ticks after the exit.
      c.localGet(ST);
      c.structGet(streamT, S_ENDED);
      c.localGet(ST);
      c.structGet(streamT, S_RESUME_PENDING);
      c.i32Or();
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(streamT, S_FLOWING);
      c.localGet(ST);
      c.structGet(streamT, S_RESUMED);
      c.i32Or();
      c.localGet(VIA_FLUSH);
      c.i32Eqz();
      c.i32Or();
      c.i32And();
      c.ifVoid();
      c.localGet(ST);
      c.call(this.queueEndHelper());
      c.end();
      c.localGet(CH);
      c.call(this.maybeReleaseHelper());
      this.mb.setBody(idx, [this.streamRef()], c.bytes());
    });
  },

  /** `%w.cpa.streamHeld(child, which, ptr, len)` — kind 6: a chunk the
   * host's stream emitted after the child's exit, for a stream that had no
   * 'data' listener when the exit came (the host reads it with a listener
   * of its own from that moment, abi.ts). While the exit's flushStdio or a
   * new listener's resume_ is still to run, Node's stream holds the chunk
   * for that tick's flow(): it is held here too, and resumeTick emits it to
   * the listeners present then. Otherwise Node's stream is flowing and the
   * chunk goes to whatever listeners exist now — none means it is gone. */
  streamHeldEventHelper(): number {
    return this.cached("streamHeld", [this.childRef(), I32, I32, I32], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const WHICH = 1;
      const PTR = 2;
      const LEN = 3;
      const ST = 4;
      const ARR = 5;
      const I = 6;
      const B = 7;
      const NA = 8;
      const streamT = this.streamType();
      const bufT = this.deps.bufType();
      const heldT = this.heldArrT;
      this.emitStreamOf(c, CH, WHICH, ST);
      c.localGet(ST);
      c.structGet(streamT, S_EOF);
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(LEN);
      c.arrayNewDefault(bufT);
      c.localSet(ARR);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(ARR);
      c.localGet(I);
      c.localGet(PTR);
      c.localGet(I);
      c.i32Add();
      c.i32Load8U();
      c.arraySet(bufT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ARR);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(LEN);
      c.structNew(this.deps.bytesType());
      c.localSet(B);
      c.localGet(ST);
      c.structGet(streamT, S_RESUME_PENDING);
      c.localGet(CH);
      c.structGet(this.childType(), CH_FLUSHQ);
      c.i32Or();
      c.ifVoid();
      // Held: append (grows by copy).
      c.localGet(ST);
      c.structGet(streamT, S_HELD);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(4);
      c.arrayNewDefault(heldT);
      c.structSet(streamT, S_HELD);
      c.end();
      c.localGet(ST);
      c.structGet(streamT, S_HELD_N);
      c.localGet(ST);
      c.structGet(streamT, S_HELD);
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(streamT, S_HELD);
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(heldT);
      c.localSet(NA);
      c.localGet(NA);
      c.i32Const(0);
      c.localGet(ST);
      c.structGet(streamT, S_HELD);
      c.i32Const(0);
      c.localGet(ST);
      c.structGet(streamT, S_HELD_N);
      c.arrayCopy(heldT, heldT);
      c.localGet(ST);
      c.localGet(NA);
      c.structSet(streamT, S_HELD);
      c.end();
      c.localGet(ST);
      c.structGet(streamT, S_HELD);
      c.localGet(ST);
      c.structGet(streamT, S_HELD_N);
      c.localGet(B);
      c.arraySet(heldT);
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(streamT, S_HELD_N);
      c.i32Const(1);
      c.i32Add();
      c.structSet(streamT, S_HELD_N);
      c.else_();
      c.localGet(ST);
      c.localGet(B);
      c.call(this.emitListHelper("emitData", true));
      c.end();
      this.mb.setBody(
        idx,
        [this.streamRef(), { kind: "ref", nullable: true, typeIndex: bufT }, I32, { kind: "ref", nullable: true, typeIndex: this.deps.bytesType() }, { kind: "ref", nullable: true, typeIndex: heldT }],
        c.bytes(),
      );
    });
  },

  /** `%w.cpa.streamData(child, which, ptr, len)` — kind 4: one of Node's
   * chunks, as a fresh Buffer shared by every 'data' listener. Only a
   * flowing stream that has not ended receives data. */
  streamDataEventHelper(): number {
    return this.cached("streamData", [this.childRef(), I32, I32, I32], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const WHICH = 1;
      const PTR = 2;
      const LEN = 3;
      const ST = 4;
      const ARR = 5;
      const I = 6;
      const streamT = this.streamType();
      const bufT = this.deps.bufType();
      this.emitStreamOf(c, CH, WHICH, ST);
      c.localGet(ST);
      c.structGet(streamT, S_FLOWING);
      c.i32Eqz();
      c.localGet(ST);
      c.structGet(streamT, S_EOF);
      c.i32Or();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(LEN);
      c.arrayNewDefault(bufT);
      c.localSet(ARR);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeU();
      c.brIf(1);
      c.localGet(ARR);
      c.localGet(I);
      c.localGet(PTR);
      c.localGet(I);
      c.i32Add();
      c.i32Load8U();
      c.arraySet(bufT);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ST);
      c.localGet(ARR);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(LEN);
      c.structNew(this.deps.bytesType());
      c.call(this.emitListHelper("emitData", true));
      this.mb.setBody(idx, [this.streamRef(), { kind: "ref", nullable: true, typeIndex: bufT }, I32], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    emitStreamOf: (typeof cpaStreamEventsPart)["emitStreamOf"];
    streamEndEventHelper: (typeof cpaStreamEventsPart)["streamEndEventHelper"];
    streamHeldEventHelper: (typeof cpaStreamEventsPart)["streamHeldEventHelper"];
    streamDataEventHelper: (typeof cpaStreamEventsPart)["streamDataEventHelper"];
  }
}

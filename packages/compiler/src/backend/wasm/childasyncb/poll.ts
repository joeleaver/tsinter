/* ChildAsyncBuilder part: the poll phase: a child's exit, and the read of
 * the host's event queue (with and without piped streams).
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OP_RELEASE, EV_HEADER_BYTES } from "./abi.js";
import { CH_HANDLE, CH_STATE, CH_CODE, CH_SIGNAL, CH_REFFED, CH_CONSUMED, CH_EXIT_LIST, CH_EXIT_N } from "./layout.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaPollPart = {
  /* ── the poll phase ────────────────────────────────────────────────── */

  /** `%w.cpa.exit(child, a, b)` — a child's EXIT: its state, the host's
   * handle released, then every exit listener in registration order with
   * (code | null, signal | null), each followed by the death check, then
   * ONE checkpoint (Node emits 'exit' to all listeners inside one callback
   * scope, which drains ticks and microtasks when it closes). */
  exitHelper(): number {
    return this.cached("exit", [this.childRef(), I32, I32], [], (idx) => {
      const c = new Code();
      const CH = 0;
      const A = 1;
      const B = 2;
      const I = 3;
      const N = 4;
      const LIST = 5;
      const childT = this.childType();
      const g = this.g();
      const pair = this.deps.exitClos();
      c.localGet(CH);
      c.structGet(childT, CH_CONSUMED);
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(CH);
      c.i32Const(1);
      c.structSet(childT, CH_CONSUMED);
      c.localGet(CH);
      c.structGet(childT, CH_REFFED);
      c.ifVoid();
      c.localGet(CH);
      c.i32Const(0);
      c.structSet(childT, CH_REFFED);
      c.globalGet(g.refLive);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(g.refLive);
      c.end();
      c.localGet(A);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(CH);
      c.i32Const(1);
      c.structSet(childT, CH_STATE);
      c.localGet(CH);
      c.localGet(A);
      c.f64ConvertI32S();
      c.structSet(childT, CH_CODE);
      c.else_();
      c.localGet(CH);
      c.i32Const(2);
      c.structSet(childT, CH_STATE);
      c.localGet(CH);
      c.localGet(B);
      c.structSet(childT, CH_SIGNAL);
      c.end();
      // RELEASE, and the table slot cleared. INC-28 U3: a child with piped
      // streams keeps its handle until they have ended too (maybeRelease,
      // after the listeners).
      if (!this.deps.pipes) {
        c.i32Const(OP_RELEASE);
        c.i32Const(0);
        c.i32Const(0);
        c.localGet(CH);
        c.structGet(childT, CH_HANDLE);
        c.i32Const(0);
        c.call(this.deps.cpCallFunc());
        c.ifVoid();
        this.trap(c);
        c.end();
        c.globalGet(g.table);
        c.localGet(CH);
        c.structGet(childT, CH_HANDLE);
        c.refNull(childT);
        c.arraySet(this.tableT);
      }
      // The listeners as registered when the emission starts (the array and
      // its count read ONCE: Node's emit copies its listener list, so a
      // listener added during the emission is not called for it).
      c.localGet(CH);
      c.structGet(childT, CH_EXIT_N);
      c.localSet(N);
      c.localGet(CH);
      c.structGet(childT, CH_EXIT_LIST);
      c.localSet(LIST);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(LIST);
      c.localGet(I);
      c.arrayGet(this.exitArrT);
      c.localGet(CH);
      c.structGet(childT, CH_STATE);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(CH);
      c.structGet(childT, CH_CODE);
      c.localGet(CH);
      c.structGet(childT, CH_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.ifResult(I32);
      c.localGet(CH);
      c.structGet(childT, CH_SIGNAL);
      c.else_();
      c.i32Const(0);
      c.end();
      c.localGet(LIST);
      c.localGet(I);
      c.arrayGet(this.exitArrT);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.call(this.deps.reportUncaught());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      if (this.deps.pipes) {
        // INC-28 U3: onexit's tail, process.nextTick(flushStdio); the
        // checkpoint is the poll phase's, after every event of the host's
        // callback scope (pollHelper).
        c.localGet(CH);
        c.call(this.queueFlushHelper());
        c.localGet(CH);
        c.call(this.maybeReleaseHelper());
      } else {
        this.deps.checkpoint(c);
      }
      this.mb.setBody(idx, [I32, I32, { kind: "ref", nullable: true, typeIndex: this.exitArrT }], c.bytes());
    });
  },

  /** `%w.cpa.poll()` — the POLL phase: every queued host event, oldest
   * first (abi.ts, evPoll). A short buffer grows to the length the host
   * needs and asks again; the event is never dropped. */
  pollHelper(): number {
    if (this.deps.pipes) return this.pollPipesHelper();
    return this.cached("poll", [], [], (idx) => {
      const c = new Code();
      const BASE = 0;
      const LEN = 1;
      const KIND = 2;
      const PLEN = 3;
      const g = this.g();
      c.block();
      c.loop();
      this.deps.ensureCapacity(c, () => {
        c.globalGet(g.cap);
        c.i32Const(3);
        c.i32Add();
      });
      this.emitBase(c, BASE);
      c.localGet(BASE);
      c.globalGet(g.cap);
      c.call(this.deps.evPollFunc());
      c.localTee(LEN);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(LEN);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      // A short buffer: the event is held; grow and ask again. An answer
      // that does not grow the buffer is a host failure (no progress).
      c.i32Const(0);
      c.localGet(LEN);
      c.i32Sub();
      c.globalGet(g.cap);
      c.i32LeS();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.i32Const(0);
      c.localGet(LEN);
      c.i32Sub();
      c.globalSet(g.cap);
      c.br(1);
      c.end();
      // A record: its header, and a length that must be 24 + payloadLen.
      this.emitLoadU32(c, BASE, 0);
      c.i32Const(1);
      c.i32Ne();
      c.ifVoid();
      if (this.deps.foreign !== undefined) {
        // Units G1-G3: a host-event source's record, with its own listeners,
        // death check and checkpoint.
        c.localGet(BASE);
        c.localGet(LEN);
        c.call(this.deps.foreign());
        c.br(1);
      } else {
        this.trap(c);
      }
      c.end();
      this.emitLoadU32(c, BASE, 8);
      c.localSet(KIND);
      this.emitLoadU32(c, BASE, 12);
      c.localSet(PLEN);
      c.localGet(LEN);
      c.localGet(PLEN);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.i32Ne();
      c.ifVoid();
      this.trap(c);
      c.end();
      // Kinds 2 and 3: bytes for the program's own stdout / stderr.
      c.localGet(KIND);
      c.i32Const(2);
      c.i32Eq();
      c.localGet(KIND);
      c.i32Const(3);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      // The handle must name a child this module holds.
      this.emitLoadU32(c, BASE, 4);
      c.call(this.tableGetHelper());
      c.drop();
      c.localGet(KIND);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(BASE);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.localGet(PLEN);
      c.call(this.deps.writeFunc());
      c.br(1);
      c.end();
      // Kind 1: EXIT.
      c.localGet(KIND);
      c.i32Const(1);
      c.i32Ne();
      c.ifVoid();
      this.trap(c);
      c.end();
      this.emitLoadU32(c, BASE, 4);
      c.call(this.tableGetHelper());
      this.emitLoadU32(c, BASE, 16);
      this.emitLoadU32(c, BASE, 20);
      c.call(this.exitHelper());
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.cpa.poll()` in a pipe module (INC-28 U3): U2's poll phase, plus
   * kinds 4 (STREAM-DATA) and 5 (STREAM-END), and ONE checkpoint per host
   * CALLBACK SCOPE rather than per event. The kind word's bit 8 (0x100) on
   * an EXIT, DATA or END says the NEXT queued event was emitted by the
   * host's Node in the same callback scope, before that scope's ticks and
   * microtasks drained — so no checkpoint follows this one, as none
   * separates them in Node (the exit's flushStdio chain ending a stream
   * nobody read is the case that needs it). Kinds 2 and 3 write and never
   * checkpoint (U2's rule). The checkpoint runs right after the event, so
   * nothing it prints can overwrite a record still to be read. */
  pollPipesHelper(): number {
    return this.cached("poll", [], [], (idx) => {
      const c = new Code();
      const BASE = 0;
      const LEN = 1;
      const KIND = 2;
      const PLEN = 3;
      const CONT = 4;
      const A = 5;
      const B = 6;
      const CH = 7;
      const EXITCH = 8; // the child whose EXIT opened the current scope
      const g = this.g();
      c.block();
      c.loop();
      this.deps.ensureCapacity(c, () => {
        c.globalGet(g.cap);
        c.i32Const(3);
        c.i32Add();
      });
      this.emitBase(c, BASE);
      c.localGet(BASE);
      c.globalGet(g.cap);
      c.call(this.deps.evPollFunc());
      c.localTee(LEN);
      c.i32Eqz();
      c.ifVoid();
      // An empty queue after an event that promised a successor in its
      // scope: the host broke its word.
      c.localGet(CONT);
      c.ifVoid();
      this.trap(c);
      c.end();
      c.br(2);
      c.end();
      c.localGet(LEN);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0);
      c.localGet(LEN);
      c.i32Sub();
      c.globalGet(g.cap);
      c.i32LeS();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.i32Const(0);
      c.localGet(LEN);
      c.i32Sub();
      c.globalSet(g.cap);
      c.br(1);
      c.end();
      this.emitLoadU32(c, BASE, 0);
      c.i32Const(1);
      c.i32Ne();
      c.ifVoid();
      if (this.deps.foreign !== undefined) {
        // Units G1-G3: a host-event source's record (never inside a child
        // event's callback scope), with its own listeners, death check and
        // checkpoint.
        c.localGet(CONT);
        c.ifVoid();
        this.trap(c);
        c.end();
        c.localGet(BASE);
        c.localGet(LEN);
        c.call(this.deps.foreign());
        c.br(1);
      } else {
        this.trap(c);
      }
      c.end();
      this.emitLoadU32(c, BASE, 8);
      c.localTee(KIND);
      c.i32Const(8);
      c.i32ShrU();
      c.localSet(CONT);
      c.localGet(KIND);
      c.i32Const(0xff);
      c.i32And();
      c.localSet(KIND);
      this.emitLoadU32(c, BASE, 12);
      c.localSet(PLEN);
      this.emitLoadU32(c, BASE, 16);
      c.localSet(A);
      this.emitLoadU32(c, BASE, 20);
      c.localSet(B);
      c.localGet(LEN);
      c.localGet(PLEN);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.i32Ne();
      c.localGet(CONT);
      c.i32Const(1);
      c.i32GtU();
      c.i32Or();
      c.ifVoid();
      this.trap(c);
      c.end();
      // Kinds 2 and 3: bytes for the program's own stdout / stderr.
      c.localGet(KIND);
      c.i32Const(2);
      c.i32Eq();
      c.localGet(KIND);
      c.i32Const(3);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.emitLoadU32(c, BASE, 4);
      c.call(this.tableGetHelper());
      c.drop();
      c.localGet(KIND);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(BASE);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.localGet(PLEN);
      c.call(this.deps.writeFunc());
      c.br(1);
      c.end();
      this.emitLoadU32(c, BASE, 4);
      c.call(this.tableGetHelper());
      c.localSet(CH);
      c.block();
      // Kind 1: EXIT.
      c.localGet(KIND);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CH);
      c.localGet(A);
      c.localGet(B);
      c.call(this.exitHelper());
      c.localGet(CH);
      c.localSet(EXITCH);
      c.br(1);
      c.end();
      // Kinds 4 and 5 carry the slot in a (1 stdout, 2 stderr) and b = 0.
      c.localGet(B);
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(KIND);
      c.i32Const(4);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CH);
      c.localGet(A);
      c.localGet(BASE);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.localGet(PLEN);
      c.call(this.streamDataEventHelper());
      c.br(1);
      c.end();
      // Kind 6: STREAM-HELD, a chunk after the exit (streamHeld).
      c.localGet(KIND);
      c.i32Const(6);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CH);
      c.localGet(A);
      c.localGet(BASE);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.localGet(PLEN);
      c.call(this.streamHeldEventHelper());
      c.br(1);
      c.end();
      // Kind 5: STREAM-END, no payload; anything else is unreadable.
      c.localGet(KIND);
      c.i32Const(5);
      c.i32Ne();
      c.localGet(PLEN);
      c.i32Or();
      c.ifVoid();
      this.trap(c);
      c.end();
      c.localGet(CH);
      c.localGet(A);
      c.localGet(CH);
      c.localGet(EXITCH);
      c.refEq();
      c.call(this.streamEndEventHelper());
      c.end();
      // The scope's checkpoint, unless the next event shares the scope.
      c.localGet(CONT);
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.childType());
      c.localSet(EXITCH);
      this.deps.checkpoint(c);
      c.end();
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32, this.childRef(), this.childRef()], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    exitHelper: (typeof cpaPollPart)["exitHelper"];
    pollHelper: (typeof cpaPollPart)["pollHelper"];
    pollPipesHelper: (typeof cpaPollPart)["pollPipesHelper"];
  }
}

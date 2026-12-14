/* ChildAsyncBuilder part (INC-28 U3): a piped output stream's creation,
 * its 'data' and 'end' listeners, and the emit over a listener list.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { OP_FLOW } from "./abi.js";
import {
  S_HANDLE,
  S_WHICH,
  S_FLOWING,
  S_EOF,
  S_RESUMED,
  S_DATA,
  S_DATA_N,
  S_END,
  S_END_N,
  S_RESUME_PENDING,
} from "./layout.js";
import type { ChildAsyncBuilder } from "../childasync.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpaStreamListenersPart = {
  /* ── INC-28 U3: child output streams ─────────────────────────────────
   * A stream mirrors the part of Node's Readable state (lib/internal/
   * streams/readable.js) a program can observe through 'data' and 'end':
   * FLOWING once a 'data' listener is added (on('data') -> resume), the
   * host's 'end' (EOF), RESUMED by the exit's flushStdio
   * (lib/internal/child_process.js), and ENDED once 'end' is scheduled.
   * The host reads the real pipe with Node's own ChildProcess, attaching
   * its 'data' listener only when the module sends FLOW, so its stream
   * reads, buffers and back-pressures exactly as the program's would, and
   * forwards Node's own chunks (abi.ts, evPoll kinds 4 and 5). Node's
   * tick hops are transcribed here: 'data' is emitted synchronously where
   * the chunk arrives (addChunk); 'end' one tick after the EOF for a
   * consuming stream (flow -> endReadable -> nextTick(endReadableNT)); and
   * a stream nobody consumed is resumed by onexit's
   * nextTick(flushStdio) -> nextTick(resume_) -> nextTick(endReadableNT),
   * three hops after the exit. */

  /** `%w.cpa.streamNew(h, which) -> stream`. */
  streamNewHelper(): number {
    return this.cached("streamNew", [I32, I32], [this.streamRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.dataArrT);
      c.i32Const(0);
      c.refNull(this.endArrT);
      c.i32Const(0);
      c.i32Const(0);
      c.refNull(this.heldArrT);
      c.i32Const(0);
      c.structNew(this.streamType());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** Append an entry {closure, once} to a stream's list (grows by copy;
   * an add never moves the entries below the old count, so an emission's
   * snapshot of (array, count) stays valid). */
  addEntryHelper(name: string, closT: number, entT: number, arrT: number, listField: number, nField: number, flow: boolean): number {
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: closT };
    return this.cached(name, [this.streamRef(), closRef, I32], [], (idx) => {
      const c = new Code();
      const ST = 0;
      const L = 1;
      const ONCE = 2;
      const NA = 3;
      const streamT = this.streamType();
      c.localGet(ST);
      c.structGet(streamT, listField);
      c.refIsNull();
      c.ifVoid();
      c.localGet(ST);
      c.i32Const(2);
      c.arrayNewDefault(arrT);
      c.structSet(streamT, listField);
      c.end();
      c.localGet(ST);
      c.structGet(streamT, nField);
      c.localGet(ST);
      c.structGet(streamT, listField);
      c.arrayLen();
      c.i32GeU();
      c.ifVoid();
      c.localGet(ST);
      c.structGet(streamT, listField);
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(arrT);
      c.localSet(NA);
      c.localGet(NA);
      c.i32Const(0);
      c.localGet(ST);
      c.structGet(streamT, listField);
      c.i32Const(0);
      c.localGet(ST);
      c.structGet(streamT, nField);
      c.arrayCopy(arrT, arrT);
      c.localGet(ST);
      c.localGet(NA);
      c.structSet(streamT, listField);
      c.end();
      c.localGet(ST);
      c.structGet(streamT, listField);
      c.localGet(ST);
      c.structGet(streamT, nField);
      c.localGet(L);
      c.localGet(ONCE);
      c.structNew(entT);
      c.arraySet(arrT);
      c.localGet(ST);
      c.localGet(ST);
      c.structGet(streamT, nField);
      c.i32Const(1);
      c.i32Add();
      c.structSet(streamT, nField);
      if (flow) {
        // The first 'data' listener: Node's on('data') resumes the stream.
        // The host is told (FLOW) while its stream can still deliver, so
        // its own 'data' listener starts at the same moment.
        c.localGet(ST);
        c.structGet(streamT, S_FLOWING);
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(streamT, S_FLOWING);
        // resume(): a stream not already flowing (by the exit's flushStdio)
        // queues resume_, which emits whatever Node's stream holds.
        c.localGet(ST);
        c.structGet(streamT, S_RESUMED);
        c.localGet(ST);
        c.structGet(streamT, S_RESUME_PENDING);
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(streamT, S_RESUME_PENDING);
        this.emitEnqueue(c, "resumeTick", this.resumeTickFn(), this.streamRef(), () => c.localGet(ST));
        c.end();
        c.localGet(ST);
        c.structGet(streamT, S_EOF);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(OP_FLOW);
        c.i32Const(0);
        c.i32Const(0);
        c.localGet(ST);
        c.structGet(streamT, S_HANDLE);
        c.localGet(ST);
        c.structGet(streamT, S_WHICH);
        c.call(this.deps.cpCallFunc());
        c.ifVoid();
        this.trap(c);
        c.end();
        c.end();
        c.end();
      }
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: arrT }], c.bytes());
    });
  },

  /** `%w.cpa.onData(stream, listener, once)`. */
  onDataHelper(): number {
    return this.addEntryHelper("onData", this.deps.dataClos().clos, this.dataEntT, this.dataArrT, S_DATA, S_DATA_N, true);
  },

  /** `%w.cpa.onEnd(stream, listener, once)`. */
  onEndHelper(): number {
    return this.addEntryHelper("onEnd", this.deps.voidClos().clos, this.endEntT, this.endArrT, S_END, S_END_N, false);
  },

  /** Emit to a stream's list as registered when the emission starts (the
   * array and count read ONCE; Node's emit copies its listener array). A
   * once entry is removed before its call (flag 1 -> 2) and skipped once
   * removed. A listener that throws is the program's uncaught exception. */
  emitListHelper(name: string, data: boolean): number {
    const params: ValType[] = data ? [this.streamRef(), { kind: "ref", nullable: true, typeIndex: this.deps.bytesType() }] : [this.streamRef()];
    return this.cached(name, params, [], (idx) => {
      const c = new Code();
      const ST = 0;
      const B = 1;
      const I = data ? 2 : 1;
      const N = I + 1;
      const LIST = I + 2;
      const E = I + 3;
      const streamT = this.streamType();
      const arrT = data ? this.dataArrT : this.endArrT;
      const entT = data ? this.dataEntT : this.endEntT;
      const pair = data ? this.deps.dataClos() : this.deps.voidClos();
      c.localGet(ST);
      c.structGet(streamT, data ? S_DATA_N : S_END_N);
      c.localSet(N);
      c.localGet(ST);
      c.structGet(streamT, data ? S_DATA : S_END);
      c.localSet(LIST);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(LIST);
      c.localGet(I);
      c.arrayGet(arrT);
      c.localSet(E);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      // A removed once listener: skip.
      c.localGet(E);
      c.structGet(entT, 1);
      c.i32Const(2);
      c.i32Eq();
      c.brIf(0);
      c.localGet(E);
      c.structGet(entT, 1);
      c.ifVoid();
      c.localGet(E);
      c.i32Const(2);
      c.structSet(entT, 1);
      c.end();
      c.localGet(E);
      c.structGet(entT, 0);
      if (data) c.localGet(B);
      c.localGet(E);
      c.structGet(entT, 0);
      c.structGet(pair.clos, 0);
      c.callRef(pair.fn);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.call(this.deps.reportUncaught());
      c.end();
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32, { kind: "ref", nullable: true, typeIndex: arrT }, { kind: "ref", nullable: true, typeIndex: entT }], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    streamNewHelper: (typeof cpaStreamListenersPart)["streamNewHelper"];
    addEntryHelper: (typeof cpaStreamListenersPart)["addEntryHelper"];
    onDataHelper: (typeof cpaStreamListenersPart)["onDataHelper"];
    onEndHelper: (typeof cpaStreamListenersPart)["onEndHelper"];
    emitListHelper: (typeof cpaStreamListenersPart)["emitListHelper"];
  }
}

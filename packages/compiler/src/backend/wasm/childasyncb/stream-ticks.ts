/* ChildAsyncBuilder part (INC-28 U3): the nextTick hops of a stream's
 * 'end', resume_ and the exit's flushStdio, and the release of a child
 * whose exit and streams are all delivered.
 *
 * Installed on ChildAsyncBuilder.prototype by installPart (childasync.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import { OP_RELEASE } from "./abi.js";
import {
  CH_CONSUMED,
  CH_OUT,
  CH_ERR,
  CH_OPEN,
  CH_HOSTH,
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

export const cpaStreamTicksPart = {
  /** A tick's environment: a subtype of the void closure struct holding
   * one stream (or one child). */
  tickEnvT(key: string, held: ValType): number {
    const pair = this.deps.voidClos();
    return this.mb.subStructType(
      key,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        { storage: held, mutable: false },
      ],
      pair.clos,
    );
  },

  /** Declare one tick function of the void closure type; `body` receives
   * the held value already in local 1. */
  tickFn(name: string, held: ValType, body: (c: Code) => void, extraLocals: ValType[]): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const pair = this.deps.voidClos();
    const idx = this.mb.declareFunc(pair.fn, `%w.cpa.${name}`);
    this.fns.set(name, idx);
    const env = this.tickEnvT(`%w.cpa.${name}Env`, held);
    const c = new Code();
    c.localGet(0);
    c.refCast(env);
    c.structGet(env, 1);
    c.localSet(1);
    body(c);
    this.mb.setBody(idx, [held, ...extraLocals], c.bytes());
    return idx;
  },

  /** Queue tick `fn` holding the value `push` pushes. */
  emitEnqueue(c: Code, name: string, fn: number, held: ValType, push: () => void): void {
    this.mb.declareFuncRef(fn);
    c.refFunc(fn);
    push();
    c.structNew(this.tickEnvT(`%w.cpa.${name}Env`, held));
    c.call(this.deps.nextTickEnqueue());
  },

  /** endReadableNT: 'end' to every listener. */
  endTickFn(): number {
    return this.tickFn("endTick", this.streamRef(), (c) => {
      c.localGet(1);
      c.call(this.emitListHelper("emitEnd", false));
    }, []);
  },

  /** `%w.cpa.queueEnd(stream)`: ENDED, and endReadableNT queued. */
  queueEndHelper(): number {
    return this.cached("queueEnd", [this.streamRef()], [], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.i32Const(1);
      c.structSet(this.streamType(), S_ENDED);
      this.emitEnqueue(c, "endTick", this.endTickFn(), this.streamRef(), () => c.localGet(0));
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** resume_: flow() emits the chunks the stream holds (kind 6), then
   * finds the stream ended (the host's 'end' delivered)
   * and empty -> endReadable -> nextTick(endReadableNT). */
  resumeTickFn(): number {
    return this.tickFn("resumeTick", this.streamRef(), (c) => {
      const streamT = this.streamType();
      const ARR = 2;
      const N = 3;
      const I = 4;
      const heldT = this.heldArrT;
      // flow(): every held chunk to the 'data' listeners present NOW (none:
      // the chunk is gone, as in Node), in order.
      c.localGet(1);
      c.i32Const(0);
      c.structSet(streamT, S_RESUME_PENDING);
      c.localGet(1);
      c.structGet(streamT, S_HELD);
      c.localSet(ARR);
      c.localGet(1);
      c.structGet(streamT, S_HELD_N);
      c.localSet(N);
      c.localGet(1);
      c.refNull(heldT);
      c.structSet(streamT, S_HELD);
      c.localGet(1);
      c.i32Const(0);
      c.structSet(streamT, S_HELD_N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(1);
      c.localGet(ARR);
      c.localGet(I);
      c.arrayGet(heldT);
      c.call(this.emitListHelper("emitData", true));
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(1);
      c.structGet(streamT, S_EOF);
      c.localGet(1);
      c.structGet(streamT, S_ENDED);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(1);
      c.call(this.queueEndHelper());
      c.end();
    }, [{ kind: "ref", nullable: true, typeIndex: this.heldArrT }, I32, I32]);
  },

  /** flushStdio: every piped stream that is not flowing and not ended is
   * resumed (resume() -> nextTick(resume_)), stdout first. */
  flushTickFn(): number {
    return this.tickFn("flushTick", this.childRef(), (c) => {
      const childT = this.childType();
      const streamT = this.streamType();
      const ST = 2;
      c.localGet(1);
      c.i32Const(0);
      c.structSet(childT, CH_FLUSHQ);
      for (const field of [CH_OUT, CH_ERR]) {
        c.localGet(1);
        c.structGet(childT, field);
        c.localTee(ST);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.structGet(streamT, S_FLOWING);
        c.localGet(ST);
        c.structGet(streamT, S_ENDED);
        c.i32Or();
        c.localGet(ST);
        c.structGet(streamT, S_RESUMED);
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(streamT, S_RESUMED);
        c.localGet(ST);
        c.i32Const(1);
        c.structSet(streamT, S_RESUME_PENDING);
        this.emitEnqueue(c, "resumeTick", this.resumeTickFn(), this.streamRef(), () => c.localGet(ST));
        c.end();
        c.end();
      }
    }, [this.streamRef()]);
  },

  /** `%w.cpa.queueFlush(child)`: onexit's process.nextTick(flushStdio),
   * for a child with a piped stream. */
  queueFlushHelper(): number {
    return this.cached("queueFlush", [this.childRef()], [], (idx) => {
      const c = new Code();
      const childT = this.childType();
      c.localGet(0);
      c.structGet(childT, CH_OUT);
      c.refIsNull();
      c.localGet(0);
      c.structGet(childT, CH_ERR);
      c.refIsNull();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(0);
      c.i32Const(1);
      c.structSet(childT, CH_FLUSHQ);
      this.emitEnqueue(c, "flushTick", this.flushTickFn(), this.childRef(), () => c.localGet(0));
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.cpa.maybeRelease(child)`: once the exit (or the failed spawn's
   * error) is delivered and every stream has ended, RELEASE the host's
   * handle and clear its table slot. */
  maybeReleaseHelper(): number {
    return this.cached("maybeRelease", [this.childRef()], [], (idx) => {
      const c = new Code();
      const g = this.g();
      const childT = this.childType();
      c.localGet(0);
      c.structGet(childT, CH_CONSUMED);
      c.localGet(0);
      c.structGet(childT, CH_OPEN);
      c.i32Eqz();
      c.i32And();
      c.localGet(0);
      c.structGet(childT, CH_HOSTH);
      c.i32Const(1);
      c.i32GeS();
      c.i32And();
      c.ifVoid();
      c.i32Const(OP_RELEASE);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(0);
      c.structGet(childT, CH_HOSTH);
      c.i32Const(0);
      c.call(this.deps.cpCallFunc());
      c.ifVoid();
      this.trap(c);
      c.end();
      c.globalGet(g.table);
      c.localGet(0);
      c.structGet(childT, CH_HOSTH);
      c.refNull(childT);
      c.arraySet(this.tableT);
      c.localGet(0);
      c.i32Const(0);
      c.structSet(childT, CH_HOSTH);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<ChildAsyncBuilder> & PartMethods;

declare module "../childasync.js" {
  interface ChildAsyncBuilder {
    tickEnvT: (typeof cpaStreamTicksPart)["tickEnvT"];
    tickFn: (typeof cpaStreamTicksPart)["tickFn"];
    emitEnqueue: (typeof cpaStreamTicksPart)["emitEnqueue"];
    endTickFn: (typeof cpaStreamTicksPart)["endTickFn"];
    queueEndHelper: (typeof cpaStreamTicksPart)["queueEndHelper"];
    resumeTickFn: (typeof cpaStreamTicksPart)["resumeTickFn"];
    flushTickFn: (typeof cpaStreamTicksPart)["flushTickFn"];
    queueFlushHelper: (typeof cpaStreamTicksPart)["queueFlushHelper"];
    maybeReleaseHelper: (typeof cpaStreamTicksPart)["maybeReleaseHelper"];
  }
}

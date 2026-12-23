/* HostEvBuilder part: stdin's flowing state and its listeners (G2): the
 * read's start and stop, 'data' and 'end' registration, and the chunk
 * promise a for-await parks.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { STDIN_READ_START, STDIN_READ_STOP, STDIN_START_FAILED } from "./abi.js";
import { FLOW_ON, FLOW_OFF } from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevStdinFlowPart = {
  /** `%w.hev.stdinSync()` — read while not ended and (flowing, or a chunk
   * promise is parked); start or stop the host's read to match. */
  stdinSyncHelper(): number {
    return this.fn("stdinSync", [], [], (f) => {
      const c = f.c;
      const WANT = f.local(I32);
      const g = this.ig();
      c.globalGet(g.ended);
      c.i32Eqz();
      c.globalGet(g.flowing);
      c.i32Const(FLOW_ON);
      c.i32Eq();
      c.globalGet(g.waiter);
      c.refIsNull();
      c.i32Eqz();
      c.i32Or();
      c.i32And();
      c.localSet(WANT);
      this.if_(c, () => {
        c.localGet(WANT);
        c.globalGet(g.reading);
        c.i32Eqz();
        c.i32And();
      }, () => {
        c.i32Const(STDIN_READ_START);
        c.call(this.deps.stdinCallFunc());
        c.ifVoid();
        this.deps.namedTrap(c, STDIN_START_FAILED);
        c.end();
        c.i32Const(1);
        c.globalSet(g.reading);
      });
      this.if_(c, () => {
        c.localGet(WANT);
        c.i32Eqz();
        c.globalGet(g.reading);
        c.i32And();
      }, () => {
        c.i32Const(STDIN_READ_STOP);
        c.call(this.deps.stdinCallFunc());
        c.ifVoid();
        this.trap(c);
        c.end();
        c.i32Const(0);
        c.globalSet(g.reading);
      });
    });
  },

  /** `%w.hev.stdinOnData(cb, once)` — process.stdin.on / once('data'): a
   * listener resumes a stream not explicitly paused. */
  stdinOnDataHelper(): number {
    return this.fn("stdinOnData", [this.dataRef, I32], [], (f) => {
      const c = f.c;
      const CB = 0;
      const ONCE = 1;
      const g = this.ig();
      // After 'end' a listener never runs.
      c.globalGet(g.ended);
      c.ifVoid();
      c.return_();
      c.end();
      this.emitAppendG(c, f, this.dArrT, g.dl, g.dn, () => {
        c.localGet(CB);
        c.refNull(this.rlT);
        c.localGet(ONCE);
        c.i32Const(0);
        c.structNew(this.dEntT);
      });
      this.if_(c, () => {
        c.globalGet(g.flowing);
        c.i32Const(FLOW_OFF);
        c.i32Ne();
      }, () => {
        c.i32Const(FLOW_ON);
        c.globalSet(g.flowing);
      });
      c.call(this.stdinSyncHelper());
    });
  },

  /** `%w.hev.stdinOnEnd(cb, once)` — process.stdin.on / once('end'). */
  stdinOnEndHelper(): number {
    return this.fn("stdinOnEnd", [this.voidRef, I32], [], (f) => {
      const c = f.c;
      const CB = 0;
      const ONCE = 1;
      const g = this.ig();
      c.globalGet(g.ended);
      c.ifVoid();
      c.return_();
      c.end();
      this.emitAppendG(c, f, this.eArrT, g.el, g.en, () => {
        c.localGet(CB);
        c.refNull(this.rlT);
        c.localGet(ONCE);
        c.i32Const(0);
        c.structNew(this.eEntT);
      });
    });
  },

  /** Push a fresh empty bytes value (the done sentinel). */
  emitEmptyBytes(c: Code): void {
    c.i32Const(0);
    c.arrayNewDefault(this.deps.bufType());
    c.i32Const(0);
    c.i32Const(0);
    this.deps.allocBytes(c, "internal");
  },

  /** Fulfil promise local `p` with the bytes `push` leaves on the stack. */
  emitFulfil(c: Code, p: number, push: () => void): void {
    c.localGet(p);
    c.i32Const(this.deps.excObjKind);
    c.f64Const(0);
    push();
    c.i32Const(0);
    c.i32Const(1);
    c.call(this.deps.promSettle());
  },

  /** `%w.hev.stdinNextChunk() -> promise` — the for-await chunk source:
   * the next chunk, or the empty done sentinel once stdin has ended. */
  stdinNextChunkHelper(): number {
    return this.fn("stdinNextChunk", [], [this.deps.promRef()], (f) => {
      const c = f.c;
      const P = f.local(this.deps.promRef());
      const g = this.ig();
      c.call(this.deps.promMint());
      c.localSet(P);
      this.if_(c, () => c.globalGet(g.ended), () => {
        this.emitFulfil(c, P, () => this.emitEmptyBytes(c));
        c.localGet(P);
        c.return_();
      });
      this.if_(c, () => {
        c.globalGet(g.waiter);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        c.globalGet(g.waiter);
        c.return_();
      });
      c.localGet(P);
      c.globalSet(g.waiter);
      c.call(this.stdinSyncHelper());
      c.localGet(P);
    });
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    stdinSyncHelper: (typeof hevStdinFlowPart)["stdinSyncHelper"];
    stdinOnDataHelper: (typeof hevStdinFlowPart)["stdinOnDataHelper"];
    stdinOnEndHelper: (typeof hevStdinFlowPart)["stdinOnEndHelper"];
    emitEmptyBytes: (typeof hevStdinFlowPart)["emitEmptyBytes"];
    emitFulfil: (typeof hevStdinFlowPart)["emitFulfil"];
    stdinNextChunkHelper: (typeof hevStdinFlowPart)["stdinNextChunkHelper"];
  }
}

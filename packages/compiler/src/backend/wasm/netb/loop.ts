/* NetBuilder part: the event loop's net hooks: the poll phase, the
 * closing-handles phase, the pending queue's passes and the
 * liveness scan.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { I32 } from "../module.js";
import { SRC_NET, EV_HEADER_BYTES } from "./abi.js";
import { EQ_REF, S_H, S_CONNECTING, S_READING, S_WPEND, S_SPEND, S_UNREF } from "./layout.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbLoopPart = {
  /** `%w.net.poll()` — the POLL phase: every queued host event, oldest
   * first, each followed by the death check and a checkpoint (each is
   * one libuv callback into Node). A short buffer grows to the length the
   * host needs and asks again. */
  pollHelper(): number {
    return this.fn("poll", [], [], (f) => {
      const c = f.c;
      const BASE = f.local(I32);
      const LEN = f.local(I32);
      const PLEN = f.local(I32);
      const g = this.g();
      c.block();
      c.loop();
      this.deps.ensureCapacity(c, () => {
        c.globalGet(g.cap);
        c.i32Const(3);
        c.i32Add();
      });
      this.base(c, BASE);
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
      this.loadU32(c, BASE, 0);
      c.i32Const(SRC_NET);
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
      this.loadU32(c, BASE, 12);
      c.localSet(PLEN);
      c.localGet(LEN);
      c.localGet(PLEN);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.i32Ne();
      c.ifVoid();
      this.trap(c);
      c.end();
      // Every handler reads its payload (into GC values) before it runs a
      // listener or stages a request, so nothing staged later can
      // overwrite a payload still to be read.
      this.loadU32(c, BASE, 8);
      this.loadU32(c, BASE, 4);
      this.loadU32(c, BASE, 16);
      this.loadU32(c, BASE, 20);
      c.localGet(BASE);
      c.i32Const(EV_HEADER_BYTES);
      c.i32Add();
      c.localGet(PLEN);
      c.call(this.eventHelper());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.call(this.deps.reportUncaught());
      c.end();
      this.deps.checkpoint(c);
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** `%w.net.closing()` — libuv's closing-handles phase: every close
   * callback queued before it began, each followed by the death check and
   * a checkpoint. */
  closingHelper(): number {
    return this.fn("closing", [], [], (f) => {
      const c = f.c;
      const ARR = f.local(this.ref(this.tableT));
      const N = f.local(I32);
      const I = f.local(I32);
      const pair = this.deps.voidClos();
      const g = this.g();
      c.globalGet(g.closing);
      c.localSet(ARR);
      c.globalGet(g.closingN);
      c.localSet(N);
      c.refNull(this.tableT);
      c.globalSet(g.closing);
      c.i32Const(0);
      c.globalSet(g.closingN);
      // uv__make_close_pending pushes onto the head of the closing list
      // and uv__run_closing_handles walks it from the head: the handle
      // closed LAST runs FIRST.
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.i32Const(0);
        c.i32GeS();
      }, () => {
        c.localGet(ARR);
        c.localGet(I);
        c.arrayGet(this.tableT);
        c.refCast(pair.clos);
        c.localGet(ARR);
        c.localGet(I);
        c.arrayGet(this.tableT);
        c.refCast(pair.clos);
        c.structGet(pair.clos, 0);
        c.callRef(pair.fn);
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.call(this.deps.reportUncaught());
        c.end();
        this.deps.checkpoint(c);
        c.localGet(I);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
      });
    });
  },

  /** `%w.net.pending() -> i32` — one uv__run_pending pass: every socket
   * fed before the pass began, oldest first (a socket fed during the
   * pass waits for the next one). A fed socket's io callback with an
   * empty write queue is uv__drain: shutdown(2) — which the host did
   * when it accepted SHUTDOWN — then afterShutdown, which calls _final's
   * callback whatever the status; each is one callback into Node,
   * followed by the death check and a checkpoint. A socket closed since
   * it was fed left the queue with its watcher (uv__io_close); its
   * shutdown completes with ECANCELED in the closing phase. Answers
   * whether the pass found anything queued. */
  pendingHelper(): number {
    return this.fn("pending", [], [I32], (f) => {
      const c = f.c;
      const ARR = f.local(this.ref(this.tableT));
      const N = f.local(I32);
      const I = f.local(I32);
      const S = f.local(this.sockRef());
      const g = this.g();
      c.globalGet(g.pend);
      c.localSet(ARR);
      c.globalGet(g.pendN);
      c.localSet(N);
      c.refNull(this.tableT);
      c.globalSet(g.pend);
      c.i32Const(0);
      c.globalSet(g.pendN);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        c.localGet(ARR);
        c.localGet(I);
        c.arrayGet(this.tableT);
        c.refCast(this.sockType());
        c.localSet(S);
        this.if_(c, () => {
          this.sget(c, S, S_SPEND);
          this.sget(c, S, S_H);
          c.i32Const(0);
          c.i32Ne();
          c.i32And();
        }, () => {
          this.sset(c, S, S_SPEND, () => c.i32Const(0));
          c.localGet(S);
          c.refNull(this.deps.errType());
          c.call(this.onFinishHelper());
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.call(this.deps.reportUncaught());
          c.end();
          this.deps.checkpoint(c);
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.localGet(N);
      c.i32Const(0);
      c.i32Ne();
    });
  },

  /** `%w.net.pendingQueued() -> i32` — the pending queue is not empty
   * (uv__backend_timeout answers 0). */
  pendingQueuedHelper(): number {
    return this.fn("pendingQueued", [], [I32], (f) => {
      f.c.globalGet(this.g().pendN);
      f.c.i32Const(0);
      f.c.i32Ne();
    });
  },

  /** `%w.net.closingPending() -> i32` */
  closingPendingHelper(): number {
    return this.fn("closingPending", [], [I32], (f) => {
      f.c.globalGet(this.g().closingN);
      f.c.i32Const(0);
      f.c.i32Ne();
    });
  },

  /** `%w.net.alive() -> i32` — an active handle or request holds the
   * loop: a listening server, a socket reading, connecting, or with a
   * write or shutdown outstanding, a lookup in flight, or a handle still
   * to close. */
  aliveHelper(): number {
    return this.fn("alive", [], [I32], (f) => {
      const c = f.c;
      const I = f.local(I32);
      const O = f.local(EQ_REF);
      const S = f.local(this.sockRef());
      const g = this.g();
      this.if_(c, () => {
        c.globalGet(g.closingN);
        c.globalGet(g.resolving);
        c.i32Or();
      }, () => {
        c.i32Const(1);
        c.return_();
      });
      this.if_(c, () => {
        c.globalGet(g.table);
        c.refIsNull();
      }, () => {
        c.i32Const(0);
        c.return_();
      });
      this.while_(c, () => {
        c.localGet(I);
        c.globalGet(g.table);
        c.arrayLen();
        c.i32LtU();
      }, () => {
        c.globalGet(g.table);
        c.localGet(I);
        c.arrayGet(this.tableT);
        c.localSet(O);
        this.if_(c, () => this.isSrv(c, O), () => {
          c.i32Const(1);
          c.return_();
        });
        // INC-29 U4: a bound, ref'd UDP socket (dgram.ts).
        if (this.deps.dgram !== undefined) {
          const dg = this.deps.dgram;
          this.if_(c, () => {
            c.localGet(O);
            c.refTest(dg.type());
          }, () => {
            this.if_(c, () => {
              c.localGet(O);
              c.refCast(dg.type());
              c.call(dg.alive());
            }, () => {
              c.i32Const(1);
              c.return_();
            });
          });
        }
        this.if_(c, () => this.isSock(c, O), () => {
          c.localGet(O);
          c.refCast(this.sockType());
          c.localSet(S);
          this.if_(c, () => {
            this.sget(c, S, S_H);
            c.localGet(I);
            c.i32Eq();
            this.sget(c, S, S_READING);
            // INC-29 U2: an unref'd handle's reading does not hold the loop
            // (its requests still do).
            if (this.deps.http !== undefined) {
              this.sget(c, S, S_UNREF);
              c.i32Eqz();
              c.i32And();
            }
            this.sget(c, S, S_CONNECTING);
            c.i32Or();
            this.sget(c, S, S_WPEND);
            c.i32Or();
            this.sget(c, S, S_SPEND);
            c.i32Or();
            c.i32And();
          }, () => {
            c.i32Const(1);
            c.return_();
          });
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      c.i32Const(0);
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    pollHelper: (typeof netbLoopPart)["pollHelper"];
    closingHelper: (typeof netbLoopPart)["closingHelper"];
    pendingHelper: (typeof netbLoopPart)["pendingHelper"];
    pendingQueuedHelper: (typeof netbLoopPart)["pendingQueuedHelper"];
    closingPendingHelper: (typeof netbLoopPart)["closingPendingHelper"];
    aliveHelper: (typeof netbLoopPart)["aliveHelper"];
  }
}

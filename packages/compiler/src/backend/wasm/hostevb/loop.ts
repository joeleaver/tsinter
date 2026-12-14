/* HostEvBuilder part: the event loop's hooks: the foreign-source
 * dispatcher, the poll phase and the liveness term.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { EV_HEADER_BYTES, SRC_SIGNAL, SRC_WATCH, SRC_STDIN } from "./abi.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevLoopPart = {
  /* ── the foreign-source dispatcher and the poll phase ──────────────── */

  /** `%w.hev.dispatch(base, len)` — one evPoll record of a source this
   * builder owns (abi.ts sources 3-5), already read into the stage at
   * `base` (`len` bytes). Each handler reads what it needs from the record
   * before it runs a listener, so nothing staged later can overwrite it.
   * Any record out of shape is the named trap. */
  dispatchHelper(): number {
    return this.fn("dispatch", [I32, I32], [], (f) => {
      const c = f.c;
      const BASE = 0;
      const LEN = 1;
      const SRC = f.local(I32);
      const KIND = f.local(I32);
      const PLEN = f.local(I32);
      this.loadU32(c, BASE, 0);
      c.localSet(SRC);
      this.loadU32(c, BASE, 8);
      c.localSet(KIND);
      this.loadU32(c, BASE, 12);
      c.localSet(PLEN);
      this.if_(c, () => {
        c.localGet(LEN);
        c.localGet(PLEN);
        c.i32Const(EV_HEADER_BYTES);
        c.i32Add();
        c.i32Ne();
      }, () => this.trap(c));
      c.block();
      if (this.deps.signals) {
        // Source 3: SIGNAL (kind 1, no payload, b = 0).
        this.if_(c, () => {
          c.localGet(SRC);
          c.i32Const(SRC_SIGNAL);
          c.i32Eq();
        }, () => {
          this.if_(c, () => {
            c.localGet(KIND);
            c.i32Const(1);
            c.i32Ne();
            c.localGet(PLEN);
            c.i32Or();
            this.loadU32(c, BASE, 20);
            c.i32Or();
          }, () => this.trap(c));
          this.loadU32(c, BASE, 4);
          this.loadU32(c, BASE, 16);
          c.call(this.sigDeliverHelper());
          c.br(1);
        });
      }
      if (this.deps.watch) {
        // Source 4: a watch EVENT or ERROR.
        this.if_(c, () => {
          c.localGet(SRC);
          c.i32Const(SRC_WATCH);
          c.i32Eq();
        }, () => {
          c.localGet(BASE);
          c.localGet(KIND);
          c.localGet(PLEN);
          c.call(this.watchEventHelper());
          c.br(1);
        });
      }
      if (this.deps.stdin) {
        // Source 5: stdin's DATA, EOF or READ_ERROR.
        this.if_(c, () => {
          c.localGet(SRC);
          c.i32Const(SRC_STDIN);
          c.i32Eq();
        }, () => {
          c.localGet(KIND);
          c.localGet(BASE);
          c.localGet(PLEN);
          c.call(this.stdinEventHelper());
          c.br(1);
        });
      }
      this.trap(c);
      c.end();
    });
  },

  /** `%w.hev.poll()` — the POLL phase of an event module that is neither a
   * child_process nor a net module: every queued host event, oldest first
   * (abi.ts, evPoll). A short buffer grows to the length the host needs and
   * asks again; the event is never dropped. */
  pollHelper(): number {
    return this.fn("poll", [], [], (f) => {
      const c = f.c;
      const BASE = f.local(I32);
      const LEN = f.local(I32);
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
      c.localGet(BASE);
      c.localGet(LEN);
      c.call(this.dispatchHelper());
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** Pushes an i32, nonzero while a surface of this builder holds the loop.
   * Signals never do (Node unrefs the wrap); an open watcher does, and so
   * does stdin while it reads. */
  emitAlive(c: Code): void {
    let terms = 0;
    if (this.deps.watch) {
      c.globalGet(this.wg().open);
      terms++;
    }
    if (this.deps.stdin) {
      c.globalGet(this.ig().reading);
      if (terms > 0) c.i32Or();
      terms++;
    }
    if (terms === 0) c.i32Const(0);
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    dispatchHelper: (typeof hevLoopPart)["dispatchHelper"];
    pollHelper: (typeof hevLoopPart)["pollHelper"];
    emitAlive: (typeof hevLoopPart)["emitAlive"];
  }
}

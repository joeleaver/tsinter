/* HostEvBuilder part: process signal listeners (G1): the globals, a
 * signal's state, start and stop of the host subscription, on / once,
 * off and a delivery (process.emit over a copy of the listeners).
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { F64, I32 } from "../module.js";
import { EV_FIRST_CAPACITY, SIG_START, SIG_STOP, SIG_TABLE_LEN } from "./abi.js";
import { E_CB, E_ONCE, E_FIRED, SG_HANDLE, SG_N, SG_LIST } from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevSignalsPart = {
  g(): { cap: number; sigTab: number } {
    if (this.globalsField === null) {
      const tabT = this.sigTabT;
      this.globalsField = {
        cap: this.mb.addGlobal(I32, true, (w) => {
          w.u8(0x41);
          w.sleb(EV_FIRST_CAPACITY);
        }),
        sigTab: this.mb.addGlobal(this.ref(tabT), true, (w) => {
          w.u8(0xd0);
          w.sleb(tabT);
        }),
      };
    }
    return this.globalsField;
  },

  /* ── signals (G1) ──────────────────────────────────────────────────── */

  /** `%w.hev.sigState(signum) -> sig` — the signal's state, made on first
   * use (the table too). */
  sigStateHelper(): number {
    return this.fn("sigState", [I32], [this.ref(this.sigT)], (f) => {
      const c = f.c;
      const SIG = 0;
      const ST = f.local(this.ref(this.sigT));
      const g = this.g();
      this.if_(c, () => {
        c.globalGet(g.sigTab);
        c.refIsNull();
      }, () => {
        c.i32Const(SIG_TABLE_LEN);
        c.arrayNewDefault(this.sigTabT);
        c.globalSet(g.sigTab);
      });
      // The front end bakes a Linux number; anything outside the table is a
      // compiler bug, not a program outcome.
      this.if_(c, () => {
        c.localGet(SIG);
        c.i32Const(SIG_TABLE_LEN);
        c.i32GeU();
      }, () => c.unreachable());
      c.globalGet(g.sigTab);
      c.localGet(SIG);
      c.arrayGet(this.sigTabT);
      c.localTee(ST);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(4);
      c.arrayNewDefault(this.entArrT);
      c.structNew(this.sigT);
      c.localSet(ST);
      c.globalGet(g.sigTab);
      c.localGet(SIG);
      c.localGet(ST);
      c.arraySet(this.sigTabT);
      c.end();
      c.localGet(ST);
    });
  },

  /** `%w.hev.sigStop(st)` — the last listener left: the subscription stops
   * (Node's stopListeningIfSignal; the host drops anything it queued for
   * the handle). */
  sigStopHelper(): number {
    return this.fn("sigStop", [this.ref(this.sigT)], [], (f) => {
      const c = f.c;
      const ST = 0;
      this.if_(c, () => {
        c.localGet(ST);
        c.structGet(this.sigT, SG_N);
        c.i32Eqz();
        c.localGet(ST);
        c.structGet(this.sigT, SG_HANDLE);
        c.i32Const(0);
        c.i32Ne();
        c.i32And();
      }, () => {
        c.i32Const(SIG_STOP);
        c.localGet(ST);
        c.structGet(this.sigT, SG_HANDLE);
        c.call(this.deps.sigCallFunc());
        // STOP answers 0; anything else is a host failure.
        c.ifVoid();
        this.trap(c);
        c.end();
        c.localGet(ST);
        c.i32Const(0);
        c.structSet(this.sigT, SG_HANDLE);
      });
    });
  },

  /** `%w.hev.sigRemoveAt(st, i)` — splice entry i out of the live array. */
  sigRemoveAtHelper(): number {
    return this.fn("sigRemoveAt", [this.ref(this.sigT), I32], [], (f) => {
      const c = f.c;
      const ST = 0;
      const I = 1;
      const LIST = f.local(this.ref(this.entArrT));
      const N = f.local(I32);
      c.localGet(ST);
      c.structGet(this.sigT, SG_LIST);
      c.localSet(LIST);
      c.localGet(ST);
      c.structGet(this.sigT, SG_N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(N);
      // list[i .. n-1) = list[i+1 .. n)
      this.if_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        c.localGet(LIST);
        c.localGet(I);
        c.localGet(LIST);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localGet(N);
        c.localGet(I);
        c.i32Sub();
        c.arrayCopy(this.entArrT, this.entArrT);
      });
      c.localGet(LIST);
      c.localGet(N);
      c.refNull(this.entT);
      c.arraySet(this.entArrT);
      c.localGet(ST);
      c.localGet(N);
      c.structSet(this.sigT, SG_N);
      c.localGet(ST);
      c.call(this.sigStopHelper());
    });
  },

  /** `%w.hev.sigOn(signo, cb, once)` — process.on / process.once. */
  sigOnHelper(): number {
    return this.fn("sigOn", [F64, this.voidRef, I32], [], (f) => {
      const c = f.c;
      const SIGNO = 0;
      const CB = 1;
      const ONCE = 2;
      const ST = f.local(this.ref(this.sigT));
      const LIST = f.local(this.ref(this.entArrT));
      const N = f.local(I32);
      const NL = f.local(this.ref(this.entArrT));
      const H = f.local(I32);
      c.localGet(SIGNO);
      c.i32TruncF64S();
      c.call(this.sigStateHelper());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.sigT, SG_LIST);
      c.localSet(LIST);
      c.localGet(ST);
      c.structGet(this.sigT, SG_N);
      c.localSet(N);
      // Grow by copy when full.
      this.if_(c, () => {
        c.localGet(N);
        c.localGet(LIST);
        c.arrayLen();
        c.i32GeU();
      }, () => {
        c.localGet(N);
        c.i32Const(1);
        c.i32Shl();
        c.i32Const(4);
        c.i32Add();
        c.arrayNewDefault(this.entArrT);
        c.localSet(NL);
        c.localGet(NL);
        c.i32Const(0);
        c.localGet(LIST);
        c.i32Const(0);
        c.localGet(N);
        c.arrayCopy(this.entArrT, this.entArrT);
        c.localGet(NL);
        c.localSet(LIST);
        c.localGet(ST);
        c.localGet(LIST);
        c.structSet(this.sigT, SG_LIST);
      });
      c.localGet(LIST);
      c.localGet(N);
      c.localGet(CB);
      c.localGet(ONCE);
      c.i32Const(0);
      c.structNew(this.entT);
      c.arraySet(this.entArrT);
      c.localGet(ST);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.structSet(this.sigT, SG_N);
      // The first listener starts the subscription.
      this.if_(c, () => {
        c.localGet(ST);
        c.structGet(this.sigT, SG_HANDLE);
        c.i32Eqz();
      }, () => {
        c.i32Const(SIG_START);
        c.localGet(SIGNO);
        c.i32TruncF64S();
        c.call(this.deps.sigCallFunc());
        c.localTee(H);
        c.i32Const(0);
        c.i32LeS();
        c.ifVoid();
        // uv_signal_start fails only for a number the kernel rejects; the
        // front end admits SIGINT and SIGTERM alone.
        this.trap(c);
        c.end();
        c.localGet(ST);
        c.localGet(H);
        c.structSet(this.sigT, SG_HANDLE);
      });
    });
  },

  /** `%w.hev.sigOff(signo, cb)` — process.off / process.removeListener:
   * the LAST registration of `cb` leaves. */
  sigOffHelper(): number {
    return this.fn("sigOff", [F64, this.voidRef], [], (f) => {
      const c = f.c;
      const SIGNO = 0;
      const CB = 1;
      const ST = f.local(this.ref(this.sigT));
      const I = f.local(I32);
      c.localGet(SIGNO);
      c.i32TruncF64S();
      c.call(this.sigStateHelper());
      c.localSet(ST);
      c.localGet(ST);
      c.structGet(this.sigT, SG_N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(ST);
      c.structGet(this.sigT, SG_LIST);
      c.localGet(I);
      c.arrayGet(this.entArrT);
      c.structGet(this.entT, E_CB);
      c.localGet(CB);
      c.refEq();
      c.ifVoid();
      c.localGet(ST);
      c.localGet(I);
      c.call(this.sigRemoveAtHelper());
      c.br(2);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
    });
  },

  /** `%w.hev.sigDeliver(handle, signum)` — one SIGNAL record:
   * process.emit(signal) over a copy of the listener array, then ONE
   * checkpoint. */
  sigDeliverHelper(): number {
    return this.fn("sigDeliver", [I32, I32], [], (f) => {
      const c = f.c;
      const H = 0;
      const SIG = 1;
      const ST = f.local(this.ref(this.sigT));
      const SNAP = f.local(this.ref(this.entArrT));
      const N = f.local(I32);
      const I = f.local(I32);
      const J = f.local(I32);
      const E = f.local(this.ref(this.entT));
      const CB = f.local(this.voidRef);
      const g = this.g();
      // The record must name a live subscription of this module: the host
      // drops a handle's records at STOP.
      this.if_(c, () => {
        c.globalGet(g.sigTab);
        c.refIsNull();
        c.localGet(SIG);
        c.i32Const(SIG_TABLE_LEN);
        c.i32GeU();
        c.i32Or();
      }, () => this.trap(c));
      c.globalGet(g.sigTab);
      c.localGet(SIG);
      c.arrayGet(this.sigTabT);
      c.localTee(ST);
      c.refIsNull();
      c.ifVoid();
      this.trap(c);
      c.end();
      this.if_(c, () => {
        c.localGet(H);
        c.i32Eqz();
        c.localGet(ST);
        c.structGet(this.sigT, SG_HANDLE);
        c.localGet(H);
        c.i32Ne();
        c.i32Or();
      }, () => this.trap(c));
      // The copy (Node's arrayClone).
      c.localGet(ST);
      c.structGet(this.sigT, SG_N);
      c.localTee(N);
      c.arrayNewDefault(this.entArrT);
      c.localSet(SNAP);
      c.localGet(SNAP);
      c.i32Const(0);
      c.localGet(ST);
      c.structGet(this.sigT, SG_LIST);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(this.entArrT, this.entArrT);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        c.localGet(SNAP);
        c.localGet(I);
        c.arrayGet(this.entArrT);
        c.localTee(E);
        c.structGet(this.entT, E_CB);
        c.localSet(CB);
        c.block();
        this.if_(c, () => {
          c.localGet(E);
          c.structGet(this.entT, E_ONCE);
        }, () => {
          // onceWrapper: a nested emission already ran it.
          c.localGet(E);
          c.structGet(this.entT, E_FIRED);
          c.brIf(1);
          c.localGet(E);
          c.i32Const(1);
          c.structSet(this.entT, E_FIRED);
          // removeListener(type, wrapFn): by the entry's own identity, from
          // the end; a no-op when off() already removed it.
          c.localGet(ST);
          c.structGet(this.sigT, SG_N);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(J);
          c.block();
          c.loop();
          c.localGet(J);
          c.i32Const(0);
          c.i32LtS();
          c.brIf(1);
          c.localGet(ST);
          c.structGet(this.sigT, SG_LIST);
          c.localGet(J);
          c.arrayGet(this.entArrT);
          c.localGet(E);
          c.refEq();
          c.ifVoid();
          c.localGet(ST);
          c.localGet(J);
          c.call(this.sigRemoveAtHelper());
          c.br(2);
          c.end();
          c.localGet(J);
          c.i32Const(1);
          c.i32Sub();
          c.localSet(J);
          c.br(0);
          c.end();
          c.end();
        });
        this.callVoid(c, CB);
        this.deathCheck(c);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      this.deps.checkpoint(c);
    });
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    g: (typeof hevSignalsPart)["g"];
    sigStateHelper: (typeof hevSignalsPart)["sigStateHelper"];
    sigStopHelper: (typeof hevSignalsPart)["sigStopHelper"];
    sigRemoveAtHelper: (typeof hevSignalsPart)["sigRemoveAtHelper"];
    sigOnHelper: (typeof hevSignalsPart)["sigOnHelper"];
    sigOffHelper: (typeof hevSignalsPart)["sigOffHelper"];
    sigDeliverHelper: (typeof hevSignalsPart)["sigDeliverHelper"];
  }
}

/* DgramBuilder part: a socket's listener lists (lib/events.js's on,
 * once, emit and remove) and the 'error' emit.
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { A, type X } from "../asm.js";
import { F64, I32, type ValType } from "../module.js";
import { EQ_REF, U_QUEUE, U_QN, U_QSET, U_LSUCC, type UList, DGRAM_LISTS } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramListenersPart = {
  /* ── listener lists (lib/events.js's on / once / emit / remove) ────── */

  pairOf(arg: UList["arg"]): { clos: number; fn: number } {
    return arg === "void" ? this.deps.voidClos() : arg === "err" ? this.deps.errClos() : this.deps.msgClos();
  },

  argTypes(arg: UList["arg"]): ValType[] {
    return arg === "void" ? [] : arg === "err" ? [this.errRef] : [this.bytesRef, this.strRef, this.strRef, F64, F64];
  },

  /** `(udp, clos, once, prepend)` */
  addFn(spec: UList): number {
    const T = this.udpT();
    return this.fn(`add.${spec.arr}`, [this.udpRef(), EQ_REF, I32, I32], [], (f, $) => {
      const [O, CL, ONCE, PRE] = [0, 1, 2, 3];
      const NA = f.local(this.ref(this.entArrT));
      const arr = $.get(T, spec.arr, $.l(O));
      const n = $.get(T, spec.arr + 1, $.l(O));
      $.if($.isNull(arr), () => $.set(T, spec.arr, $.l(O), $.anew(this.entArrT, $.i(4))));
      $.if($.geU(n, $.alen(arr)), () => {
        $.put(NA, $.anew(this.entArrT, $.shl($.alen(arr), $.i(1))));
        $.do($.l(NA), $.i(0), arr, $.i(0), n);
        f.c.arrayCopy(this.entArrT, this.entArrT);
        $.set(T, spec.arr, $.l(O), $.l(NA));
      });
      const ent = $.new_(this.entT, $.l(CL), $.l(ONCE), $.i(0));
      $.if($.l(PRE), () => {
        $.do(arr, $.i(1), arr, $.i(0), n);
        f.c.arrayCopy(this.entArrT, this.entArrT);
        $.aset(this.entArrT, arr, $.i(0), ent);
      }, () => $.aset(this.entArrT, arr, n, ent));
      $.set(T, spec.arr + 1, $.l(O), $.add(n, $.i(1)));
    });
  },

  /** `(udp, entOrClos)` — remove the last matching entry. */
  removeFn(spec: UList): number {
    const T = this.udpT();
    return this.fn(`remove.${spec.arr}`, [this.udpRef(), EQ_REF], [], (f, $) => {
      const [O, V] = [0, 1];
      const I = f.local(I32);
      const E = f.local(this.ref(this.entT));
      const arr = $.get(T, spec.arr, $.l(O));
      const n = $.get(T, spec.arr + 1, $.l(O));
      $.put(I, n);
      $.while($.gt($.l(I), $.i(0)), () => {
        $.put(I, $.sub($.l(I), $.i(1)));
        $.put(E, $.aget(this.entArrT, arr, $.l(I)));
        $.if($.or($.refEq($.l(E), $.l(V)), $.refEq($.get(this.entT, 0, $.l(E)), $.l(V))), () => {
          $.do(arr, $.l(I), arr, $.add($.l(I), $.i(1)), $.sub($.sub(n, $.l(I)), $.i(1)));
          f.c.arrayCopy(this.entArrT, this.entArrT);
          $.set(T, spec.arr + 1, $.l(O), $.sub(n, $.i(1)));
          $.aset(this.entArrT, arr, n, $.nul(this.entT));
          $.ret();
        });
      });
    });
  },

  /** `(udp[, args]) -> i32` — emit; an 'error' with no listener throws. */
  emitFn(spec: UList): number {
    const T = this.udpT();
    const argT = this.argTypes(spec.arg);
    return this.fn(`emit.${spec.arr}`, [this.udpRef(), ...argT], [I32], (f, $) => {
      const O = 0;
      const N = f.local(I32);
      const I = f.local(I32);
      const SNAP = f.local(this.ref(this.entArrT));
      const E = f.local(this.ref(this.entT));
      const pair = this.pairOf(spec.arg);
      const c = f.c;
      $.put(N, $.get(T, spec.arr + 1, $.l(O)));
      $.if($.eq($.l(N), $.i(0)), () => {
        if (spec.arg === "err") {
          c.localGet(1);
          this.deps.throwStack(c);
        }
        $.ret($.i(0));
      });
      $.put(SNAP, $.anew(this.entArrT, $.l(N)));
      $.do($.l(SNAP), $.i(0), $.get(T, spec.arr, $.l(O)), $.i(0), $.l(N));
      c.arrayCopy(this.entArrT, this.entArrT);
      $.while($.lt($.l(I), $.l(N)), () => {
        $.put(E, $.aget(this.entArrT, $.l(SNAP), $.l(I)));
        $.put(I, $.add($.l(I), $.i(1)));
        c.block();
        $.if($.get(this.entT, 1, $.l(E)), () => {
          $.do($.get(this.entT, 2, $.l(E)));
          c.brIf(1);
          $.set(this.entT, 2, $.l(E), $.i(1));
          $.run(this.removeFn(spec), $.l(O), $.l(E));
        });
        $.do($.cast(pair.clos, $.get(this.entT, 0, $.l(E))));
        for (let a = 0; a < argT.length; a++) c.localGet(1 + a);
        $.do($.get(pair.clos, 0, $.cast(pair.clos, $.get(this.entT, 0, $.l(E)))));
        c.callRef(pair.fn);
        $.if($.g(this.deps.excKind()), () => $.ret($.i(1)));
        c.end();
      });
      $.do($.i(1));
    });
  },

  on($: A, spec: UList, o: X, clos: X, once = false): void {
    $.run(this.addFn(spec), o, clos, $.i(once ? 1 : 0), $.i(0));
  },

  /** emit('error', err), its errorMonitor first (enqueue's onListenError:
   * the queue is dropped with its 'listening' listener). */
  emitErrorFn(): number {
    return this.fn("emitError", [this.udpRef(), this.errRef], [], (f, $) => {
      const [U, ERR] = [0, 1];
      $.if($.get(this.udpT(), U_QSET, $.l(U)), () => {
        $.run(this.removeFn(DGRAM_LISTS.LISTENING), $.l(U), $.get(this.udpT(), U_LSUCC, $.l(U)));
        $.set(this.udpT(), U_QSET, $.l(U), $.i(0));
        $.set(this.udpT(), U_QUEUE, $.l(U), $.nul(this.eqArrT));
        $.set(this.udpT(), U_QN, $.l(U), $.i(0));
      });
      $.drop($.call(this.emitFn(DGRAM_LISTS.ERROR), $.l(U), $.l(ERR)));
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    pairOf: (typeof dgramListenersPart)["pairOf"];
    argTypes: (typeof dgramListenersPart)["argTypes"];
    addFn: (typeof dgramListenersPart)["addFn"];
    removeFn: (typeof dgramListenersPart)["removeFn"];
    emitFn: (typeof dgramListenersPart)["emitFn"];
    on: (typeof dgramListenersPart)["on"];
    emitErrorFn: (typeof dgramListenersPart)["emitErrorFn"];
  }
}

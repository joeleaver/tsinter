/* IdnaBuilder part: code-point buffers: a new one, push, read, write,
 * length, slice, equality, the all-ASCII test and the conversion to
 * bytes.
 *
 * Installed on IdnaBuilder.prototype by installPart (url-idna.ts). */
import { type A, type X } from "../asm.js";
import { I32 } from "../module.js";
import { CB_A, CB_N } from "./layout.js";
import type { IdnaBuilder } from "../url-idna.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const idnaCpbufPart = {
  /* ── code-point buffers ───────────────────────────────────────────── */

  cbNew($: A, cap: X): X {
    return $.new_(this.CB, $.anew(this.I32A, cap), $.i(0));
  },

  cbPushFn(): number {
    return this.fn("cbPush", [this.cbRef, I32], [], (f, $) => {
      const [O, V] = [0, 1];
      const N = f.local(I32);
      const NA = f.local(this.ref(this.I32A));
      $.put(N, $.get(this.CB, CB_N, $.l(O)));
      $.if($.ge($.l(N), $.alen($.get(this.CB, CB_A, $.l(O)))), () => {
        $.put(NA, $.anew(this.I32A, $.add($.mul($.l(N), $.i(2)), $.i(8))));
        $.do($.l(NA), $.i(0), $.get(this.CB, CB_A, $.l(O)), $.i(0), $.l(N));
        $.c.arrayCopy(this.I32A, this.I32A);
        $.set(this.CB, CB_A, $.l(O), $.l(NA));
      });
      $.aset(this.I32A, $.get(this.CB, CB_A, $.l(O)), $.l(N), $.l(V));
      $.set(this.CB, CB_N, $.l(O), $.add($.l(N), $.i(1)));
    });
  },

  cpush($: A, cb: X, v: X): void {
    $.run(this.cbPushFn(), cb, v);
  },

  cat($: A, cb: X, i: X): X {
    return $.aget(this.I32A, $.get(this.CB, CB_A, cb), i);
  },

  cset($: A, cb: X, i: X, v: X): void {
    $.aset(this.I32A, $.get(this.CB, CB_A, cb), i, v);
  },

  clen($: A, cb: X): X {
    return $.get(this.CB, CB_N, cb);
  },

  /** cb[from, to) as a fresh buffer */
  cbSliceFn(): number {
    return this.fn("cbSlice", [this.cbRef, I32, I32], [this.cbRef], (f, $) => {
      const [S, F, T] = [0, 1, 2];
      const R = f.local(this.cbRef);
      const I = f.local(I32);
      $.put(R, this.cbNew($, $.add($.sub($.l(T), $.l(F)), $.i(1))));
      $.for(I, $.l(F), $.l(T), () => this.cpush($, $.l(R), this.cat($, $.l(S), $.l(I))));
      $.do($.l(R));
    });
  },

  cbEqFn(): number {
    return this.fn("cbEq", [this.cbRef, this.cbRef], [I32], (f, $) => {
      const [A_, B_] = [0, 1];
      const I = f.local(I32);
      $.if($.ne(this.clen($, $.l(A_)), this.clen($, $.l(B_))), () => $.ret($.i(0)));
      $.for(I, $.i(0), this.clen($, $.l(A_)), () => $.if($.ne(this.cat($, $.l(A_), $.l(I)), this.cat($, $.l(B_), $.l(I))), () => $.ret($.i(0))));
      $.do($.i(1));
    });
  },

  cbAsciiFn(): number {
    return this.fn("cbAscii", [this.cbRef], [I32], (f, $) => {
      const I = f.local(I32);
      $.for(I, $.i(0), this.clen($, $.l(0)), () => $.if($.geU(this.cat($, $.l(0), $.l(I)), $.i(0x80)), () => $.ret($.i(0))));
      $.do($.i(1));
    });
  },

  /** ob-like byte output: we reuse a code-point buffer of bytes, converted
   * to bytes at the end. */
  cbToBytesFn(): number {
    return this.fn("cbToBytes", [this.cbRef], [this.bRef], (f, $) => {
      const R = f.local(this.bRef);
      const I = f.local(I32);
      $.put(R, $.anew(this.B8, this.clen($, $.l(0))));
      $.for(I, $.i(0), this.clen($, $.l(0)), () => $.aset(this.B8, $.l(R), $.l(I), this.cat($, $.l(0), $.l(I))));
      $.do($.l(R));
    });
  },
} satisfies ThisType<IdnaBuilder> & PartMethods;

declare module "../url-idna.js" {
  interface IdnaBuilder {
    cbNew: (typeof idnaCpbufPart)["cbNew"];
    cbPushFn: (typeof idnaCpbufPart)["cbPushFn"];
    cpush: (typeof idnaCpbufPart)["cpush"];
    cat: (typeof idnaCpbufPart)["cat"];
    cset: (typeof idnaCpbufPart)["cset"];
    clen: (typeof idnaCpbufPart)["clen"];
    cbSliceFn: (typeof idnaCpbufPart)["cbSliceFn"];
    cbEqFn: (typeof idnaCpbufPart)["cbEqFn"];
    cbAsciiFn: (typeof idnaCpbufPart)["cbAsciiFn"];
    cbToBytesFn: (typeof idnaCpbufPart)["cbToBytesFn"];
  }
}

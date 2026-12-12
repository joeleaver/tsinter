/* CollationBuilder part: a code point's lookups (its ENTRY and its
 * decomposition) and appending collation elements to a buffer.
 *
 * Installed on CollationBuilder.prototype by installPart (collation.ts). */
import { type A, I32, type X } from "../asm.js";
import { COLL_R, COLL_R1, COLL_R2 } from "../collation-tables.js";
import { HAN_BASE, MID_BASE, IMPLICIT_BASE, HIGH_BASE, COMMON_ST } from "./layout.js";
import type { CollationBuilder } from "../collation.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const collElementsPart = {
  /* ── lookups ──────────────────────────────────────────────────────── */

  ceOf(): number {
    return this.fn("ce", [I32], [I32], (_f, $) => {
      const T = this.I32A;
      $.do($.aget(T, $.g(this.g.ceEnt), $.add($.aget(T, $.g(this.g.ceIdx), $.shrU($.l(0), $.i(7))), $.and($.l(0), $.i(127)))));
    });
  },

  /** ccc | n << 8 | off << 11; nothing below U+00C0 decomposes or combines */
  nfdOf(): number {
    return this.fn("nfd", [I32], [I32], (_f, $) => {
      const T = this.I32A;
      $.if($.ltU($.l(0), $.i(0xc0)), () => $.ret($.i(0)));
      $.do($.aget(T, $.g(this.g.nfdEnt), $.add($.aget(T, $.g(this.g.nfdIdx), $.shrU($.l(0), $.i(7))), $.and($.l(0), $.i(127)))));
    });
  },

  /* ── collation elements ───────────────────────────────────────────── */

  /** Append the CE (p, st) to the buffer O (O[0] = the next free slot,
   * from 1), growing it; answers the buffer. */
  push(): number {
    return this.fn("push", [this.ref(this.I32A), I32, I32], [this.ref(this.I32A)], (f, $) => {
      const T = this.I32A;
      const [O, P, ST] = [0, 1, 2];
      const N = f.local(I32);
      const NO = f.local(this.ref(T));
      $.put(N, $.aget(T, $.l(O), $.i(0)));
      $.if($.ge($.add($.l(N), $.i(2)), $.alen($.l(O))), () => {
        $.put(NO, $.anew(T, $.add($.shl($.alen($.l(O)), $.i(1)), $.i(4))));
        $.c.localGet(NO);
        $.c.i32Const(0);
        $.c.localGet(O);
        $.c.i32Const(0);
        $.c.localGet(N);
        $.c.arrayCopy(T, T);
        $.put(O, $.l(NO));
      });
      $.aset(T, $.l(O), $.l(N), $.l(P));
      $.aset(T, $.l(O), $.add($.l(N), $.i(1)), $.l(ST));
      $.aset(T, $.l(O), $.i(0), $.add($.l(N), $.i(2)));
      $.do($.l(O));
    });
  },

  /** A packed CE's runtime primary: explicit ranks keep their order, with
   * Han (HAN_BASE + rank), the one explicit weight between Han and the
   * implicit weights (MID_BASE + P), the implicit weights (IMPLICIT_BASE +
   * cp) and the explicit weights above them (HIGH_BASE + P) where ICU
   * places them. */
  prim(): number {
    return this.fn("prim", [I32], [I32], (_f, $) => {
      const P = (): X => $.l(0);
      $.if($.leU(P(), $.i(COLL_R1)), () => $.ret(P()));
      $.if($.leU(P(), $.i(COLL_R2)), () => $.ret($.add(P(), $.i(MID_BASE))));
      $.if($.leU(P(), $.i(COLL_R)), () => $.ret($.add(P(), $.i(HIGH_BASE))));
      $.do($.add($.sub(P(), $.i(COLL_R + 1)), $.i(HAN_BASE)));
    });
  },

  pushPacked($: A, O: number, ce: X): void {
    $.put(O, $.call(this.push(), $.l(O), $.call(this.prim(), $.shrU(ce, $.i(14))), $.and(ce, $.i(0x3fff))));
  },

  /** The CEs of an ENTRY (not a CTR record) for code point cp. */
  pushEntry(): number {
    return this.fn("pushEntry", [this.ref(this.I32A), I32, I32], [this.ref(this.I32A)], (f, $) => {
      const [O, E, CP] = [0, 1, 2];
      const K = f.local(I32);
      const OFF = f.local(I32);
      $.if($.not($.l(E)), () => $.ret($.call(this.push(), $.l(O), $.add($.l(CP), $.i(IMPLICIT_BASE)), $.i(COMMON_ST))));
      $.if($.not($.and($.l(E), $.i(3))), () =>
        $.ret($.call(this.push(), $.l(O), $.add($.shrU($.l(E), $.i(2)), $.i(HAN_BASE - 1)), $.i(COMMON_ST))),
      );
      $.if($.eq($.and($.l(E), $.i(3)), $.i(1)), () => {
        this.pushPacked($, O, $.shrU($.l(E), $.i(2)));
        $.ret($.l(O));
      });
      $.put(OFF, $.shrU($.l(E), $.i(7)));
      $.for(K, $.i(0), $.and($.shrU($.l(E), $.i(2)), $.i(31)), () =>
        this.pushPacked($, O, $.aget(this.I32A, $.g(this.g.pool), $.add($.l(OFF), $.l(K)))),
      );
      $.do($.l(O));
    });
  },

  /** Whether the CTR record at `at` has a contraction ending in a
   * non-starter (ICU's CONTRACT_TRAILING_CCC). */
  ctrTrailing(): number {
    return this.fn("ctrTrailing", [I32], [I32], (f, $) => {
      const AT = 0;
      const K = f.local(I32);
      const CB = f.local(I32);
      const X = f.local(I32);
      const R = f.local(I32);
      const ctr = (i: X): X => $.aget(this.I32A, $.g(this.g.ctr), i);
      $.put(CB, $.add($.l(AT), $.add($.i(3), $.shl(ctr($.add($.l(AT), $.i(1))), $.i(1)))));
      $.for(K, $.i(0), ctr($.add($.l(AT), $.i(2))), () => {
        $.put(X, ctr($.add($.l(CB), $.add($.mul($.l(K), $.i(3)), $.i(1)))));
        $.if($.not($.l(X)), () => $.put(X, ctr($.add($.l(CB), $.mul($.l(K), $.i(3))))));
        $.if($.and($.call(this.nfdOf(), $.l(X)), $.i(255)), () => $.put(R, $.i(1)));
      });
      $.do($.l(R));
    });
  },
} satisfies ThisType<CollationBuilder> & PartMethods;

declare module "../collation.js" {
  interface CollationBuilder {
    ceOf: (typeof collElementsPart)["ceOf"];
    nfdOf: (typeof collElementsPart)["nfdOf"];
    push: (typeof collElementsPart)["push"];
    prim: (typeof collElementsPart)["prim"];
    pushPacked: (typeof collElementsPart)["pushPacked"];
    pushEntry: (typeof collElementsPart)["pushEntry"];
    ctrTrailing: (typeof collElementsPart)["ctrTrailing"];
  }
}

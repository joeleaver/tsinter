/* CollationBuilder part: the one-time unpack of the passive data
 * segment into the GC arrays: the varint readers, an ENTRY, and the
 * writes into the two tries.
 *
 * Installed on CollationBuilder.prototype by installPart (collation.ts). */
import { type A, I32, type X } from "../asm.js";
import {
  COLL_CE_BLOCKS,
  COLL_CTR_LEN,
  COLL_CTR_RECORDS,
  COLL_DECOMP_LEN,
  COLL_HAN_BLOCKS,
  COLL_MARKS_COUNT,
  COLL_NFD_BLOCKS,
  COLL_OFF_CE,
  COLL_OFF_DECOMP,
  COLL_OFF_END,
  COLL_OFF_HAN,
  COLL_OFF_POOL,
  COLL_POOL_LEN,
  COLL_ST_COUNT,
} from "../collation-tables.js";
import { TRIE_SLOTS } from "./layout.js";
import type { CollationBuilder } from "../collation.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const collUnpackPart = {
  /** zigzag decode */
  unzig($: A, z: X): X {
    return $.xor($.shrU(z, $.i(1)), $.sub($.i(0), $.and(z, $.i(1))));
  },

  /* ── the unpack ───────────────────────────────────────────────────── */

  /** u varint at the global cursor */
  readU(): number {
    return this.fn("readU", [this.ref(this.B8)], [I32], (f, $) => {
      const D = 0;
      const V = f.local(I32);
      const SH = f.local(I32);
      const B = f.local(I32);
      $.put(B, $.i(0x80));
      $.while($.and($.l(B), $.i(0x80)), () => {
        $.put(B, $.agetU(this.B8, $.l(D), $.g(this.g.pos)));
        $.gput(this.g.pos, $.add($.g(this.g.pos), $.i(1)));
        $.put(V, $.or($.l(V), $.shl($.and($.l(B), $.i(0x7f)), $.l(SH))));
        $.put(SH, $.add($.l(SH), $.i(7)));
      });
      $.do($.l(V));
    });
  },

  readS(): number {
    return this.fn("readS", [this.ref(this.B8)], [I32], (f, $) => {
      const Z = f.local(I32);
      $.put(Z, $.call(this.readU(), $.l(0)));
      $.do(this.unzig($, $.l(Z)));
    });
  },

  /** One ENTRY as the CE and CTR streams spell it (the generator's
   * encEntry), against the stream state in prevP / poolNext. */
  readEntry(): number {
    return this.fn("readEntry", [this.ref(this.B8)], [I32], (f, $) => {
      const D = 0;
      const H = f.local(I32);
      const P = f.local(I32);
      const N = f.local(I32);
      const OFF = f.local(I32);
      $.put(H, $.call(this.readU(), $.l(D)));
      $.if($.eq($.and($.l(H), $.i(3)), $.i(1)), () => {
        $.put(P, $.add($.g(this.g.prevP), $.call(this.readS(), $.l(D))));
        $.gput(this.g.prevP, $.l(P));
        $.ret($.or($.or($.shl($.l(P), $.i(16)), $.shl($.aget(this.I32A, $.g(this.g.st), $.shrU($.l(H), $.i(2))), $.i(2))), $.i(1)));
      });
      $.if($.eq($.and($.l(H), $.i(3)), $.i(2)), () => {
        $.put(N, $.shrU($.l(H), $.i(2)));
        $.put(OFF, $.add($.g(this.g.poolNext), $.call(this.readS(), $.l(D))));
        $.if($.gt($.add($.l(OFF), $.l(N)), $.g(this.g.poolNext)), () => $.gput(this.g.poolNext, $.add($.l(OFF), $.l(N))));
        $.ret($.or($.or($.shl($.l(OFF), $.i(7)), $.shl($.l(N), $.i(2))), $.i(2)));
      });
      $.do($.l(H));
    });
  },

  /** ceEnt[block(cp) + (cp & 127)] = v, allocating cp's block on first use */
  setCe(): number {
    return this.fn("setCe", [I32, I32], [], (f, $) => {
      const [CP, V] = [0, 1];
      const B = f.local(I32);
      $.put(B, $.aget(this.I32A, $.g(this.g.ceIdx), $.shrU($.l(CP), $.i(7))));
      $.if($.not($.l(B)), () => {
        $.put(B, $.g(this.g.ceNext));
        $.gput(this.g.ceNext, $.add($.l(B), $.i(128)));
        $.aset(this.I32A, $.g(this.g.ceIdx), $.shrU($.l(CP), $.i(7)), $.l(B));
      });
      $.aset(this.I32A, $.g(this.g.ceEnt), $.add($.l(B), $.and($.l(CP), $.i(127))), $.l(V));
    });
  },

  /** nfdEnt[block(cp) + (cp & 127)] |= v */
  orNfd(): number {
    return this.fn("orNfd", [I32, I32], [], (f, $) => {
      const [CP, V] = [0, 1];
      const B = f.local(I32);
      const AT = f.local(I32);
      $.put(B, $.aget(this.I32A, $.g(this.g.nfdIdx), $.shrU($.l(CP), $.i(7))));
      $.if($.not($.l(B)), () => {
        $.put(B, $.g(this.g.nfdNext));
        $.gput(this.g.nfdNext, $.add($.l(B), $.i(128)));
        $.aset(this.I32A, $.g(this.g.nfdIdx), $.shrU($.l(CP), $.i(7)), $.l(B));
      });
      $.put(AT, $.add($.l(B), $.and($.l(CP), $.i(127))));
      $.aset(this.I32A, $.g(this.g.nfdEnt), $.l(AT), $.or($.aget(this.I32A, $.g(this.g.nfdEnt), $.l(AT)), $.l(V)));
    });
  },

  /** The one-time unpack of COLL_DATA (collation-tables.ts's header is the
   * format; the generator's encoders are the inverse of each step). */
  init(): number {
    return this.fn("init", [], [], (f, $) => {
      const T = this.I32A;
      const D = f.local(this.ref(this.B8));
      const K = f.local(I32);
      const J = f.local(I32);
      const N = f.local(I32);
      const H = f.local(I32);
      const E = f.local(I32);
      const CP = f.local(I32);
      const NEXT = f.local(I32);
      const LEN = f.local(I32);
      const STEP = f.local(I32);
      const AT = f.local(I32);
      const X = f.local(I32);
      const MARKS = f.local(this.ref(T));
      const CUR = f.local(this.ref(T));
      const u = (): X => $.call(this.readU(), $.l(D));
      const s = (): X => $.call(this.readS(), $.l(D));
      const pos = (): X => $.g(this.g.pos);
      const set = (arr: number, i: X, v: X): void => $.aset(T, $.g(arr), i, v);
      $.if($.not($.isNull($.g(this.g.ceIdx))), () => $.ret());
      $.c.i32Const(this.dataOff);
      $.c.i32Const(COLL_OFF_END);
      $.c.arrayNewData(this.B8, 0);
      $.c.localSet(D);
      $.gput(this.g.ceIdx, $.anew(T, $.i(TRIE_SLOTS)));
      $.gput(this.g.ceEnt, $.anew(T, $.i(COLL_CE_BLOCKS * 128)));
      $.gput(this.g.nfdIdx, $.anew(T, $.i(TRIE_SLOTS)));
      $.gput(this.g.nfdEnt, $.anew(T, $.i(COLL_NFD_BLOCKS * 128)));
      $.gput(this.g.dec, $.anew(T, $.i(COLL_DECOMP_LEN)));
      $.gput(this.g.pool, $.anew(T, $.i(COLL_POOL_LEN)));
      $.gput(this.g.ctr, $.anew(T, $.i(COLL_CTR_LEN)));
      $.gput(this.g.st, $.anew(T, $.i(COLL_ST_COUNT)));
      $.gput(this.g.ceNext, $.i(128)); // block 0 is the shared zero block
      $.gput(this.g.nfdNext, $.i(128));
      $.gput(this.g.pos, $.i(0));
      // ST
      $.for(K, $.i(0), $.i(COLL_ST_COUNT), () => {
        $.put(X, u());
        set(this.g.st, $.l(K), $.or($.shl($.l(X), $.i(5)), u()));
      });
      // MARKS
      $.put(MARKS, $.anew(T, $.i(COLL_MARKS_COUNT)));
      $.put(X, $.i(0));
      $.for(K, $.i(0), $.i(COLL_MARKS_COUNT), () => {
        $.put(X, $.add($.l(X), s()));
        $.aset(T, $.l(MARKS), $.l(K), $.l(X));
      });
      // CCC
      $.put(NEXT, $.i(0));
      $.while($.lt(pos(), $.i(COLL_OFF_DECOMP)), () => {
        $.put(CP, $.add($.l(NEXT), u()));
        $.put(LEN, u());
        $.put(X, u());
        $.for(K, $.i(0), $.l(LEN), () => $.run(this.orNfd(), $.add($.l(CP), $.l(K)), $.l(X)));
        $.put(NEXT, $.add($.l(CP), $.l(LEN)));
      });
      // DECOMP
      $.put(NEXT, $.i(0));
      $.put(AT, $.i(0));
      $.while($.lt(pos(), $.i(COLL_OFF_CE)), () => {
        $.put(H, u());
        $.put(CP, $.add($.l(NEXT), $.shrU($.l(H), $.i(2))));
        $.put(N, $.add($.and($.l(H), $.i(3)), $.i(1)));
        set(this.g.dec, $.l(AT), $.add($.l(CP), s()));
        $.for(K, $.i(1), $.l(N), () => set(this.g.dec, $.add($.l(AT), $.l(K)), $.aget(T, $.l(MARKS), u())));
        $.run(this.orNfd(), $.l(CP), $.or($.shl($.l(AT), $.i(11)), $.shl($.l(N), $.i(8))));
        $.put(AT, $.add($.l(AT), $.l(N)));
        $.put(NEXT, $.add($.l(CP), $.i(1)));
      });
      // CE
      $.gput(this.g.prevP, $.i(0));
      $.gput(this.g.poolNext, $.i(0));
      $.put(NEXT, $.i(0));
      $.while($.lt(pos(), $.i(COLL_OFF_HAN)), () => {
        $.put(CP, $.add($.l(NEXT), u()));
        $.put(H, u()); // (len - 1)*2 + own step
        $.put(LEN, $.add($.shrU($.l(H), $.i(1)), $.i(1)));
        $.put(E, $.call(this.readEntry(), $.l(D)));
        $.if($.eq($.and($.l(E), $.i(3)), $.i(1)), () => {
          $.put(STEP, $.sel(I32, $.gt($.l(LEN), $.i(1)), $.sel(I32, $.and($.l(H), $.i(1)), s(), $.i(1)), $.i(0)));
          $.for(K, $.i(0), $.l(LEN), () =>
            $.run(this.setCe(), $.add($.l(CP), $.l(K)), $.add($.l(E), $.shl($.mul($.l(K), $.l(STEP)), $.i(16)))),
          );
          $.gput(this.g.prevP, $.add($.shrU($.l(E), $.i(16)), $.mul($.l(STEP), $.sub($.l(LEN), $.i(1)))));
        }, () => {
          $.if($.eq($.and($.l(E), $.i(3)), $.i(2)), () => {
            $.put(N, $.and($.shrU($.l(E), $.i(2)), $.i(31)));
            $.for(K, $.i(0), $.l(LEN), () =>
              $.run(this.setCe(), $.add($.l(CP), $.l(K)), $.add($.l(E), $.shl($.mul($.l(K), $.l(N)), $.i(7)))),
            );
            $.put(X, $.add($.shrU($.l(E), $.i(7)), $.mul($.l(N), $.l(LEN))));
            $.if($.gt($.l(X), $.g(this.g.poolNext)), () => $.gput(this.g.poolNext, $.l(X)));
          }, () => $.run(this.setCe(), $.l(CP), $.l(E)));
        });
        $.put(NEXT, $.add($.l(CP), $.l(LEN)));
      });
      // HAN: the k-th character's entry is (k + 1) << 2
      $.put(CUR, $.anew(T, $.i(COLL_HAN_BLOCKS.length)));
      COLL_HAN_BLOCKS.forEach((start, b) => $.aset(T, $.l(CUR), $.i(b), $.i(start)));
      $.put(N, $.i(0));
      $.while($.lt(pos(), $.i(COLL_OFF_POOL)), () => {
        $.put(H, $.agetU(this.B8, $.l(D), pos()));
        $.gput(this.g.pos, $.add(pos(), $.i(1)));
        $.put(X, $.and($.l(H), $.i(15)));
        $.if($.shrU($.l(H), $.i(4)), () => {
          $.put(CP, $.aget(T, $.l(CUR), $.l(X)));
          $.put(LEN, $.shrU($.l(H), $.i(4)));
        }, () => {
          $.put(CP, $.add($.aget(T, $.l(CUR), $.l(X)), s()));
          $.put(LEN, u());
        });
        $.for(K, $.i(0), $.l(LEN), () => {
          $.put(N, $.add($.l(N), $.i(1)));
          $.run(this.setCe(), $.add($.l(CP), $.l(K)), $.shl($.l(N), $.i(2)));
        });
        $.aset(T, $.l(CUR), $.l(X), $.add($.l(CP), $.l(LEN)));
      });
      // POOL
      $.put(X, $.i(0));
      $.for(K, $.i(0), $.i(COLL_POOL_LEN), () => {
        $.put(H, u());
        $.put(E, $.i(0));
        $.if($.and($.l(H), $.i(1)), () => {
          $.put(X, $.add($.l(X), s()));
          $.put(E, $.l(X));
        });
        set(this.g.pool, $.l(K), $.or($.shl($.l(E), $.i(14)), $.aget(T, $.g(this.g.st), $.shrU($.l(H), $.i(1)))));
      });
      // CTR
      $.gput(this.g.prevP, $.i(0));
      $.gput(this.g.poolNext, $.i(0));
      $.put(CP, $.i(0));
      $.put(AT, $.i(0));
      $.for(K, $.i(0), $.i(COLL_CTR_RECORDS), () => {
        $.put(CP, $.add($.l(CP), u()));
        set(this.g.ctr, $.l(AT), $.call(this.readEntry(), $.l(D)));
        $.put(N, u()); // np
        $.put(LEN, u()); // nc
        set(this.g.ctr, $.add($.l(AT), $.i(1)), $.l(N));
        set(this.g.ctr, $.add($.l(AT), $.i(2)), $.l(LEN));
        $.put(AT, $.add($.l(AT), $.i(3)));
        $.for(J, $.i(0), $.l(N), () => {
          set(this.g.ctr, $.l(AT), $.add($.l(CP), s()));
          set(this.g.ctr, $.add($.l(AT), $.i(1)), $.call(this.readEntry(), $.l(D)));
          $.put(AT, $.add($.l(AT), $.i(2)));
        });
        $.for(J, $.i(0), $.l(LEN), () => {
          set(this.g.ctr, $.l(AT), $.add($.l(CP), s()));
          set(this.g.ctr, $.add($.l(AT), $.i(1)), $.sel(I32, u(), $.add($.l(CP), s()), $.i(0)));
          set(this.g.ctr, $.add($.l(AT), $.i(2)), $.call(this.readEntry(), $.l(D)));
          $.put(AT, $.add($.l(AT), $.i(3)));
        });
      });
      // the ASCII fast path's weights: every ASCII character is one CE (the
      // generator checks)
      $.gput(this.g.asciiP, $.anew(T, $.i(128)));
      $.gput(this.g.asciiST, $.anew(T, $.i(128)));
      $.for(K, $.i(0), $.i(128), () => {
        $.put(E, $.shrU($.call(this.ceOf(), $.l(K)), $.i(2)));
        set(this.g.asciiP, $.l(K), $.call(this.prim(), $.shrU($.l(E), $.i(14))));
        set(this.g.asciiST, $.l(K), $.and($.l(E), $.i(0x3fff)));
      });
    });
  },
} satisfies ThisType<CollationBuilder> & PartMethods;

declare module "../collation.js" {
  interface CollationBuilder {
    unzig: (typeof collUnpackPart)["unzig"];
    readU: (typeof collUnpackPart)["readU"];
    readS: (typeof collUnpackPart)["readS"];
    readEntry: (typeof collUnpackPart)["readEntry"];
    setCe: (typeof collUnpackPart)["setCe"];
    orNfd: (typeof collUnpackPart)["orNfd"];
    init: (typeof collUnpackPart)["init"];
  }
}

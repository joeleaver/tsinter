/* ZlibBuilder part: trees.c's tree construction: init_block, the heap
 * (smaller, pqdownheap), gen_bitlen, gen_codes and build_tree.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { L_CODES, D_CODES, BL_CODES, HEAP_SIZE, END_BLOCK, MAX_BITS } from "./constants.js";
import { D } from "./area.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlTreesBuildPart = {
  /* ── trees.c ──────────────────────────────────────────────────────── */

  /** init_block */
  initBlockFn(): number {
    return this.fn("init_block", [], [], (k) => {
      const N = k.local();
      for (const [tree, n] of [[D.LTREE, L_CODES], [D.DTREE, D_CODES], [D.BLTREE, BL_CODES]] as const) {
        k.for(N, k.i(0), k.i(n), () => k.setFc(k.i(tree), k.l(N), k.i(0)));
      }
      k.setFc(k.i(D.LTREE), k.i(END_BLOCK), k.i(1));
      k.S("opt_len", k.i(0));
      k.S("static_len", k.i(0));
      k.S("sym_next", k.i(0));
      k.S("matches", k.i(0));
    });
  },

  /** smaller(tree, n, m): freq, then depth, as the tie breaker */
  smallerFn(): number {
    return this.fn("smaller", [I32, I32, I32], [I32], (k) => {
      const [T, N, M] = [0, 1, 2];
      const $ = k.$;
      const FN = k.local();
      const FM = k.local();
      k.put(FN, k.fc(k.l(T), k.l(N)));
      k.put(FM, k.fc(k.l(T), k.l(M)));
      k.ret($.orElse($.ltU(k.l(FN), k.l(FM)), $.andThen($.eq(k.l(FN), k.l(FM)), $.leU(k.m8(D.DEPTH, k.l(N)), k.m8(D.DEPTH, k.l(M))))));
    });
  },

  /** pqdownheap(tree, k) */
  pqdownheapFn(): number {
    return this.fn("pqdownheap", [I32, I32], [], (k) => {
      const [T, KK] = [0, 1];
      const $ = k.$;
      const V = k.local();
      const J = k.local();
      const heap = (i: X): X => k.m32(D.HEAP, i);
      k.put(V, heap(k.l(KK)));
      k.put(J, $.shl(k.l(KK), k.i(1)));
      k.while($.le(k.l(J), k.G("heap_len")), (brk) => {
        k.if($.andThen($.lt(k.l(J), k.G("heap_len")), $.call(this.smallerFn(), k.l(T), heap($.add(k.l(J), k.i(1))), heap(k.l(J)))), () => {
          k.put(J, $.add(k.l(J), k.i(1)));
        });
        k.brIf(brk, $.call(this.smallerFn(), k.l(T), k.l(V), heap(k.l(J))));
        k.s32(D.HEAP, k.l(KK), heap(k.l(J)));
        k.put(KK, k.l(J));
        k.put(J, $.shl(k.l(J), k.i(1)));
      });
      k.s32(D.HEAP, k.l(KK), k.l(V));
    });
  },

  /** gen_bitlen(tree, max_code, stree (-1 none), extra, base, max_length) */
  genBitlenFn(): number {
    return this.fn("gen_bitlen", [I32, I32, I32, I32, I32, I32], [], (k) => {
      const [T, MAXC, ST, EX, BASE, MAXLEN] = [0, 1, 2, 3, 4, 5];
      const $ = k.$;
      const H = k.local();
      const N = k.local();
      const M = k.local();
      const BITS = k.local();
      const XB = k.local();
      const F = k.local();
      const OVF = k.local();
      const heap = (i: X): X => k.m32(D.HEAP, i);
      const blc = (b: X): X => k.m16(D.BLCOUNT, b);
      k.for(BITS, k.i(0), k.i(MAX_BITS + 1), () => k.s16(D.BLCOUNT, k.l(BITS), k.i(0)));
      k.setDl(k.l(T), heap(k.G("heap_max")), k.i(0));
      k.for(H, $.add(k.G("heap_max"), k.i(1)), k.i(HEAP_SIZE), (_b, cont) => {
        k.put(N, heap(k.l(H)));
        k.put(BITS, $.add(k.dl(k.l(T), k.dl(k.l(T), k.l(N))), k.i(1)));
        k.if($.gt(k.l(BITS), k.l(MAXLEN)), () => {
          k.put(BITS, k.l(MAXLEN));
          k.put(OVF, $.add(k.l(OVF), k.i(1)));
        });
        k.setDl(k.l(T), k.l(N), k.l(BITS));
        k.brIf(cont, $.gt(k.l(N), k.l(MAXC)));
        k.s16(D.BLCOUNT, k.l(BITS), $.add(blc(k.l(BITS)), k.i(1)));
        k.put(XB, k.i(0));
        k.if($.ge(k.l(N), k.l(BASE)), () => k.put(XB, k.m32(0, $.add(k.l(EX), $.shl($.sub(k.l(N), k.l(BASE)), k.i(2))), 0)));
        k.put(F, k.fc(k.l(T), k.l(N)));
        k.inc("opt_len", $.mul(k.l(F), $.add(k.l(BITS), k.l(XB))));
        k.if($.ge(k.l(ST), k.i(0)), () => k.inc("static_len", $.mul(k.l(F), $.add(k.dl(k.l(ST), k.l(N)), k.l(XB)))));
      });
      k.if($.eq(k.l(OVF), k.i(0)), () => k.ret());
      k.doWhile(() => {
        k.put(BITS, $.sub(k.l(MAXLEN), k.i(1)));
        k.while($.eq(blc(k.l(BITS)), k.i(0)), () => k.put(BITS, $.sub(k.l(BITS), k.i(1))));
        k.s16(D.BLCOUNT, k.l(BITS), $.sub(blc(k.l(BITS)), k.i(1)));
        k.s16(D.BLCOUNT, $.add(k.l(BITS), k.i(1)), $.add(blc($.add(k.l(BITS), k.i(1))), k.i(2)));
        k.s16(D.BLCOUNT, k.l(MAXLEN), $.sub(blc(k.l(MAXLEN)), k.i(1)));
        k.put(OVF, $.sub(k.l(OVF), k.i(2)));
      }, $.gt(k.l(OVF), k.i(0)));
      k.put(BITS, k.l(MAXLEN));
      k.while($.ne(k.l(BITS), k.i(0)), () => {
        k.put(N, blc(k.l(BITS)));
        k.while($.ne(k.l(N), k.i(0)), (_b, cont) => {
          k.put(H, $.sub(k.l(H), k.i(1)));
          k.put(M, heap(k.l(H)));
          k.brIf(cont, $.gt(k.l(M), k.l(MAXC)));
          k.if($.ne(k.dl(k.l(T), k.l(M)), k.l(BITS)), () => {
            k.inc("opt_len", $.mul($.sub(k.l(BITS), k.dl(k.l(T), k.l(M))), k.fc(k.l(T), k.l(M))));
            k.setDl(k.l(T), k.l(M), k.l(BITS));
          });
          k.put(N, $.sub(k.l(N), k.i(1)));
        });
        k.put(BITS, $.sub(k.l(BITS), k.i(1)));
      });
    });
  },

  /** gen_codes(tree, max_code) over bl_count */
  genCodesFn(): number {
    return this.fn("gen_codes", [I32, I32], [], (k) => {
      const [T, MAXC] = [0, 1];
      const $ = k.$;
      const CODE = k.local();
      const BITS = k.local();
      const N = k.local();
      const LEN = k.local();
      const NC = k.local();
      const R = k.local();
      k.for(BITS, k.i(1), k.i(MAX_BITS + 1), () => {
        k.put(CODE, $.shl($.add(k.l(CODE), k.m16(D.BLCOUNT, $.sub(k.l(BITS), k.i(1)))), k.i(1)));
        k.s16(D.NEXTCODE, k.l(BITS), k.l(CODE));
      });
      k.for(N, k.i(0), $.add(k.l(MAXC), k.i(1)), (_b, cont) => {
        k.put(LEN, k.dl(k.l(T), k.l(N)));
        k.brIf(cont, $.eq(k.l(LEN), k.i(0)));
        k.put(NC, k.m16(D.NEXTCODE, k.l(LEN)));
        k.s16(D.NEXTCODE, k.l(LEN), $.add(k.l(NC), k.i(1)));
        // bi_reverse(code, len)
        k.put(R, k.i(0));
        k.doWhile(() => {
          k.put(R, $.or(k.l(R), $.and(k.l(NC), k.i(1))));
          k.put(NC, $.shrU(k.l(NC), k.i(1)));
          k.put(R, $.shl(k.l(R), k.i(1)));
          k.put(LEN, $.sub(k.l(LEN), k.i(1)));
        }, $.gt(k.l(LEN), k.i(0)));
        k.setFc(k.l(T), k.l(N), $.shrU(k.l(R), k.i(1)));
      });
    });
  },

  /** build_tree(tree, stree (-1 none), extra, base, elems, max_length)
   * -> max_code */
  buildTreeFn(): number {
    return this.fn("build_tree", [I32, I32, I32, I32, I32, I32], [I32], (k) => {
      const [T, ST, EX, BASE, ELEMS, MAXLEN] = [0, 1, 2, 3, 4, 5];
      const $ = k.$;
      const N = k.local();
      const M = k.local();
      const MAXC = k.local();
      const NODE = k.local();
      const heap = (i: X): X => k.m32(D.HEAP, i);
      const depth = (i: X): X => k.m8(D.DEPTH, i);
      k.S("heap_len", k.i(0));
      k.S("heap_max", k.i(HEAP_SIZE));
      k.put(MAXC, k.i(-1));
      k.for(N, k.i(0), k.l(ELEMS), () => {
        k.if($.ne(k.fc(k.l(T), k.l(N)), k.i(0)), () => {
          k.inc("heap_len", k.i(1));
          k.put(MAXC, k.l(N));
          k.s32(D.HEAP, k.G("heap_len"), k.l(N));
          k.s8(D.DEPTH, k.l(N), k.i(0));
        }, () => k.setDl(k.l(T), k.l(N), k.i(0)));
      });
      k.while($.lt(k.G("heap_len"), k.i(2)), () => {
        k.inc("heap_len", k.i(1));
        k.if($.lt(k.l(MAXC), k.i(2)), () => {
          k.put(MAXC, $.add(k.l(MAXC), k.i(1)));
          k.put(NODE, k.l(MAXC));
        }, () => k.put(NODE, k.i(0)));
        k.s32(D.HEAP, k.G("heap_len"), k.l(NODE));
        k.setFc(k.l(T), k.l(NODE), k.i(1));
        k.s8(D.DEPTH, k.l(NODE), k.i(0));
        k.dec("opt_len", k.i(1));
        k.if($.ge(k.l(ST), k.i(0)), () => k.dec("static_len", k.dl(k.l(ST), k.l(NODE))));
      });
      // heap_len / 2 down to 1
      k.put(N, $.shrU(k.G("heap_len"), k.i(1)));
      k.while($.ge(k.l(N), k.i(1)), () => {
        $.run(this.pqdownheapFn(), k.l(T), k.l(N));
        k.put(N, $.sub(k.l(N), k.i(1)));
      });
      k.put(NODE, k.l(ELEMS));
      k.doWhile(() => {
        // pqremove
        k.put(N, heap(k.i(1)));
        k.s32(D.HEAP, k.i(1), heap(k.G("heap_len")));
        k.dec("heap_len", k.i(1));
        $.run(this.pqdownheapFn(), k.l(T), k.i(1));
        k.put(M, heap(k.i(1)));
        k.dec("heap_max", k.i(1));
        k.s32(D.HEAP, k.G("heap_max"), k.l(N));
        k.dec("heap_max", k.i(1));
        k.s32(D.HEAP, k.G("heap_max"), k.l(M));
        k.setFc(k.l(T), k.l(NODE), $.and($.add(k.fc(k.l(T), k.l(N)), k.fc(k.l(T), k.l(M))), k.i(0xffff)));
        k.s8(D.DEPTH, k.l(NODE), $.add($.sel(I32, $.geU(depth(k.l(N)), depth(k.l(M))), depth(k.l(N)), depth(k.l(M))), k.i(1)));
        k.setDl(k.l(T), k.l(N), k.l(NODE));
        k.setDl(k.l(T), k.l(M), k.l(NODE));
        k.s32(D.HEAP, k.i(1), k.l(NODE));
        k.put(NODE, $.add(k.l(NODE), k.i(1)));
        $.run(this.pqdownheapFn(), k.l(T), k.i(1));
      }, $.ge(k.G("heap_len"), k.i(2)));
      k.dec("heap_max", k.i(1));
      k.s32(D.HEAP, k.G("heap_max"), heap(k.i(1)));
      $.run(this.genBitlenFn(), k.l(T), k.l(MAXC), k.l(ST), k.l(EX), k.l(BASE), k.l(MAXLEN));
      $.run(this.genCodesFn(), k.l(T), k.l(MAXC));
      k.ret(k.l(MAXC));
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    initBlockFn: (typeof zlTreesBuildPart)["initBlockFn"];
    smallerFn: (typeof zlTreesBuildPart)["smallerFn"];
    pqdownheapFn: (typeof zlTreesBuildPart)["pqdownheapFn"];
    genBitlenFn: (typeof zlTreesBuildPart)["genBitlenFn"];
    genCodesFn: (typeof zlTreesBuildPart)["genCodesFn"];
    buildTreeFn: (typeof zlTreesBuildPart)["buildTreeFn"];
  }
}

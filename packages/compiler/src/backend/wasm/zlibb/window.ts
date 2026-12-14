/* ZlibBuilder part: deflate's sliding window: insert_string,
 * slide_hash, fill_window and longest_match.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import {
  W_SIZE,
  W_MASK,
  WINDOW_SIZE,
  HASH_SIZE,
  HASH_MASK,
  MIN_MATCH,
  MAX_MATCH,
  MIN_LOOKAHEAD,
  MAX_DIST,
  WIN_INIT,
} from "./constants.js";
import { D } from "./area.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlWindowPart = {
  /** insert_string (Chromium's hash): `(str) -> previous head` */
  insertStringFn(): number {
    return this.fn("insert_string", [I32], [I32], (k) => {
      const STR = 0;
      const $ = k.$;
      const RET = k.local();
      // ((value * 66521 + 66521) >> 16) & hash_mask, value the window's
      // four bytes at str read little-endian
      k.S("ins_h", $.and($.shrU($.add($.mul(k.m32(D.WIN, k.l(STR), 0), k.i(66521)), k.i(66521)), k.i(16)), k.i(HASH_MASK)));
      k.put(RET, k.m16(D.HEAD, k.G("ins_h")));
      k.s16(D.PREV, $.and(k.l(STR), k.i(W_MASK)), k.l(RET));
      k.s16(D.HEAD, k.G("ins_h"), k.l(STR));
      k.ret(k.l(RET));
    });
  },

  /** slide_hash */
  slideHashFn(): number {
    return this.fn("slide_hash", [], [], (k) => {
      const $ = k.$;
      const N = k.local();
      const M = k.local();
      for (const [region, count] of [[D.HEAD, HASH_SIZE], [D.PREV, W_SIZE]] as const) {
        k.for(N, k.i(0), k.i(count), () => {
          k.put(M, k.m16(region, k.l(N)));
          k.s16(region, k.l(N), $.sel(I32, $.geU(k.l(M), k.i(W_SIZE)), $.sub(k.l(M), k.i(W_SIZE)), k.i(0)));
        });
      }
    });
  },

  /** fill_window */
  fillWindowFn(): number {
    return this.fn("fill_window", [], [], (k) => {
      const $ = k.$;
      const N = k.local();
      const MORE = k.local();
      const STR = k.local();
      const CURR = k.local();
      const INIT = k.local();
      k.doWhile((brk) => {
        k.put(MORE, $.sub($.sub(k.i(WINDOW_SIZE), k.G("lookahead")), k.G("strstart")));
        k.if($.geU(k.G("strstart"), k.i(W_SIZE + MAX_DIST)), () => {
          k.abs(D.WIN)();
          k.abs(D.WIN + W_SIZE)();
          $.do($.sub(k.i(W_SIZE), k.l(MORE)));
          k.c.memoryCopy();
          k.dec("match_start", k.i(W_SIZE));
          k.dec("strstart", k.i(W_SIZE));
          k.dec("block_start", k.i(W_SIZE));
          k.if($.gtU(k.G("insert"), k.G("strstart")), () => k.S("insert", k.G("strstart")));
          $.run(this.slideHashFn());
          k.put(MORE, $.add(k.l(MORE), k.i(W_SIZE)));
        });
        k.brIf(brk, $.eq(k.G("avail_in"), k.i(0)));
        k.put(N, $.call(this.readBufFn(), $.add(k.i(D.WIN), $.add(k.G("strstart"), k.G("lookahead"))), k.l(MORE)));
        k.inc("lookahead", k.l(N));
        // Chromium's hash reads four bytes
        k.if($.gtU($.add(k.G("lookahead"), k.G("insert")), k.i(MIN_MATCH)), () => {
          k.put(STR, $.sub(k.G("strstart"), k.G("insert")));
          k.while($.ne(k.G("insert"), k.i(0)), (brk2) => {
            $.drop($.call(this.insertStringFn(), k.l(STR)));
            k.put(STR, $.add(k.l(STR), k.i(1)));
            k.dec("insert", k.i(1));
            k.brIf(brk2, $.leU($.add(k.G("lookahead"), k.G("insert")), k.i(MIN_MATCH)));
          });
        });
      }, $.andThen($.ltU(k.G("lookahead"), k.i(MIN_LOOKAHEAD)), $.ne(k.G("avail_in"), k.i(0))));
      // zero WIN_INIT bytes past the data (the high water mark)
      k.if($.ltU(k.G("high_water"), k.i(WINDOW_SIZE)), () => {
        k.put(CURR, $.add(k.G("strstart"), k.G("lookahead")));
        k.if($.ltU(k.G("high_water"), k.l(CURR)), () => {
          k.put(INIT, $.sub(k.i(WINDOW_SIZE), k.l(CURR)));
          k.if($.gtU(k.l(INIT), k.i(WIN_INIT)), () => k.put(INIT, k.i(WIN_INIT)));
          k.abs(D.WIN, k.l(CURR))();
          k.c.i32Const(0);
          k.l(INIT)();
          k.c.memoryFill();
          k.S("high_water", $.add(k.l(CURR), k.l(INIT)));
        }, () => {
          k.if($.ltU(k.G("high_water"), $.add(k.l(CURR), k.i(WIN_INIT))), () => {
            k.put(INIT, $.sub($.add(k.l(CURR), k.i(WIN_INIT)), k.G("high_water")));
            k.if($.gtU(k.l(INIT), $.sub(k.i(WINDOW_SIZE), k.G("high_water"))), () => k.put(INIT, $.sub(k.i(WINDOW_SIZE), k.G("high_water"))));
            k.abs(D.WIN, k.G("high_water"))();
            k.c.i32Const(0);
            k.l(INIT)();
            k.c.memoryFill();
            k.inc("high_water", k.l(INIT));
          });
        });
      });
    });
  },

  /** longest_match(cur_match) -> length; sets match_start. The byte-wise
   * path (no UNALIGNED_OK); its eight-way unrolled compare stops at
   * exactly the first mismatch in strstart+3 .. strstart+258, as this
   * loop does. */
  longestMatchFn(): number {
    return this.fn("longest_match", [I32], [I32], (k) => {
      const CUR = 0;
      const $ = k.$;
      const CHAIN = k.local();
      const SCAN = k.local();
      const MATCH = k.local();
      const LEN = k.local();
      const BEST = k.local();
      const NICE = k.local();
      const LIMIT = k.local();
      const E1 = k.local();
      const E0 = k.local();
      const w = (p: X): X => k.m8(D.WIN, p);
      k.put(CHAIN, k.G("max_chain"));
      k.put(SCAN, k.G("strstart"));
      k.put(BEST, k.G("prev_length"));
      k.put(NICE, k.G("nice_match"));
      k.put(LIMIT, $.sel(I32, $.gtU(k.G("strstart"), k.i(MAX_DIST)), $.sub(k.G("strstart"), k.i(MAX_DIST)), k.i(0)));
      k.put(E1, w($.sub($.add(k.l(SCAN), k.l(BEST)), k.i(1))));
      k.put(E0, w($.add(k.l(SCAN), k.l(BEST))));
      k.if($.geU(k.G("prev_length"), k.G("good_match")), () => k.put(CHAIN, $.shrU(k.l(CHAIN), k.i(2))));
      k.if($.gtU(k.l(NICE), k.G("lookahead")), () => k.put(NICE, k.G("lookahead")));
      k.doWhile((brk, cont) => {
        k.put(MATCH, k.l(CUR));
        k.brIf(cont, $.ne(w($.add(k.l(MATCH), k.l(BEST))), k.l(E0)));
        k.brIf(cont, $.ne(w($.sub($.add(k.l(MATCH), k.l(BEST)), k.i(1))), k.l(E1)));
        k.brIf(cont, $.ne(w(k.l(MATCH)), w(k.l(SCAN))));
        k.brIf(cont, $.ne(w($.add(k.l(MATCH), k.i(1))), w($.add(k.l(SCAN), k.i(1)))));
        // scan[2] is not compared (the hash covers it, or a later byte
        // differs); the run starts at +3
        k.put(LEN, k.i(3));
        k.while($.andThen($.lt(k.l(LEN), k.i(MAX_MATCH)), $.eq(w($.add(k.l(SCAN), k.l(LEN))), w($.add(k.l(MATCH), k.l(LEN))))), () => {
          k.put(LEN, $.add(k.l(LEN), k.i(1)));
        });
        k.if($.gt(k.l(LEN), k.l(BEST)), () => {
          k.S("match_start", k.l(CUR));
          k.put(BEST, k.l(LEN));
          k.brIf(brk, $.ge(k.l(LEN), k.l(NICE)));
          k.put(E1, w($.sub($.add(k.l(SCAN), k.l(BEST)), k.i(1))));
          k.put(E0, w($.add(k.l(SCAN), k.l(BEST))));
        });
      }, () => {
        // (cur_match = prev[cur_match & wmask]) > limit && --chain_length != 0
        k.put(CUR, k.m16(D.PREV, $.and(k.l(CUR), k.i(W_MASK))));
        k.c.localGet(CUR);
        k.c.localGet(LIMIT);
        k.c.i32GtU();
        k.c.ifResult(I32);
        k.put(CHAIN, $.sub(k.l(CHAIN), k.i(1)));
        k.c.localGet(CHAIN);
        k.c.i32Const(0);
        k.c.i32Ne();
        k.c.else_();
        k.c.i32Const(0);
        k.c.end();
      });
      k.ret($.sel(I32, $.leU(k.l(BEST), k.G("lookahead")), k.l(BEST), k.G("lookahead")));
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    insertStringFn: (typeof zlWindowPart)["insertStringFn"];
    slideHashFn: (typeof zlWindowPart)["slideHashFn"];
    fillWindowFn: (typeof zlWindowPart)["fillWindowFn"];
    longestMatchFn: (typeof zlWindowPart)["longestMatchFn"];
  }
}

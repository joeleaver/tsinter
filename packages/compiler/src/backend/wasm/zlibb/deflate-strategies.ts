/* ZlibBuilder part: deflate.c's FLUSH_BLOCK and its compression
 * functions: deflate_stored, deflate_fast and deflate_slow.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import {
  W_SIZE,
  WINDOW_SIZE,
  PENDING_BUF_SIZE,
  MIN_MATCH,
  MIN_LOOKAHEAD,
  MAX_DIST,
  TOO_FAR,
  Z_NO_FLUSH,
  Z_FINISH,
  NEED_MORE,
  FINISH_STARTED,
  FINISH_DONE,
} from "./constants.js";
import { D } from "./area.js";
import { K } from "./kernel.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlDeflateStrategiesPart = {
  /** FLUSH_BLOCK_ONLY(s, last) */
  flushBlockOnly(k: K, last: X): void {
    const $ = k.$;
    $.run(this.flushBlockFn(),
      $.sel(I32, $.ge(k.G("block_start"), k.i(0)), $.add(k.i(D.WIN), k.G("block_start")), k.i(-1)),
      $.sub(k.G("strstart"), k.G("block_start")),
      last);
    k.S("block_start", k.G("strstart"));
    $.run(this.flushPendingFn());
  },

  /** FLUSH_BLOCK(s, last): returns from the compress function when the
   * output filled. */
  flushBlock(k: K, last: number): void {
    this.flushBlockOnly(k, k.i(last));
    k.if(k.$.eq(k.G("avail_out"), k.i(0)), () => k.ret(k.i(last ? FINISH_STARTED : NEED_MORE)));
  },

  /** deflate_stored(flush) -> block_state */
  deflateStoredFn(): number {
    return this.fn("deflate_stored", [I32], [I32], (k) => {
      const FLUSH = 0;
      const $ = k.$;
      const MINB = k.local();
      const LEN = k.local();
      const LEFT = k.local();
      const HAVE = k.local();
      const LAST = k.local();
      const USED = k.local();
      const min = (a: X, b: X): X => $.sel(I32, $.gtU(a, b), b, a);
      const copyOut = (src: X, n: X): void => {
        // window bytes → the output array at next_out
        const J = k.local();
        k.for(J, k.i(0), n, () => {
          $.aset(this.B, $.g(this.OUT), $.add(k.G("next_out"), k.l(J)), k.m8(0, $.add(src, k.l(J))));
        });
      };
      const inToWin = (dst: X, srcIdx: X, n: X): void => {
        const J = k.local();
        k.for(J, k.i(0), n, () => {
          k.s8(D.WIN, $.add(dst, k.l(J)), $.agetU(this.B, $.g(this.IN), $.add(srcIdx, k.l(J))));
        });
      };
      k.put(MINB, min(k.i(PENDING_BUF_SIZE - 5), k.i(W_SIZE)));
      k.put(USED, k.G("avail_in"));
      k.doWhile((brk) => {
        k.put(LEN, k.i(65535));
        k.put(HAVE, $.shrU($.add(k.G("bi_valid"), k.i(42)), k.i(3)));
        k.brIf(brk, $.ltU(k.G("avail_out"), k.l(HAVE)));
        k.put(HAVE, $.sub(k.G("avail_out"), k.l(HAVE)));
        k.put(LEFT, $.sub(k.G("strstart"), k.G("block_start")));
        k.if($.gtU(k.l(LEN), $.add(k.l(LEFT), k.G("avail_in"))), () => k.put(LEN, $.add(k.l(LEFT), k.G("avail_in"))));
        k.if($.gtU(k.l(LEN), k.l(HAVE)), () => k.put(LEN, k.l(HAVE)));
        k.brIf(brk, $.andThen($.ltU(k.l(LEN), k.l(MINB)),
          $.orElse($.orElse($.andThen($.eq(k.l(LEN), k.i(0)), $.ne(k.l(FLUSH), k.i(Z_FINISH))), $.eq(k.l(FLUSH), k.i(Z_NO_FLUSH))),
            $.ne(k.l(LEN), $.add(k.l(LEFT), k.G("avail_in"))))));
        k.put(LAST, $.both($.eq(k.l(FLUSH), k.i(Z_FINISH)), $.eq(k.l(LEN), $.add(k.l(LEFT), k.G("avail_in")))));
        $.run(this.storedBlockFn(), k.i(-1), k.i(0), k.l(LAST));
        k.s8(D.PEND, $.sub(k.G("pending"), k.i(4)), $.and(k.l(LEN), k.i(0xff)));
        k.s8(D.PEND, $.sub(k.G("pending"), k.i(3)), $.and($.shrU(k.l(LEN), k.i(8)), k.i(0xff)));
        k.s8(D.PEND, $.sub(k.G("pending"), k.i(2)), $.and($.xor(k.l(LEN), k.i(-1)), k.i(0xff)));
        k.s8(D.PEND, $.sub(k.G("pending"), k.i(1)), $.and($.shrU($.xor(k.l(LEN), k.i(-1)), k.i(8)), k.i(0xff)));
        $.run(this.flushPendingFn());
        k.if($.ne(k.l(LEFT), k.i(0)), () => {
          k.if($.gtU(k.l(LEFT), k.l(LEN)), () => k.put(LEFT, k.l(LEN)));
          copyOut($.add(k.i(D.WIN), k.G("block_start")), k.l(LEFT));
          k.inc("next_out", k.l(LEFT));
          k.dec("avail_out", k.l(LEFT));
          k.inc("total_out", k.l(LEFT));
          k.inc("block_start", k.l(LEFT));
          k.put(LEN, $.sub(k.l(LEN), k.l(LEFT)));
        });
        k.if($.ne(k.l(LEN), k.i(0)), () => {
          $.run(this.readBufOutFn(), k.l(LEN));
          k.inc("next_out", k.l(LEN));
          k.dec("avail_out", k.l(LEN));
          k.inc("total_out", k.l(LEN));
        });
      }, $.eq(k.l(LAST), k.i(0)));
      k.put(USED, $.sub(k.l(USED), k.G("avail_in")));
      k.if($.ne(k.l(USED), k.i(0)), () => {
        k.if($.geU(k.l(USED), k.i(W_SIZE)), () => {
          k.S("matches", k.i(2));
          inToWin(k.i(0), $.sub(k.G("next_in"), k.i(W_SIZE)), k.i(W_SIZE));
          k.S("strstart", k.i(W_SIZE));
          k.S("insert", k.G("strstart"));
        }, () => {
          k.if($.leU($.sub(k.i(WINDOW_SIZE), k.G("strstart")), k.l(USED)), () => {
            k.dec("strstart", k.i(W_SIZE));
            k.abs(D.WIN)();
            k.abs(D.WIN + W_SIZE)();
            k.G("strstart")();
            k.c.memoryCopy();
            k.if($.lt(k.G("matches"), k.i(2)), () => k.inc("matches", k.i(1)));
            k.if($.gtU(k.G("insert"), k.G("strstart")), () => k.S("insert", k.G("strstart")));
          });
          inToWin(k.G("strstart"), $.sub(k.G("next_in"), k.l(USED)), k.l(USED));
          k.inc("strstart", k.l(USED));
          k.inc("insert", min(k.l(USED), $.sub(k.i(W_SIZE), k.G("insert"))));
        });
        k.S("block_start", k.G("strstart"));
      });
      k.if($.ltU(k.G("high_water"), k.G("strstart")), () => k.S("high_water", k.G("strstart")));
      k.if($.ne(k.l(LAST), k.i(0)), () => k.ret(k.i(FINISH_DONE)));
      // (flush != Z_NO_FLUSH && flush != Z_FINISH && ...) → block_done:
      // deflateSync only ever finishes
      k.put(HAVE, $.sub(k.i(WINDOW_SIZE), k.G("strstart")));
      k.if($.both($.gtU(k.G("avail_in"), k.l(HAVE)), $.ge(k.G("block_start"), k.i(W_SIZE))), () => {
        k.dec("block_start", k.i(W_SIZE));
        k.dec("strstart", k.i(W_SIZE));
        k.abs(D.WIN)();
        k.abs(D.WIN + W_SIZE)();
        k.G("strstart")();
        k.c.memoryCopy();
        k.if($.lt(k.G("matches"), k.i(2)), () => k.inc("matches", k.i(1)));
        k.put(HAVE, $.add(k.l(HAVE), k.i(W_SIZE)));
        k.if($.gtU(k.G("insert"), k.G("strstart")), () => k.S("insert", k.G("strstart")));
      });
      k.if($.gtU(k.l(HAVE), k.G("avail_in")), () => k.put(HAVE, k.G("avail_in")));
      k.if($.ne(k.l(HAVE), k.i(0)), () => {
        $.drop($.call(this.readBufFn(), $.add(k.i(D.WIN), k.G("strstart")), k.l(HAVE)));
        k.inc("strstart", k.l(HAVE));
        k.inc("insert", min(k.l(HAVE), $.sub(k.i(W_SIZE), k.G("insert"))));
      });
      k.if($.ltU(k.G("high_water"), k.G("strstart")), () => k.S("high_water", k.G("strstart")));
      k.put(HAVE, $.shrU($.add(k.G("bi_valid"), k.i(42)), k.i(3)));
      k.put(HAVE, min($.sub(k.i(PENDING_BUF_SIZE), k.l(HAVE)), k.i(65535)));
      k.put(MINB, min(k.l(HAVE), k.i(W_SIZE)));
      k.put(LEFT, $.sub(k.G("strstart"), k.G("block_start")));
      k.if($.orElse($.geU(k.l(LEFT), k.l(MINB)),
        $.andThen($.andThen($.andThen($.either($.ne(k.l(LEFT), k.i(0)), $.eq(k.l(FLUSH), k.i(Z_FINISH))), $.ne(k.l(FLUSH), k.i(Z_NO_FLUSH))),
          $.eq(k.G("avail_in"), k.i(0))), $.leU(k.l(LEFT), k.l(HAVE)))), () => {
        k.put(LEN, min(k.l(LEFT), k.l(HAVE)));
        k.put(LAST, $.both($.both($.eq(k.l(FLUSH), k.i(Z_FINISH)), $.eq(k.G("avail_in"), k.i(0))), $.eq(k.l(LEN), k.l(LEFT))));
        $.run(this.storedBlockFn(), $.add(k.i(D.WIN), k.G("block_start")), k.l(LEN), k.l(LAST));
        k.inc("block_start", k.l(LEN));
        $.run(this.flushPendingFn());
      });
      k.ret($.sel(I32, $.ne(k.l(LAST), k.i(0)), k.i(FINISH_STARTED), k.i(NEED_MORE)));
    });
  },

  /** deflate_fast(flush) -> block_state (levels 1-3) */
  deflateFastFn(): number {
    return this.fn("deflate_fast", [I32], [I32], (k) => {
      const FLUSH = 0;
      const $ = k.$;
      const HH = k.local();
      const BF = k.local();
      k.forever((brk) => {
        k.if($.ltU(k.G("lookahead"), k.i(MIN_LOOKAHEAD)), () => {
          $.run(this.fillWindowFn());
          k.if($.both($.ltU(k.G("lookahead"), k.i(MIN_LOOKAHEAD)), $.eq(k.l(FLUSH), k.i(Z_NO_FLUSH))), () => k.ret(k.i(NEED_MORE)));
          k.brIf(brk, $.eq(k.G("lookahead"), k.i(0)));
        });
        k.put(HH, k.i(0));
        k.if($.geU(k.G("lookahead"), k.i(MIN_MATCH)), () => k.put(HH, $.call(this.insertStringFn(), k.G("strstart"))));
        k.if($.andThen($.ne(k.l(HH), k.i(0)), $.leU($.sub(k.G("strstart"), k.l(HH)), k.i(MAX_DIST))), () => {
          k.S("match_length", $.call(this.longestMatchFn(), k.l(HH)));
        });
        k.if($.geU(k.G("match_length"), k.i(MIN_MATCH)), () => {
          k.put(BF, $.call(this.tallyDistFn(), $.sub(k.G("strstart"), k.G("match_start")), $.sub(k.G("match_length"), k.i(MIN_MATCH))));
          k.dec("lookahead", k.G("match_length"));
          k.if($.both($.leU(k.G("match_length"), k.G("max_lazy")), $.geU(k.G("lookahead"), k.i(MIN_MATCH))), () => {
            k.dec("match_length", k.i(1));
            k.doWhile(() => {
              k.inc("strstart", k.i(1));
              k.put(HH, $.call(this.insertStringFn(), k.G("strstart")));
              k.dec("match_length", k.i(1));
            }, $.ne(k.G("match_length"), k.i(0)));
            k.inc("strstart", k.i(1));
          }, () => {
            k.inc("strstart", k.G("match_length"));
            k.S("match_length", k.i(0));
            // the Chromium hash needs no ins_h refresh here
          });
        }, () => {
          k.put(BF, $.call(this.tallyLitFn(), k.m8(D.WIN, k.G("strstart"))));
          k.dec("lookahead", k.i(1));
          k.inc("strstart", k.i(1));
        });
        k.if($.ne(k.l(BF), k.i(0)), () => this.flushBlock(k, 0));
      });
      k.S("insert", $.sel(I32, $.ltU(k.G("strstart"), k.i(MIN_MATCH - 1)), k.G("strstart"), k.i(MIN_MATCH - 1)));
      k.if($.eq(k.l(FLUSH), k.i(Z_FINISH)), () => {
        this.flushBlock(k, 1);
        k.ret(k.i(FINISH_DONE));
      });
      k.if($.ne(k.G("sym_next"), k.i(0)), () => this.flushBlock(k, 0));
      k.ret(k.i(1)); // block_done
    });
  },

  /** deflate_slow(flush) -> block_state (levels 4-9) */
  deflateSlowFn(): number {
    return this.fn("deflate_slow", [I32], [I32], (k) => {
      const FLUSH = 0;
      const $ = k.$;
      const HH = k.local();
      const BF = k.local();
      const MAXI = k.local();
      k.forever((brk) => {
        k.if($.ltU(k.G("lookahead"), k.i(MIN_LOOKAHEAD)), () => {
          $.run(this.fillWindowFn());
          k.if($.both($.ltU(k.G("lookahead"), k.i(MIN_LOOKAHEAD)), $.eq(k.l(FLUSH), k.i(Z_NO_FLUSH))), () => k.ret(k.i(NEED_MORE)));
          k.brIf(brk, $.eq(k.G("lookahead"), k.i(0)));
        });
        k.put(HH, k.i(0));
        k.if($.geU(k.G("lookahead"), k.i(MIN_MATCH)), () => k.put(HH, $.call(this.insertStringFn(), k.G("strstart"))));
        k.S("prev_length", k.G("match_length"));
        k.S("prev_match", k.G("match_start"));
        k.S("match_length", k.i(MIN_MATCH - 1));
        k.if($.andThen($.andThen($.ne(k.l(HH), k.i(0)), $.ltU(k.G("prev_length"), k.G("max_lazy"))),
          $.leU($.sub(k.G("strstart"), k.l(HH)), k.i(MAX_DIST))), () => {
          k.S("match_length", $.call(this.longestMatchFn(), k.l(HH)));
          // strategy is Z_DEFAULT_STRATEGY: only the TOO_FAR rule
          k.if($.both($.leU(k.G("match_length"), k.i(5)),
            $.both($.eq(k.G("match_length"), k.i(MIN_MATCH)), $.gtU($.sub(k.G("strstart"), k.G("match_start")), k.i(TOO_FAR)))), () => {
            k.S("match_length", k.i(MIN_MATCH - 1));
          });
        });
        k.if($.both($.geU(k.G("prev_length"), k.i(MIN_MATCH)), $.leU(k.G("match_length"), k.G("prev_length"))), () => {
          k.put(MAXI, $.sub($.add(k.G("strstart"), k.G("lookahead")), k.i(MIN_MATCH)));
          k.put(BF, $.call(this.tallyDistFn(), $.sub($.sub(k.G("strstart"), k.i(1)), k.G("prev_match")), $.sub(k.G("prev_length"), k.i(MIN_MATCH))));
          k.dec("lookahead", $.sub(k.G("prev_length"), k.i(1)));
          k.dec("prev_length", k.i(2));
          k.doWhile(() => {
            k.inc("strstart", k.i(1));
            k.if($.leU(k.G("strstart"), k.l(MAXI)), () => k.put(HH, $.call(this.insertStringFn(), k.G("strstart"))));
            k.dec("prev_length", k.i(1));
          }, $.ne(k.G("prev_length"), k.i(0)));
          k.S("match_available", k.i(0));
          k.S("match_length", k.i(MIN_MATCH - 1));
          k.inc("strstart", k.i(1));
          k.if($.ne(k.l(BF), k.i(0)), () => this.flushBlock(k, 0));
        }, () => {
          k.if($.ne(k.G("match_available"), k.i(0)), () => {
            k.put(BF, $.call(this.tallyLitFn(), k.m8(D.WIN, $.sub(k.G("strstart"), k.i(1)))));
            k.if($.ne(k.l(BF), k.i(0)), () => this.flushBlockOnly(k, k.i(0)));
            k.inc("strstart", k.i(1));
            k.dec("lookahead", k.i(1));
            k.if($.eq(k.G("avail_out"), k.i(0)), () => k.ret(k.i(NEED_MORE)));
          }, () => {
            k.S("match_available", k.i(1));
            k.inc("strstart", k.i(1));
            k.dec("lookahead", k.i(1));
          });
        });
      });
      k.if($.ne(k.G("match_available"), k.i(0)), () => {
        $.drop($.call(this.tallyLitFn(), k.m8(D.WIN, $.sub(k.G("strstart"), k.i(1)))));
        k.S("match_available", k.i(0));
      });
      k.S("insert", $.sel(I32, $.ltU(k.G("strstart"), k.i(MIN_MATCH - 1)), k.G("strstart"), k.i(MIN_MATCH - 1)));
      k.if($.eq(k.l(FLUSH), k.i(Z_FINISH)), () => {
        this.flushBlock(k, 1);
        k.ret(k.i(FINISH_DONE));
      });
      k.if($.ne(k.G("sym_next"), k.i(0)), () => this.flushBlock(k, 0));
      k.ret(k.i(1)); // block_done
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    flushBlockOnly: (typeof zlDeflateStrategiesPart)["flushBlockOnly"];
    flushBlock: (typeof zlDeflateStrategiesPart)["flushBlock"];
    deflateStoredFn: (typeof zlDeflateStrategiesPart)["deflateStoredFn"];
    deflateFastFn: (typeof zlDeflateStrategiesPart)["deflateFastFn"];
    deflateSlowFn: (typeof zlDeflateStrategiesPart)["deflateSlowFn"];
  }
}

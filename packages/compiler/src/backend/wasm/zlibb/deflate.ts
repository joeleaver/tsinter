/* ZlibBuilder part: deflate() (its zlib header, the configuration
 * table's dispatch, the adler32 trailer, putShortMSB) and
 * deflateSync, Node's processChunkSync driver.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import {
  W_SIZE,
  WINDOW_PADDING,
  HASH_SIZE,
  MIN_MATCH,
  Z_NO_FLUSH,
  Z_FINISH,
  Z_OK,
  Z_STREAM_END,
  Z_BUF_ERROR,
  INIT_STATE,
  BUSY_STATE,
  FINISH_STATE,
  NEED_MORE,
  FINISH_STARTED,
  FINISH_DONE,
  CHUNK,
} from "./constants.js";
import { D, deflateBlob } from "./area.js";
import { K } from "./kernel.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlDeflatePart = {
  /** putShortMSB */
  putShortMsb(k: K, v: X): void {
    const $ = k.$;
    $.run(this.putByteFn(), $.and($.shrU(v, k.i(8)), k.i(0xff)));
    $.run(this.putByteFn(), $.and(v, k.i(0xff)));
  },

  /** deflate(strm, flush) for flush = Z_FINISH, a zlib wrapper, no
   * dictionary -> Z_OK | Z_STREAM_END | Z_BUF_ERROR */
  deflateCallFn(): number {
    return this.fn("deflate", [I32], [I32], (k) => {
      const FLUSH = 0;
      const $ = k.$;
      const HDR = k.local();
      const LF = k.local();
      const BS = k.local();
      k.if($.eq(k.G("avail_out"), k.i(0)), () => k.ret(k.i(Z_BUF_ERROR)));
      // old_flush only feeds the RANK test below, which Z_FINISH skips
      k.S("last_flush", k.l(FLUSH));
      k.if($.ne(k.G("pending"), k.i(0)), () => {
        $.run(this.flushPendingFn());
        k.if($.eq(k.G("avail_out"), k.i(0)), () => {
          k.S("last_flush", k.i(-1));
          k.ret(k.i(Z_OK));
        });
      });
      // (avail_in == 0 && RANK(flush) <= RANK(old_flush) && flush !=
      // Z_FINISH) never holds for Z_FINISH
      k.if($.both($.eq(k.G("status"), k.i(FINISH_STATE)), $.ne(k.G("avail_in"), k.i(0))), () => k.ret(k.i(Z_BUF_ERROR)));
      k.if($.eq(k.G("status"), k.i(INIT_STATE)), () => {
        // header = (Z_DEFLATED + ((w_bits - 8) << 4)) << 8, w_bits 15
        k.put(HDR, k.i((8 + ((15 - 8) << 4)) << 8));
        k.put(LF, $.sel(I32, $.lt(k.G("level"), k.i(2)), k.i(0),
          $.sel(I32, $.lt(k.G("level"), k.i(6)), k.i(1), $.sel(I32, $.eq(k.G("level"), k.i(6)), k.i(2), k.i(3)))));
        k.put(HDR, $.or(k.l(HDR), $.shl(k.l(LF), k.i(6))));
        // strstart is 0: no PRESET_DICT
        k.put(HDR, $.add(k.l(HDR), $.sub(k.i(31), $.raw((c) => {
          c.localGet(HDR);
          c.i32Const(31);
          c.i32RemU();
        }))));
        this.putShortMsb(k, k.l(HDR));
        k.S("adler", k.i(1));
        k.S("status", k.i(BUSY_STATE));
        $.run(this.flushPendingFn());
        k.if($.ne(k.G("pending"), k.i(0)), () => {
          k.S("last_flush", k.i(-1));
          k.ret(k.i(Z_OK));
        });
      });
      k.if($.orElse($.orElse($.ne(k.G("avail_in"), k.i(0)), $.ne(k.G("lookahead"), k.i(0))),
        $.both($.ne(k.l(FLUSH), k.i(Z_NO_FLUSH)), $.ne(k.G("status"), k.i(FINISH_STATE)))), () => {
        k.put(BS, $.sel(I32, $.eq(k.G("level"), k.i(0)), $.call(this.deflateStoredFn(), k.l(FLUSH)),
          $.sel(I32, $.le(k.G("level"), k.i(3)), $.call(this.deflateFastFn(), k.l(FLUSH)), $.call(this.deflateSlowFn(), k.l(FLUSH)))));
        k.if($.either($.eq(k.l(BS), k.i(FINISH_STARTED)), $.eq(k.l(BS), k.i(FINISH_DONE))), () => k.S("status", k.i(FINISH_STATE)));
        k.if($.either($.eq(k.l(BS), k.i(NEED_MORE)), $.eq(k.l(BS), k.i(FINISH_STARTED))), () => {
          k.if($.eq(k.G("avail_out"), k.i(0)), () => k.S("last_flush", k.i(-1)));
          k.ret(k.i(Z_OK));
        });
        // block_done is never answered for Z_FINISH
      });
      k.if($.le(k.G("wrap"), k.i(0)), () => k.ret(k.i(Z_STREAM_END)));
      this.putShortMsb(k, $.shrU(k.G("adler"), k.i(16)));
      this.putShortMsb(k, $.and(k.G("adler"), k.i(0xffff)));
      $.run(this.flushPendingFn());
      k.S("wrap", $.sub(k.i(0), k.G("wrap")));
      k.ret($.sel(I32, $.ne(k.G("pending"), k.i(0)), k.i(Z_OK), k.i(Z_STREAM_END)));
    });
  },

  /** `(bytes<u8>, level) -> bytes<u8>` — zlib.deflateSync(data, {level}):
   * deflateInit2 + Node's processChunkSync. level -1 is 6. */
  deflateSyncFn(): number {
    return this.fn("deflateSync", [this.btRef, I32], [this.btRef], (k) => {
      const [DATA, LEVEL] = [0, 1];
      const $ = k.$;
      const POS = k.local();
      const CAP = k.local();
      const NB = k.local(this.bRef);
      const RET = k.local();
      const R = k.local(this.bRef);
      this.enterArea(k, deflateBlob(), D.SLTREE, "d");
      k.if($.eq(k.l(LEVEL), k.i(-1)), () => k.put(LEVEL, k.i(6)));
      // deflateInit2_: the zeroed window and prev
      this.zero(k, D.WIN, (W_SIZE + WINDOW_PADDING) * 2);
      this.zero(k, D.PREV, W_SIZE * 2);
      k.S("level", k.l(LEVEL));
      k.S("strategy", k.i(0));
      k.S("high_water", k.i(0));
      // deflateResetKeep
      k.S("total_in", k.i(0));
      k.S("total_out", k.i(0));
      k.S("pending", k.i(0));
      k.S("pend_out", k.i(0));
      k.S("wrap", k.i(1));
      k.S("status", k.i(INIT_STATE));
      k.S("adler", k.i(1));
      k.S("last_flush", k.i(-2));
      // _tr_init
      k.S("bi_buf", k.i(0));
      k.S("bi_valid", k.i(0));
      $.run(this.initBlockFn());
      // lm_init: CLEAR_HASH and the configuration row
      this.zero(k, D.HEAD, HASH_SIZE * 2);
      k.S("max_lazy", k.m16(D.CONFIG + 2, k.l(LEVEL), 3));
      k.S("good_match", k.m16(D.CONFIG, k.l(LEVEL), 3));
      k.S("nice_match", k.m16(D.CONFIG + 4, k.l(LEVEL), 3));
      k.S("max_chain", k.m16(D.CONFIG + 6, k.l(LEVEL), 3));
      k.S("strstart", k.i(0));
      k.S("block_start", k.i(0));
      k.S("lookahead", k.i(0));
      k.S("insert", k.i(0));
      k.S("match_length", k.i(MIN_MATCH - 1));
      k.S("prev_length", k.i(MIN_MATCH - 1));
      k.S("match_available", k.i(0));
      k.S("match_start", k.i(0));
      k.S("prev_match", k.i(0));
      k.S("ins_h", k.i(0));
      // the stream
      $.gput(this.IN, $.get(this.BT, 0, k.l(DATA)));
      k.S("next_in", $.get(this.BT, 1, k.l(DATA)));
      k.S("avail_in", $.get(this.BT, 2, k.l(DATA)));
      k.put(CAP, k.i(CHUNK));
      $.gput(this.OUT, $.anew(this.B, k.l(CAP)));
      // processChunkSync: Z_FINISH with a fresh chunk while one fills
      k.forever((brk) => {
        k.if($.gtU($.add(k.l(POS), k.i(CHUNK)), k.l(CAP)), () => {
          k.put(CAP, $.shl(k.l(CAP), k.i(1)));
          k.put(NB, $.anew(this.B, k.l(CAP)));
          $.do(k.l(NB), k.i(0), $.g(this.OUT), k.i(0), k.l(POS));
          k.c.arrayCopy(this.B, this.B);
          $.gput(this.OUT, k.l(NB));
        });
        k.S("next_out", k.l(POS));
        k.S("avail_out", k.i(CHUNK));
        k.put(RET, $.call(this.deflateCallFn(), k.i(Z_FINISH)));
        k.put(POS, k.G("next_out"));
        k.brIf(brk, $.ne(k.G("avail_out"), k.i(0)));
      });
      // Node throws for anything but Z_STREAM_END here; deflate never
      // answers that for a whole buffer
      k.if($.ne(k.l(RET), k.i(Z_STREAM_END)), () => k.$.trap());
      k.put(R, $.anew(this.B, k.l(POS)));
      $.do(k.l(R), k.i(0), $.g(this.OUT), k.i(0), k.l(POS));
      k.c.arrayCopy(this.B, this.B);
      $.gput(this.IN, $.nul(this.B));
      $.gput(this.OUT, $.nul(this.B));
      k.ret($.newBytes(this.deps.allocBytes, "Buffer", $.raw((c) => {
        c.localGet(R);
        c.refAsNonNull();
      }), k.i(0), k.l(POS)));
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    putShortMsb: (typeof zlDeflatePart)["putShortMsb"];
    deflateCallFn: (typeof zlDeflatePart)["deflateCallFn"];
    deflateSyncFn: (typeof zlDeflatePart)["deflateSyncFn"];
  }
}

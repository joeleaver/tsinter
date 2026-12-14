/* ZlibBuilder part: adler32, the pending buffer's byte, short and bit
 * output (put_byte, put_short, send_bits, bi_flush, bi_windup),
 * flush_pending, and read_buf.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import { I32 } from "../module.js";
import { D } from "./area.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlIoPart = {
  /* ── adler32 ───────────────────────────────────────────────────────── */

  /** `(adler, arr, off, len) -> adler` over a byte array's range. */
  adler32Fn(): number {
    return this.fn("adler32", [I32, this.bRef, I32, I32], [I32], (k) => {
      const [AD, ARR, OFF, LEN] = [0, 1, 2, 3];
      const $ = k.$;
      const A1 = k.local();
      const B1 = k.local();
      const N = k.local();
      const P = k.local();
      const END = k.local();
      const BASE = 65521;
      const NMAX = 5552;
      k.put(A1, $.and(k.l(AD), k.i(0xffff)));
      k.put(B1, $.shrU(k.l(AD), k.i(16)));
      k.put(P, k.l(OFF));
      k.while($.gtU(k.l(LEN), k.i(0)), () => {
        k.put(N, $.sel(I32, $.ltU(k.l(LEN), k.i(NMAX)), k.l(LEN), k.i(NMAX)));
        k.put(LEN, $.sub(k.l(LEN), k.l(N)));
        k.put(END, $.add(k.l(P), k.l(N)));
        k.while($.ltU(k.l(P), k.l(END)), () => {
          k.put(A1, $.add(k.l(A1), $.agetU(this.B, k.l(ARR), k.l(P))));
          k.put(B1, $.add(k.l(B1), k.l(A1)));
          k.put(P, $.add(k.l(P), k.i(1)));
        });
        k.put(A1, $.raw((c) => {
          c.localGet(A1);
          c.i32Const(BASE);
          c.i32RemU();
        }));
        k.put(B1, $.raw((c) => {
          c.localGet(B1);
          c.i32Const(BASE);
          c.i32RemU();
        }));
      });
      k.$.do($.or($.shl(k.l(B1), k.i(16)), k.l(A1)));
    });
  },

  /* ══ deflate ═══════════════════════════════════════════════════════ */

  /** put_byte */
  putByteFn(): number {
    return this.fn("put_byte", [I32], [], (k) => {
      k.s8(D.PEND, k.G("pending"), k.l(0));
      k.inc("pending", k.i(1));
    });
  },

  /** put_short (LSB first) */
  putShortFn(): number {
    return this.fn("put_short", [I32], [], (k) => {
      k.$.run(this.putByteFn(), k.$.and(k.l(0), k.i(0xff)));
      k.$.run(this.putByteFn(), k.$.and(k.$.shrU(k.l(0), k.i(8)), k.i(0xff)));
    });
  },

  /** send_bits(value, length) — the 16-bit bit buffer. */
  sendBitsFn(): number {
    return this.fn("send_bits", [I32, I32], [], (k) => {
      const [V, LEN] = [0, 1];
      const $ = k.$;
      k.if($.gt(k.G("bi_valid"), $.sub(k.i(16), k.l(LEN))), () => {
        k.S("bi_buf", $.and($.or(k.G("bi_buf"), $.shl($.and(k.l(V), k.i(0xffff)), k.G("bi_valid"))), k.i(0xffff)));
        $.run(this.putShortFn(), k.G("bi_buf"));
        k.S("bi_buf", $.shrU($.and(k.l(V), k.i(0xffff)), $.sub(k.i(16), k.G("bi_valid"))));
        k.inc("bi_valid", $.sub(k.l(LEN), k.i(16)));
      }, () => {
        k.S("bi_buf", $.and($.or(k.G("bi_buf"), $.shl($.and(k.l(V), k.i(0xffff)), k.G("bi_valid"))), k.i(0xffff)));
        k.inc("bi_valid", k.l(LEN));
      });
    });
  },

  /** bi_flush */
  biFlushFn(): number {
    return this.fn("bi_flush", [], [], (k) => {
      const $ = k.$;
      k.if($.eq(k.G("bi_valid"), k.i(16)), () => {
        $.run(this.putShortFn(), k.G("bi_buf"));
        k.S("bi_buf", k.i(0));
        k.S("bi_valid", k.i(0));
      }, () => {
        k.if($.ge(k.G("bi_valid"), k.i(8)), () => {
          $.run(this.putByteFn(), $.and(k.G("bi_buf"), k.i(0xff)));
          k.S("bi_buf", $.shrU(k.G("bi_buf"), k.i(8)));
          k.dec("bi_valid", k.i(8));
        });
      });
    });
  },

  /** bi_windup */
  biWindupFn(): number {
    return this.fn("bi_windup", [], [], (k) => {
      const $ = k.$;
      k.if($.gt(k.G("bi_valid"), k.i(8)), () => {
        $.run(this.putShortFn(), k.G("bi_buf"));
      }, () => {
        k.if($.gt(k.G("bi_valid"), k.i(0)), () => $.run(this.putByteFn(), $.and(k.G("bi_buf"), k.i(0xff))));
      });
      k.S("bi_buf", k.i(0));
      k.S("bi_valid", k.i(0));
    });
  },

  /** flush_pending: pending_buf → the output array at next_out. */
  flushPendingFn(): number {
    return this.fn("flush_pending", [], [], (k) => {
      const $ = k.$;
      const LEN = k.local();
      const J = k.local();
      $.run(this.biFlushFn());
      k.put(LEN, k.G("pending"));
      k.if($.gtU(k.l(LEN), k.G("avail_out")), () => k.put(LEN, k.G("avail_out")));
      k.if($.eq(k.l(LEN), k.i(0)), () => k.ret());
      k.for(J, k.i(0), k.l(LEN), () => {
        $.aset(this.B, $.g(this.OUT), $.add(k.G("next_out"), k.l(J)), k.m8(D.PEND, $.add(k.G("pend_out"), k.l(J))));
      });
      k.inc("next_out", k.l(LEN));
      k.inc("pend_out", k.l(LEN));
      k.inc("total_out", k.l(LEN));
      k.dec("avail_out", k.l(LEN));
      k.dec("pending", k.l(LEN));
      k.if($.eq(k.G("pending"), k.i(0)), () => k.S("pend_out", k.i(0)));
    });
  },

  /** read_buf into the window (region offset `dst`): `(dst, size) -> n` */
  readBufFn(): number {
    return this.fn("read_buf", [I32, I32], [I32], (k) => {
      const [DST, SIZE] = [0, 1];
      const $ = k.$;
      const LEN = k.local();
      const J = k.local();
      k.put(LEN, k.G("avail_in"));
      k.if($.gtU(k.l(LEN), k.l(SIZE)), () => k.put(LEN, k.l(SIZE)));
      k.if($.eq(k.l(LEN), k.i(0)), () => k.ret(k.i(0)));
      k.dec("avail_in", k.l(LEN));
      k.for(J, k.i(0), k.l(LEN), () => {
        k.s8(0, $.add(k.l(DST), k.l(J)), $.agetU(this.B, $.g(this.IN), $.add(k.G("next_in"), k.l(J))));
      });
      // wrap == 1: the adler32 of what was read
      k.S("adler", $.call(this.adler32Fn(), k.G("adler"), $.g(this.IN), k.G("next_in"), k.l(LEN)));
      k.inc("next_in", k.l(LEN));
      k.inc("total_in", k.l(LEN));
      k.ret(k.l(LEN));
    });
  },

  /** read_buf straight to next_out (deflate_stored): `(len)` */
  readBufOutFn(): number {
    return this.fn("read_buf_out", [I32], [], (k) => {
      const LEN = 0;
      const $ = k.$;
      k.if($.eq(k.l(LEN), k.i(0)), () => k.ret());
      k.dec("avail_in", k.l(LEN));
      $.do($.g(this.OUT), k.G("next_out"), $.g(this.IN), k.G("next_in"), k.l(LEN));
      k.c.arrayCopy(this.B, this.B);
      k.S("adler", $.call(this.adler32Fn(), k.G("adler"), $.g(this.IN), k.G("next_in"), k.l(LEN)));
      k.inc("next_in", k.l(LEN));
      k.inc("total_in", k.l(LEN));
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    adler32Fn: (typeof zlIoPart)["adler32Fn"];
    putByteFn: (typeof zlIoPart)["putByteFn"];
    putShortFn: (typeof zlIoPart)["putShortFn"];
    sendBitsFn: (typeof zlIoPart)["sendBitsFn"];
    biFlushFn: (typeof zlIoPart)["biFlushFn"];
    biWindupFn: (typeof zlIoPart)["biWindupFn"];
    flushPendingFn: (typeof zlIoPart)["flushPendingFn"];
    readBufFn: (typeof zlIoPart)["readBufFn"];
    readBufOutFn: (typeof zlIoPart)["readBufOutFn"];
  }
}

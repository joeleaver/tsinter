/* DgramBuilder part: send's checked-dynamic ladder (Socket.prototype.send's
 * signature shuffle and validation over dynamic arguments).
 *
 * Installed on DgramBuilder.prototype by installPart (dgram.ts). */
import { A, type X } from "../asm.js";
import { F64, I32 } from "../module.js";
import { K_NULL, K_BOOL, K_NUM, K_STR, K_ARR, K_UNDEF, K_BYTES, K_FUNC } from "./codes.js";
import { EQ_HEAP, U_CONN } from "./layout.js";
import type { DgramBuilder } from "../dgram.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dgramSendCheckPart = {
  /* ── send's checked-dynamic ladder (Socket.prototype.send) ────────── */

  /** `>>> 0` over the shapes the ladder reaches. */
  toU32Fn(): number {
    return this.fn("toU32", [this.dynRef], [F64], (f, $) => {
      const D = 0;
      const N = f.local(F64);
      const K = f.local(I32);
      $.put(K, $.get(this.DT, 0, $.l(D)));
      $.put(N, $.d(0));
      $.if($.eq($.l(K), $.i(K_NUM)), () => $.put(N, $.get(this.DT, 1, $.l(D))));
      $.if($.eq($.l(K), $.i(K_BOOL)), () => $.put(N, $.get(this.DT, 1, $.l(D))));
      $.if($.eq($.l(K), $.i(K_STR)), () => $.put(N, $.call(this.deps.strToNumber(), $.flatCast(this.S, $.get(this.DT, 2, $.l(D))))));
      // an object, array, Buffer or function goes through ToPrimitive
      // (valueOf / toString): not modelled
      $.if($.not($.either($.either($.eq($.l(K), $.i(K_NUM)), $.eq($.l(K), $.i(K_BOOL))), $.either($.eq($.l(K), $.i(K_STR)), $.either($.eq($.l(K), $.i(K_UNDEF)), $.eq($.l(K), $.i(K_NULL)))))), () => {
        this.fence($, "an object as a dgram send offset or length");
        $.ret($.d(0));
      });
      // NaN / +-Infinity -> 0; truncate; modulo 2^32
      $.if($.dne($.dsub($.l(N), $.l(N)), $.d(0)), () => $.ret($.d(0)));
      $.put(N, $.raw((c) => {
        c.localGet(N);
        c.f64Trunc();
      }));
      $.put(N, $.dsub($.l(N), $.raw((c) => {
        c.localGet(N);
        c.f64Const(4294967296);
        c.f64Div();
        c.f64Floor();
        c.f64Const(4294967296);
        c.f64Mul();
      })));
      $.do($.l(N));
    });
  },

  truthy($: A, d: X): X {
    return $.call(this.truthyFn(), d);
  },

  truthyFn(): number {
    return this.fn("truthy", [this.dynRef], [I32], (f, $) => {
      const D = 0;
      const K = f.local(I32);
      const N = f.local(F64);
      $.put(K, $.get(this.DT, 0, $.l(D)));
      $.if($.either($.eq($.l(K), $.i(K_UNDEF)), $.eq($.l(K), $.i(K_NULL))), () => $.ret($.i(0)));
      $.if($.either($.eq($.l(K), $.i(K_BOOL)), $.eq($.l(K), $.i(K_NUM))), () => {
        $.put(N, $.get(this.DT, 1, $.l(D)));
        $.ret($.both($.dne($.l(N), $.d(0)), $.deq($.l(N), $.l(N))));
      });
      $.if($.eq($.l(K), $.i(K_STR)), () => $.ret($.gt($.alen($.flatCast(this.S, $.get(this.DT, 2, $.l(D)))), $.i(0))));
      $.do($.i(1));
    });
  },

  kind($: A, d: X): X {
    return $.get(this.DT, 0, d);
  },

  /** `(dyn) -> byteLength` for a string (its UTF-8 length) or bytes. */
  byteLenFn(): number {
    return this.fn("byteLen", [this.dynRef], [F64], (f, $) => {
      const D = 0;
      $.if($.eq(this.kind($, $.l(D)), $.i(K_STR)), () => $.ret($.i2d($.get(this.BT, 2, $.call(this.deps.strToBytes(), $.flatCast(this.S, $.get(this.DT, 2, $.l(D))))))));
      $.do($.i2d($.get(this.BT, 2, $.call(this.deps.dynBytes(), $.l(D)))));
    });
  },

  /** The send ladder over checked-dynamic arguments (buffer, a1..a4) then
   * the send; `fence` is the compiler-rendered refusal for the callback
   * and list forms. 1, or 0 with the error pending. */
  sendChkFn(): number {
    return this.fn("sendChk", [this.udpRef(), this.dynRef, this.dynRef, this.dynRef, this.dynRef, this.dynRef, this.strRef], [I32], (f, $) => {
      const [U, BUF0, A1, A2, A3, A4, FENCE] = [0, 1, 2, 3, 4, 5, 6];
      const BUF = f.local(this.dynRef);
      const OFF = f.local(this.dynRef);
      const LEN = f.local(this.dynRef);
      const PORT = f.local(this.dynRef);
      const ADDR = f.local(this.dynRef);
      const CB = f.local(this.dynRef);
      const CONNECTED = f.local(I32);
      const SLICED = f.local(I32);
      const BL = f.local(F64);
      const O32 = f.local(F64);
      const L32 = f.local(F64);
      const I = f.local(I32);
      const N = f.local(I32);
      const E = f.local(this.dynRef);
      const BYTES = f.local(this.bytesRef);
      const PNUM = f.local(F64);
      const arr = this.deps.dynArr();
      const expected = "of type string or an instance of Buffer, TypedArray, or DataView";
      const argType = (name: string, d: X): void => {
        this.throwErr($, "%TypeError", this.cat($, this.lit($, `The "${name}" argument must be ${expected}. Received `), $.call(this.deps.specificType(), d)), "ERR_INVALID_ARG_TYPE");
        $.ret($.i(0));
      };
      const isBuf = (d: X): X => $.either($.eq(this.kind($, d), $.i(K_STR)), $.eq(this.kind($, d), $.i(K_BYTES)));
      $.put(BUF, $.l(BUF0));
      $.put(OFF, $.l(A1));
      $.put(LEN, $.l(A2));
      $.put(PORT, $.l(A3));
      $.put(ADDR, $.l(A4));
      $.put(CB, $.nul(this.DT));
      $.put(CONNECTED, $.eq($.get(this.udpT(), U_CONN, $.l(U)), $.i(2)));
      const slice = (): void => {
        // sliceBuffer(buffer, offset, length)
        $.if($.not(isBuf($.l(BUF))), () => argType("buffer", $.l(BUF)));
        $.put(BL, $.call(this.byteLenFn(), $.l(BUF)));
        $.put(O32, $.call(this.toU32Fn(), $.l(OFF)));
        this.excReturn($, $.i(0));
        $.put(L32, $.call(this.toU32Fn(), $.l(LEN)));
        this.excReturn($, $.i(0));
        $.if($.dgt($.l(O32), $.l(BL)), () => {
          this.throwErr($, "%RangeError", this.lit($, '"offset" is outside of buffer bounds'), "ERR_BUFFER_OUT_OF_BOUNDS");
          $.ret($.i(0));
        });
        $.if($.dgt($.dadd($.l(O32), $.l(L32)), $.l(BL)), () => {
          this.throwErr($, "%RangeError", this.lit($, '"length" is outside of buffer bounds'), "ERR_BUFFER_OUT_OF_BOUNDS");
          $.ret($.i(0));
        });
        $.put(SLICED, $.i(1));
      };
      $.if($.not($.l(CONNECTED)), () => {
        $.if($.either(this.truthy($, $.l(ADDR)), $.both(this.truthy($, $.l(PORT)), $.ne(this.kind($, $.l(PORT)), $.i(K_FUNC)))), slice, () => {
          $.put(CB, $.l(PORT));
          $.put(PORT, $.l(OFF));
          $.put(ADDR, $.l(LEN));
        });
      }, () => {
        $.if($.eq(this.kind($, $.l(LEN)), $.i(K_NUM)), () => {
          slice();
          $.if($.eq(this.kind($, $.l(PORT)), $.i(K_FUNC)), () => {
            $.put(CB, $.l(PORT));
            $.put(PORT, $.nul(this.DT));
          });
        }, () => $.put(CB, $.l(OFF)));
        $.if($.either($.andThen($.notNull($.l(PORT)), this.truthy($, $.l(PORT))), $.andThen($.notNull($.l(ADDR)), this.truthy($, $.l(ADDR)))), () => {
          this.throwErr($, "%Error", this.lit($, "Already connected"), "ERR_SOCKET_DGRAM_IS_CONNECTED");
          $.ret($.i(0));
        });
      });
      // the list
      $.if($.eq(this.kind($, $.l(BUF)), $.i(K_ARR)), () => {
        $.put(N, arr.len($, $.l(BUF)));
        $.for(I, $.i(0), $.l(N), () => {
          $.put(E, arr.get($, $.l(BUF), $.l(I)));
          $.if($.not(isBuf($.l(E))), () => argType("buffer list arguments", $.l(BUF)));
        });
      }, () => {
        $.if($.not(isBuf($.l(BUF))), () => argType("buffer", $.l(BUF)));
      });
      // if (!connected) port = validatePort(port, 'Port', false)
      $.if($.not($.l(CONNECTED)), () => {
        const PSTR = f.local(I32);
        $.put(PNUM, $.d(-1));
        $.if($.andThen($.notNull($.l(PORT)), $.eq(this.kind($, $.l(PORT)), $.i(K_NUM))), () => $.put(PNUM, $.get(this.DT, 1, $.l(PORT))));
        $.if($.andThen($.notNull($.l(PORT)), $.andThen($.eq(this.kind($, $.l(PORT)), $.i(K_STR)), $.gt($.alen($.flatCast(this.S, $.get(this.DT, 2, $.l(PORT)))), $.i(0)))), () => {
          $.put(PNUM, $.call(this.deps.strToNumber(), $.flatCast(this.S, $.get(this.DT, 2, $.l(PORT)))));
          $.put(PSTR, $.i(1));
        });
        // validatePort's `port === 0 && !allowZero` compares the value
        // itself: a string "0" passes it.
        $.if($.either($.either($.dne($.raw((c) => {
          c.localGet(PNUM);
          c.f64Trunc();
        }), $.l(PNUM)), $.either($.dlt($.l(PNUM), $.d(0)), $.both($.deq($.l(PNUM), $.d(0)), $.not($.l(PSTR))))), $.dgt($.l(PNUM), $.d(65535))), () => {
          this.throwErr($, "%RangeError", this.cat($, this.lit($, "Port should be > 0 and < 65536. Received "), $.call(this.deps.specificType(), $.sel(this.dynRef, $.isNull($.l(PORT)), $.raw((c) => {
            c.i32Const(K_UNDEF);
            c.f64Const(0);
            c.refNull(EQ_HEAP);
            c.structNew(this.DT);
          }), $.l(PORT))), this.lit($, ".")), "ERR_SOCKET_BAD_PORT");
          $.ret($.i(0));
        });
      });
      // callback normalization, then the address
      $.if($.andThen($.notNull($.l(ADDR)), $.eq(this.kind($, $.l(ADDR)), $.i(K_FUNC))), () => {
        $.put(CB, $.l(ADDR));
        $.put(ADDR, $.nul(this.DT));
      }, () => {
        $.if($.andThen($.notNull($.l(ADDR)), $.not($.either($.either($.eq(this.kind($, $.l(ADDR)), $.i(K_UNDEF)), $.eq(this.kind($, $.l(ADDR)), $.i(K_NULL))), $.eq(this.kind($, $.l(ADDR)), $.i(K_STR))))), () => {
          this.throwErr($, "%TypeError", this.cat($, this.lit($, 'The "address" argument must be of type string. Received '), $.call(this.deps.specificType(), $.l(ADDR))), "ERR_INVALID_ARG_TYPE");
          $.ret($.i(0));
        });
      });
      // completion callbacks and lists: the compiler-rendered fence
      $.if($.either($.andThen($.notNull($.l(CB)), $.eq(this.kind($, $.l(CB)), $.i(K_FUNC))), $.eq(this.kind($, $.l(BUF)), $.i(K_ARR))), () => {
        // the rendered SC2020 fence (its code and place in the text) ends
        // the program (GH #86)
        this.deps.fence($.c, () => $.l(FENCE)(), "");
        $.ret($.i(0));
      });
      // the datagram: the buffer (sliced), as bytes
      $.put(BYTES, $.sel(this.bytesRef, $.eq(this.kind($, $.l(BUF)), $.i(K_STR)), $.call(this.deps.strToBytes(), $.flatCast(this.S, $.get(this.DT, 2, $.l(BUF)))), $.call(this.deps.dynBytes(), $.l(BUF))));
      $.if($.l(SLICED), () => {
        $.put(BYTES, $.newBytes(this.deps.allocBytes, "internal", $.get(this.BT, 0, $.l(BYTES)), $.add($.get(this.BT, 1, $.l(BYTES)), $.d2i($.l(O32))), $.d2i($.l(L32))));
      });
      $.do($.call(this.sendFn(), $.l(U), $.l(BYTES), $.sel(F64, $.l(CONNECTED), $.d(0), $.l(PNUM)), $.sel(this.strRef, $.andThen($.notNull($.l(ADDR)), $.eq(this.kind($, $.l(ADDR)), $.i(K_STR))), $.flatCast(this.S, $.get(this.DT, 2, $.l(ADDR))), this.lit($, ""))));
    });
  },
} satisfies ThisType<DgramBuilder> & PartMethods;

declare module "../dgram.js" {
  interface DgramBuilder {
    toU32Fn: (typeof dgramSendCheckPart)["toU32Fn"];
    truthy: (typeof dgramSendCheckPart)["truthy"];
    truthyFn: (typeof dgramSendCheckPart)["truthyFn"];
    kind: (typeof dgramSendCheckPart)["kind"];
    byteLenFn: (typeof dgramSendCheckPart)["byteLenFn"];
    sendChkFn: (typeof dgramSendCheckPart)["sendChkFn"];
  }
}

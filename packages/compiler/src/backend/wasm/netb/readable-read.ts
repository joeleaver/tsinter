/* NetBuilder part: Readable.read: howMuchToRead, the buffer's slicing
 * (fromList) and read itself.
 *
 * Installed on NetBuilder.prototype by installPart (net.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import {
  kFlowing,
  kReading,
  kSync,
  kEnded,
  kNeedReadable,
  kEmittedReadable,
  kDestroyed,
  kErrored,
  kErrorEmitted,
  kCloseEmitted,
} from "./bits.js";
import { S_RS, S_RLEN, S_RBUF, S_RHEAD, S_RN } from "./layout.js";
import { L_DATA } from "./lists.js";
import type { NetBuilder } from "../net.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const netbReadableReadPart = {
  /** howMuchToRead(n, state) */
  howMuchHelper(): number {
    return this.fn("howMuch", [this.sockRef(), F64], [F64], (f) => {
      const c = f.c;
      const S = 0;
      const N = 1;
      this.if_(c, () => {
        c.localGet(N);
        c.f64Const(0);
        c.f64Le();
        this.sget(c, S, S_RLEN);
        c.i32Eqz();
        this.sbits(c, S, S_RS, kEnded);
        c.i32And();
        c.i32Or();
      }, () => {
        c.f64Const(0);
        c.return_();
      });
      this.if_(c, () => {
        c.localGet(N);
        c.localGet(N);
        c.f64Ne();
      }, () => {
        this.if_(c, () => {
          this.sbits(c, S, S_RS, kFlowing);
          this.sget(c, S, S_RLEN);
          c.i32Const(0);
          c.i32Ne();
          c.i32And();
        }, () => {
          this.sget(c, S, S_RBUF);
          this.sget(c, S, S_RHEAD);
          c.arrayGet(this.chunkArrT);
          c.structGet(this.deps.bytesType(), 2);
          c.f64ConvertI32S();
          c.return_();
        });
        this.sget(c, S, S_RLEN);
        c.f64ConvertI32S();
        c.return_();
      });
      this.if_(c, () => {
        c.localGet(N);
        this.sget(c, S, S_RLEN);
        c.f64ConvertI32S();
        c.f64Le();
      }, () => {
        c.localGet(N);
        c.return_();
      });
      this.sbits(c, S, S_RS, kEnded);
      c.ifResult(F64);
      this.sget(c, S, S_RLEN);
      c.f64ConvertI32S();
      c.else_();
      c.f64Const(0);
      c.end();
    });
  },

  /** A view of `b` from `off` for `len` bytes (Buffer.slice shares). */
  slice(c: Code, b: number, off: () => void, len: () => void): void {
    const bt = this.deps.bytesType();
    c.localGet(b);
    c.structGet(bt, 0);
    c.localGet(b);
    c.structGet(bt, 1);
    off();
    c.i32Add();
    len();
    this.deps.allocBytes(c, "Buffer");
  },

  /** fromList(n, state) — n > 0 bytes off the front of the buffer. */
  fromListHelper(): number {
    return this.fn("fromList", [this.sockRef(), I32], [this.bytesRef], (f) => {
      const c = f.c;
      const S = 0;
      const N = 1;
      const bt = this.deps.bytesType();
      const bufT = this.deps.bufType();
      const FIRST = f.local(this.bytesRef);
      const DST = f.local(this.ref(bufT));
      const AT = f.local(I32);
      const I = f.local(I32);
      const CH = f.local(this.bytesRef);
      const TAKE = f.local(I32);
      const copyInto = (): void => {
        // DST[AT ..] = CH[0 .. TAKE)
        c.localGet(DST);
        c.localGet(AT);
        c.localGet(CH);
        c.structGet(bt, 0);
        c.localGet(CH);
        c.structGet(bt, 1);
        c.localGet(TAKE);
        c.arrayCopy(bufT, bufT);
        c.localGet(AT);
        c.localGet(TAKE);
        c.i32Add();
        c.localSet(AT);
      };
      const reset = (): void => {
        this.sset(c, S, S_RBUF, () => c.refNull(this.chunkArrT));
        this.sset(c, S, S_RHEAD, () => c.i32Const(0));
        this.sset(c, S, S_RN, () => c.i32Const(0));
      };
      this.if_(c, () => {
        this.sget(c, S, S_RLEN);
        c.i32Eqz();
      }, () => {
        c.refNull(bt);
        c.return_();
      });
      // Read it all.
      this.if_(c, () => {
        c.localGet(N);
        this.sget(c, S, S_RLEN);
        c.i32GeS();
      }, () => {
        this.if_(c, () => {
          this.sget(c, S, S_RN);
          this.sget(c, S, S_RHEAD);
          c.i32Sub();
          c.i32Const(1);
          c.i32Eq();
        }, () => {
          this.sget(c, S, S_RBUF);
          this.sget(c, S, S_RHEAD);
          c.arrayGet(this.chunkArrT);
          c.localSet(FIRST);
          reset();
          c.localGet(FIRST);
          c.return_();
        });
        this.sget(c, S, S_RLEN);
        c.arrayNewDefault(bufT);
        c.localSet(DST);
        this.sget(c, S, S_RHEAD);
        c.localSet(I);
        this.while_(c, () => {
          c.localGet(I);
          this.sget(c, S, S_RN);
          c.i32LtS();
        }, () => {
          this.sget(c, S, S_RBUF);
          c.localGet(I);
          c.arrayGet(this.chunkArrT);
          c.localTee(CH);
          c.structGet(bt, 2);
          c.localSet(TAKE);
          copyInto();
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
        });
        reset();
        c.localGet(DST);
        c.refAsNonNull();
        c.i32Const(0);
        c.localGet(AT);
        this.deps.allocBytes(c, "Buffer");
        c.return_();
      });
      this.sget(c, S, S_RBUF);
      this.sget(c, S, S_RHEAD);
      c.arrayGet(this.chunkArrT);
      c.localSet(FIRST);
      // A part of the first chunk.
      this.if_(c, () => {
        c.localGet(N);
        c.localGet(FIRST);
        c.structGet(bt, 2);
        c.i32LtS();
      }, () => {
        this.sget(c, S, S_RBUF);
        this.sget(c, S, S_RHEAD);
        this.slice(c, FIRST, () => c.localGet(N), () => {
          c.localGet(FIRST);
          c.structGet(bt, 2);
          c.localGet(N);
          c.i32Sub();
        });
        c.arraySet(this.chunkArrT);
        this.slice(c, FIRST, () => c.i32Const(0), () => c.localGet(N));
        c.return_();
      });
      // Exactly the first chunk.
      this.if_(c, () => {
        c.localGet(N);
        c.localGet(FIRST);
        c.structGet(bt, 2);
        c.i32Eq();
      }, () => {
        this.sget(c, S, S_RBUF);
        this.sget(c, S, S_RHEAD);
        c.refNull(bt);
        c.arraySet(this.chunkArrT);
        this.sset(c, S, S_RHEAD, () => {
          this.sget(c, S, S_RHEAD);
          c.i32Const(1);
          c.i32Add();
        });
        this.if_(c, () => {
          this.sget(c, S, S_RHEAD);
          this.sget(c, S, S_RN);
          c.i32Eq();
        }, reset);
        c.localGet(FIRST);
        c.return_();
      });
      // n spans chunks: copy whole chunks, then the head of the last.
      c.localGet(N);
      c.arrayNewDefault(bufT);
      c.localSet(DST);
      this.while_(c, () => {
        c.localGet(AT);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        this.sget(c, S, S_RBUF);
        this.sget(c, S, S_RHEAD);
        c.arrayGet(this.chunkArrT);
        c.localSet(CH);
        this.if_(c, () => {
          c.localGet(N);
          c.localGet(AT);
          c.i32Sub();
          c.localGet(CH);
          c.structGet(bt, 2);
          c.i32GeS();
        }, () => {
          c.localGet(CH);
          c.structGet(bt, 2);
          c.localSet(TAKE);
          copyInto();
          this.sget(c, S, S_RBUF);
          this.sget(c, S, S_RHEAD);
          c.refNull(bt);
          c.arraySet(this.chunkArrT);
          this.sset(c, S, S_RHEAD, () => {
            this.sget(c, S, S_RHEAD);
            c.i32Const(1);
            c.i32Add();
          });
        }, () => {
          c.localGet(N);
          c.localGet(AT);
          c.i32Sub();
          c.localSet(TAKE);
          // The rest of this chunk stays.
          this.sget(c, S, S_RBUF);
          this.sget(c, S, S_RHEAD);
          this.slice(c, CH, () => c.localGet(TAKE), () => {
            c.localGet(CH);
            c.structGet(bt, 2);
            c.localGet(TAKE);
            c.i32Sub();
          });
          c.arraySet(this.chunkArrT);
          copyInto();
        });
      });
      this.if_(c, () => {
        this.sget(c, S, S_RHEAD);
        this.sget(c, S, S_RN);
        c.i32Eq();
      }, reset);
      c.localGet(DST);
      c.refAsNonNull();
      c.i32Const(0);
      c.localGet(N);
      this.deps.allocBytes(c, "Buffer");
    });
  },

  /** Readable.prototype.read(n) — n is 0, or NaN for read(). */
  readHelper(): number {
    return this.fn("read", [this.sockRef(), F64], [this.bytesRef], (f) => {
      const c = f.c;
      const S = 0;
      const N = 1;
      const NORIG = f.local(F64);
      const DOREAD = f.local(I32);
      const RET = f.local(this.bytesRef);
      const howMuch = (from: number): void => {
        c.localGet(S);
        c.localGet(from);
        c.call(this.howMuchHelper());
        c.localSet(N);
      };
      c.localGet(N);
      c.localSet(NORIG);
      this.if_(c, () => {
        c.localGet(N);
        c.f64Const(0);
        c.f64Ne();
      }, () => this.sbitClr(c, S, S_RS, kEmittedReadable));
      this.if_(c, () => {
        c.localGet(N);
        c.f64Const(0);
        c.f64Eq();
        this.sbits(c, S, S_RS, kNeedReadable);
        c.i32And();
        this.sget(c, S, S_RLEN);
        c.call(this.deps.defaultHwm());
        c.i32GeS();
        this.sbits(c, S, S_RS, kEnded);
        c.i32Or();
        c.i32And();
      }, () => {
        this.if_(c, () => {
          this.sget(c, S, S_RLEN);
          c.i32Eqz();
          this.sbits(c, S, S_RS, kEnded);
          c.i32And();
        }, () => {
          c.localGet(S);
          c.call(this.endReadableHelper());
        }, () => {
          c.localGet(S);
          c.call(this.emitReadableHelper());
        });
        c.refNull(this.deps.bytesType());
        c.return_();
      });
      howMuch(N);
      this.if_(c, () => {
        c.localGet(N);
        c.f64Const(0);
        c.f64Eq();
        this.sbits(c, S, S_RS, kEnded);
        c.i32And();
      }, () => {
        this.if_(c, () => {
          this.sget(c, S, S_RLEN);
          c.i32Eqz();
        }, () => {
          c.localGet(S);
          c.call(this.endReadableHelper());
        });
        c.refNull(this.deps.bytesType());
        c.return_();
      });
      this.sbits(c, S, S_RS, kNeedReadable);
      c.localSet(DOREAD);
      this.if_(c, () => {
        this.sget(c, S, S_RLEN);
        c.i32Eqz();
        this.sget(c, S, S_RLEN);
        c.f64ConvertI32S();
        c.localGet(N);
        c.f64Sub();
        c.call(this.deps.defaultHwm());
        c.f64ConvertI32S();
        c.f64Lt();
        c.i32Or();
      }, () => {
        c.i32Const(1);
        c.localSet(DOREAD);
      });
      this.if_(c, () => this.sbits(c, S, S_RS, kReading | kEnded | kDestroyed | kErrored), () => {
        c.i32Const(0);
        c.localSet(DOREAD);
      }, () => {
        this.if_(c, () => c.localGet(DOREAD), () => {
          this.sbitSet(c, S, S_RS, kReading | kSync);
          this.if_(c, () => {
            this.sget(c, S, S_RLEN);
            c.i32Eqz();
          }, () => this.sbitSet(c, S, S_RS, kNeedReadable));
          c.localGet(S);
          c.call(this.socketReadHelper());
          this.sbitClr(c, S, S_RS, kSync);
          this.if_(c, () => {
            this.sbits(c, S, S_RS, kReading);
            c.i32Eqz();
          }, () => howMuch(NORIG));
        });
      });
      this.if_(c, () => {
        c.localGet(N);
        c.f64Const(0);
        c.f64Gt();
      }, () => {
        c.localGet(S);
        c.localGet(N);
        c.i32TruncF64S();
        c.call(this.fromListHelper());
        c.localSet(RET);
      });
      this.if_(c, () => {
        c.localGet(RET);
        c.refIsNull();
      }, () => {
        this.if_(c, () => {
          this.sget(c, S, S_RLEN);
          c.call(this.deps.defaultHwm());
          c.i32LeS();
        }, () => this.sbitSet(c, S, S_RS, kNeedReadable));
        c.f64Const(0);
        c.localSet(N);
      }, () => {
        this.sset(c, S, S_RLEN, () => {
          this.sget(c, S, S_RLEN);
          c.localGet(N);
          c.i32TruncF64S();
          c.i32Sub();
        });
      });
      this.if_(c, () => {
        this.sget(c, S, S_RLEN);
        c.i32Eqz();
      }, () => {
        this.if_(c, () => {
          this.sbits(c, S, S_RS, kEnded);
          c.i32Eqz();
        }, () => this.sbitSet(c, S, S_RS, kNeedReadable));
        this.if_(c, () => {
          c.localGet(NORIG);
          c.localGet(N);
          c.f64Ne();
          this.sbits(c, S, S_RS, kEnded);
          c.i32And();
        }, () => {
          c.localGet(S);
          c.call(this.endReadableHelper());
        });
      });
      this.if_(c, () => {
        c.localGet(RET);
        c.refIsNull();
        c.i32Eqz();
        this.sbits(c, S, S_RS, kErrorEmitted | kCloseEmitted);
        c.i32Eqz();
        c.i32And();
      }, () => {
        c.localGet(S);
        c.localGet(RET);
        c.call(this.emitHelper(L_DATA));
        c.drop();
      });
      c.localGet(RET);
    });
  },
} satisfies ThisType<NetBuilder> & PartMethods;

declare module "../net.js" {
  interface NetBuilder {
    howMuchHelper: (typeof netbReadableReadPart)["howMuchHelper"];
    slice: (typeof netbReadableReadPart)["slice"];
    fromListHelper: (typeof netbReadableReadPart)["fromListHelper"];
    readHelper: (typeof netbReadableReadPart)["readHelper"];
  }
}

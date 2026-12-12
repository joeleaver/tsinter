/* HostEvBuilder part: readline's line splitter (G2): a substring, one
 * line's dispatch and kNormalWrite over a chunk.
 *
 * Installed on HostEvBuilder.prototype by installPart (hostev.ts). */
import { I32 } from "../module.js";
import {
  R_PROMPT,
  R_OLD,
  R_QCB,
  R_QSHAPE,
  R_LINE,
  R_SAWCR,
  R_DEC,
  R_DELAY,
  R_SAWAT,
  EQ_HEAP,
  REF_EQ,
} from "./layout.js";
import type { HostEvBuilder } from "../hostev.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const hevReadlineLinesPart = {
  /** `%w.hev.sub(s, from, to) -> string` */
  subHelper(): number {
    return this.fn("sub", [this.strRef, I32, I32], [this.strRef], (f) => {
      const c = f.c;
      const S = 0;
      const A = 1;
      const B = 2;
      const T = f.local(this.strRef);
      const strT = this.deps.strType();
      c.localGet(B);
      c.localGet(A);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(T);
      c.localGet(T);
      c.i32Const(0);
      c.localGet(S);
      c.localGet(A);
      c.localGet(B);
      c.localGet(A);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(T);
    });
  },

  /** `%w.hev.rlLine(rl, line)` — kOnLine: the pending question's callback,
   * taken first (and the prompt restored), or nothing ('line' unheard). */
  rlLineHelper(): number {
    return this.fn("rlLine", [this.rlRef, this.strRef], [], (f) => {
      const c = f.c;
      const R = 0;
      const LINE = 1;
      const CB = f.local(REF_EQ);
      const SHAPE = f.local(I32);
      c.localGet(R);
      c.structGet(this.rlT, R_QCB);
      c.localTee(CB);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(R);
      c.structGet(this.rlT, R_QSHAPE);
      c.localSet(SHAPE);
      c.localGet(R);
      c.refNull(EQ_HEAP);
      c.structSet(this.rlT, R_QCB);
      c.localGet(R);
      c.localGet(R);
      c.structGet(this.rlT, R_OLD);
      c.structSet(this.rlT, R_PROMPT);
      this.if_(c, () => {
        c.localGet(SHAPE);
        c.i32Const(2);
        c.i32Eq();
      }, () => {
        const pair = this.deps.strClos();
        c.localGet(CB);
        c.refCast(pair.clos);
        c.localGet(LINE);
        c.localGet(CB);
        c.refCast(pair.clos);
        c.structGet(pair.clos, 0);
        c.callRef(pair.fn);
      }, () => {
        const pair = this.deps.voidClos();
        c.localGet(CB);
        c.refCast(pair.clos);
        c.localGet(CB);
        c.refCast(pair.clos);
        c.structGet(pair.clos, 0);
        c.callRef(pair.fn);
      });
    });
  },

  /** `%w.hev.rlWrite(rl, chunk)` — kNormalWrite: decode, the leading-\n
   * skip after a chunk-final \r, then every line the chunk completes
   * (found before any is dispatched), the remainder kept as the line
   * buffer. Stops at a throw (pending cell set). */
  rlWriteHelper(): number {
    return this.fn("rlWrite", [this.rlRef, this.bytesRef], [], (f) => {
      const c = f.c;
      const R = 0;
      const CHUNK = 1;
      const S = f.local(this.strRef);
      const N = f.local(I32);
      const I = f.local(I32);
      const CH = f.local(I32);
      const FOUND = f.local(I32);
      const LINES = f.local(this.ref(this.strArrT));
      const LN = f.local(I32);
      const ST = f.local(I32);
      const LB = f.local(this.strRef);
      const K = f.local(I32);
      const strT = this.deps.strType();
      const sub = this.subHelper();
      const charAt = (idx: () => void): void => {
        c.localGet(S);
        idx();
        c.arrayGetU(strT);
      };
      // string = this[kDecoder].write(b)
      this.deps.pushStrLit(c, "utf8");
      c.localGet(R);
      c.structGet(this.rlT, R_DEC);
      c.localGet(CHUNK);
      c.call(this.deps.strdecWrite());
      c.localSet(S);
      c.localGet(R);
      this.deps.pushStrLit(c, "utf8");
      c.localGet(R);
      c.structGet(this.rlT, R_DEC);
      c.localGet(CHUNK);
      c.call(this.deps.strdecNext());
      c.structSet(this.rlT, R_DEC);
      c.localGet(S);
      c.arrayLen();
      c.localSet(N);
      // kSawReturnAt within crlfDelay (`DateNow() - kSawReturnAt <=
      // crlfDelay`, on the monotonic clock): a leading \n belongs to the
      // last chunk's \r. Outside the window the mark stays.
      this.if_(c, () => {
        c.localGet(R);
        c.structGet(this.rlT, R_SAWCR);
        c.call(this.deps.nowFunc());
        c.localGet(R);
        c.structGet(this.rlT, R_SAWAT);
        c.f64Sub();
        c.localGet(R);
        c.structGet(this.rlT, R_DELAY);
        c.f64Le();
        c.i32And();
      }, () => {
        this.if_(c, () => {
          c.localGet(N);
          c.i32Const(0);
          c.i32GtS();
        }, () => {
          this.if_(c, () => {
            charAt(() => c.i32Const(0));
            c.i32Const(10);
            c.i32Eq();
          }, () => {
            c.localGet(S);
            c.i32Const(1);
            c.localGet(N);
            c.call(sub);
            c.localSet(S);
            c.localGet(N);
            c.i32Const(1);
            c.i32Sub();
            c.localSet(N);
          });
        });
        c.localGet(R);
        c.i32Const(0);
        c.structSet(this.rlT, R_SAWCR);
      });
      // Does the new part hold a line ending?
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
        c.localGet(FOUND);
        c.i32Eqz();
        c.i32And();
      }, () => {
        charAt(() => c.localGet(I));
        c.localSet(CH);
        c.localGet(CH);
        c.i32Const(10);
        c.i32Eq();
        c.localGet(CH);
        c.i32Const(13);
        c.i32Eq();
        c.i32Or();
        c.localSet(FOUND);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      // No ending: the line buffer grows.
      this.if_(c, () => {
        c.localGet(FOUND);
        c.i32Eqz();
      }, () => {
        this.if_(c, () => {
          c.localGet(N);
          c.i32Const(0);
          c.i32GtS();
        }, () => {
          c.localGet(R);
          c.structGet(this.rlT, R_LINE);
          c.localTee(LB);
          c.refIsNull();
          c.ifVoid();
          c.localGet(R);
          c.localGet(S);
          c.structSet(this.rlT, R_LINE);
          c.else_();
          c.localGet(R);
          c.localGet(LB);
          c.localGet(S);
          c.call(this.deps.concat());
          c.structSet(this.rlT, R_LINE);
          c.end();
        });
        c.return_();
      });
      // A non-empty line buffer joins the front.
      c.localGet(R);
      c.structGet(this.rlT, R_LINE);
      c.localSet(LB);
      this.if_(c, () => {
        c.localGet(LB);
        c.refIsNull();
        c.i32Eqz();
      }, () => {
        this.if_(c, () => {
          c.localGet(LB);
          c.arrayLen();
        }, () => {
          c.localGet(LB);
          c.localGet(S);
          c.call(this.deps.concat());
          c.localSet(S);
          c.localGet(S);
          c.arrayLen();
          c.localSet(N);
        });
      });
      c.localGet(R);
      c.refNull(strT);
      c.structSet(this.rlT, R_LINE);
      // kSawReturnAt = string.endsWith('\r')
      c.localGet(R);
      c.localGet(N);
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      charAt(() => {
        c.localGet(N);
        c.i32Const(1);
        c.i32Sub();
      });
      c.i32Const(13);
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.structSet(this.rlT, R_SAWCR);
      c.localGet(R);
      c.call(this.deps.nowFunc());
      c.structSet(this.rlT, R_SAWAT);
      // Every line, /\r?\n|\r(?!\n)/g, before any is dispatched.
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(this.strArrT);
      c.localSet(LINES);
      c.i32Const(0);
      c.localSet(I);
      this.while_(c, () => {
        c.localGet(I);
        c.localGet(N);
        c.i32LtS();
      }, () => {
        charAt(() => c.localGet(I));
        c.localSet(CH);
        this.if_(c, () => {
          c.localGet(CH);
          c.i32Const(10);
          c.i32Eq();
          c.localGet(CH);
          c.i32Const(13);
          c.i32Eq();
          c.i32Or();
        }, () => {
          c.localGet(LINES);
          c.localGet(LN);
          c.localGet(S);
          c.localGet(ST);
          c.localGet(I);
          c.call(sub);
          c.arraySet(this.strArrT);
          c.localGet(LN);
          c.i32Const(1);
          c.i32Add();
          c.localSet(LN);
          // \r\n is one ending.
          this.if_(c, () => {
            c.localGet(CH);
            c.i32Const(13);
            c.i32Eq();
            c.localGet(I);
            c.i32Const(1);
            c.i32Add();
            c.localGet(N);
            c.i32LtS();
            c.i32And();
          }, () => {
            this.if_(c, () => {
              charAt(() => {
                c.localGet(I);
                c.i32Const(1);
                c.i32Add();
              });
              c.i32Const(10);
              c.i32Eq();
            }, () => {
              c.localGet(I);
              c.i32Const(1);
              c.i32Add();
              c.localSet(I);
            });
          });
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(ST);
        });
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      });
      // Either '' or the unfinished portion of the next line.
      c.localGet(R);
      c.localGet(S);
      c.localGet(ST);
      c.localGet(N);
      c.call(sub);
      c.structSet(this.rlT, R_LINE);
      this.while_(c, () => {
        c.localGet(K);
        c.localGet(LN);
        c.i32LtS();
      }, () => {
        c.localGet(R);
        c.localGet(LINES);
        c.localGet(K);
        c.arrayGet(this.strArrT);
        c.call(this.rlLineHelper());
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.return_();
        c.end();
        c.localGet(K);
        c.i32Const(1);
        c.i32Add();
        c.localSet(K);
      });
    });
  },
} satisfies ThisType<HostEvBuilder> & PartMethods;

declare module "../hostev.js" {
  interface HostEvBuilder {
    subHelper: (typeof hevReadlineLinesPart)["subHelper"];
    rlLineHelper: (typeof hevReadlineLinesPart)["rlLineHelper"];
    rlWriteHelper: (typeof hevReadlineLinesPart)["rlWriteHelper"];
  }
}

/* ZlibBuilder part: inflateSync, inflate.c's state machine for a zlib
 * stream.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { E } from "./errors.js";
import { CHUNK } from "./constants.js";
import { I, CODES, LENS, DISTS, inflateBlob } from "./area.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlInflatePart = {
  /** `(bytes<u8>) -> bytes<u8> | null` — zlib.inflateSync(data): one
   * inflate(Z_FINISH) over the whole input. Null sets errGlobal(). */
  inflateSyncFn(): number {
    return this.fn("inflateSync", [this.btRef], [this.btRef], (k) => {
      const DATA = 0;
      const $ = k.$;
      const c = k.c;
      // the registers
      const NXT = k.local();
      const END = k.local();
      const PUT = k.local();
      const CAP = k.local();
      const HOLD = k.local();
      const BITS = k.local();
      // the state
      const MODE = k.local();
      const LAST = k.local();
      const LENGTH = k.local();
      const OFFSET = k.local();
      const EXTRA = k.local();
      const NLEN = k.local();
      const NDIST = k.local();
      const NCODE = k.local();
      const HAVE = k.local();
      const LENCODE = k.local();
      const DISTCODE = k.local();
      const LENBITS = k.local();
      const DISTBITS = k.local();
      const NEXTT = k.local();
      const FIXED = k.local(); // fixed tables built in this call
      const FLENCODE = k.local();
      const FDISTCODE = k.local();
      const HERE = k.local();
      const LASTC = k.local();
      const LEN = k.local();
      const COPY = k.local();
      const FROM = k.local();
      const J = k.local();
      const NB = k.local(this.bRef);
      const R = k.local(this.bRef);
      this.enterArea(k, inflateBlob(), I.ORDER, "i");
      $.gput(this.IN, $.get(this.BT, 0, k.l(DATA)));
      k.put(NXT, $.get(this.BT, 1, k.l(DATA)));
      k.put(END, $.add(k.l(NXT), $.get(this.BT, 2, k.l(DATA))));
      k.put(CAP, k.i(CHUNK));
      $.gput(this.OUT, $.anew(this.B, k.l(CAP)));
      k.S("%ierr", k.i(0));

      const fail = (id: number): void => {
        k.S("%ierr", k.i(id));
        $.gput(this.IN, $.nul(this.B));
        $.gput(this.OUT, $.nul(this.B));
        k.ret($.nul(this.BT));
      };
      /** room for n more output bytes */
      const room = (n: X): void => {
        k.if($.gtU($.add(k.l(PUT), n), k.l(CAP)), () => {
          k.put(CAP, $.shl(k.l(CAP), k.i(1)));
          k.while($.gtU($.add(k.l(PUT), n), k.l(CAP)), () => k.put(CAP, $.shl(k.l(CAP), k.i(1))));
          k.put(NB, $.anew(this.B, k.l(CAP)));
          $.do(k.l(NB), k.i(0), $.g(this.OUT), k.i(0), k.l(PUT));
          c.arrayCopy(this.B, this.B);
          $.gput(this.OUT, k.l(NB));
        });
      };
      const bitsN = (n: X): X => $.and(k.l(HOLD), $.sub($.shl(k.i(1), n), k.i(1)));
      const drop = (n: X): void => {
        k.put(HOLD, $.shrU(k.l(HOLD), n));
        k.put(BITS, $.sub(k.l(BITS), n));
      };
      const initbits = (): void => {
        k.put(HOLD, k.i(0));
        k.put(BITS, k.i(0));
      };
      const bytebits = (): void => {
        k.put(HOLD, $.shrU(k.l(HOLD), $.and(k.l(BITS), k.i(7))));
        k.put(BITS, $.sub(k.l(BITS), $.and(k.l(BITS), k.i(7))));
      };

      k.block((leave) => {
        const pullbyte = (): void => {
          k.brIf(leave, $.geU(k.l(NXT), k.l(END)));
          k.put(HOLD, $.add(k.l(HOLD), $.shl($.agetU(this.B, $.g(this.IN), k.l(NXT)), k.l(BITS))));
          k.put(NXT, $.add(k.l(NXT), k.i(1)));
          k.put(BITS, $.add(k.l(BITS), k.i(8)));
        };
        const needbits = (n: X): void => {
          k.while($.ltU(k.l(BITS), n), () => pullbyte());
        };
        /** for (;;) { here = tbl[BITS(nbits)]; if (here.bits <= bits)
         * break; PULLBYTE(); } */
        const lookup = (tbl: X, idx: () => X, need: () => X): void => {
          k.forever((brk) => {
            k.put(HERE, k.m32(0, $.add(tbl, $.shl(idx(), k.i(2))), 0));
            k.brIf(brk, $.leU(need(), k.l(BITS)));
            pullbyte();
          });
        };
        const op = (h: number): X => $.and(k.l(h), k.i(0xff));
        const hbits = (h: number): X => $.and($.shrU(k.l(h), k.i(8)), k.i(0xff));
        const val = (h: number): X => $.shrU(k.l(h), k.i(16));

        const M = {
          HEAD: 0, DICTID: 1, DICT: 2, TYPE: 3, TYPEDO: 4, STORED: 5, COPY_: 6, COPY: 7, TABLE: 8, LENLENS: 9, CODELENS: 10,
          LEN_: 11, LEN: 12, LENEXT: 13, DIST: 14, DISTEXT: 15, MATCH: 16, LIT: 17, CHECK: 18, DONE: 19,
        } as const;
        k.put(MODE, k.i(M.HEAD));
        k.loop((top) => {
          const brk = (): void => k.br(top);
          k.switch(k.l(MODE), [
            // HEAD
            () => {
              needbits(k.i(16));
              k.if($.ne($.raw((cc) => {
                $.add($.shl(bitsN(k.i(8)), k.i(8)), $.shrU(k.l(HOLD), k.i(8)))();
                cc.i32Const(31);
                cc.i32RemU();
              }), k.i(0)), () => fail(E.HEADER));
              k.if($.ne(bitsN(k.i(4)), k.i(8)), () => fail(E.METHOD));
              drop(k.i(4));
              k.put(LEN, $.add(bitsN(k.i(4)), k.i(8)));
              k.if($.gtU(k.l(LEN), k.i(15)), () => fail(E.WSIZE));
              k.put(MODE, $.sel(I32, $.ne($.and(k.l(HOLD), k.i(0x200)), k.i(0)), k.i(M.DICTID), k.i(M.TYPE)));
              initbits();
              brk();
            },
            // DICTID
            () => {
              needbits(k.i(32));
              initbits();
              k.put(MODE, k.i(M.DICT));
            },
            // DICT: no dictionary was set
            () => {
              fail(E.DICT);
            },
            // TYPE
            () => {
              k.put(MODE, k.i(M.TYPEDO));
            },
            // TYPEDO
            () => {
              k.if($.ne(k.l(LAST), k.i(0)), () => {
                bytebits();
                k.put(MODE, k.i(M.CHECK));
                brk();
              });
              needbits(k.i(3));
              k.put(LAST, bitsN(k.i(1)));
              drop(k.i(1));
              k.put(LEN, bitsN(k.i(2)));
              k.if($.eq(k.l(LEN), k.i(0)), () => k.put(MODE, k.i(M.STORED)));
              k.if($.eq(k.l(LEN), k.i(1)), () => {
                // fixedtables (BUILDFIXED's construction, once per call)
                k.if($.not(k.l(FIXED)), () => {
                  k.for(J, k.i(0), k.i(288), () => {
                    k.s16(I.FLENS, k.l(J), $.sel(I32, $.lt(k.l(J), k.i(144)), k.i(8),
                      $.sel(I32, $.lt(k.l(J), k.i(256)), k.i(9), $.sel(I32, $.lt(k.l(J), k.i(280)), k.i(7), k.i(8)))));
                  });
                  $.drop($.call(this.inflateTableFn(), k.i(LENS), k.i(I.FLENS), k.i(288), k.i(I.FIXED), k.i(9)));
                  k.put(FDISTCODE, k.G("t_next"));
                  k.for(J, k.i(0), k.i(32), () => k.s16(I.FLENS, k.l(J), k.i(5)));
                  $.drop($.call(this.inflateTableFn(), k.i(DISTS), k.i(I.FLENS), k.i(32), k.l(FDISTCODE), k.i(5)));
                  k.put(FLENCODE, k.i(I.FIXED));
                  k.put(FIXED, k.i(1));
                });
                k.put(LENCODE, k.l(FLENCODE));
                k.put(LENBITS, k.i(9));
                k.put(DISTCODE, k.l(FDISTCODE));
                k.put(DISTBITS, k.i(5));
                k.put(MODE, k.i(M.LEN_));
              });
              k.if($.eq(k.l(LEN), k.i(2)), () => k.put(MODE, k.i(M.TABLE)));
              k.if($.eq(k.l(LEN), k.i(3)), () => fail(E.BTYPE));
              drop(k.i(2));
              brk();
            },
            // STORED
            () => {
              bytebits();
              needbits(k.i(32));
              k.if($.ne($.and(k.l(HOLD), k.i(0xffff)), $.xor($.shrU(k.l(HOLD), k.i(16)), k.i(0xffff))), () => fail(E.STORED));
              k.put(LENGTH, $.and(k.l(HOLD), k.i(0xffff)));
              initbits();
              k.put(MODE, k.i(M.COPY_));
            },
            // COPY_
            () => {
              k.put(MODE, k.i(M.COPY));
            },
            // COPY
            () => {
              k.put(COPY, k.l(LENGTH));
              k.if($.ne(k.l(COPY), k.i(0)), () => {
                k.if($.gtU(k.l(COPY), $.sub(k.l(END), k.l(NXT))), () => k.put(COPY, $.sub(k.l(END), k.l(NXT))));
                k.brIf(leave, $.eq(k.l(COPY), k.i(0)));
                room(k.l(COPY));
                $.do($.g(this.OUT), k.l(PUT), $.g(this.IN), k.l(NXT), k.l(COPY));
                c.arrayCopy(this.B, this.B);
                k.put(NXT, $.add(k.l(NXT), k.l(COPY)));
                k.put(PUT, $.add(k.l(PUT), k.l(COPY)));
                k.put(LENGTH, $.sub(k.l(LENGTH), k.l(COPY)));
                brk();
              });
              k.put(MODE, k.i(M.TYPE));
              brk();
            },
            // TABLE
            () => {
              needbits(k.i(14));
              k.put(NLEN, $.add(bitsN(k.i(5)), k.i(257)));
              drop(k.i(5));
              k.put(NDIST, $.add(bitsN(k.i(5)), k.i(1)));
              drop(k.i(5));
              k.put(NCODE, $.add(bitsN(k.i(4)), k.i(4)));
              drop(k.i(4));
              k.if($.either($.gtU(k.l(NLEN), k.i(286)), $.gtU(k.l(NDIST), k.i(30))), () => fail(E.NSYMS));
              k.put(HAVE, k.i(0));
              k.put(MODE, k.i(M.LENLENS));
            },
            // LENLENS
            () => {
              k.while($.ltU(k.l(HAVE), k.l(NCODE)), () => {
                needbits(k.i(3));
                k.s16(I.LENS, k.m16(I.ORDER, k.l(HAVE)), bitsN(k.i(3)));
                k.put(HAVE, $.add(k.l(HAVE), k.i(1)));
                drop(k.i(3));
              });
              k.while($.ltU(k.l(HAVE), k.i(19)), () => {
                k.s16(I.LENS, k.m16(I.ORDER, k.l(HAVE)), k.i(0));
                k.put(HAVE, $.add(k.l(HAVE), k.i(1)));
              });
              k.put(NEXTT, k.i(I.CODES));
              k.put(LENCODE, k.l(NEXTT));
              k.if($.ne($.call(this.inflateTableFn(), k.i(CODES), k.i(I.LENS), k.i(19), k.l(NEXTT), k.i(7)), k.i(0)), () => fail(E.CLSET));
              k.put(NEXTT, k.G("t_next"));
              k.put(LENBITS, k.G("t_bits"));
              k.put(HAVE, k.i(0));
              k.put(MODE, k.i(M.CODELENS));
            },
            // CODELENS
            () => {
              k.while($.ltU(k.l(HAVE), $.add(k.l(NLEN), k.l(NDIST))), () => {
                lookup(k.l(LENCODE), () => bitsN(k.l(LENBITS)), () => hbits(HERE));
                k.if($.ltU(val(HERE), k.i(16)), () => {
                  drop(hbits(HERE));
                  k.s16(I.LENS, k.l(HAVE), val(HERE));
                  k.put(HAVE, $.add(k.l(HAVE), k.i(1)));
                }, () => {
                  k.if($.eq(val(HERE), k.i(16)), () => {
                    needbits($.add(hbits(HERE), k.i(2)));
                    drop(hbits(HERE));
                    k.if($.eq(k.l(HAVE), k.i(0)), () => fail(E.REPEAT));
                    k.put(LEN, k.m16(I.LENS, $.sub(k.l(HAVE), k.i(1))));
                    k.put(COPY, $.add(k.i(3), bitsN(k.i(2))));
                    drop(k.i(2));
                  }, () => {
                    k.if($.eq(val(HERE), k.i(17)), () => {
                      needbits($.add(hbits(HERE), k.i(3)));
                      drop(hbits(HERE));
                      k.put(LEN, k.i(0));
                      k.put(COPY, $.add(k.i(3), bitsN(k.i(3))));
                      drop(k.i(3));
                    }, () => {
                      needbits($.add(hbits(HERE), k.i(7)));
                      drop(hbits(HERE));
                      k.put(LEN, k.i(0));
                      k.put(COPY, $.add(k.i(11), bitsN(k.i(7))));
                      drop(k.i(7));
                    });
                  });
                  k.if($.gtU($.add(k.l(HAVE), k.l(COPY)), $.add(k.l(NLEN), k.l(NDIST))), () => fail(E.REPEAT));
                  k.while($.ne(k.l(COPY), k.i(0)), () => {
                    k.put(COPY, $.sub(k.l(COPY), k.i(1)));
                    k.s16(I.LENS, k.l(HAVE), k.l(LEN));
                    k.put(HAVE, $.add(k.l(HAVE), k.i(1)));
                  });
                });
              });
              k.if($.not(k.m16(I.LENS, k.i(256))), () => fail(E.NOEOB));
              k.put(NEXTT, k.i(I.CODES));
              k.put(LENCODE, k.l(NEXTT));
              k.if($.ne($.call(this.inflateTableFn(), k.i(LENS), k.i(I.LENS), k.l(NLEN), k.l(NEXTT), k.i(10)), k.i(0)), () => fail(E.LLSET));
              k.put(NEXTT, k.G("t_next"));
              k.put(LENBITS, k.G("t_bits"));
              k.put(DISTCODE, k.l(NEXTT));
              k.if($.ne($.call(this.inflateTableFn(), k.i(DISTS), $.add(k.i(I.LENS), $.shl(k.l(NLEN), k.i(1))), k.l(NDIST), k.l(NEXTT), k.i(9)), k.i(0)), () => fail(E.DSET));
              k.put(NEXTT, k.G("t_next"));
              k.put(DISTBITS, k.G("t_bits"));
              k.put(MODE, k.i(M.LEN_));
            },
            // LEN_
            () => {
              k.put(MODE, k.i(M.LEN));
            },
            // LEN (inflate_fast not ported: see the header)
            () => {
              lookup(k.l(LENCODE), () => bitsN(k.l(LENBITS)), () => hbits(HERE));
              k.if($.both($.ne(op(HERE), k.i(0)), $.not($.and(op(HERE), k.i(0xf0)))), () => {
                k.put(LASTC, k.l(HERE));
                lookup(k.l(LENCODE), () => $.add(val(LASTC), $.shrU(bitsN($.add(hbits(LASTC), op(LASTC))), hbits(LASTC))),
                  () => $.add(hbits(LASTC), hbits(HERE)));
                drop(hbits(LASTC));
              });
              drop(hbits(HERE));
              k.put(LENGTH, val(HERE));
              k.if($.not(op(HERE)), () => {
                k.put(MODE, k.i(M.LIT));
                brk();
              });
              k.if($.ne($.and(op(HERE), k.i(32)), k.i(0)), () => {
                k.put(MODE, k.i(M.TYPE));
                brk();
              });
              k.if($.ne($.and(op(HERE), k.i(64)), k.i(0)), () => fail(E.LLCODE));
              k.put(EXTRA, $.and(op(HERE), k.i(15)));
              k.put(MODE, k.i(M.LENEXT));
            },
            // LENEXT
            () => {
              k.if($.ne(k.l(EXTRA), k.i(0)), () => {
                needbits(k.l(EXTRA));
                k.put(LENGTH, $.add(k.l(LENGTH), bitsN(k.l(EXTRA))));
                drop(k.l(EXTRA));
              });
              k.put(MODE, k.i(M.DIST));
            },
            // DIST
            () => {
              lookup(k.l(DISTCODE), () => bitsN(k.l(DISTBITS)), () => hbits(HERE));
              k.if($.not($.and(op(HERE), k.i(0xf0))), () => {
                k.put(LASTC, k.l(HERE));
                lookup(k.l(DISTCODE), () => $.add(val(LASTC), $.shrU(bitsN($.add(hbits(LASTC), op(LASTC))), hbits(LASTC))),
                  () => $.add(hbits(LASTC), hbits(HERE)));
                drop(hbits(LASTC));
              });
              drop(hbits(HERE));
              k.if($.ne($.and(op(HERE), k.i(64)), k.i(0)), () => fail(E.DCODE));
              k.put(OFFSET, val(HERE));
              k.put(EXTRA, $.and(op(HERE), k.i(15)));
              k.put(MODE, k.i(M.DISTEXT));
            },
            // DISTEXT
            () => {
              k.if($.ne(k.l(EXTRA), k.i(0)), () => {
                needbits(k.l(EXTRA));
                k.put(OFFSET, $.add(k.l(OFFSET), bitsN(k.l(EXTRA))));
                drop(k.l(EXTRA));
              });
              k.put(MODE, k.i(M.MATCH));
            },
            // MATCH: the output so far is the window
            () => {
              k.if($.gtU(k.l(OFFSET), k.l(PUT)), () => fail(E.FAR));
              room(k.l(LENGTH));
              k.put(FROM, $.sub(k.l(PUT), k.l(OFFSET)));
              k.for(J, k.i(0), k.l(LENGTH), () => {
                $.aset(this.B, $.g(this.OUT), $.add(k.l(PUT), k.l(J)), $.agetU(this.B, $.g(this.OUT), $.add(k.l(FROM), k.l(J))));
              });
              k.put(PUT, $.add(k.l(PUT), k.l(LENGTH)));
              k.put(MODE, k.i(M.LEN));
              brk();
            },
            // LIT
            () => {
              room(k.i(1));
              $.aset(this.B, $.g(this.OUT), k.l(PUT), k.l(LENGTH));
              k.put(PUT, $.add(k.l(PUT), k.i(1)));
              k.put(MODE, k.i(M.LEN));
              brk();
            },
            // CHECK
            () => {
              needbits(k.i(32));
              // ZSWAP32(hold) against the adler32 of everything written
              k.put(LEN, $.or($.or($.shl(k.l(HOLD), k.i(24)), $.shl($.and(k.l(HOLD), k.i(0xff00)), k.i(8))),
                $.or($.and($.shrU(k.l(HOLD), k.i(8)), k.i(0xff00)), $.shrU(k.l(HOLD), k.i(24)))));
              k.if($.ne(k.l(LEN), $.call(this.adler32Fn(), k.i(1), $.g(this.OUT), k.i(0), k.l(PUT))), () => fail(E.CHECK));
              initbits();
              k.put(MODE, k.i(M.DONE));
            },
            // DONE
            () => {
              k.put(R, $.anew(this.B, k.l(PUT)));
              $.do(k.l(R), k.i(0), $.g(this.OUT), k.i(0), k.l(PUT));
              c.arrayCopy(this.B, this.B);
              $.gput(this.IN, $.nul(this.B));
              $.gput(this.OUT, $.nul(this.B));
              k.ret($.newBytes(this.deps.allocBytes, "Buffer", $.raw((cc) => {
                cc.localGet(R);
                cc.refAsNonNull();
              }), k.i(0), k.l(PUT)));
            },
          ]);
          // a case that falls out of the switch loops (none do: each
          // ends in a branch, a return, or the next case)
          brk();
        });
      });
      // inf_leave with input exhausted: Z_BUF_ERROR under Z_FINISH
      fail(E.EOF);
      k.$.trap();
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    inflateSyncFn: (typeof zlInflatePart)["inflateSyncFn"];
  }
}

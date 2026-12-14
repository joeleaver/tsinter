/* ZlibBuilder part: trees.c's output: scan_tree, send_tree,
 * build_bl_tree, send_all_trees, compress_block, _tr_stored_block,
 * _tr_flush_block and the symbol tallies.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import {
  SYM_END,
  L_CODES,
  D_CODES,
  BL_CODES,
  END_BLOCK,
  LITERALS,
  MAX_BL_BITS,
  MAX_BITS,
  Z_FIXED,
} from "./constants.js";
import { D, D_BUF, L_BUF } from "./area.js";
import { K } from "./kernel.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlTreesSendPart = {
  /** scan_tree(tree, max_code) */
  scanTreeFn(): number {
    return this.fn("scan_tree", [I32, I32], [], (k) => {
      const [T, MAXC] = [0, 1];
      const $ = k.$;
      const bl = (n: X): X => k.fc(k.i(D.BLTREE), n);
      const bump = (n: X, by: X): void => k.setFc(k.i(D.BLTREE), n, $.and($.add(bl(n), by), k.i(0xffff)));
      k.setDl(k.l(T), $.add(k.l(MAXC), k.i(1)), k.i(0xffff)); // guard
      // the min-count local is allocated by treeRuns; read it through a
      // closure set before the emit runs
      let MIN = -1;
      this.treeRunsWithMin(k, T, MAXC, (m) => (MIN = m), (CUR, COUNT, PREV) => {
        k.if($.lt(k.l(COUNT), k.l(MIN)), () => bump(k.l(CUR), k.l(COUNT)), () => {
          k.if($.ne(k.l(CUR), k.i(0)), () => {
            k.if($.ne(k.l(CUR), k.l(PREV)), () => bump(k.l(CUR), k.i(1)));
            bump(k.i(16), k.i(1));
          }, () => {
            k.if($.le(k.l(COUNT), k.i(10)), () => bump(k.i(17), k.i(1)), () => bump(k.i(18), k.i(1)));
          });
        });
      });
    });
  },

  /** send_tree(tree, max_code) */
  sendTreeFn(): number {
    return this.fn("send_tree", [I32, I32], [], (k) => {
      const [T, MAXC] = [0, 1];
      const $ = k.$;
      const code = (n: X): void => $.run(this.sendBitsFn(), k.fc(k.i(D.BLTREE), n), k.dl(k.i(D.BLTREE), n));
      let MIN = -1;
      this.treeRunsWithMin(k, T, MAXC, (m) => (MIN = m), (CUR, COUNT, PREV) => {
        k.if($.lt(k.l(COUNT), k.l(MIN)), () => {
          k.doWhile(() => code(k.l(CUR)), $.ne($.tee(COUNT, $.sub(k.l(COUNT), k.i(1))), k.i(0)));
        }, () => {
          k.if($.ne(k.l(CUR), k.i(0)), () => {
            k.if($.ne(k.l(CUR), k.l(PREV)), () => {
              code(k.l(CUR));
              k.put(COUNT, $.sub(k.l(COUNT), k.i(1)));
            });
            code(k.i(16));
            $.run(this.sendBitsFn(), $.sub(k.l(COUNT), k.i(3)), k.i(2));
          }, () => {
            k.if($.le(k.l(COUNT), k.i(10)), () => {
              code(k.i(17));
              $.run(this.sendBitsFn(), $.sub(k.l(COUNT), k.i(3)), k.i(3));
            }, () => {
              code(k.i(18));
              $.run(this.sendBitsFn(), $.sub(k.l(COUNT), k.i(11)), k.i(7));
            });
          });
        });
      });
    });
  },

  /** treeRuns, handing the min_count local to the caller first. */
  treeRunsWithMin(k: K, T: number, MAXC: number, onMin: (m: number) => void, emit: (cur: number, count: number, prev: number) => void): void {
    const $ = k.$;
    const N = k.local();
    const PREV = k.local();
    const CUR = k.local();
    const NEXT = k.local();
    const COUNT = k.local();
    const MAXCNT = k.local();
    const MINCNT = k.local();
    onMin(MINCNT);
    k.put(PREV, k.i(-1));
    k.put(NEXT, k.dl(k.l(T), k.i(0)));
    k.put(COUNT, k.i(0));
    k.put(MAXCNT, k.i(7));
    k.put(MINCNT, k.i(4));
    k.if($.eq(k.l(NEXT), k.i(0)), () => {
      k.put(MAXCNT, k.i(138));
      k.put(MINCNT, k.i(3));
    });
    k.for(N, k.i(0), $.add(k.l(MAXC), k.i(1)), (_b, cont) => {
      k.put(CUR, k.l(NEXT));
      k.put(NEXT, k.dl(k.l(T), $.add(k.l(N), k.i(1))));
      k.put(COUNT, $.add(k.l(COUNT), k.i(1)));
      k.brIf(cont, $.andThen($.lt(k.l(COUNT), k.l(MAXCNT)), $.eq(k.l(CUR), k.l(NEXT))));
      emit(CUR, COUNT, PREV);
      k.put(COUNT, k.i(0));
      k.put(PREV, k.l(CUR));
      k.if($.eq(k.l(NEXT), k.i(0)), () => {
        k.put(MAXCNT, k.i(138));
        k.put(MINCNT, k.i(3));
      }, () => {
        k.if($.eq(k.l(CUR), k.l(NEXT)), () => {
          k.put(MAXCNT, k.i(6));
          k.put(MINCNT, k.i(3));
        }, () => {
          k.put(MAXCNT, k.i(7));
          k.put(MINCNT, k.i(4));
        });
      });
    });
  },

  /** build_bl_tree() -> max_blindex */
  buildBlTreeFn(): number {
    return this.fn("build_bl_tree", [], [I32], (k) => {
      const $ = k.$;
      const MB = k.local();
      $.run(this.scanTreeFn(), k.i(D.LTREE), k.G("l_max"));
      $.run(this.scanTreeFn(), k.i(D.DTREE), k.G("d_max"));
      k.S("bl_max", $.call(this.buildTreeFn(), k.i(D.BLTREE), k.i(-1), k.i(D.XBLBITS), k.i(0), k.i(BL_CODES), k.i(MAX_BL_BITS)));
      k.put(MB, k.i(BL_CODES - 1));
      k.while($.ge(k.l(MB), k.i(3)), (brk) => {
        k.brIf(brk, $.ne(k.dl(k.i(D.BLTREE), k.m8(D.BLORDER, k.l(MB))), k.i(0)));
        k.put(MB, $.sub(k.l(MB), k.i(1)));
      });
      k.inc("opt_len", $.add($.mul(k.i(3), $.add(k.l(MB), k.i(1))), k.i(14)));
      k.ret(k.l(MB));
    });
  },

  /** send_all_trees(lcodes, dcodes, blcodes) */
  sendAllTreesFn(): number {
    return this.fn("send_all_trees", [I32, I32, I32], [], (k) => {
      const [LC, DC, BLC] = [0, 1, 2];
      const $ = k.$;
      const R = k.local();
      $.run(this.sendBitsFn(), $.sub(k.l(LC), k.i(257)), k.i(5));
      $.run(this.sendBitsFn(), $.sub(k.l(DC), k.i(1)), k.i(5));
      $.run(this.sendBitsFn(), $.sub(k.l(BLC), k.i(4)), k.i(4));
      k.for(R, k.i(0), k.l(BLC), () => {
        $.run(this.sendBitsFn(), k.dl(k.i(D.BLTREE), k.m8(D.BLORDER, k.l(R))), k.i(3));
      });
      $.run(this.sendTreeFn(), k.i(D.LTREE), $.sub(k.l(LC), k.i(1)));
      $.run(this.sendTreeFn(), k.i(D.DTREE), $.sub(k.l(DC), k.i(1)));
    });
  },

  /** d_code(dist) */
  dCode(k: K, dist: X): X {
    const $ = k.$;
    return $.sel(I32, $.ltU(dist, k.i(256)), k.m8(D.DISTCODE, dist), k.m8(D.DISTCODE + 256, $.shrU(dist, k.i(7))));
  },

  /** compress_block(ltree, dtree) */
  compressBlockFn(): number {
    return this.fn("compress_block", [I32, I32], [], (k) => {
      const [LT, DT] = [0, 1];
      const $ = k.$;
      const DIST = k.local();
      const LC = k.local();
      const SX = k.local();
      const CODE = k.local();
      const EXTRA = k.local();
      const sendCode = (c: X, tree: X): void => $.run(this.sendBitsFn(), k.fc(tree, c), k.dl(tree, c));
      k.if($.ne(k.G("sym_next"), k.i(0)), () => {
        k.doWhile(() => {
          k.put(DIST, k.m16(D_BUF, k.l(SX)));
          k.put(LC, k.m8(L_BUF, k.l(SX)));
          k.put(SX, $.add(k.l(SX), k.i(1)));
          k.if($.eq(k.l(DIST), k.i(0)), () => sendCode(k.l(LC), k.l(LT)), () => {
            k.put(CODE, k.m8(D.LENCODE, k.l(LC)));
            sendCode($.add(k.l(CODE), k.i(LITERALS + 1)), k.l(LT));
            k.put(EXTRA, k.m32(D.XLBITS, k.l(CODE)));
            k.if($.ne(k.l(EXTRA), k.i(0)), () => {
              k.put(LC, $.sub(k.l(LC), k.m32(D.BASELEN, k.l(CODE))));
              $.run(this.sendBitsFn(), k.l(LC), k.l(EXTRA));
            });
            k.put(DIST, $.sub(k.l(DIST), k.i(1)));
            k.put(CODE, this.dCode(k, k.l(DIST)));
            sendCode(k.l(CODE), k.l(DT));
            k.put(EXTRA, k.m32(D.XDBITS, k.l(CODE)));
            k.if($.ne(k.l(EXTRA), k.i(0)), () => {
              k.put(DIST, $.sub(k.l(DIST), k.m32(D.BASEDIST, k.l(CODE))));
              $.run(this.sendBitsFn(), k.l(DIST), k.l(EXTRA));
            });
          });
        }, $.ltU(k.l(SX), k.G("sym_next")));
      });
      sendCode(k.i(END_BLOCK), k.l(LT));
    });
  },

  /** _tr_stored_block(buf (window offset, -1 none), stored_len, last) */
  storedBlockFn(): number {
    return this.fn("tr_stored_block", [I32, I32, I32], [], (k) => {
      const [BUF, LEN, LAST] = [0, 1, 2];
      const $ = k.$;
      $.run(this.sendBitsFn(), k.l(LAST), k.i(3)); // (STORED_BLOCK << 1) + last
      $.run(this.biWindupFn());
      $.run(this.putShortFn(), $.and(k.l(LEN), k.i(0xffff)));
      $.run(this.putShortFn(), $.and($.xor(k.l(LEN), k.i(-1)), k.i(0xffff)));
      k.if($.ne(k.l(LEN), k.i(0)), () => {
        k.abs(D.PEND, k.G("pending"))();
        k.abs(0, k.l(BUF))();
        k.l(LEN)();
        k.c.memoryCopy();
      });
      k.inc("pending", k.l(LEN));
    });
  },

  /** _tr_flush_block(buf (window offset, -1 none), stored_len, last) */
  flushBlockFn(): number {
    return this.fn("tr_flush_block", [I32, I32, I32], [], (k) => {
      const [BUF, LEN, LAST] = [0, 1, 2];
      const $ = k.$;
      const OPT = k.local();
      const STAT = k.local();
      const MB = k.local();
      k.if($.gt(k.G("level"), k.i(0)), () => {
        k.S("l_max", $.call(this.buildTreeFn(), k.i(D.LTREE), k.i(D.SLTREE), k.i(D.XLBITS), k.i(LITERALS + 1), k.i(L_CODES), k.i(MAX_BITS)));
        k.S("d_max", $.call(this.buildTreeFn(), k.i(D.DTREE), k.i(D.SDTREE), k.i(D.XDBITS), k.i(0), k.i(D_CODES), k.i(MAX_BITS)));
        k.put(MB, $.call(this.buildBlTreeFn()));
        k.put(OPT, $.shrU($.add(k.G("opt_len"), k.i(10)), k.i(3)));
        k.put(STAT, $.shrU($.add(k.G("static_len"), k.i(10)), k.i(3)));
        k.if($.either($.leU(k.l(STAT), k.l(OPT)), $.eq(k.G("strategy"), k.i(Z_FIXED))), () => k.put(OPT, k.l(STAT)));
      }, () => {
        k.put(OPT, $.add(k.l(LEN), k.i(5)));
        k.put(STAT, k.l(OPT));
      });
      k.if($.both($.leU($.add(k.l(LEN), k.i(4)), k.l(OPT)), $.ne(k.l(BUF), k.i(-1))), () => {
        $.run(this.storedBlockFn(), k.l(BUF), k.l(LEN), k.l(LAST));
      }, () => {
        k.if($.eq(k.l(STAT), k.l(OPT)), () => {
          $.run(this.sendBitsFn(), $.add(k.i(2), k.l(LAST)), k.i(3));
          $.run(this.compressBlockFn(), k.i(D.SLTREE), k.i(D.SDTREE));
        }, () => {
          $.run(this.sendBitsFn(), $.add(k.i(4), k.l(LAST)), k.i(3));
          $.run(this.sendAllTreesFn(), $.add(k.G("l_max"), k.i(1)), $.add(k.G("d_max"), k.i(1)), $.add(k.l(MB), k.i(1)));
          $.run(this.compressBlockFn(), k.i(D.LTREE), k.i(D.DTREE));
        });
      });
      $.run(this.initBlockFn());
      k.if($.ne(k.l(LAST), k.i(0)), () => $.run(this.biWindupFn()));
    });
  },

  /** _tr_tally_lit(c) -> flush */
  tallyLitFn(): number {
    return this.fn("tally_lit", [I32], [I32], (k) => {
      const $ = k.$;
      k.s16(D_BUF, k.G("sym_next"), k.i(0));
      k.s8(L_BUF, k.G("sym_next"), k.l(0));
      k.inc("sym_next", k.i(1));
      k.setFc(k.i(D.LTREE), k.l(0), $.add(k.fc(k.i(D.LTREE), k.l(0)), k.i(1)));
      k.ret($.eq(k.G("sym_next"), k.i(SYM_END)));
    });
  },

  /** _tr_tally_dist(distance, length) -> flush */
  tallyDistFn(): number {
    return this.fn("tally_dist", [I32, I32], [I32], (k) => {
      const [DIST, LEN] = [0, 1];
      const $ = k.$;
      const IX = k.local();
      k.s16(D_BUF, k.G("sym_next"), k.l(DIST));
      k.s8(L_BUF, k.G("sym_next"), k.l(LEN));
      k.inc("sym_next", k.i(1));
      k.put(DIST, $.sub($.and(k.l(DIST), k.i(0xffff)), k.i(1)));
      k.put(IX, $.add(k.m8(D.LENCODE, $.and(k.l(LEN), k.i(0xff))), k.i(LITERALS + 1)));
      k.setFc(k.i(D.LTREE), k.l(IX), $.add(k.fc(k.i(D.LTREE), k.l(IX)), k.i(1)));
      k.put(IX, this.dCode(k, $.and(k.l(DIST), k.i(0xffff))));
      k.setFc(k.i(D.DTREE), k.l(IX), $.add(k.fc(k.i(D.DTREE), k.l(IX)), k.i(1)));
      k.ret($.eq(k.G("sym_next"), k.i(SYM_END)));
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    scanTreeFn: (typeof zlTreesSendPart)["scanTreeFn"];
    sendTreeFn: (typeof zlTreesSendPart)["sendTreeFn"];
    treeRunsWithMin: (typeof zlTreesSendPart)["treeRunsWithMin"];
    buildBlTreeFn: (typeof zlTreesSendPart)["buildBlTreeFn"];
    sendAllTreesFn: (typeof zlTreesSendPart)["sendAllTreesFn"];
    dCode: (typeof zlTreesSendPart)["dCode"];
    compressBlockFn: (typeof zlTreesSendPart)["compressBlockFn"];
    storedBlockFn: (typeof zlTreesSendPart)["storedBlockFn"];
    flushBlockFn: (typeof zlTreesSendPart)["flushBlockFn"];
    tallyLitFn: (typeof zlTreesSendPart)["tallyLitFn"];
    tallyDistFn: (typeof zlTreesSendPart)["tallyDistFn"];
  }
}

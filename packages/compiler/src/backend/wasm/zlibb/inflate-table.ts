/* ZlibBuilder part: inftrees.c's inflate_table.
 *
 * Installed on ZlibBuilder.prototype by installPart (zlib.ts). */
import type { X } from "../asm.js";
import { I32 } from "../module.js";
import { I, ENOUGH_LENS, ENOUGH_DISTS, CODES, LENS, DISTS } from "./area.js";
import type { ZlibBuilder } from "../zlib.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const zlInflateTablePart = {
  /* ══ inflate ═══════════════════════════════════════════════════════ */

  /** inflate_table(type, lens (area offset), codes, table (area offset),
   * bits) -> 0 | -1 | 1; the table's end and the root bits land in the
   * globals t_next / t_bits. */
  inflateTableFn(): number {
    return this.fn("inflate_table", [I32, I32, I32, I32, I32], [I32], (k) => {
      const [TYPE, LENSP, NCODES, TABLE, BITSIN] = [0, 1, 2, 3, 4];
      const $ = k.$;
      const LEN = k.local();
      const SYM = k.local();
      const MIN = k.local();
      const MAX = k.local();
      const ROOT = k.local();
      const CURR = k.local();
      const DROP = k.local();
      const LEFT = k.local();
      const USED = k.local();
      const HUFF = k.local();
      const INCR = k.local();
      const FILL = k.local();
      const LOW = k.local();
      const MASK = k.local();
      const HERE = k.local();
      const NEXT = k.local();
      const BASE = k.local();
      const EXTRA = k.local();
      const MATCH = k.local();
      const WS = k.local();
      const count = (i: X): X => k.m16(I.COUNT, i);
      const lens = (i: X): X => k.m16(0, $.add(k.l(LENSP), $.shl(i, k.i(1))), 0);
      const work = (i: X): X => k.m16(I.WORK, i);
      const entry = (op: X, bits: X, val: X): X => $.or($.or(op, $.shl(bits, k.i(8))), $.shl(val, k.i(16)));
      const putEntry = (idx: X, v: X): void => k.s32(0, $.add(k.l(NEXT), $.shl(idx, k.i(2))), v, 0);
      k.for(LEN, k.i(0), k.i(16), () => k.s16(I.COUNT, k.l(LEN), k.i(0)));
      k.for(SYM, k.i(0), k.l(NCODES), () => {
        k.s16(I.COUNT, lens(k.l(SYM)), $.add(count(lens(k.l(SYM))), k.i(1)));
      });
      k.put(ROOT, k.l(BITSIN));
      k.put(MAX, k.i(15));
      k.while($.ge(k.l(MAX), k.i(1)), (brk) => {
        k.brIf(brk, $.ne(count(k.l(MAX)), k.i(0)));
        k.put(MAX, $.sub(k.l(MAX), k.i(1)));
      });
      k.if($.gtU(k.l(ROOT), k.l(MAX)), () => k.put(ROOT, k.l(MAX)));
      k.if($.eq(k.l(MAX), k.i(0)), () => {
        // no symbols: a table that forces an error when decoded
        k.s32(0, k.l(TABLE), k.i(0x140), 0); // op 64, bits 1, val 0
        k.s32(4, k.l(TABLE), k.i(0x140), 0);
        k.S("t_next", $.add(k.l(TABLE), k.i(8)));
        k.S("t_bits", k.i(1));
        k.ret(k.i(0));
      });
      k.put(MIN, k.i(1));
      k.while($.ltU(k.l(MIN), k.l(MAX)), (brk) => {
        k.brIf(brk, $.ne(count(k.l(MIN)), k.i(0)));
        k.put(MIN, $.add(k.l(MIN), k.i(1)));
      });
      k.if($.ltU(k.l(ROOT), k.l(MIN)), () => k.put(ROOT, k.l(MIN)));
      // over-subscribed or incomplete
      k.put(LEFT, k.i(1));
      k.for(LEN, k.i(1), k.i(16), () => {
        k.put(LEFT, $.shl(k.l(LEFT), k.i(1)));
        k.put(LEFT, $.sub(k.l(LEFT), count(k.l(LEN))));
        k.if($.lt(k.l(LEFT), k.i(0)), () => k.ret(k.i(-1)));
      });
      k.if($.both($.gt(k.l(LEFT), k.i(0)), $.either($.eq(k.l(TYPE), k.i(CODES)), $.ne(k.l(MAX), k.i(1)))), () => k.ret(k.i(-1)));
      k.s16(I.OFFS + 2, null, k.i(0));
      k.for(LEN, k.i(1), k.i(15), () => {
        k.s16(I.OFFS, $.add(k.l(LEN), k.i(1)), $.add(k.m16(I.OFFS, k.l(LEN)), count(k.l(LEN))));
      });
      k.for(SYM, k.i(0), k.l(NCODES), () => {
        k.if($.ne(lens(k.l(SYM)), k.i(0)), () => {
          k.put(WS, k.m16(I.OFFS, lens(k.l(SYM))));
          k.s16(I.WORK, k.l(WS), k.l(SYM));
          k.s16(I.OFFS, lens(k.l(SYM)), $.add(k.l(WS), k.i(1)));
        });
      });
      k.if($.eq(k.l(TYPE), k.i(CODES)), () => {
        k.put(BASE, k.i(I.WORK));
        k.put(EXTRA, k.i(I.WORK));
        k.put(MATCH, k.i(20));
      }, () => {
        k.if($.eq(k.l(TYPE), k.i(LENS)), () => {
          k.put(BASE, k.i(I.LBASE));
          k.put(EXTRA, k.i(I.LEXT));
          k.put(MATCH, k.i(257));
        }, () => {
          k.put(BASE, k.i(I.DBASE));
          k.put(EXTRA, k.i(I.DEXT));
          k.put(MATCH, k.i(0));
        });
      });
      k.put(HUFF, k.i(0));
      k.put(SYM, k.i(0));
      k.put(LEN, k.l(MIN));
      k.put(NEXT, k.l(TABLE));
      k.put(CURR, k.l(ROOT));
      k.put(DROP, k.i(0));
      k.put(LOW, k.i(-1));
      k.put(USED, $.shl(k.i(1), k.l(ROOT)));
      k.put(MASK, $.sub(k.l(USED), k.i(1)));
      const tooBig = (): X => $.either($.both($.eq(k.l(TYPE), k.i(LENS)), $.gtU(k.l(USED), k.i(ENOUGH_LENS))),
        $.both($.eq(k.l(TYPE), k.i(DISTS)), $.gtU(k.l(USED), k.i(ENOUGH_DISTS))));
      k.if(tooBig(), () => k.ret(k.i(1)));
      const wsym = (): X => work(k.l(SYM));
      k.forever((brk) => {
        // create table entry
        k.if($.ltU($.add(wsym(), k.i(1)), k.l(MATCH)), () => {
          k.put(HERE, entry(k.i(0), $.sub(k.l(LEN), k.l(DROP)), wsym()));
        }, () => {
          k.if($.geU(wsym(), k.l(MATCH)), () => {
            const idx = (): X => $.shl($.sub(wsym(), k.l(MATCH)), k.i(1));
            k.put(HERE, entry($.and(k.m16(0, $.add(k.l(EXTRA), idx()), 0), k.i(0xff)), $.sub(k.l(LEN), k.l(DROP)), k.m16(0, $.add(k.l(BASE), idx()), 0)));
          }, () => {
            k.put(HERE, entry(k.i(32 + 64), $.sub(k.l(LEN), k.l(DROP)), k.i(0)));
          });
        });
        // replicate for indices with low len bits equal to huff
        k.put(INCR, $.shl(k.i(1), $.sub(k.l(LEN), k.l(DROP))));
        k.put(FILL, $.shl(k.i(1), k.l(CURR)));
        k.put(MIN, k.l(FILL));
        k.doWhile(() => {
          k.put(FILL, $.sub(k.l(FILL), k.l(INCR)));
          putEntry($.add($.shrU(k.l(HUFF), k.l(DROP)), k.l(FILL)), k.l(HERE));
        }, $.ne(k.l(FILL), k.i(0)));
        // backwards increment the len-bit code huff
        k.put(INCR, $.shl(k.i(1), $.sub(k.l(LEN), k.i(1))));
        k.while($.ne($.and(k.l(HUFF), k.l(INCR)), k.i(0)), () => k.put(INCR, $.shrU(k.l(INCR), k.i(1))));
        k.if($.ne(k.l(INCR), k.i(0)), () => {
          k.put(HUFF, $.and(k.l(HUFF), $.sub(k.l(INCR), k.i(1))));
          k.put(HUFF, $.add(k.l(HUFF), k.l(INCR)));
        }, () => k.put(HUFF, k.i(0)));
        // next symbol
        k.put(SYM, $.add(k.l(SYM), k.i(1)));
        k.s16(I.COUNT, k.l(LEN), $.sub(count(k.l(LEN)), k.i(1)));
        k.if($.eq(count(k.l(LEN)), k.i(0)), () => {
          k.brIf(brk, $.eq(k.l(LEN), k.l(MAX)));
          k.put(LEN, lens(work(k.l(SYM))));
        });
        // a new sub-table when needed
        k.if($.both($.gtU(k.l(LEN), k.l(ROOT)), $.ne($.and(k.l(HUFF), k.l(MASK)), k.l(LOW))), () => {
          k.if($.eq(k.l(DROP), k.i(0)), () => k.put(DROP, k.l(ROOT)));
          k.put(NEXT, $.add(k.l(NEXT), $.shl(k.l(MIN), k.i(2))));
          k.put(CURR, $.sub(k.l(LEN), k.l(DROP)));
          k.put(LEFT, $.shl(k.i(1), k.l(CURR)));
          k.while($.ltU($.add(k.l(CURR), k.l(DROP)), k.l(MAX)), (brk2) => {
            k.put(LEFT, $.sub(k.l(LEFT), count($.add(k.l(CURR), k.l(DROP)))));
            k.brIf(brk2, $.le(k.l(LEFT), k.i(0)));
            k.put(CURR, $.add(k.l(CURR), k.i(1)));
            k.put(LEFT, $.shl(k.l(LEFT), k.i(1)));
          });
          k.put(USED, $.add(k.l(USED), $.shl(k.i(1), k.l(CURR))));
          k.if(tooBig(), () => k.ret(k.i(1)));
          k.put(LOW, $.and(k.l(HUFF), k.l(MASK)));
          k.s32(0, $.add(k.l(TABLE), $.shl(k.l(LOW), k.i(2))),
            entry(k.l(CURR), k.l(ROOT), $.shrU($.sub(k.l(NEXT), k.l(TABLE)), k.i(2))), 0);
        });
      });
      // an incomplete code's one remaining entry
      k.if($.ne(k.l(HUFF), k.i(0)), () => putEntry(k.l(HUFF), entry(k.i(64), $.sub(k.l(LEN), k.l(DROP)), k.i(0))));
      k.S("t_next", $.add(k.l(TABLE), $.shl(k.l(USED), k.i(2))));
      k.S("t_bits", k.l(ROOT));
      k.ret(k.i(0));
    });
  },
} satisfies ThisType<ZlibBuilder> & PartMethods;

declare module "../zlib.js" {
  interface ZlibBuilder {
    inflateTableFn: (typeof zlInflateTablePart)["inflateTableFn"];
  }
}

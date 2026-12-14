/* RegexCompilerBuilder part: the bytecode buffer (libregexp's DynBuf:
 * reserve, emit, patch, read, dbuf_insert, the backward-term move) and
 * the passes over the finished bytecode (need_check_adv and
 * capture-init, the register count).
 *
 * Installed on RegexCompilerBuilder.prototype by installPart (regex-compiler.ts). */
import { I32 } from "../asm.js";
import { REGISTER_COUNT_MAX, REOP } from "../regex-opcodes.js";
import { OPC_UNKNOWN, OPC_RANGE16, OPC_RANGE32, OPC_CONSUME, OPC_BACKREF } from "./constants.js";
import type { RegexCompilerBuilder } from "../regex-compiler.js";
import type { PartAccessors } from "../../../partial-class/install-part.js";

export const rxcBytecodePart = {
  /* ── the bytecode buffer (DynBuf) ───────────────────────────────── */

  get fReserve(): number {
    return this.fn("reserve", [I32], [], ($) => {
      const N = 0;
      const NEED = $.local(I32);
      const NL = $.local(I32);
      const NB = $.local(this.ref(this.bufT));
      $.put(NEED, $.add(this.gg($, "bcSize"), $.l(N)));
      $.if($.le($.l(NEED), $.alen(this.gg($, "bc"))), () => $.ret());
      $.put(NL, $.mul($.alen(this.gg($, "bc")), $.i(2)));
      $.if($.lt($.l(NL), $.l(NEED)), () => $.put(NL, $.l(NEED)));
      $.put(NB, $.anew(this.bufT, $.l(NL)));
      $.do($.l(NB), $.i(0), this.gg($, "bc"), $.i(0), this.gg($, "bcSize"));
      $.c.arrayCopy(this.bufT, this.bufT);
      this.gs($, "bc", $.l(NB));
    });
  },

  get fEmit8(): number {
    return this.fn("emit8", [I32], [], ($) => {
      $.run(this.fReserve, $.i(1));
      $.aset(this.bufT, this.gg($, "bc"), this.gg($, "bcSize"), $.l(0));
      this.gs($, "bcSize", $.add(this.gg($, "bcSize"), $.i(1)));
    });
  },

  get fEmit16(): number {
    return this.fn("emit16", [I32], [], ($) => {
      this.e8($, $.and($.l(0), $.i(0xff)));
      this.e8($, $.and($.shrU($.l(0), $.i(8)), $.i(0xff)));
    });
  },

  get fEmit32(): number {
    return this.fn("emit32", [I32], [], ($) => {
      for (let k = 0; k < 4; k++) this.e8($, $.and($.shrU($.l(0), $.i(k * 8)), $.i(0xff)));
    });
  },

  get fPatch8(): number {
    return this.fn("patch8", [I32, I32], [], ($) => {
      $.aset(this.bufT, this.gg($, "bc"), $.l(0), $.l(1));
    });
  },

  get fPatch32(): number {
    return this.fn("patch32", [I32, I32], [], ($) => {
      for (let k = 0; k < 4; k++) $.aset(this.bufT, this.gg($, "bc"), $.add($.l(0), $.i(k)), $.shrU($.l(1), $.i(k * 8)));
    });
  },

  get fGet8(): number {
    return this.fn("get8", [I32], [I32], ($) => {
      $.ret($.agetU(this.bufT, this.gg($, "bc"), $.l(0)));
    });
  },

  get fGet16(): number {
    return this.fn("get16", [I32], [I32], ($) => {
      $.ret($.or(this.get8($, $.l(0)), $.shl(this.get8($, $.add($.l(0), $.i(1))), $.i(8))));
    });
  },

  /** dbuf_insert: n zero bytes at p. */
  get fInsert(): number {
    return this.fn("insertZeros", [I32, I32], [], ($) => {
      const P = 0;
      const N = 1;
      const K = $.local(I32);
      $.run(this.fReserve, $.l(N));
      $.do(this.gg($, "bc"), $.add($.l(P), $.l(N)), this.gg($, "bc"), $.l(P), $.sub(this.gg($, "bcSize"), $.l(P)));
      $.c.arrayCopy(this.bufT, this.bufT);
      $.for(K, $.l(P), $.add($.l(P), $.l(N)), () => $.aset(this.bufT, this.gg($, "bc"), $.l(K), $.i(0)));
      this.gs($, "bcSize", $.add(this.gg($, "bcSize"), $.l(N)));
    });
  },

  /** re_parse_alternative's backward-direction term move. */
  get fMoveToFront(): number {
    return this.fn("moveToFront", [I32, I32, I32], [], ($) => {
      const START = 0;
      const TS = 1;
      const END = 2;
      const SZ = $.local(I32);
      $.put(SZ, $.sub($.l(END), $.l(TS)));
      $.run(this.fReserve, $.l(SZ));
      $.do(this.gg($, "bc"), $.add($.l(START), $.l(SZ)), this.gg($, "bc"), $.l(START), $.sub($.l(END), $.l(START)));
      $.c.arrayCopy(this.bufT, this.bufT);
      $.do(this.gg($, "bc"), $.l(START), this.gg($, "bc"), $.l(END), $.l(SZ));
      $.c.arrayCopy(this.bufT, this.bufT);
    });
  },

  /** re_need_check_adv_and_capture_init: bit0 need_check_adv, bit1
   * need_capture_init. */
  get fNeedCheckAdv(): number {
    return this.fn("needCheckAdv", [I32, I32], [I32], ($) => {
      const START = 0;
      const END = 1;
      const NCA = $.local(I32);
      const NCI = $.local(I32);
      const POS = $.local(I32);
      const OP = $.local(I32);
      const LEN = $.local(I32);
      const K = $.local(I32);
      $.put(NCA, $.i(1));
      $.put(NCI, $.i(0));
      $.put(POS, $.l(START));
      $.while($.lt($.l(POS), $.l(END)), () => {
        $.put(OP, this.get8($, $.l(POS)));
        $.put(LEN, this.opSize($, $.l(OP)));
        $.put(K, this.opClass($, $.l(OP)));
        $.if($.eq($.l(K), $.i(OPC_RANGE16)), () => {
          $.put(LEN, $.add($.l(LEN), $.mul($.call(this.fGet16, $.add($.l(POS), $.i(1))), $.i(4))));
          $.put(NCA, $.i(0));
        });
        $.if($.eq($.l(K), $.i(OPC_RANGE32)), () => {
          $.put(LEN, $.add($.l(LEN), $.mul($.call(this.fGet16, $.add($.l(POS), $.i(1))), $.i(8))));
          $.put(NCA, $.i(0));
        });
        $.if($.eq($.l(K), $.i(OPC_CONSUME)), () => $.put(NCA, $.i(0)));
        $.if($.eq($.l(K), $.i(OPC_BACKREF)), () => {
          $.put(LEN, $.add($.l(LEN), this.get8($, $.add($.l(POS), $.i(1)))));
          $.put(NCI, $.i(1));
        });
        $.if($.eq($.l(K), $.i(OPC_UNKNOWN)), () => $.ret($.or($.l(NCA), $.i(2))));
        $.put(POS, $.add($.l(POS), $.l(LEN)));
      });
      $.ret($.or($.l(NCA), $.shl($.l(NCI), $.i(1))));
    });
  },

  /** compute_register_count, backpatching each register operand; -1 past
   * REGISTER_COUNT_MAX. */
  get fRegisterCount(): number {
    return this.fn("registerCount", [I32, I32], [I32], ($) => {
      const START = 0;
      const END = 1;
      const SS = $.local(I32);
      const MX = $.local(I32);
      const POS = $.local(I32);
      const OP = $.local(I32);
      const LEN = $.local(I32);
      const K = $.local(I32);
      $.put(POS, $.l(START));
      $.while($.lt($.l(POS), $.l(END)), () => {
        $.put(OP, this.get8($, $.l(POS)));
        $.put(LEN, this.opSize($, $.l(OP)));
        $.put(K, this.opClass($, $.l(OP)));
        $.if($.anyEq($.l(OP), [REOP.set_i32, REOP.set_char_pos]), () => {
          $.run(this.fPatch8, $.add($.l(POS), $.i(1)), $.l(SS));
          $.bump(SS);
          $.if($.gt($.l(SS), $.l(MX)), () => {
            $.if($.gt($.l(SS), $.i(REGISTER_COUNT_MAX)), () => $.ret($.i(-1)));
            $.put(MX, $.l(SS));
          });
        });
        $.if($.anyEq($.l(OP), [REOP.check_advance, REOP.loop, REOP.loop_split_goto_first, REOP.loop_split_next_first]), () => {
          $.bump(SS, -1);
          $.run(this.fPatch8, $.add($.l(POS), $.i(1)), $.l(SS));
        });
        $.if($.anyEq($.l(OP), [REOP.loop_check_adv_split_goto_first, REOP.loop_check_adv_split_next_first]), () => {
          $.bump(SS, -2);
          $.run(this.fPatch8, $.add($.l(POS), $.i(1)), $.l(SS));
        });
        $.if($.eq($.l(K), $.i(OPC_RANGE16)), () => $.put(LEN, $.add($.l(LEN), $.mul($.call(this.fGet16, $.add($.l(POS), $.i(1))), $.i(4)))));
        $.if($.eq($.l(K), $.i(OPC_RANGE32)), () => $.put(LEN, $.add($.l(LEN), $.mul($.call(this.fGet16, $.add($.l(POS), $.i(1))), $.i(8)))));
        $.if($.eq($.l(K), $.i(OPC_BACKREF)), () => $.put(LEN, $.add($.l(LEN), this.get8($, $.add($.l(POS), $.i(1))))));
        $.put(POS, $.add($.l(POS), $.l(LEN)));
      });
      $.ret($.l(MX));
    });
  },
} satisfies ThisType<RegexCompilerBuilder> & PartAccessors;

declare module "../regex-compiler.js" {
  interface RegexCompilerBuilder {
    readonly fReserve: (typeof rxcBytecodePart)["fReserve"];
    readonly fEmit8: (typeof rxcBytecodePart)["fEmit8"];
    readonly fEmit16: (typeof rxcBytecodePart)["fEmit16"];
    readonly fEmit32: (typeof rxcBytecodePart)["fEmit32"];
    readonly fPatch8: (typeof rxcBytecodePart)["fPatch8"];
    readonly fPatch32: (typeof rxcBytecodePart)["fPatch32"];
    readonly fGet8: (typeof rxcBytecodePart)["fGet8"];
    readonly fGet16: (typeof rxcBytecodePart)["fGet16"];
    readonly fInsert: (typeof rxcBytecodePart)["fInsert"];
    readonly fMoveToFront: (typeof rxcBytecodePart)["fMoveToFront"];
    readonly fNeedCheckAdv: (typeof rxcBytecodePart)["fNeedCheckAdv"];
    readonly fRegisterCount: (typeof rxcBytecodePart)["fRegisterCount"];
  }
}

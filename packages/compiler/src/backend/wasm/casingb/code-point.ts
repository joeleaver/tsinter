/* CasingBuilder part: one code point's case conversion: the
 * case_conv_table1 bisection, lre_case_conv_entry's run-type dispatch
 * and the per-code-point entry point (libunicode.c:52-188).
 *
 * Installed on CasingBuilder.prototype by installPart (casing.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CASE_CONV_TABLE1 } from "../casing-tables.js";
import type { CasingBuilder } from "../casing.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const casingCodePointPart = {
  /** %w.str.findCaseRange(cp) → idx | -1 — the case_conv_table1 bisection
   * (libunicode.c:170-188), factored into its own helper since the SAME
   * loop body is needed by both the conv-entry lookup and isCased's
   * first check (the C repeats this loop three times across
   * lre_case_conv/lre_canonicalize/lre_is_cased; we need it twice since
   * conv_type 2's lre_canonicalize path is dead here — still a DRY win
   * over transcribing it twice). */
  findCaseRange(): number {
    return this.cached("findCaseRange", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.str.findCaseRange");
      const c = new Code();
      const CP = 0,
        IDX_MIN = 1,
        IDX_MAX = 2,
        IDX = 3,
        V = 4,
        CODE = 5,
        LEN = 6;
      c.call(this.ensureInit());
      c.i32Const(0);
      c.localSet(IDX_MIN);
      c.i32Const(CASE_CONV_TABLE1.length - 1);
      c.localSet(IDX_MAX);
      c.block();
      c.loop();
      c.localGet(IDX_MIN);
      c.localGet(IDX_MAX);
      c.i32GtS();
      c.brIf(1); // idx_min > idx_max -> not found
      c.localGet(IDX_MIN);
      c.localGet(IDX_MAX);
      c.i32Add();
      c.i32Const(1);
      c.i32ShrU();
      c.localSet(IDX);
      c.globalGet(this.gTable1);
      c.localGet(IDX);
      c.arrayGet(this.table1Type);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(15);
      c.i32ShrU();
      c.localSet(CODE);
      c.localGet(V);
      c.i32Const(8);
      c.i32ShrU();
      c.i32Const(0x7f);
      c.i32And();
      c.localSet(LEN);

      c.localGet(CP);
      c.localGet(CODE);
      c.i32LtS();
      c.ifVoid();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(IDX_MAX);
      c.br(1);
      c.end();

      c.localGet(CP);
      c.localGet(CODE);
      c.localGet(LEN);
      c.i32Add();
      c.i32GeS();
      c.ifVoid();
      c.localGet(IDX);
      c.i32Const(1);
      c.i32Add();
      c.localSet(IDX_MIN);
      c.br(1);
      c.end();

      // neither arm fired: found.
      c.localGet(IDX);
      c.return_();
      c.end(); // loop
      c.end(); // block
      c.i32Const(-1);
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.caseConvEntry(cp, convType, idx) → (count, r0, r1, r2) —
   * lre_case_conv_entry (libunicode.c:60-150) ported FLAT: every
   * `conv_type == 2` disjunct is dead (see header) and dropped, not
   * transcribed, so no arm here ever recurses (the ONLY call sites of
   * the self-recursive lre_case_conv1 are inside `conv_type == 2`
   * blocks). Dispatch is by exact `type` value, sequential and
   * exhaustive over the 14 known RUN_TYPE_* values (0-13); the trailing
   * `unreachable()` converts an unrecognized type — a table-generation
   * or port bug — into a loud trap instead of C's silent `default:`
   * identity (the "exhaustive dispatch over bare-else" lesson). */
  caseConvEntry(): number {
    return this.cached("caseConvEntry", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([I32, I32, I32], [I32, I32, I32, I32]),
        "%w.str.caseConvEntry",
      );
      const c = new Code();
      const CP = 0,
        CONV = 1,
        IDX = 2,
        V = 3,
        CODE = 4,
        TYPE = 5,
        DATA = 6,
        A = 7;

      const tbl1 = (pushIdx: () => void): void => {
        c.globalGet(this.gTable1);
        pushIdx();
        c.arrayGet(this.table1Type);
      };
      const extAt = (pushIdx: () => void): void => {
        c.globalGet(this.gExt);
        pushIdx();
        c.arrayGetU(this.extType);
      };
      const retOne = (pushR0: () => void): void => {
        c.i32Const(1);
        pushR0();
        c.i32Const(0);
        c.i32Const(0);
        c.return_();
      };
      const retTwo = (pushR0: () => void, pushR1: () => void): void => {
        c.i32Const(2);
        pushR0();
        pushR1();
        c.i32Const(0);
        c.return_();
      };
      const retThree = (pushR0: () => void, pushR1: () => void, pushR2: () => void): void => {
        c.i32Const(3);
        pushR0();
        pushR1();
        pushR2();
        c.return_();
      };
      const retIdentity = (): void => retOne(() => c.localGet(CP));

      c.call(this.ensureInit());
      c.globalGet(this.gTable1);
      c.localGet(IDX);
      c.arrayGet(this.table1Type);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(15);
      c.i32ShrU();
      c.localSet(CODE);
      c.localGet(V);
      c.i32Const(4);
      c.i32ShrU();
      c.i32Const(0xf);
      c.i32And();
      c.localSet(TYPE);
      c.localGet(V);
      c.i32Const(0xf);
      c.i32And();
      c.i32Const(8);
      c.i32Shl();
      c.globalGet(this.gTable2);
      c.localGet(IDX);
      c.arrayGetU(this.i8ArrType);
      c.i32Or();
      c.localSet(DATA);

      // types 0-3: RUN_TYPE_U/L/UF/LF — shared formula, direction-gated
      // by `convType == (type & 1)` (the `|| conv_type == 2` disjunct
      // dropped, dead per the header).
      c.localGet(TYPE);
      c.i32Const(4);
      c.i32LtU();
      c.ifVoid();
      c.localGet(CONV);
      c.localGet(TYPE);
      c.i32Const(1);
      c.i32And();
      c.i32Eq();
      c.ifVoid();
      retOne(() => {
        c.localGet(CP);
        c.localGet(CODE);
        c.i32Sub();
        tbl1(() => c.localGet(DATA));
        c.i32Const(15);
        c.i32ShrU();
        c.i32Add();
      });
      c.end();
      retIdentity();
      c.end();

      // type 4: RUN_TYPE_UL — parity swap. The C BREAKS to identity when
      // `(a&1) != (1-is_lower)` — so it PROCEEDS (computes the swap)
      // exactly when that comparison is FALSE, i.e. `(a&1) ==
      // (1-is_lower)`. is_lower == convType for convType ∈ {0,1}, and
      // `(a&1) == (1-convType)` over single bits is `(a&1) != convType`
      // (caught by the exhaustive mapping sweep at U+0100: the first
      // version of this arm inverted proceed/break and silently swapped
      // every UL-range pair's direction).
      c.localGet(TYPE);
      c.i32Const(4);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CP);
      c.localGet(CODE);
      c.i32Sub();
      c.localSet(A);
      c.localGet(A);
      c.i32Const(1);
      c.i32And();
      c.localGet(CONV);
      c.i32Ne();
      c.ifVoid();
      retOne(() => {
        c.localGet(A);
        c.i32Const(1);
        c.i32Xor();
        c.localGet(CODE);
        c.i32Add();
      });
      c.end();
      retIdentity();
      c.end();

      // type 5: RUN_TYPE_LSU. is_lower == convType for convType ∈ {0,1},
      // so `2*is_lower-1` = `2*convType-1` and `(1-is_lower)*2` =
      // `(1-convType)*2`.
      c.localGet(TYPE);
      c.i32Const(5);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CP);
      c.localGet(CODE);
      c.i32Sub();
      c.localSet(A);
      c.localGet(A);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      retOne(() => {
        c.localGet(CP);
        c.localGet(CONV);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Sub();
        c.i32Add();
      });
      c.end();
      c.localGet(A);
      c.i32Const(1);
      c.localGet(CONV);
      c.i32Sub();
      c.i32Const(2);
      c.i32Mul();
      c.i32Eq();
      c.ifVoid();
      retOne(() => {
        c.localGet(CP);
        c.localGet(CONV);
        c.i32Const(2);
        c.i32Mul();
        c.i32Const(1);
        c.i32Sub();
        c.i32Const(2);
        c.i32Mul();
        c.i32Add();
      });
      c.end();
      retIdentity();
      c.end();

      // type 6: RUN_TYPE_U2L_399_EXT2 — the Greek iota-subscript family.
      // Both directions always produce a result (no identity fallback,
      // matching the C: this arm never falls through to `break`).
      c.localGet(TYPE);
      c.i32Const(6);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Eqz();
      c.ifVoid();
      retTwo(
        () => {
          c.localGet(CP);
          c.localGet(CODE);
          c.i32Sub();
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(6);
            c.i32ShrU();
          });
          c.i32Add();
        },
        () => c.i32Const(0x399),
      );
      c.end();
      retOne(() => {
        c.localGet(CP);
        c.localGet(CODE);
        c.i32Sub();
        extAt(() => {
          c.localGet(DATA);
          c.i32Const(0x3f);
          c.i32And();
        });
        c.i32Add();
      });
      c.end();

      // type 7: RUN_TYPE_UF_D20 — upper-only (dead `+convType==2` offset
      // dropped, so this is pure identity-to-data).
      c.localGet(TYPE);
      c.i32Const(7);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      retIdentity();
      c.end();
      retOne(() => c.localGet(DATA));
      c.end();

      // type 8: RUN_TYPE_UF_D1_EXT — upper-only single ext lookup.
      c.localGet(TYPE);
      c.i32Const(8);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      retIdentity();
      c.end();
      retOne(() => extAt(() => c.localGet(DATA)));
      c.end();

      // types 9/10: RUN_TYPE_U_EXT / RUN_TYPE_LF_EXT — direction-gated
      // single ext lookup. `type==9 || type==10` here is a SAFE i32.or
      // (both operands are pure TYPE comparisons, no memory access).
      c.localGet(TYPE);
      c.i32Const(9);
      c.i32Eq();
      c.localGet(TYPE);
      c.i32Const(10);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(CONV);
      c.localGet(TYPE);
      c.i32Const(9);
      c.i32Sub();
      c.i32Eq();
      c.ifVoid();
      retOne(() => extAt(() => c.localGet(DATA)));
      c.end();
      retIdentity();
      c.end();

      // type 12: RUN_TYPE_LF_EXT2 — lower-only, 2-result.
      c.localGet(TYPE);
      c.i32Const(12);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Eqz();
      c.ifVoid();
      retIdentity();
      c.end();
      retTwo(
        () => {
          c.localGet(CP);
          c.localGet(CODE);
          c.i32Sub();
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(6);
            c.i32ShrU();
          });
          c.i32Add();
        },
        () =>
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(0x3f);
            c.i32And();
          }),
      );
      c.end();

      // type 11: RUN_TYPE_UF_EXT2 — upper-only (dead fold-refold
      // sub-branch dropped), 2-result.
      c.localGet(TYPE);
      c.i32Const(11);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      retIdentity();
      c.end();
      retTwo(
        () => {
          c.localGet(CP);
          c.localGet(CODE);
          c.i32Sub();
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(6);
            c.i32ShrU();
          });
          c.i32Add();
        },
        () =>
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(0x3f);
            c.i32And();
          }),
      );
      c.end();

      // type 13: RUN_TYPE_UF_EXT3 — upper-only, 3-result. The one arm
      // measured to need the worst-case growth (U+0390 -> 3 units).
      c.localGet(TYPE);
      c.i32Const(13);
      c.i32Eq();
      c.ifVoid();
      c.localGet(CONV);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      retIdentity();
      c.end();
      retThree(
        () =>
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(8);
            c.i32ShrU();
          }),
        () =>
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(4);
            c.i32ShrU();
            c.i32Const(0xf);
            c.i32And();
          }),
        () =>
          extAt(() => {
            c.localGet(DATA);
            c.i32Const(0xf);
            c.i32And();
          }),
      );
      c.end();

      c.unreachable(); // exhaustiveness trap — see header note.
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.caseConvCp(cp, convType) → (count, r0, r1, r2) — the
   * per-code-point entry point (findCaseRange miss = identity, hit =
   * caseConvEntry). Exposed as its own function so the exhaustive
   * mapping sweep (rev-inc20's pin #1) can drive it directly, one code
   * point at a time, without building a fresh one-character string per
   * iteration. */
  caseConvCp(): number {
    return this.cached("caseConvCp", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([I32, I32], [I32, I32, I32, I32]),
        "%w.str.caseConvCp",
      );
      const c = new Code();
      const CP = 0,
        CONV = 1,
        IDX = 2;
      c.localGet(CP);
      c.call(this.findCaseRange());
      c.localSet(IDX);
      c.localGet(IDX);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.localGet(CP);
      c.i32Const(0);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(CP);
      c.localGet(CONV);
      c.localGet(IDX);
      c.call(this.caseConvEntry());
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<CasingBuilder> & PartMethods;

declare module "../casing.js" {
  interface CasingBuilder {
    findCaseRange: (typeof casingCodePointPart)["findCaseRange"];
    caseConvEntry: (typeof casingCodePointPart)["caseConvEntry"];
    caseConvCp: (typeof casingCodePointPart)["caseConvCp"];
  }
}

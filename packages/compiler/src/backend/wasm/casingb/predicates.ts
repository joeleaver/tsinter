/* CasingBuilder part: the two predicates, lre_is_cased and
 * lre_is_case_ignorable, and the compressed-bitmap decoder they read
 * (get_le24, get_index_pos, lre_is_in_table; libunicode.c:264-370).
 *
 * Installed on CasingBuilder.prototype by installPart (casing.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { UNICODE_PROP_CASED1_INDEX, UNICODE_PROP_CASE_IGNORABLE_INDEX } from "../casing-tables.js";
import type { CasingBuilder } from "../casing.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const casingPredicatesPart = {
  /** %w.str.caseGetLe24(table, entryIdx) → i32 — get_le24 over an i8
   * array: 3 bytes at entryIdx*3, little-endian, as a plain arithmetic
   * combine (no control flow, no hazard — every read is unconditional
   * and always in-bounds by the caller's own index discipline). */
  getLe24(): number {
    return this.cached("getLe24", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.i8ArrRef(), I32], [I32]),
        "%w.str.caseGetLe24",
      );
      const c = new Code();
      const TABLE = 0,
        ENTRY_IDX = 1,
        BASE = 2;
      c.localGet(ENTRY_IDX);
      c.i32Const(3);
      c.i32Mul();
      c.localSet(BASE);
      c.localGet(TABLE);
      c.localGet(BASE);
      c.arrayGetU(this.i8ArrType);
      c.localGet(TABLE);
      c.localGet(BASE);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.i8ArrType);
      c.i32Const(8);
      c.i32Shl();
      c.i32Or();
      c.localGet(TABLE);
      c.localGet(BASE);
      c.i32Const(2);
      c.i32Add();
      c.arrayGetU(this.i8ArrType);
      c.i32Const(16);
      c.i32Shl();
      c.i32Or();
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.caseIndexPos(cp, index, indexLen) → (pos, code) —
   * get_index_pos's binary search over the 3-byte-packed index table
   * (libunicode.c:272-303), byte-exact. `indexLen` is the ENTRY count
   * (index array byte length / 3), matching the C call sites' own
   * `sizeof(...)/3` — NOT the raw byte length (a transcription trap
   * caught while wiring isCased/isCaseIgnorable below). */
  getIndexPos(): number {
    return this.cached("indexPos", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([I32, this.i8ArrRef(), I32], [I32, I32]),
        "%w.str.caseIndexPos",
      );
      const c = new Code();
      const CP = 0,
        INDEX = 1,
        INDEX_LEN = 2,
        V = 3,
        CODE = 4,
        IDX_MIN = 5,
        IDX_MAX = 6,
        IDX = 7;
      const le24 = this.getLe24();

      c.localGet(INDEX);
      c.i32Const(0);
      c.call(le24);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(0x1fffff);
      c.i32And();
      c.localSet(CODE);
      c.localGet(CP);
      c.localGet(CODE);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0); // pos
      c.i32Const(0); // code
      c.return_();
      c.end();

      c.localGet(INDEX_LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(IDX_MAX);
      c.localGet(INDEX);
      c.localGet(IDX_MAX);
      c.call(le24);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(0x1fffff);
      c.i32And();
      c.localSet(CODE);
      c.localGet(CP);
      c.localGet(CODE);
      c.i32GeS();
      c.ifVoid();
      c.i32Const(-1); // pos
      c.i32Const(0); // code
      c.return_();
      c.end();

      c.i32Const(0);
      c.localSet(IDX_MIN);
      c.block();
      c.loop();
      // while (idx_max - idx_min) > 1
      c.localGet(IDX_MAX);
      c.localGet(IDX_MIN);
      c.i32Sub();
      c.i32Const(1);
      c.i32GtS();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(IDX_MAX);
      c.localGet(IDX_MIN);
      c.i32Add();
      c.i32Const(1);
      c.i32ShrU();
      c.localSet(IDX);
      c.localGet(INDEX);
      c.localGet(IDX);
      c.call(le24);
      c.localSet(V);
      c.localGet(V);
      c.i32Const(0x1fffff);
      c.i32And();
      c.localSet(CODE);
      c.localGet(CP);
      c.localGet(CODE);
      c.i32LtS();
      c.ifVoid();
      c.localGet(IDX);
      c.localSet(IDX_MAX);
      c.end();
      c.localGet(CP);
      c.localGet(CODE);
      c.i32GeS();
      c.ifVoid();
      c.localGet(IDX);
      c.localSet(IDX_MIN);
      c.end();
      c.br(0);
      c.end();
      c.end();

      c.localGet(INDEX);
      c.localGet(IDX_MIN);
      c.call(le24);
      c.localSet(V);
      // pos = (idx_min+1)*32 + (v >>> 21)
      c.localGet(IDX_MIN);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(32);
      c.i32Mul();
      c.localGet(V);
      c.i32Const(21);
      c.i32ShrU();
      c.i32Add();
      // code = v & 0x1fffff
      c.localGet(V);
      c.i32Const(0x1fffff);
      c.i32And();
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.caseIsInTable(cp, table, index, indexLen) → i32 bool —
   * lre_is_in_table's run-length bitmap walk (libunicode.c:305-338),
   * byte-exact. HIGHEST-RISK port surface: in the whole corpus these
   * tables are reachable only through Final_Sigma on Σ-containing input,
   * so a decode bug here is nearly invisible behaviorally — this is why
   * it gets its own exhaustive predicate sweep (isCased/isCaseIgnorable,
   * both routed through this one shared function) rather than relying on
   * end-to-end case-conversion tests. The four byte-classification arms
   * (b<64 / b>=0x80 / 0x40<=b<0x60 / 0x60<=b<0x80) are mutually exclusive
   * over all of [0,255] by construction — written as an if/else_ chain,
   * not flat ANDs, since each arm's body performs its own array reads
   * that must not run for the wrong byte shape. The trailing
   * `unreachable()` is a type-checker satisfier, not a real path: the
   * loop only exits via `return bit` inside the walk (matches the C's own
   * `for(;;)` with no bound check — the table format is trusted to always
   * resolve before running off the array). */
  isInTable(): number {
    return this.cached("isInTable", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([I32, this.i8ArrRef(), this.i8ArrRef(), I32], [I32]),
        "%w.str.caseIsInTable",
      );
      const c = new Code();
      const CP = 0,
        TABLE = 1,
        INDEX = 2,
        INDEX_LEN = 3,
        POS = 4,
        CODE = 5,
        BIT = 6,
        P = 7,
        B = 8;
      const indexPos = this.getIndexPos();

      c.localGet(CP);
      c.localGet(INDEX);
      c.localGet(INDEX_LEN);
      c.call(indexPos);
      c.localSet(CODE); // top = code (2nd declared result)
      c.localSet(POS); // next = pos (1st declared result)
      c.localGet(POS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();

      c.localGet(POS);
      c.localSet(P);
      c.i32Const(0);
      c.localSet(BIT);

      c.loop();
      c.localGet(TABLE);
      c.localGet(P);
      c.arrayGetU(this.i8ArrType);
      c.localSet(B);
      c.localGet(P);
      c.i32Const(1);
      c.i32Add();
      c.localSet(P);

      c.localGet(B);
      c.i32Const(64);
      c.i32LtU();
      c.ifVoid();
      // arm 1: b < 64 — two packed runs.
      c.localGet(CODE);
      c.localGet(B);
      c.i32Const(3);
      c.i32ShrU();
      c.i32Const(1);
      c.i32Add();
      c.i32Add();
      c.localSet(CODE);
      c.localGet(CP);
      c.localGet(CODE);
      c.i32LtS();
      c.ifVoid();
      c.localGet(BIT);
      c.return_();
      c.end();
      c.localGet(BIT);
      c.i32Const(1);
      c.i32Xor();
      c.localSet(BIT);
      c.localGet(CODE);
      c.localGet(B);
      c.i32Const(7);
      c.i32And();
      c.i32Const(1);
      c.i32Add();
      c.i32Add();
      c.localSet(CODE);
      c.else_();
      c.localGet(B);
      c.i32Const(0x80);
      c.i32GeU();
      c.ifVoid();
      // arm 2: b >= 0x80 — single short run.
      c.localGet(CODE);
      c.localGet(B);
      c.i32Const(0x80);
      c.i32Sub();
      c.i32Const(1);
      c.i32Add();
      c.i32Add();
      c.localSet(CODE);
      c.else_();
      c.localGet(B);
      c.i32Const(0x60);
      c.i32LtU();
      c.ifVoid();
      // arm 3: 0x40 <= b < 0x60 (b >= 64 already guaranteed by the
      // enclosing else — matches the C's `else if (b < 0x60)`).
      c.localGet(CODE);
      c.localGet(B);
      c.i32Const(0x40);
      c.i32Sub();
      c.i32Const(8);
      c.i32Shl();
      c.localGet(TABLE);
      c.localGet(P);
      c.arrayGetU(this.i8ArrType);
      c.i32Or();
      c.i32Const(1);
      c.i32Add();
      c.i32Add();
      c.localSet(CODE);
      c.localGet(P);
      c.i32Const(1);
      c.i32Add();
      c.localSet(P);
      c.else_();
      // arm 4: 0x60 <= b < 0x80 — the C's final `else`.
      c.localGet(CODE);
      c.localGet(B);
      c.i32Const(0x60);
      c.i32Sub();
      c.i32Const(16);
      c.i32Shl();
      c.localGet(TABLE);
      c.localGet(P);
      c.arrayGetU(this.i8ArrType);
      c.i32Const(8);
      c.i32Shl();
      c.i32Or();
      c.localGet(TABLE);
      c.localGet(P);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.i8ArrType);
      c.i32Or();
      c.i32Const(1);
      c.i32Add();
      c.i32Add();
      c.localSet(CODE);
      c.localGet(P);
      c.i32Const(2);
      c.i32Add();
      c.localSet(P);
      c.end();
      c.end();
      c.end();

      // shared tail: if (c < code) return bit; bit ^= 1;
      c.localGet(CP);
      c.localGet(CODE);
      c.i32LtS();
      c.ifVoid();
      c.localGet(BIT);
      c.return_();
      c.end();
      c.localGet(BIT);
      c.i32Const(1);
      c.i32Xor();
      c.localSet(BIT);
      c.br(0);
      c.end(); // loop

      c.unreachable(); // never reached if the table format holds — see header note.
      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.isCased(cp) → i32 bool — lre_is_cased's actual composition
   * (libunicode.c:340-363), VERIFIED against the source rather than
   * assumed: membership in ANY case_conv_table1 range means "cased"
   * regardless of that entry's direction gating, falling back to the
   * unicode_prop_Cased1 bitmap ONLY on a bisection miss. indexLen=6
   * (Cased1_index is 18 bytes / 3 per entry — the C call site's own
   * `sizeof(...)/3`, not the raw byte count). */
  isCased(): number {
    return this.cached("isCased", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.str.isCased");
      const c = new Code();
      const CP = 0;
      c.call(this.ensureInit());
      c.localGet(CP);
      c.call(this.findCaseRange());
      c.i32Const(-1);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(CP);
      c.globalGet(this.gCasedTable);
      c.globalGet(this.gCasedIndex);
      c.i32Const(UNICODE_PROP_CASED1_INDEX.length / 3);
      c.call(this.isInTable());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** %w.isCaseIgnorable(cp) → i32 bool — pure bitmap membership, no
   * conv-table involvement (libunicode.c:365-370). indexLen=25
   * (Case_Ignorable_index is 75 bytes / 3 per entry). */
  isCaseIgnorable(): number {
    return this.cached("isCaseIgnorable", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.str.isCaseIgnorable");
      const c = new Code();
      const CP = 0;
      c.call(this.ensureInit());
      c.localGet(CP);
      c.globalGet(this.gCiTable);
      c.globalGet(this.gCiIndex);
      c.i32Const(UNICODE_PROP_CASE_IGNORABLE_INDEX.length / 3);
      c.call(this.isInTable());
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<CasingBuilder> & PartMethods;

declare module "../casing.js" {
  interface CasingBuilder {
    getLe24: (typeof casingPredicatesPart)["getLe24"];
    getIndexPos: (typeof casingPredicatesPart)["getIndexPos"];
    isInTable: (typeof casingPredicatesPart)["isInTable"];
    isCased: (typeof casingPredicatesPart)["isCased"];
    isCaseIgnorable: (typeof casingPredicatesPart)["isCaseIgnorable"];
  }
}

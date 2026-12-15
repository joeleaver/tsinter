/* ECMA-262 Default Case Conversion (String.prototype.toLowerCase /
 * toUpperCase) — a flat wasm port of the vendored quickjs-ng libunicode's
 * lre_case_conv + the two predicates (lre_is_cased, lre_is_case_ignorable)
 * over the (array (mut i16)) UTF-16 storage — the former C lane's port target,
 * its string case conversion and final-sigma rule, ported again here with
 * the UTF-8 walk replaced by surrogate-pair-aware UTF-16 stepping.
 *
 * conv_type ∈ {0 (upper), 1 (lower)} ONLY: JS never asks for case FOLDING
 * (conv_type 2, quickjs.c's lre_canonicalize/regex path) — every
 * `conv_type == 2` arm and the self-recursive lre_case_conv1 call it
 * guards (libunicode.c:129,130,142,143,144) are dead code here and are
 * NOT ported. Measured: running the fold arms for toLowerCase disagrees
 * with Node on 269 code points (increment-20-design.md / rev-preread.md).
 *
 * Citation ranges (measured against the actual file, not assumed):
 * lre_case_conv + lre_case_conv_entry = libunicode.c:52-188.
 * libunicode.c:189-263 is lre_case_folding_entry/lre_canonicalize —
 * regex-only, NOT ported. The two predicates + the compressed-bitmap
 * decoder live at libunicode.c:264-370 (get_le24, get_index_pos,
 * lre_is_in_table, lre_is_cased, lre_is_case_ignorable).
 *
 * Tables: seven passive-data-segment arrays (casing-tables.ts, GENERATED
 * from the vendored header), materialized ONCE into (ref null (array T))
 * globals on first use — numfmt.ts's buildF64ToStr precedent
 * (array.new_data is not a GC constexpr, increment-13 lesson). Unlike
 * numfmt.ts (one entry point), this module has several public entry
 * points sharing the same tables, so the guard is its OWN callable
 * function (ensureInit) rather than inlined at every call site — called
 * at the top of every function that touches a table directly. gInitCount
 * is a readable structural pin: it must read exactly 1 after any number
 * of calls to any entry point, in any order (the "idempotence is
 * otherwise behaviorally unfalsifiable" pin from rev-inc20's pre-read).
 *
 * The UTF-16 walk (decodeFwd/decodeBack) is surrogate-pair-aware in BOTH
 * directions — load-bearing per rev-inc20's discriminating pins: a naive
 * one-code-unit step at an astral boundary is a live miscompile in both
 * directions (a lone surrogate is neither Cased nor Case_Ignorable, so it
 * silently terminates a scan instead of stepping over its pair partner).
 * Every "is there a partner code unit" check is REAL nested control flow
 * (if/end), never i32.and with an unguarded array read as the right
 * operand — i32.and does not short-circuit, and the array reads here are
 * genuinely only valid once the length/index guard holds
 * ([[tsinter-lessons]]). Several PURE scalar comparisons (no memory
 * access on either side, e.g. combining a two-sided range check on an
 * already-loaded code unit, or two `type ==` tests before dispatch) use
 * i32.and/i32.or directly — safe by construction, called out inline.
 *
 * Stage A (this file): builder-level only. emitter.ts's strIntrinsic
 * refusal for toLowerCase/toUpperCase (emitter.ts:7534-7540) is
 * UNCHANGED — the gate opens in stage B once the full surface (astral,
 * Final_Sigma, growth, predicates) has its pin suite green. Living in its
 * own file rather than strings.ts: strings.ts's own header already calls
 * case conversion out as "a separate rock" needing libunicode's tables,
 * and every other cross-cutting concern here (maps, arrays, unions, bytes,
 * generators, promises, json, inspect, dyn, timers, numfmt) gets its own
 * file — numfmt.ts (another table-heavy, single-purpose module) is the
 * closest analog, and it isn't inside strings.ts either.
 */
import type { ByteWriter } from "./bytes.js";
import { Code } from "./code.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import {
  CASE_CONV_EXT,
  CASE_CONV_TABLE1,
  CASE_CONV_TABLE2,
  UNICODE_PROP_CASED1_INDEX,
  UNICODE_PROP_CASED1_TABLE,
  UNICODE_PROP_CASE_IGNORABLE_INDEX,
  UNICODE_PROP_CASE_IGNORABLE_TABLE,
} from "./casing-tables.js";
import { installPart } from "../../partial-class/install-part.js";
import { casingPredicatesPart } from "./casingb/predicates.js";
import { casingCodePointPart } from "./casingb/code-point.js";
import { casingStringPart } from "./casingb/string.js";

function u32Bytes(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  values.forEach((v, i) => {
    bytes[i * 4] = v & 0xff;
    bytes[i * 4 + 1] = (v >>> 8) & 0xff;
    bytes[i * 4 + 2] = (v >>> 16) & 0xff;
    bytes[i * 4 + 3] = (v >>> 24) & 0xff;
  });
  return bytes;
}

function u16Bytes(values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 2);
  values.forEach((v, i) => {
    bytes[i * 2] = v & 0xff;
    bytes[i * 2 + 1] = (v >>> 8) & 0xff;
  });
  return bytes;
}

function u8Bytes(values: readonly number[]): Uint8Array {
  return Uint8Array.from(values);
}

export class CasingBuilder {
  readonly fns = new Map<string, number>();

  // Array type indices. table2/casedTable/casedIndex/ciTable/ciIndex are
  // all immutable (array i8) — module.ts's arrayType interns by shape, so
  // all five collapse onto ONE type index (i8ArrType) automatically.
  readonly table1Type: number;
  readonly extType: number;
  readonly i8ArrType: number;

  // Data-segment byte offsets, interned once in the constructor (this
  // class is only ever instantiated lazily, on first actual reference —
  // assembler/builders/text.ts's `get casing()` mirrors `get strs()` — so a module that
  // never touches case conversion never pays for this).
  readonly table1Offset: number;
  readonly table2Offset: number;
  readonly extOffset: number;
  readonly casedTableOffset: number;
  readonly casedIndexOffset: number;
  readonly ciTableOffset: number;
  readonly ciIndexOffset: number;

  // Lazily-materialized table globals + the structural init-count pin.
  readonly gTable1: number;
  readonly gTable2: number;
  readonly gExt: number;
  readonly gCasedTable: number;
  readonly gCasedIndex: number;
  readonly gCiTable: number;
  readonly gCiIndex: number;
  readonly gInitCount: number;

  constructor(
    readonly mb: ModuleBuilder,
    readonly strType: number,
  ) {
    this.table1Type = mb.arrayType(I32, false);
    this.extType = mb.arrayType("i16", false);
    this.i8ArrType = mb.arrayType("i8", false);

    this.table1Offset = mb.internData(u32Bytes(CASE_CONV_TABLE1));
    this.table2Offset = mb.internData(u8Bytes(CASE_CONV_TABLE2));
    this.extOffset = mb.internData(u16Bytes(CASE_CONV_EXT));
    this.casedTableOffset = mb.internData(u8Bytes(UNICODE_PROP_CASED1_TABLE));
    this.casedIndexOffset = mb.internData(u8Bytes(UNICODE_PROP_CASED1_INDEX));
    this.ciTableOffset = mb.internData(u8Bytes(UNICODE_PROP_CASE_IGNORABLE_TABLE));
    this.ciIndexOffset = mb.internData(u8Bytes(UNICODE_PROP_CASE_IGNORABLE_INDEX));

    const table1Ref: ValType = { kind: "ref", nullable: true, typeIndex: this.table1Type };
    const extRef: ValType = { kind: "ref", nullable: true, typeIndex: this.extType };
    const i8Ref: ValType = { kind: "ref", nullable: true, typeIndex: this.i8ArrType };
    const nullInit = (typeIndex: number) => (w: ByteWriter) => {
      w.u8(0xd0);
      w.sleb(typeIndex);
    };
    this.gTable1 = mb.addGlobal(table1Ref, true, nullInit(this.table1Type));
    this.gTable2 = mb.addGlobal(i8Ref, true, nullInit(this.i8ArrType));
    this.gExt = mb.addGlobal(extRef, true, nullInit(this.extType));
    this.gCasedTable = mb.addGlobal(i8Ref, true, nullInit(this.i8ArrType));
    this.gCasedIndex = mb.addGlobal(i8Ref, true, nullInit(this.i8ArrType));
    this.gCiTable = mb.addGlobal(i8Ref, true, nullInit(this.i8ArrType));
    this.gCiIndex = mb.addGlobal(i8Ref, true, nullInit(this.i8ArrType));
    this.gInitCount = mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const
      w.sleb(0);
    });
  }

  /** The structural init-guard pin: a test can read this global (via a
   * tiny exported accessor) and assert it is exactly 1 after any number
   * of calls, in any order, to any entry point — idempotence is
   * otherwise behaviorally unfalsifiable (rev-inc20's pin). */
  initCountGlobal(): number {
    return this.gInitCount;
  }

  i8ArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.i8ArrType };
  }

  strRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.strType };
  }

  cached(name: string, build: () => number): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = build();
    this.fns.set(name, idx);
    return idx;
  }

  /** %w.str.caseInit() — the shared lazy-materialization guard, called at
   * the top of every function that touches a table directly (findCaseRange,
   * caseConvEntry, isCased, isCaseIgnorable). One representative global
   * (gTable1) gates all seven — they are always filled together, exactly
   * numfmt.ts's guard shape generalized to multiple call sites. */
  ensureInit(): number {
    return this.cached("init", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.str.caseInit");
      const c = new Code();
      c.globalGet(this.gTable1);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(this.table1Offset);
      c.i32Const(CASE_CONV_TABLE1.length);
      c.arrayNewData(this.table1Type, 0);
      c.globalSet(this.gTable1);
      c.i32Const(this.table2Offset);
      c.i32Const(CASE_CONV_TABLE2.length);
      c.arrayNewData(this.i8ArrType, 0);
      c.globalSet(this.gTable2);
      c.i32Const(this.extOffset);
      c.i32Const(CASE_CONV_EXT.length);
      c.arrayNewData(this.extType, 0);
      c.globalSet(this.gExt);
      c.i32Const(this.casedTableOffset);
      c.i32Const(UNICODE_PROP_CASED1_TABLE.length);
      c.arrayNewData(this.i8ArrType, 0);
      c.globalSet(this.gCasedTable);
      c.i32Const(this.casedIndexOffset);
      c.i32Const(UNICODE_PROP_CASED1_INDEX.length);
      c.arrayNewData(this.i8ArrType, 0);
      c.globalSet(this.gCasedIndex);
      c.i32Const(this.ciTableOffset);
      c.i32Const(UNICODE_PROP_CASE_IGNORABLE_TABLE.length);
      c.arrayNewData(this.i8ArrType, 0);
      c.globalSet(this.gCiTable);
      c.i32Const(this.ciIndexOffset);
      c.i32Const(UNICODE_PROP_CASE_IGNORABLE_INDEX.length);
      c.arrayNewData(this.i8ArrType, 0);
      c.globalSet(this.gCiIndex);
      c.globalGet(this.gInitCount);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.gInitCount);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  }
}

/* CasingBuilder's methods that live in part files (casingb/, partial-class/install-part.ts). */
installPart(CasingBuilder, casingPredicatesPart);
installPart(CasingBuilder, casingCodePointPart);
installPart(CasingBuilder, casingStringPart);

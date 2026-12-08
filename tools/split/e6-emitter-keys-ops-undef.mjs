#!/usr/bin/env node
/* Unit E6 of the oversize-file split: three sections of
 * backend/wasm/emitter.ts move out of the Assembler class into part files.
 *
 *   - "object keys" (docs/design/object-keys.md): the identity hash, the
 *     per-kind key hash / equality / normalization helpers, and the
 *     map/set representation they key (MapInfo) → assembler/keys/.
 *   - "operators": the float fold, integer lowering (perf unit P1,
 *     i32.ts), the binary operators and ToBoolean, and the Map / Set /
 *     Array intrinsic dispatch with Array sort → assembler/ops/.
 *   - "unit U": the undefined of a typed slot (SEMANTICS.md S119) →
 *     assembler/undef/.
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs (its
 * header lists the edits and refusals). The fields the moved methods use
 * (their caches, globals and the `i32Lookup` arrow) stay in the class,
 * under their section comments. No method here is over 700 lines, so
 * nothing is segmented and nothing is oversize.
 *
 * What stays in emitter.ts, and why:
 *   - In the object-keys section, the process helpers that had landed
 *     there (kill's pid check and result render, process.emitWarning and
 *     its default report, the cpuUsage prev check, chdir's error render)
 *     and the pooled string literals (pushStrLit, litCheckHelper): neither
 *     is an object-key concern. emitChdirErrorRender also reads the
 *     Assembler.CHDIR_CODES static, which a part cannot import (a runtime
 *     import cycle).
 *   - The `arraySort` getter: an accessor, which a part cannot carry.
 *   - After unit U's section, the dyn property-read machinery
 *     (jsOp:getProp's placeholders, the `constructor` read, the read/call
 *     ICs, the prototype-member fence): the dyn units' region.
 *   - The undefined-read TypeError helpers near the top of the class
 *     (emitUndefReadThrow, undefThunk, undefIndexThrowHelper,
 *     emitUndefRecvFence): the errors unit's region.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e6-emitter-keys-ops-undef.mjs
 * On a tree where it has already run it does nothing. */
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "keys/hash-eq": {
    header:
      "Assembler part: object keys (docs/design/object-keys.md). The\n" +
      " * interned key-helper definer, the lazily assigned identity hash\n" +
      " * (idh), and the hash and equality helpers of the scalar, string,\n" +
      " * reference and typed-array-view key kinds.",
    exportName: "keysHashEqPart",
    methods: [
      "keyFn", "idhCounter", "idhSlotOf", "emitIdhRead", "keyIdHashFn", "keyRefEqFn", "keyFuncEqFn", "keyI32EqFn",
      "keyBoolHashFn", "keyF64HashFn", "keyStrHashFn", "keyViewTokHashFn", "finalizeKeyViewHash",
    ],
  },
  "keys/dyn-union": {
    header:
      "Assembler part: object keys over dyn and union values. Their hash,\n" +
      " * SameValueZero normalization and equality helpers.",
    exportName: "keysDynUnionPart",
    methods: ["keyDynHashFn", "keyDynNormFn", "keyUnionEqFn", "keyUnionHashFn", "keyUnionNormFn"],
  },
  "keys/map-info": {
    header:
      "Assembler part: the map/set representation for one key and value\n" +
      " * type (MapInfo), interned, and the table an untyped Map, WeakMap or\n" +
      " * WeakSet stores its entries in.",
    exportName: "keysMapInfoPart",
    methods: ["mapValRepFor", "builtinTableInfo", "mapInfoFor"],
  },
  "ops/integer": {
    header:
      "Assembler part: integer lowering (perf unit P1, i32.ts). Which\n" +
      " * bindings live in i32 slots, an expression's exact-integer range,\n" +
      " * and the i32 forms of int32-proven values, ToInt32, the bitwise\n" +
      " * operators and `.length`.",
    exportName: "opsIntegerPart",
    methods: ["isI32Binding", "rangeOf", "walkI32Exact", "walkI32", "emitToInt32", "emitBitwiseI32", "emitLengthI32"],
  },
  "ops/binary": {
    header:
      "Assembler part: the operators. The literal-operand float fold\n" +
      " * (SEMANTICS.md S036), the binary operators, and ToBoolean.",
    exportName: "opsBinaryPart",
    methods: ["tryFoldFloatConst", "emitBin", "emitTruthiness"],
  },
  "ops/map-set": {
    header:
      "Assembler part: Map, Set, WeakMap and WeakSet method and property\n" +
      " * dispatch, and the weak-key check behind WeakMap.set / WeakSet.add.",
    exportName: "opsMapSetPart",
    methods: ["emitMapIntrinsic", "emitWeakSet", "keyWeakOkFn", "emitSetIntrinsic"],
  },
  "ops/array": {
    header:
      "Assembler part: Array method and property dispatch, and sort: the\n" +
      " * sort instances, the element classifier, the typed-array numeric\n" +
      " * comparator, and the slot a pop or shift vacates.",
    exportName: "opsArrayPart",
    methods: ["emitArrIntrinsic", "emitArrSort", "sortInstanceFor", "sortClassify", "emitNumericCompare", "clearVacatedSlot"],
  },
  "undef/slot-undef": {
    header:
      "Assembler part: unit U, the undefined of a typed slot (SEMANTICS.md\n" +
      " * S119). Its f64 pattern read as NaN, the missing / explicit field\n" +
      " * flags, holes, the undefined on the stack tested, pushed and printed,\n" +
      " * and dyn nullishness.",
    exportName: "undefSlotUndefPart",
    methods: [
      "emitUndefPatternToNaN", "undefFlag", "fieldAbsentHelper", "emitNoteExplicitUndef", "holesMadeGlobal",
      "emitConcatOperandsNaNFenced", "emitStrUndefAsText", "emitSlotUndef", "emitIsUndefOnStack", "emitDynNullish",
    ],
  },
};

/* Text that names a moved method's file: [file, exact text, replacement].
 * wasm-pow-u6 reads tryFoldFloatConst's source, so it reads it from its
 * new file. */
const REPOINTS = [
  [
    "packages/compiler/test/wasm-pow-u6.test.ts",
    "/** The text of emitter.ts's tryFoldFloatConst, from its declaration",
    "/** The text of assembler/ops/binary.ts's tryFoldFloatConst, from its declaration",
  ],
  [
    "packages/compiler/test/wasm-pow-u6.test.ts",
    'const emitter = readFileSync(fileURLToPath(new URL("../src/backend/wasm/emitter.ts", import.meta.url)), "utf8");',
    'const part = readFileSync(fileURLToPath(new URL("../src/backend/wasm/assembler/ops/binary.ts", import.meta.url)), "utf8");',
  ],
  [
    "packages/compiler/test/wasm-pow-u6.test.ts",
    'expect(emitter).toContain("return foldFloatConst(e);");',
    'expect(part).toContain("return foldFloatConst(e);");',
  ],
  [
    "packages/compiler/test/wasm-p1-perf.test.ts",
    " *   2. integer lowering + an inline ToInt32 (i32.ts, emitter.ts walkI32),",
    " *   2. integer lowering + an inline ToInt32 (i32.ts, assembler/ops/integer.ts walkI32),",
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "  // (emitter.ts's emitBin) the same way V8 folds it, matching Node's",
    "  // (assembler/ops/binary.ts's emitBin) the same way V8 folds it, matching Node's",
  ],
  [
    "packages/compiler/src/backend/wasm/symbols.ts",
    " * `get` intrinsic's own precedent (emitter.ts's `emitMapIntrinsic`",
    " * `get` intrinsic's own precedent (assembler/ops/map-set.ts's `emitMapIntrinsic`",
  ],
  [
    "packages/compiler/src/backend/wasm/i32.ts",
    " * The emitter (emitter.ts, `walkI32`) uses the ranges twice: to give the",
    " * The emitter (assembler/ops/integer.ts, `walkI32`) uses the ranges twice: to give the",
  ],
  [
    "packages/compiler/src/backend/wasm/maps.ts",
    " * representation — a string built from emitter.ts's `mapInfoFor`",
    " * representation — a string built from assembler/keys/map-info.ts's `mapInfoFor`",
  ],
];

runMethodMoveUnit({ tag: "e6", parts: PARTS, repoints: REPOINTS });

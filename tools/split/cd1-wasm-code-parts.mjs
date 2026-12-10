/* Unit CD1's module of code.ts's module-level settings (codeb/state.ts),
 * Code's parts (codeb/) and its bookkeeping repoints;
 * tools/split/cd1-wasm-code.mjs runs them. */
export const DECLS = {
  state: {
    header:
      "The module-level settings one emission installs and Code's\n" +
      " * instructions read: our memory's index (and the engine's), the flat\n" +
      " * string type refCast refuses, the zero-tail struct types, and library\n" +
      " * mode's trap hook and canonNaN function.",
    names: [
      "ourMem", "setOurMemoryIndex", "currentOurMemoryIndex",
      "charsType", "setCharsType", "guardChars",
      "zeroTail", "resetZeroTailTypes", "swapZeroTailTypes", "NULL_TAIL", "addZeroTailType", "addNullTailType",
      "ENGINE_MEMORY",
      "trapHook", "setTrapHook",
      "canonNaNFunc", "setCanonNaNFunc",
    ],
  },
};

export const PARTS = {
  control: {
    header:
      "Code part: control flow (blocks, branches, if, return, unreachable),\n" +
      " * calls, drop and select, and locals and globals.",
    exportName: "codeControlPart",
    methods: [
      "unreachable", "loop", "block", "blockResult", "brOnNonNull", "blockF64", "select",
      "ifVoid", "ifResult", "blockTypeOf", "else_", "end", "br", "brIf", "brTable", "return_",
      "call", "callRef", "drop", "localGet", "localSet", "globalGet", "globalSet", "localTee",
    ],
  },
  memory: {
    header:
      "Code part: linear memory: the loads and stores (in our memory or a\n" +
      " * named one) and the bulk memory instructions.",
    exportName: "codeMemoryPart",
    methods: [
      "i32Store8", "i32Store16", "i32Load16U", "i32Load8U", "f64Load", "f64Store", "i64Load", "i32Store",
      "load8UAt", "load16UAt", "load32At", "store8At", "store16At", "store32At",
      "memoryCopy", "memoryFill", "memoryInit", "memorySize", "memoryGrow",
      "load16UIn", "store16In", "load8UIn", "load32In", "store8In", "store32In", "store64At", "store64In",
    ],
  },
  numeric: {
    header:
      "Code part: numbers: constants, comparisons, arithmetic, conversions\n" +
      " * and truncations, and library mode's NaN canonicalization.",
    exportName: "codeNumericPart",
    methods: [
      "canonNaN", "i32TruncSatF64S", "i64TruncSatF64S", "i64TruncSatF64U",
      "i32Const", "i64Const", "f64Const",
      "i32Eqz", "i32Eq", "i32Ne", "i32LtS", "i32LtU", "i32GtS", "i32GtU", "i32LeS", "i32LeU", "i32GeS", "i32GeU",
      "i64Eqz", "i64Eq", "i64Ne", "i64LtS", "i64LtU", "i64GtU", "i64LeU", "i64GeS", "i64GtS", "i64DivS", "i64RemS",
      "i64LeS", "i64GeU",
      "f64Eq", "f64Ne", "f64Lt", "f64Gt", "f64Le", "f64Ge",
      "i32Add", "i32Sub", "i32Mul", "i32DivS", "i32RemS", "i32DivU", "i32RemU", "i32And", "i32Or", "i32Xor",
      "i32Clz", "i32Shl", "i32ShrS", "i32ShrU",
      "i64Add", "i64Sub", "i64Mul", "i64DivU", "i64RemU", "i64And", "i64Or", "i64Xor", "i64Shl", "i64ShrS", "i64ShrU",
      "f64Abs", "f64Neg", "f64Ceil", "f64Floor", "f64Nearest", "f64Copysign", "f64Sqrt",
      "f64Add", "f64Sub", "f64Mul", "f64Div", "f64Min", "f64Max",
      "i32WrapI64", "i64ExtendI32S", "i64ExtendI32U", "f64ConvertI32S", "f64ConvertI32U", "f64ConvertI64S",
      "f64ConvertI64U", "i64ReinterpretF64", "f64ReinterpretI64", "f32DemoteF64", "f64PromoteF32",
      "i32ReinterpretF32", "f32ReinterpretI32",
      "f64Trunc", "i32TruncF64S", "i32TruncF64U", "i64TruncF64S", "i64TruncF64U",
    ],
  },
  gc: {
    header:
      "Code part: references (function references, casts and tests, null)\n" +
      " * and the GC structs and arrays.",
    exportName: "codeGcPart",
    methods: [
      "refFunc", "refCast", "refCastNull", "castChars", "refTest", "refTestNull",
      "refEq", "refNull", "refIsNull", "refAsNonNull",
      "structNew", "structNewDefault", "structGet", "structSet",
      "arrayNewFixed", "arrayNewDefault", "arrayNewData", "arraySet", "arrayCopy", "arrayGet", "arrayGetU", "arrayLen",
    ],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-code.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the Code import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split instruction emitter, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them: Code\n" +
  " * (code.ts, parts under codeb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

const W = "packages/compiler/src/backend/wasm";
const T = "packages/compiler/test";

export const REPOINTS = [
  // code.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/code.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-idna.test.ts (the URL domain-to-ASCII builder) and\n * wasm-install-part-regex-state.test.ts (the stateful-regex builder). */",
    " * wasm-install-part-idna.test.ts (the URL domain-to-ASCII builder),\n * wasm-install-part-regex-state.test.ts (the stateful-regex builder) and\n * wasm-install-part-code.test.ts (the instruction emitter). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`IdnaBuilder` (`backend/wasm/url-idna.ts`, parts under `backend/wasm/idnab/`) and\n`RegexStateBuilder` (`backend/wasm/regex-state.ts`, parts under `backend/wasm/regex-stateb/`)\nare split the same way.\n",
    "`IdnaBuilder` (`backend/wasm/url-idna.ts`, parts under `backend/wasm/idnab/`),\n`RegexStateBuilder` (`backend/wasm/regex-state.ts`, parts under `backend/wasm/regex-stateb/`) and\n`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`)\nare split the same way.\n",
  ],
  // Comments elsewhere that named code.ts for what now lives in codeb/
  // name the part or state.ts that holds it. (Comments that name the
  // class, or a past read of the file, stay as written.)
  [`${W}/ic-stats.ts`, "/** code.ts structNew: before", "/** codeb/gc.ts structNew: before"],
  [`${W}/asm.ts`, "`cast(strType, …)`, which code.ts refuses. */", "`cast(strType, …)`, which codeb/gc.ts refCast refuses. */"],
  [`${W}/arrays.ts`, "      // code.ts's zero-tail rule.\n", "      // codeb/gc.ts structNew's zero-tail rule.\n"],
  [`${W}/regex-engine-module.ts`, "zero-tail types (code.ts).", "zero-tail types (codeb/state.ts)."],
  [
    `${W}/module.ts`,
    "   * tier emits names it (code.ts). Without this call nothing changes — a\n" +
      "   * module that never reaches the engine is byte-identical to a build\n" +
      "   * that has no engine support at all. */\n",
    "   * tier emits names it (codeb/memory.ts, through Code's memarg).\n" +
      "   * Without this call nothing changes — a module that never reaches the\n" +
      "   * engine is byte-identical to a build that has no engine support at\n" +
      "   * all. */\n",
  ],
  [`${W}/module.ts`, "   * code.ts's zero tail rewrites struct.new for.", "   * codeb/gc.ts's zero tail rewrites struct.new for."],
  [`${W}/module.ts`, "   * (code.ts addNullTailType). */", "   * (codeb/state.ts addNullTailType). */"],
  [`${W}/emitter.ts`, "(code.ts castChars).", "(codeb/gc.ts castChars)."],
  [`${W}/typedarrays.ts`, "$bytes pushes it in code.ts,", "$bytes pushes it in codeb/gc.ts structNew,"],
  [`${W}/assembler/errors/exceptions.ts`, "zeroes ERR_IDH (code.ts\n", "zeroes ERR_IDH (codeb/gc.ts\n"],
  [`${W}/assembler/extras/extras.ts`, "(code.ts addNullTailType)", "(codeb/state.ts addNullTailType)"],
  [`${W}/assembler/integrity/typed-integrity.ts`, "zeroed by code.ts's zero tail)", "zeroed by codeb/gc.ts's zero tail)"],
  [`${W}/assembler/library/failure.ts`, "runs it first (code.ts\n   * setTrapHook).", "runs it first (codeb/state.ts\n   * setTrapHook, read by codeb/control.ts unreachable)."],
  [`${W}/stringsb/flat.ts`, "(code.ts's `ourMem`", "(codeb/state.ts's `ourMem`"],
  [`${W}/typed/buffer-float.ts`, "(stage A, code.ts)", "(stage A, codeb/numeric.ts)"],
  [`${W}/processb/argv-env.ts`, "      // (code.ts's own note:", "      // (codeb/memory.ts i32Load16U's own note:"],
  [
    `${W}/codeb/memory.ts`,
    "every prior instruction\n   * in this file only ever WRITES to memory (the host reads it back on the\n   * JS side);",
    "every prior instruction\n   * of Code (code.ts, now codeb/) only ever WRITES to memory (the host\n   * reads it back on the JS side);",
  ],
  [`${T}/wasm-string-cast-boundary.test.ts`, " * code.ts castChars). Three guards", " * codeb/gc.ts castChars). Three guards"],
  [`${T}/wasm-string-cast-boundary.test.ts`, " *  2. code.ts refuses a raw ref.cast", " *  2. codeb/gc.ts refuses a raw ref.cast"],
  [`${T}/wasm-string-cast-boundary.test.ts`, 'test("code.ts refuses a raw ref.cast', 'test("codeb/gc.ts refuses a raw ref.cast'],
  [`${T}/wasm-regex-canonicalize-sweep.test.ts`, "(code.ts's arrayNewFixed,", "(codeb/gc.ts's arrayNewFixed,"],
  [`${T}/wasm-emitter.test.ts`, "DIRECT read of code.ts's\n", "DIRECT read of codeb/*.ts's\n"],
  [
    `${T}/wasm-emitter.test.ts`,
    "call site in code.ts) — no 0xfc or 0xfd\n  // byte is ever pushed as an opcode anywhere in this file",
    "call site in codeb/*.ts) — no 0xfc or 0xfd\n  // byte is ever pushed as an opcode anywhere in those files",
  ],
  [`${T}/wasm-emitter.test.ts`, "this backend's code.ts emits with ZERO", "this backend's codeb/*.ts emit with ZERO"],
  [`${T}/wasm-emitter.test.ts`, "call site in code.ts\n", "call site in codeb/*.ts\n"],
  [`${T}/wasm-emitter.test.ts`, "the EXACT set code.ts's own GC methods emit", "the EXACT set codeb/gc.ts's GC methods emit"],
];

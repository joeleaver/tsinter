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

export const REPOINTS = [
  // code.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/code.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-collation.test.ts (the localeCompare builder) and\n * wasm-install-part-idna.test.ts (the URL domain-to-ASCII builder). */",
    " * wasm-install-part-collation.test.ts (the localeCompare builder),\n * wasm-install-part-idna.test.ts (the URL domain-to-ASCII builder) and\n * wasm-install-part-code.test.ts (the instruction emitter). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`) and\n`IdnaBuilder` (`backend/wasm/url-idna.ts`, parts under `backend/wasm/idnab/`)\nare split the same way.\n",
    "`CollationBuilder` (`backend/wasm/collation.ts`, parts under `backend/wasm/collationb/`),\n`IdnaBuilder` (`backend/wasm/url-idna.ts`, parts under `backend/wasm/idnab/`) and\n`Code` (`backend/wasm/code.ts`, the instruction emitter, parts under `backend/wasm/codeb/`)\nare split the same way.\n",
  ],
];

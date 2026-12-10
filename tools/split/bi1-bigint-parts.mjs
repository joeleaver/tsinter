/* Unit BI1's modules of bigint.ts's top-level declarations
 * (bigintb/deps.ts, bigintb/layout.ts), BigBuilder's parts (bigintb/) and
 * its bookkeeping repoints; tools/split/bi1-bigint.mjs runs them. */
export const DECLS = {
  deps: {
    header: "What bigint.ts's BigBuilder needs from the emitter that owns it:\n * BigDeps.",
    names: ["BigDeps"],
  },
  layout: {
    header:
      "The field indices of $big (v, mag), V8's BigInt size limit and its\n" +
      " * RangeError message, and the least i64.",
    names: ["V", "MAG", "MAX_BITS", "MIN_I64", "BIGINT_SIZE_MSG"],
  },
};

export const PARTS = {
  forms: {
    header:
      "BigBuilder part: the value's two forms: a literal's global, the\n" +
      " * conversions between the fast form and the array form, ToBoolean and\n" +
      " * the hash.",
    exportName: "bigFormsPart",
    methods: ["literal", "toIa", "fromIa", "truthy", "hash"],
  },
  arith: {
    header:
      "BigBuilder part: the arithmetic: the slow path of a binary operator,\n" +
      " * + - *, / and % with their zero check, the sign and bit length, **,\n" +
      " * and unary -.",
    exportName: "bigArithPart",
    methods: ["slow2", "arith", "zeroCheck", "divRem", "isNeg", "bitlen", "pow", "neg"],
  },
  bitwise: {
    header: "BigBuilder part: the shifts (<< and >>), & | ^ and ~.",
    exportName: "bigBitwisePart",
    methods: ["shift", "bitop", "not"],
  },
  compare: {
    header:
      "BigBuilder part: === by value, the order against a bigint and against\n" +
      " * a double, and the conversions to and from a Number.",
    exportName: "bigComparePart",
    methods: ["eq", "cmp", "cmpF64", "toF64", "fromF64"],
  },
  strings: {
    header:
      "BigBuilder part: strings: BigInt(string), toString in any radix and\n" +
      " * decimal ToString and inspect's `123n`.",
    exportName: "bigStringsPart",
    methods: ["strToIa", "iaToStr", "fromStr", "toStr", "toStr10", "inspect", "toStrRadix"],
  },
  "fixed-width": {
    header:
      "BigBuilder part: fixed widths: BigInt.asIntN / asUintN, and the 64-bit\n" +
      " * reads and writes of DataView and Buffer (with ERR_OUT_OF_RANGE's\n" +
      " * `Received` text).",
    exportName: "bigFixedWidthPart",
    methods: ["asN", "fromBits", "toBitsWrap", "toBitsChecked", "received"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-bigint.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the BigBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split BigInt builder, as its file installs them, and\n" +
  " * a real instance, whose fields must not hide them: BigBuilder\n" +
  " * (bigint.ts, parts under bigintb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n' +
  'import { ModuleBuilder } from "../src/backend/wasm/module.js";\n';

export const REPOINTS = [
  // bigint.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/bigint.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-timers.test.ts (the timer runtime builder) and\n * wasm-install-part-fetch.test.ts (the fetch() builder). */",
    " * wasm-install-part-timers.test.ts (the timer runtime builder),\n * wasm-install-part-fetch.test.ts (the fetch() builder) and\n * wasm-install-part-bigint.test.ts (the BigInt builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`TimerBuilder` (`backend/wasm/timers.ts`, parts under `backend/wasm/timersb/`) and\n`FetchBuilder` (`backend/wasm/fetch.ts`, parts under `backend/wasm/fetchb/`)\nare split the same way.\n",
    "`TimerBuilder` (`backend/wasm/timers.ts`, parts under `backend/wasm/timersb/`),\n`FetchBuilder` (`backend/wasm/fetch.ts`, parts under `backend/wasm/fetchb/`) and\n`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`)\nare split the same way.\n",
  ],
];

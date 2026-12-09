/* Unit DT1's modules of date.ts's top-level declarations (dateb/deps.ts,
 * dateb/limits.ts), the module of DateBuilder's one static
 * (dateb/months.ts), DateBuilder's parts (dateb/) and its bookkeeping
 * repoints; tools/split/dt1-date.mjs runs them. */
export const DECLS = {
  deps: {
    header:
      "What date.ts's DateBuilder needs from the module it builds into:\n" +
      " * DateDeps (the emitter's string type, the host's tzCall and the\n" +
      " * module's named trap).",
    names: ["DateDeps"],
  },
  limits: {
    header: "The bound on a local time value before any zone is asked (V8's\n * DateCache::kMaxTimeBeforeUTCInMs).",
    names: ["MAX_TIME_BEFORE_UTC_MS"],
  },
};

export const STATICS = {
  modules: {
    months: {
      header: "The month names grammar 1 of date.parseGetTime matches (`MMM`),\n * lower-cased.",
      names: ["MONTHS"],
    },
  },
  // Only `DateBuilder.MONTHS` inside date.ts reads it; no other file
  // spells it, so there is nothing to rewrite outside.
  external: true,
};

export const PARTS = {
  support: {
    header: "DateBuilder part: the build-once memo of the `%w.date.*` functions and\n * the module's string type.",
    exportName: "dateSupportPart",
    methods: ["strRef", "strType", "cached"],
  },
  civil: {
    header:
      "DateBuilder part: the shared civil-calendar arithmetic (Howard\n" +
      " * Hinnant's algorithm, both directions): days since the epoch to\n" +
      " * (year, month, day) and back.",
    exportName: "dateCivilPart",
    methods: ["civilFromDaysHelper", "daysFromCivilHelper"],
  },
  iso: {
    header: "DateBuilder part: date.toISOString, and the fixed-width digit and\n * character writers it builds the string with.",
    exportName: "dateIsoPart",
    methods: ["toISOHelper", "writeFixedDigits", "writeChar"],
  },
  utc: {
    header: "DateBuilder part: date.utc (Date.UTC), and its test for a non-finite\n * argument.",
    exportName: "dateUtcPart",
    methods: ["pushIsNonFinite", "utcHelper"],
  },
  scan: {
    header:
      "DateBuilder part: the scanning primitives both grammars of\n" +
      " * date.parseGetTime share: a run of digits, a character (raw or\n" +
      " * bounds-checked), a literal separator and a two-digit field.",
    exportName: "dateScanPart",
    methods: ["readDigitsHelper", "pushCharAt", "pushCharAtGuarded", "expectChar", "readTwoDigits"],
  },
  grammar1: {
    header: "DateBuilder part: date.parseGetTime's grammar 1, the ASN1_TIME_print\n * shape (`MMM [D]D HH:MM:SS YYYY GMT`).",
    exportName: "dateGrammar1Part",
    methods: ["tryGrammar1Helper"],
  },
  grammar2: {
    header:
      "DateBuilder part: date.parseGetTime's grammar 2, the ECMA Date Time\n" +
      " * String Format, and its shared bound-check-and-assemble tail.",
    exportName: "dateGrammar2Part",
    methods: ["g2FinishHelper", "tryGrammar2Helper"],
  },
  zone: {
    header:
      "DateBuilder part: the host zone through tzCall: its offset at an\n" +
      " * instant, Date#getTimezoneOffset, a local time to UTC, and the trap\n" +
      " * for an answer outside tzCall's contract.",
    exportName: "dateZonePart",
    methods: ["emitTzHostFailure", "zoneOffsetHelper", "tzOffsetMinHelper", "localToUtcHelper"],
  },
  parse: {
    header:
      "DateBuilder part: date.parseGetTime's entry point, which tries both\n" +
      " * grammars, and the flag that tells its call site to fence.",
    exportName: "dateParsePart",
    methods: ["fencedFlag", "parseGetTimeHelper"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-engines.test.ts";

export const REPOINTS = [
  // date.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/date.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    TEST_FILE,
    " * (smb/function-lowering.ts, parts under smb/) and RegexCompilerBuilder\n * (regex-compiler.ts, parts under rxc/). installPart itself:\n",
    " * (smb/function-lowering.ts, parts under smb/), RegexCompilerBuilder\n * (regex-compiler.ts, parts under rxc/) and DateBuilder (date.ts, parts\n * under dateb/). installPart itself:\n",
  ],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * interpreter, the WHATWG URL engine, the resumable-function lowering\n * and the regex compiler), wasm-install-part-events.test.ts (the\n * node:events registry), wasm-install-part-dc.test.ts\n",
    " * interpreter, the WHATWG URL engine, the resumable-function lowering,\n * the regex compiler and the Date builder), wasm-install-part-events.test.ts\n * (the node:events registry), wasm-install-part-dc.test.ts\n",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`) and\n`ZlibBuilder` (`backend/wasm/zlib.ts`, parts under `backend/wasm/zlibb/`)\nare split the same way.\n",
    "`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`),\n`ZlibBuilder` (`backend/wasm/zlib.ts`, parts under `backend/wasm/zlibb/`) and\n`DateBuilder` (`backend/wasm/date.ts`, parts under `backend/wasm/dateb/`)\nare split the same way.\n",
  ],
];

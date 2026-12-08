#!/usr/bin/env node
/* Unit E10b of the oversize-file split: the two clauses unit E10 kept in
 * Assembler.walkExprValue (backend/wasm/emitter.ts), each longer than any
 * part by itself, are cut into ordered segments that move into part files
 * under backend/wasm/assembler/expr/, leaving walkExprValue a dispatcher.
 *
 * Three steps:
 *   1. case "libCall" (5,116 lines) is one unbraced chain of 304 `if`
 *      statements over `e.fn` and a three-statement tail (the refusal).
 *      tools/split/lib/segment-if-chain.mjs cuts the chain into ordered
 *      runs of whole statements, each a method that nests its run under a
 *      copy of the switch head and the `case "libCall":` label (so the run
 *      keeps its depth and its narrowing of `e`), takes `code` by value,
 *      and returns `false` when control falls off the run. The clause
 *      becomes one `if (this.<segment>(e, code) !== false) return;` per
 *      segment, in order, then the tail, verbatim.
 *   2. case "jsOp" (1,491 lines) is `const op = e.op;` and a switch on
 *      `op` whose default is a `never` check.
 *      tools/split/lib/segment-inner-switch.mjs routes runs of that inner
 *      switch's clauses to segments, as segment-switch routes a void
 *      method's own switch: each segment nests its run under copies of
 *      `switch (e.kind) {`, `case "jsOp": {`, `const op = e.op;` and
 *      `switch (op) {`; the inner default stays in walkExprValue.
 *   3. A PURE MOVE of the segment methods, run by
 *      tools/split/lib/method-move-unit.mjs, one segment per part.
 * Both libraries' headers state when their cut is equivalent and what
 * they refuse. Every statement keeps its text; the typecheck and the
 * corpus equivalence run prove the result.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e10b-libcall-jsop.mjs
 * On a tree where it has already run it does nothing. The steps run
 * through lib/method-move-unit.mjs's runSegmentedMoveUnit, so a refused
 * run leaves the tree untouched. */
import { runSegmentedMoveUnit } from "./lib/method-move-unit.mjs";
import { segmentIfChain } from "./lib/segment-if-chain.mjs";
import { segmentInnerSwitch } from "./lib/segment-inner-switch.mjs";

/* The libCall chain's segments, in order: each with its part (under
 * assembler/, no extension), its part's export, a prefix of its first
 * statement (whitespace collapsed), and a summary of the calls it
 * emits. A run ends where the next segment, or the tail, starts. */
const LIB_CALL = [
  {
    name: "walkLibCallIslandInspect",
    part: "expr/libcall/island-inspect",
    exportName: "libCallIslandInspectPart",
    first: "if (this.alsLive)",
    what: "the AsyncLocalStorage refusal, the island's caught values and eval, the inspect helpers, Error construction, class names and JSON.parse",
  },
  {
    name: "walkLibCallDyn",
    part: "expr/libcall/dyn",
    exportName: "libCallDynPart",
    first: 'if (e.fn === "dyn.keySet")',
    what: "the dyn object helpers: keys, assign, spread packs, structuredClone, instanceof of errors, defineProperties, iteration, typeof and toString",
  },
  {
    name: "walkLibCallErrorsRegex",
    part: "expr/libcall/errors-regex",
    exportName: "libCallErrorsRegexPart",
    first: 'if (e.fn === "error.syscall"',
    what: "Node error codes and thrown errors, RegExp construction and escape, the TDZ check, console and undefined global reads",
  },
  {
    name: "walkLibCallMathString",
    part: "expr/libcall/math-string",
    exportName: "libCallMathStringPart",
    first: "if (MATH_LIB_FNS.has(e.fn))",
    what: "Math, Number and the numeric conversions, and the String statics and URI and base64 coding",
  },
  {
    name: "walkLibCallDateBuffersProcess",
    part: "expr/libcall/date-buffers-process",
    exportName: "libCallDateBuffersProcessPart",
    first: 'if (e.fn === "date.now")',
    what: "Date and performance.now, typed-array and ArrayBuffer construction, Intl number formatting, and process argv, env, stdout and stderr writes, exit and the rejection hooks",
  },
  {
    name: "walkLibCallPathHost",
    part: "expr/libcall/path-host",
    exportName: "libCallPathHostPart",
    first: 'if (e.fn === "path.join")',
    what: "path (posix and win32), the host choices (fs open flags, os, stream high-water mark) and process identity: arch, versions, pid, TTY and columns",
  },
  {
    name: "walkLibCallProcess",
    part: "expr/libcall/process",
    exportName: "libCallProcessPart",
    first: 'if ( e.fn === "process.uptime"',
    what: "process resources, CPU usage, active resources, stdin raw mode, kill, chdir, umask, the exit code and warnings",
  },
  {
    name: "walkLibCallFsSync",
    part: "expr/libcall/fs-sync",
    exportName: "libCallFsSyncPart",
    first: 'if (e.fn === "os.tmpdir"',
    what: "os.tmpdir and homedir, the fs argument checks, and the synchronous fs reads, writes, directories and removals",
  },
  {
    name: "walkLibCallChildProcess",
    part: "expr/libcall/child-process",
    exportName: "libCallChildProcessPart",
    first: 'if (e.fn === "cp.spawnSync")',
    what: "child_process: spawnSync and execSync with their results, StringDecoder, and spawned children's streams, events and state",
  },
  {
    name: "walkLibCallFsStatIo",
    part: "expr/libcall/fs-stat-io",
    exportName: "libCallFsStatIoPart",
    first: 'if (e.fn === "fs.statSync")',
    what: "synchronous fs stats, permissions, copies and links, file descriptors (open, read, close) and typed directory listings",
  },
  {
    name: "walkLibCallOs",
    part: "expr/libcall/os",
    exportName: "libCallOsPart",
    first: 'if (e.fn === "os.type"',
    what: "os information and network interfaces",
  },
  {
    /* Starts at fsp.readFile so the fsp twins' begin and end markers
     * (the end one leads process.onSignal), which wasm-host-fs-p5's audit
     * reads, stay in one file. */
    name: "walkLibCallFsPromisesEvents",
    part: "expr/libcall/fs-promises-events",
    exportName: "libCallFsPromisesEventsPart",
    first: 'if (e.fn === "fsp.readFile")',
    what: "fs.promises and the bigint and kind tests of stats, signals, fs.watch, stdin and readline, the library families' own emitters (bigint, crypto, zlib, tls, dgram, http, net, buffer, timers and more), and Symbol",
  },
];

/* The jsOp switch's segments, likewise: `first` is the first label. */
const JS_OP = [
  {
    name: "walkJsOpValues",
    part: "expr/jsop/values",
    exportName: "jsOpValuesPart",
    first: "truthy",
    what: "truthiness, typeof and String(), property and index reads and writes, literals, the operators, instanceof and optional method calls",
  },
  {
    name: "walkJsOpCallMethod",
    part: "expr/jsop/call-method",
    exportName: "jsOpCallMethodPart",
    first: "callMethod",
    what: "method calls on a dyn receiver",
  },
  {
    name: "walkJsOpCalls",
    part: "expr/jsop/calls",
    exportName: "jsOpCallsPart",
    first: "callFn",
    what: "function calls, construction, spread calls, object spread, getter definitions, template strings and the global reads",
  },
];

/* `text` cut into lines of at most `width` columns, at spaces. */
function wrap(text, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line !== "" && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line === "" ? word : `${line} ${word}`;
  }
  return [...lines, line].join("\n");
}

const libCallSegments = LIB_CALL.map(({ name, first, what }) => ({
  name,
  first,
  doc: wrap(
    `walkExprValue's libCall arms for ${what}: a run of its if-chain (unit E10b cut it into ordered segments). ` +
      "Returns false when none of them matched, and walkExprValue tries the next segment.",
    68,
  ),
}));

const jsOpSegments = JS_OP.map(({ name, first, what }) => ({
  name,
  first,
  doc: wrap(
    `walkExprValue's jsOp arms for ${what}: a segment of its switch on the op (unit E10b cut it into ordered segments). ` +
      "walkExprValue routes each of this switch's ops here.",
    68,
  ),
}));

const PARTS = Object.fromEntries(
  [...LIB_CALL.map((s) => ({ ...s, kind: "libCall" })), ...JS_OP.map((s) => ({ ...s, kind: "jsOp" }))].map(
    ({ name, part, exportName, what, kind }) => [
      part,
      {
        header: wrap(`Assembler part: walkExprValue's ${kind} arms for ${what}.`, 70).split("\n").join("\n * "),
        exportName,
        methods: [name],
      },
    ],
  ),
);

/* Comments that name a moved arm's file, and a test that reads a moved
 * arm's text: [file, exact text, replacement]. */
const REPOINTS = [
  [
    "packages/compiler/src/backend/wasm/regexp-escape.ts",
    " * port (emitter.ts's own regexp.escape libCall case) must use getChar()",
    " * port (the regexp.escape libCall case in\n * assembler/expr/libcall/errors-regex.ts) must use getChar()",
  ],
  [
    "packages/compiler/src/frontend/lowering/lower-exprs.ts",
    "            // (emitter.ts's jsOp:objLit-proto-key, review round 3 R3)",
    "            // (assembler/expr/jsop/values.ts's jsOp:objLit-proto-key, review\n            // round 3 R3)",
  ],
  [
    "packages/compiler/test/wasm-host-fs-p5.test.ts",
    '    const src = readFileSync(new URL("../src/backend/wasm/emitter.ts", import.meta.url), "utf8");\n' +
      '    const start = src.indexOf("INC-26 P5 — the fsp twins");',
    "    // The fsp arms are walkExprValue's libCall segment in this part (unit\n" +
      "    // E10b), which keeps both markers.\n" +
      '    const src = readFileSync(new URL("../src/backend/wasm/assembler/expr/libcall/fs-promises-events.ts", import.meta.url), "utf8");\n' +
      '    const start = src.indexOf("INC-26 P5 — the fsp twins");',
  ],
];

runSegmentedMoveUnit({
  tag: "e10b",
  cuts: [
    () =>
      segmentIfChain({
        tag: "e10b",
        method: "walkExprValue",
        label: "libCall",
        segments: libCallSegments,
        tail: "this.refuse(`libCall:${e.fn}`",
        types: { code: "Code" },
      }),
    () => segmentInnerSwitch({ tag: "e10b", method: "walkExprValue", label: "jsOp", segments: jsOpSegments }),
  ],
  parts: PARTS,
  repoints: REPOINTS,
});

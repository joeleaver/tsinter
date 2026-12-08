#!/usr/bin/env node
/* Unit E10 of the oversize-file split: Assembler.walkExprValue in
 * backend/wasm/emitter.ts (12,437 lines: a check, a binding, then one
 * `switch (e.kind)` with 112 clauses) is cut into ordered segments that
 * move into part files under backend/wasm/assembler/expr/.
 *
 * Two steps:
 *   1. tools/split/lib/segment-switch.mjs cuts the switch. walkExprValue
 *      returns void (its clauses end in a bare `return;`), so the library
 *      ROUTES: each segment's run of clauses is replaced, in place, by one
 *      clause that lists the run's labels and calls the segment. The
 *      method keeps its prologue (the marked-receiver check and `code`),
 *      its default clause (the `never` exhaustiveness check, which still
 *      holds because the switch still lists every label) and the two kept
 *      clauses below. Each segment copies `const code = this.fn.code;` and
 *      switches on `e.kind` again over its clauses, copied verbatim. That
 *      library's header states when this is equivalent and refuses
 *      otherwise.
 *   2. A PURE MOVE of the segment methods, run by
 *      tools/split/lib/method-move-unit.mjs (its header lists the edits and
 *      refusals), one segment per part.
 *
 * What stays in walkExprValue's own switch, and why:
 *   - case "libCall" (5,116 lines): one unbraced if-chain of 307
 *     statements over `e.fn`, longer than any part by itself. Cutting it
 *     needs a chain split (statements into ordered methods behind a
 *     sentinel), which the library does not do.
 *   - case "jsOp" (1,491 lines): `const op = e.op;` and a nested switch
 *     whose default is a `never` check on `op`, likewise longer than any
 *     part. Cutting its inner switch the same way needs the segments typed
 *     on the jsOp variant of WExpr.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e10-walkexpr-segments.mjs
 * On a tree where it has already run it does nothing. The steps run
 * through lib/method-move-unit.mjs's runSegmentedMoveUnit, so a refused
 * run leaves the tree untouched. */
import { runSegmentedMoveUnit } from "./lib/method-move-unit.mjs";

/* The segments, in order, each with its part (under assembler/, no
 * extension), its part's export, the first label of its run, and a summary
 * of what it walks (for its doc comment and its part's header). A run
 * ends at the next segment's first label, a kept clause, or the default. */
const SEGMENTS = [
  {
    name: "walkExprCore",
    part: "expr/core",
    exportName: "exprCorePart",
    first: "boolLit",
    what: "the literals, variable reads, direct and closure calls, closures, the operators, increments, assignment, ToBoolean, the logical and conditional operators and the comma operator",
  },
  {
    name: "walkExprCollections",
    part: "expr/collections",
    exportName: "exprCollectionsPart",
    first: "strEq",
    what: "string equality, comparison and concatenation, arrays, maps, sets and records",
  },
  {
    name: "walkExprUnions",
    part: "expr/unions",
    exportName: "exprUnionsPart",
    first: "toString",
    what: "toString and the unions: wrap, narrow, tag tests, equality, discriminants and keyed reads",
  },
  {
    name: "walkExprChainsAsync",
    part: "expr/chains-async",
    exportName: "exprChainsAsyncPart",
    first: "nullish",
    what: "nullish coalescing and defaults, the async helpers, promise construction, optional chains and intrinsics",
  },
  {
    name: "walkExprCaughtBoundary",
    part: "expr/caught-boundary",
    exportName: "exprCaughtBoundaryPart",
    first: "strIntrinsic",
    what: "the string intrinsics, caught-value tests, narrowing and checks, and the dyn boundary (dynFrom, dynCheck)",
  },
  {
    name: "walkExprDynOps",
    part: "expr/dyn-ops",
    exportName: "exprDynOpsPart",
    first: "dynKeyGet",
    what: "dyn keyed reads, key tests, scalar equality, destructuring checks, iteration, literals and calls",
  },
  {
    name: "walkExprDynFields",
    part: "expr/dyn-fields",
    exportName: "exprDynFieldsPart",
    first: "dynInvoke",
    what: "dyn method invocation, caught values into dyn, dyn tests, and field reads, casts, arity widening and field increments",
  },
  {
    name: "walkExprClasses",
    part: "expr/classes",
    exportName: "exprClassesPart",
    first: "new",
    what: "construction, instanceof, class references, virtual calls and JSON.stringify",
  },
  {
    name: "walkExprBytes",
    part: "expr/bytes",
    exportName: "exprBytesPart",
    first: "bytesNew",
    what: "byte buffers: construction and intrinsics",
  },
  {
    name: "walkExprGeneratorsRegex",
    part: "expr/generators-regex",
    exportName: "exprGeneratorsRegexPart",
    first: "%gen.sent",
    what: "the generator helpers and resumption, and regular expression literals and intrinsics",
  },
  {
    name: "walkExprTemplatesMarshal",
    part: "expr/templates-marshal",
    exportName: "exprTemplatesMarshalPart",
    first: "tplStringsDyn",
    what: "template strings, the expressions that refuse or widen (unit, ffi, yield, await), the JS bridge's promises and jsval reads, and marshalling into an island",
  },
  {
    name: "walkExprJsExitUndef",
    part: "expr/js-exit-undef",
    exportName: "exprJsExitUndefPart",
    first: "jsExit",
    what: "island exits and views, typed-slot undefined tests and host calls",
  },
];

/* The clauses that stay in walkExprValue's own switch (see the header). */
const KEEP = ["libCall", "jsOp"];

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

const segments = SEGMENTS.map(({ name, first, what }) => ({
  name,
  first,
  doc: wrap(
    `walkExprValue's arms for ${what}: a segment of its switch (unit E10 cut it into ordered segments). ` +
      "walkExprValue routes each of this switch's labels here.",
    68,
  ),
}));

const PARTS = Object.fromEntries(
  SEGMENTS.map(({ name, part, exportName, what }) => [
    part,
    {
      header: wrap(`Assembler part: walkExprValue's arms for ${what}.`, 70).split("\n").join("\n * "),
      exportName,
      methods: [name],
    },
  ]),
);

/* Comments that name a moved arm's file: [file, exact text, replacement]. */
const REPOINTS = [
  [
    "packages/compiler/src/backend/wasm/assembler/libcall-node/events-lib-call.ts",
    '        // on at an expression position (emitter.ts\'s genResume "throw").',
    '        // on at an expression position (assembler/expr/generators-regex.ts\'s genResume "throw").',
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "  // not a union unit arm — see the optChain case in emitter.ts).",
    "  // not a union unit arm — see the optChain case in assembler/expr/chains-async.ts).",
  ],
];

runSegmentedMoveUnit({
  tag: "e10",
  switches: [{ method: "walkExprValue", segments, keep: KEEP }],
  parts: PARTS,
  repoints: REPOINTS,
});

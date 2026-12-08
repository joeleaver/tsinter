#!/usr/bin/env node
/* Unit E4 of the oversize-file split: the node:assert region of
 * backend/wasm/emitter.ts moves out of the Assembler class into part
 * files under backend/wasm/assembler/assert/. That region is
 * emitAssertLibCall and the helpers after it: the scalar and dyn
 * equality failures, ifError's failure, the deepStrictEqual cycle memo,
 * and assert.throws's 3-slot shape and its diff.
 *
 * Two steps:
 *   1. emitAssertLibCall is one 1.9k-line switch over `assert.*` labels,
 *      too long for any part. tools/split/lib/segment-switch.mjs cuts it
 *      into the contiguous segments below. Each segment is a method that
 *      holds its run of case clauses verbatim, behind verbatim copies of
 *      the prelude `const`s it uses, and returns false for any other
 *      label. emitAssertLibCall becomes a dispatcher that calls the
 *      segments in order. That library's header states when this is
 *      equivalent and refuses otherwise: every clause ends in
 *      `return true` and returns nothing else, and the prelude is
 *      side-effect free.
 *   2. A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs
 *      (its header lists the edits and refusals). The fields the moved
 *      methods use (their caches and globals) stay in the class, under
 *      their section comments.
 *
 * shapeEndHelper (%w.assert.shapeEnd, Node's expectedException diff) is
 * one 787-line method. Its body is a single linear build over shared
 * locals and closures (emitRegexEq, clearAll, buildLine), so a pure move
 * cannot cut it. It gets a part of its own and stays on SIZE_PENDING.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e4-emitter-assert.mjs
 * On a tree where it has already run it does nothing. The steps run
 * through lib/method-move-unit.mjs's runSegmentedMoveUnit, so a refused
 * run leaves the tree untouched. */
import { runSegmentedMoveUnit } from "./lib/method-move-unit.mjs";

/* emitAssertLibCall's segments, in order: each starts at its `first`
 * label and runs to the next segment's. The last keeps the default. */
const SEGMENTS = [
  {
    name: "emitAssertObjectEqCall",
    first: "assert.bytesDeepEq",
    doc:
      "node:assert over object-shaped operands, a segment of emitAssertLibCall:\n" +
      "Buffer/Uint8Array deep and strict equality, the generic deep-equality\n" +
      "pass/throw wrapper, and bare-function strict equality. Returns false,\n" +
      "emitting nothing, for any other libCall.",
  },
  {
    name: "emitAssertCoreCall",
    first: "assert.ok",
    doc:
      "node:assert's core, a segment of emitAssertLibCall: assert.ok,\n" +
      "Object.is (sameValue) and the deepStrictEqual cycle memo's enter and\n" +
      "leave. Returns false, emitting nothing, for any other libCall.",
  },
  {
    name: "emitAssertScalarEqCall",
    first: "assert.eqF64",
    doc:
      "node:assert's scalar equality family (number, string, boolean,\n" +
      "symbol), a segment of emitAssertLibCall. Returns false, emitting\n" +
      "nothing, for any other libCall.",
  },
  {
    name: "emitAssertThrowsCall",
    first: "assert.throwsNone",
    doc:
      "assert.throws / rejects and their expected-error shape, a segment of\n" +
      "emitAssertLibCall: the missing and mismatched throw, the unwanted\n" +
      "rejection, and the 3-slot shape's begin, string and regex slots and\n" +
      "end. Returns false, emitting nothing, for any other libCall.",
  },
  {
    name: "emitAssertIfErrorCall",
    first: "assert.ifErrorErr",
    doc:
      "assert.ifError over each static type and over dyn, a segment of\n" +
      "emitAssertLibCall. Returns false, emitting nothing, for any other\n" +
      "libCall.",
  },
  {
    name: "emitAssertDynCall",
    first: "assert.eqDyn",
    doc:
      "node:assert over dyn operands, a segment of emitAssertLibCall: dyn\n" +
      "equality and a dyn thrown value checked against an expected error.\n" +
      "Returns false, emitting nothing, for any other libCall.",
  },
  {
    name: "emitAssertRegexCall",
    first: "assert.match",
    doc:
      "node:assert with a RegExp, the last segment of emitAssertLibCall:\n" +
      "assert.match, assert.throws with a RegExp, and a RegExp tested\n" +
      "against a thrown error. Its default refuses any other `assert.*`\n" +
      "libCall and returns false for the rest.",
  },
];

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "assert/lib-call": {
    header:
      "Assembler part: node:assert's libCalls (lower-assert.ts). The\n" +
      " * dispatcher over emitAssertLibCall's segments (unit E4 cut its one\n" +
      " * switch into them, in order), and the object-equality and core\n" +
      " * segments.",
    exportName: "assertLibCallPart",
    methods: ["emitAssertLibCall", "emitAssertObjectEqCall", "emitAssertCoreCall"],
  },
  "assert/scalar-eq": {
    header:
      "Assembler part: node:assert's scalar equality family (increment 23\n" +
      " * P1). Its libCall segment, the eq/deep header choice, and\n" +
      " * %w.assert's Object.is (sameValueF64).",
    exportName: "assertScalarEqPart",
    methods: ["emitAssertScalarEqCall", "sameValueF64Helper", "pushHeaderFor"],
  },
  "assert/eq-fail": {
    header:
      "Assembler part: the scalar equality family's failures, the interned\n" +
      " * functions that build Node's diff and throw the AssertionError\n" +
      " * (scr_assert_eq_fail / scr_assert_neq_fail ported).",
    exportName: "assertEqFailPart",
    methods: ["eqFailHelper", "neqFailHelper"],
  },
  "assert/dyn-eq-fail": {
    header:
      "Assembler part: dyn equality's failures (increment 23 P2b), the\n" +
      " * interned functions that build Node's createErrDiff message for a\n" +
      " * failed assert.eqDyn.",
    exportName: "assertDynEqFailPart",
    methods: ["dynEqFailHelper", "dynNeqFailHelper"],
  },
  "assert/throws": {
    header:
      "Assembler part: assert.throws / rejects. Their libCall segment and\n" +
      " * the globals of the 3-slot expected-error shape it fills.",
    exportName: "assertThrowsPart",
    methods: [
      "emitAssertThrowsCall", "shapeErrGlobal", "shapeValGlobal", "shapePresentGlobal", "shapeIsRegexGlobal",
      "shapeRegexValGlobal",
    ],
  },
  "assert/shape-end": {
    header:
      "Assembler part: %w.assert.shapeEnd, Node's expectedException\n" +
      " * comparison diff over assert.throws's 3-slot shape. One method, over\n" +
      " * the size ceiling (SIZE_PENDING): its body is one build over shared\n" +
      " * locals and closures.",
    exportName: "assertShapeEndPart",
    methods: ["shapeEndHelper"],
  },
  "assert/if-error": {
    header:
      "Assembler part: assert.ifError. Its libCall segment, the shared\n" +
      " * failure, and a string's inspect rendering into a local.",
    exportName: "assertIfErrorPart",
    methods: ["emitAssertIfErrorCall", "emitIfErrorFail", "emitInspectStrInto"],
  },
  "assert/dyn": {
    header:
      "Assembler part: node:assert over dyn operands, its libCall segment\n" +
      " * (assert.eqDyn, assert.expectsErrDyn).",
    exportName: "assertDynPart",
    methods: ["emitAssertDynCall"],
  },
  "assert/regex": {
    header:
      "Assembler part: node:assert with a RegExp, the last libCall segment\n" +
      " * (assert.match, assert.throwsRegex, assert.regexErrTest), whose\n" +
      " * default refuses an `assert.*` libCall no segment claims.",
    exportName: "assertRegexPart",
    methods: ["emitAssertRegexCall"],
  },
  "assert/deep-equal-memo": {
    header:
      "Assembler part: the deepStrictEqual cycle memo (assert.deqEnter /\n" +
      " * deqLeave, SEMANTICS.md S056). Its pair arrays and globals, and the\n" +
      " * enter, leave, push and grow functions (scr_assert_deq_* ported).",
    exportName: "assertDeepEqualMemoPart",
    methods: [
      "deqArrType", "deqArrRef", "deqSideGlobal", "deqLenGlobal", "deqScalarGlobal", "deqDeepGlobal", "deqSetActiveGlobal",
      "deqDepthGlobal", "growDeqSide", "pushDeqPairHelper", "deqEnterHelper", "deqLeaveHelper",
    ],
  },
};

const OVERSIZE = {
  "assert/shape-end":
    "one 787-line method (shapeEndHelper) whose body is one build over shared locals and closures; not cut by a pure move",
};

/* Comments that name a moved method's file: [file, exact text, replacement]. */
const REPOINTS = [
  [
    "packages/compiler/test/wasm-assert.test.ts",
    " * the deepResult/refEqBytes/bytesDeepEq machinery (emitter.ts's\n * emitAssertLibCall).",
    " * the deepResult/refEqBytes/bytesDeepEq machinery (assembler/assert/\n * lib-call.ts's emitAssertObjectEqCall).",
  ],
  [
    "packages/compiler/test/wasm-assert-dyn.test.ts",
    " * 6-line Object.is, reproduced here rather than imported — emitter.ts's\n * copy is private)",
    " * 6-line Object.is, reproduced here rather than imported — the\n * Assembler's copy, in assembler/assert/scalar-eq.ts, is a method)",
  ],
  [
    "packages/compiler/test/wasm-assert-dyn.test.ts",
    "  // sameValueF64 — P1's own 6-line Object.is, reproduced (emitter.ts's\n  // copy is a private method, not importable).",
    "  // sameValueF64 — P1's own 6-line Object.is, reproduced (the Assembler's\n  // copy, in assembler/assert/scalar-eq.ts, is a method, not importable).",
  ],
  [
    "packages/compiler/test/wasm-assert-dyn.test.ts",
    "  // S056, emitter.ts's deqEnterHelper/deqLeaveHelper — bound to",
    "  // S056, assembler/assert/deep-equal-memo.ts's deqEnterHelper/deqLeaveHelper — bound to",
  ],
  [
    "packages/compiler/test/wasm-assert-core.test.ts",
    " * SUM to <=80 (Node's 80-column non-TTY default, emitter.ts's\n * REF_EQ_HEADER-adjacent i32Const(80) gate)",
    " * SUM to <=80 (Node's 80-column non-TTY default, the i32Const(80) gate\n * in assembler/assert/eq-fail.ts's eqFailHelper)",
  ],
  [
    "SEMANTICS.md",
    "synthesized structural-equality helpers), all routed through\nemitter.ts's `emitAssertLibCall` — throw",
    "synthesized structural-equality helpers), all routed through\n`emitAssertLibCall` (backend/wasm/assembler/assert/) — throw",
  ],
  [
    "SEMANTICS.md",
    "after this entry's first draft, emitter.ts's `emitAssertLibCall` ports",
    "after this entry's first draft, `emitAssertLibCall` (backend/wasm/assembler/assert/) ports",
  ],
];

runSegmentedMoveUnit({
  tag: "e4",
  switches: [{ method: "emitAssertLibCall", segments: SEGMENTS }],
  parts: PARTS,
  oversize: OVERSIZE,
  repoints: REPOINTS,
});

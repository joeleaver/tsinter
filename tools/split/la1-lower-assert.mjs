#!/usr/bin/env node
/* Unit LA1 of the oversize-file split: frontend/lowering/lower-assert.ts
 * (1,305 lines of top-level functions) keeps the node:assert entry points
 * and the small members, and its larger families move into the
 * `lowering/assert/` directory, one module per responsibility.
 *
 * A PURE MOVE. Every moved top-level declaration is copied verbatim, with
 * its leading comments, from the TypeScript AST span of the original file
 * (tools/split/lib/assembler-parts.mjs's makeSpan). The only edits are
 * around the declarations, never inside them:
 *   - each module gets a header comment and the imports its declarations
 *     use (the original import specifiers, re-pathed one level down, plus
 *     the sibling modules that hold the other moved declarations);
 *   - a declaration another file now uses gets an `export ` keyword;
 *   - lower-assert.ts drops the moved declarations and the imports only
 *     they used, imports what it still calls from the new modules, and its
 *     header names them. It stays the facade: its importers (lowerer.ts)
 *     are unchanged;
 *   - eslint.config.mjs's SIZE_PENDING drops lower-assert.ts (every file
 *     now ends within 700 lines; a module over that is refused);
 *   - comments and docs that name lower-assert.ts for a moved declaration
 *     name its new module (REPOINTS). A few named lower-assert.ts for
 *     deepEqHelper, which an earlier split had already moved to
 *     lower-assert-deep.ts; those are repointed too.
 *
 * References are resolved with a one-file type checker, so a local that
 * shadows a top-level name never produces a spurious import. The new
 * modules and the facade must import each other without a run-time cycle
 * (assertAcyclic).
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/la1-lower-assert.mjs
 * It refuses if a declaration is assigned twice or not found. Every file's
 * new text is computed, and every check made, before anything is written.
 * On a tree where the split is already applied it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  applyEdits,
  assertAcyclic,
  collect,
  importLines,
  importPruneEdits,
  isValueDecl,
  lineCount,
  makeRefs,
  makeSpan,
  MAX_LINES,
  oneFileHost,
  writeOut,
} from "./lib/assembler-parts.mjs";
import { replacedOnce } from "./lib/method-move-unit.mjs";

const TAG = "la1";
const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "lower-assert.ts");
const OUT = join(LOWERING, "assert");
const SIZE_CONFIG_FILE = "eslint.config.mjs";
const FACADE = "lower-assert";

/* Module (under assert/, no extension) → its header comment and the
 * declarations it holds, in the order they are written. */
const MODULES = {
  "common": {
    header:
      "What the node:assert members share: the statement-position check for\n" +
      " * their void results and the optional trailing message argument.",
    decls: ["requireStatementPosition", "lowerMessageArg"],
  },
  "equal": {
    header:
      "assert.strictEqual / notStrictEqual / deepStrictEqual /\n" +
      " * notDeepStrictEqual (and assert/strict's loose names, aliased to them\n" +
      " * by lower-assert.ts): the per-type comparison libCalls, the bytes\n" +
      " * brand, and deep equality through lower-assert-deep.ts.",
    decls: ["lowerAssertEqual", "BYTES_BRANDS", "bytesBrandOf"],
  },
  "throws-expected": {
    header:
      "The expected argument of assert.throws / rejects / doesNotReject:\n" +
      " * its classification (message, class, regex, object shape, error\n" +
      " * value) and the arguments each form passes to the interned helper.",
    decls: [
      "ThrowsShapeKey", "ThrowsExpected", "SHAPE_KEY_IDS", "regexFlagsGetterOrder",
      "classifyThrowsExpected", "throwsArguments", "expectedArgs",
    ],
  },
  "throws": {
    header:
      "assert.throws / rejects / doesNotReject: the call lowerings and the\n" +
      " * interned try/catch helper they call (assertThrowsHelper).",
    decls: ["lowerAssertThrows", "lowerAssertRejects", "assertThrowsHelper"],
  },
  "if-error": {
    header:
      "assert.ifError: the per-type runtime entry, the %Error hierarchy\n" +
      " * test it uses, and the interned helper for union arguments.",
    decls: ["ifErrorLibFn", "inErrorHierarchy", "lowerAssertIfError", "ifErrorHelper"],
  },
};

/* The paragraph lower-assert.ts's header gains, before its close. */
const FACADE_HEADER_FROM = " * miscomparing. */";
const FACADE_HEADER_TO =
  " * miscomparing.\n" +
  " *\n" +
  " * This file is the spoke's entry: the module-function dispatch, the\n" +
  " * callable module form, and ok, fail and match. The larger members\n" +
  " * live in assert/: the equality quartet (assert/equal.ts), throws and\n" +
  " * rejects (assert/throws.ts, with their expected-argument\n" +
  " * classification in assert/throws-expected.ts), ifError\n" +
  " * (assert/if-error.ts), and the helpers they share (assert/common.ts). */";

/* [file, exact text, replacement]: each text must occur exactly once. */
const REPOINTS = [
  // jsFuncNameOf threading: lowerAssertEqual's box().
  ["tests/harness/wasm-differential.test.ts", "mirroring lower-assert.ts's own", "mirroring assert/equal.ts's own"],
  ["packages/compiler/test/wasm-assert.test.ts", "Node's own stance, lower-assert.ts's deepEqHelper", "Node's own stance, lower-assert-deep.ts's deepEqHelper"],
  ["packages/compiler/test/wasm-assert.test.ts", "`coerceInto` convention lower-assert.ts's own `box()` documents", "`coerceInto` convention assert/equal.ts's own `box()` documents"],
  ["packages/compiler/test/wasm-assert.test.ts", "the \"errValue\" classification (lower-assert.ts):", "the \"errValue\" classification (assert/throws-expected.ts):"],
  [
    "packages/compiler/test/wasm-assert.test.ts",
    "  // (lower-assert.ts) tests `expectedT.className === \"%Error\"` by\n  // EXACT string equality, not `inErrorHierarchy` (the hierarchy-aware\n  // helper the SAME file uses",
    "  // (assert/throws-expected.ts) tests `expectedT.className === \"%Error\"` by\n  // EXACT string equality, not `L.inHierarchy` (the hierarchy-aware\n  // check the SAME file uses",
  ],
  [
    "SEMANTICS.md",
    "classification (`lower-assert.ts`)\n      tests `expectedT.className === \"%Error\"` by EXACT string\n      equality rather than `inErrorHierarchy` (the hierarchy-aware\n      helper the SAME file uses",
    "classification (`assert/throws-expected.ts`)\n      tests `expectedT.className === \"%Error\"` by EXACT string\n      equality rather than `L.inHierarchy` (the hierarchy-aware\n      check the SAME file uses",
  ],
  ["SEMANTICS.md", "(recursive records and their arrays/maps — `lower-assert.ts`'s\n`deepEqHelper`", "(recursive records and their arrays/maps — `lower-assert-deep.ts`'s\n`deepEqHelper`"],
  ["SEMANTICS.md", "(computed per call site by lower-assert.ts's own\n`classifyThrowsExpected`", "(computed per call site by assert/throws-expected.ts's own\n`classifyThrowsExpected`"],
  ["packages/compiler/src/ir/validate.ts", "per call site by lower-assert.ts's own classifyThrowsExpected.", "per call site by assert/throws-expected.ts's own classifyThrowsExpected."],
  ["packages/compiler/src/ir/nodes/lib-may-throw.ts", "  // (lower-assert.ts): a failing comparison throws", "  // (assert/equal.ts): a failing comparison throws"],
  ["packages/compiler/src/ir/nodes/lib-may-throw.ts", "via ref.eq — lower-assert.ts's\n  // own dispatch)", "via ref.eq — assert/equal.ts's\n  // own dispatch)"],
  ["packages/compiler/src/backend/wasm/emitter.ts", "from deepEqHelper's cycle wrapper (lower-assert.ts)", "from deepEqHelper's cycle wrapper (lower-assert-deep.ts)"],
  ["packages/compiler/src/backend/wasm/emitter.ts", "(lower-assert.ts's own `k.kind === \"str\" ? shapeStr : shapeRe`", "(assert/throws.ts's own `k.kind === \"str\" ? shapeStr : shapeRe`"],
  ["packages/compiler/src/backend/wasm/assembler/assert/lib-call.ts", "libCalls upstream in\n   * lower-assert.ts, unbuilt", "libCalls upstream in\n   * assert/equal.ts, unbuilt"],
  ["packages/compiler/src/backend/wasm/assembler/assert/lib-call.ts", "fact from the checker types (lower-assert.ts)", "fact from the checker types (assert/equal.ts)"],
  ["packages/compiler/src/backend/wasm/assembler/assert/lib-call.ts", "notStrictEqual (lower-assert.ts: `!deep", "notStrictEqual (assert/equal.ts: `!deep"],
  ["packages/compiler/src/backend/wasm/assembler/assert/lib-call.ts", "(deepEqHelper's own wrapper, lower-assert.ts)", "(deepEqHelper's own wrapper, lower-assert-deep.ts)"],
  ["packages/compiler/src/backend/wasm/assembler/assert/regex.ts", "computed per call site by lower-assert.ts. A REAL bug", "computed per call site by assert/throws-expected.ts. A REAL bug"],
  ["packages/compiler/src/backend/wasm/assembler/assert/regex.ts", "from the result, lower-assert.ts's own ifStmt above)", "from the result, assert/throws.ts's own ifStmt above)"],
  ["packages/compiler/src/backend/wasm/assembler/assert/scalar-eq.ts", "(lower-assert.ts's own comment on why this dispatches here", "(assert/equal.ts's own comment on why this dispatches here"],
  ["packages/compiler/src/backend/wasm/assembler/assert/throws.ts", "(lower-assert.ts's shapeSlotStmts constructs it", "(assert/throws.ts's shapeSlotStmts constructs it"],
  ["packages/compiler/src/backend/wasm/assembler/assert/throws.ts", "assert.shapeStr's keyId must be a compile-time literal (lower-assert.ts's own construction)", "assert.shapeStr's keyId must be a compile-time literal (lowering/assert/throws.ts's own construction)"],
  ["packages/compiler/src/backend/wasm/assembler/assert/throws.ts", "assert.shapeRe's keyId must be a compile-time literal (lower-assert.ts's own construction)", "assert.shapeRe's keyId must be a compile-time literal (lowering/assert/throws.ts's own construction)"],
  ["packages/compiler/src/frontend/lowering/lower-emitter.ts", "(lower-assert.ts's coerceInto convention, S020)", "(assert/equal.ts's coerceInto convention, S020)"],
  [
    "packages/compiler/src/frontend/lowering/lower-assert-deep.ts",
    "Split out of lower-assert.ts, which owns the assert\n * surface and calls in here. */",
    "Split out of lower-assert.ts, which owns the assert\n * surface; assert/equal.ts calls in here. */",
  ],
];

function main() {
  const moduleFiles = Object.keys(MODULES).map((m) => join(OUT, `${m}.ts`));
  const present = moduleFiles.filter((f) => existsSync(f));
  if (!existsSync(SRC)) throw new Error(`${TAG}: ${SRC} not found; run from the repo root`);
  const text = readFileSync(SRC, "utf8");
  const unsplit = text.includes("\nfunction lowerAssertEqual(");
  if (present.length === moduleFiles.length && !unsplit) {
    console.log(`${TAG}: already applied (every assert/ module exists and lower-assert.ts no longer holds them); nothing to do`);
    return;
  }
  if (present.length > 0 || !unsplit) {
    throw new Error(`${TAG}: half converted (${present.length} of ${moduleFiles.length} modules exist); start from a fresh checkout`);
  }

  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const psf = program.getSourceFile(SRC);
  const { imports, importDecls, decls } = collect(psf, TAG, { requireAssembler: false });
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));
  const refsOf = makeRefs(program.getTypeChecker(), psf, imports, declOfNode);
  const span = makeSpan(text, psf, TAG);

  // Each declaration in exactly one file: a module, or the facade.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`${TAG}: ${n} assigned twice`);
      if (!byName.has(n)) throw new Error(`${TAG}: ${n} is not a top-level declaration of lower-assert.ts`);
      moduleOf.set(n, mod);
    }
  }
  for (const d of decls) if (!moduleOf.has(d.name)) moduleOf.set(d.name, FACADE);
  const recs = new Map(decls.map((d, i) => [d.name, { ...d, span: span(d.node, i === 0), ...refsOf(d.node, d) }]));

  // A declaration used from another file is exported; the run-time import
  // graph (a type-only use evaluates nothing) must be acyclic.
  const needsExport = new Set();
  const graph = new Map([[FACADE, new Set()], ...Object.keys(MODULES).map((m) => [m, new Set()])]);
  for (const r of recs.values()) {
    const from = moduleOf.get(r.name);
    for (const l of r.locals) {
      const to = moduleOf.get(l);
      if (to === from) continue;
      needsExport.add(l);
      if (isValueDecl(byName.get(l))) graph.get(from).add(to);
    }
  }
  assertAcyclic(graph, TAG);
  for (const n of needsExport) if (byName.get(n).exported) throw new Error(`${TAG}: ${n} is exported already; not expected`);

  // The modules.
  const rendered = [];
  for (const [mod, { header, decls: names }] of Object.entries(MODULES)) {
    const members = names.map((n) => recs.get(n));
    const lines = [`/* ${header} */`, ...importLines(members, imports, importDecls, OUT, mod, moduleOf, byName, TAG, { base: LOWERING, out: OUT })];
    const bodies = members.map((r) => r.span.lead + (needsExport.has(r.name) ? "export " : "") + r.span.body);
    const out = lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n";
    rendered.push([join(OUT, `${mod}.ts`), out]);
  }

  // The facade: the moved declarations and their now-unused imports go,
  // the new modules' imports follow the last import, the header grows.
  const moved = new Set(decls.filter((d) => moduleOf.get(d.name) !== FACADE).map((d) => d.node));
  const keptImports = new Set();
  const kept = [];
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s) || moved.has(s)) continue;
    for (const x of refsOf(s, null, moved).imports) keptImports.add(x);
    kept.push(recs.get(declOfNode.get(s).name));
  }
  const edits = importPruneEdits(text, psf, keptImports);
  for (const n of moved) {
    const s = recs.get(declOfNode.get(n).name).span;
    edits.push([s.cut, s.end, ""]);
  }
  const lastImport = [...psf.statements].filter(ts.isImportDeclaration).at(-1);
  const newImports = importLines(kept, new Map(), [], LOWERING, FACADE, moduleOf, byName, TAG, { base: LOWERING, out: OUT });
  edits.push([lastImport.end, lastImport.end, "\n" + newImports.join("\n")]);
  const headerAt = text.indexOf(FACADE_HEADER_FROM);
  if (headerAt < 0 || headerAt > psf.statements[0].getStart(psf)) throw new Error(`${TAG}: the header's close was not found`);
  edits.push([headerAt, headerAt + FACADE_HEADER_FROM.length, FACADE_HEADER_TO]);
  rendered.push([SRC, applyEdits(text, edits, TAG)]);

  for (const [file, out] of rendered) {
    const n = lineCount(out);
    if (n > MAX_LINES) throw new Error(`${TAG}: ${file} would be ${n} lines, over ${MAX_LINES}`);
  }

  // Other files: the size guard and the repointed comments.
  const staged = new Map();
  const stagedText = (file) => staged.get(file) ?? readFileSync(file, "utf8");
  const config = stagedText(SIZE_CONFIG_FILE);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(config)?.[1];
  if (!root) throw new Error(`${TAG}: ${SIZE_CONFIG_FILE}: SIZE_ROOT not found`);
  staged.set(SIZE_CONFIG_FILE, replacedOnce(config, SIZE_CONFIG_FILE, `  "${relative(root, SRC)}",\n`, "", TAG));
  for (const [file, from, to] of REPOINTS) staged.set(file, replacedOnce(stagedText(file), file, from, to, TAG));

  // Every check has passed: write.
  for (const [file, out] of rendered) writeOut(file, out, TAG);
  for (const [file, out] of staged) writeFileSync(file, out);
  for (const [file, out] of rendered) console.log(`${String(lineCount(out)).padStart(5)}  ${file}`);
}

main();

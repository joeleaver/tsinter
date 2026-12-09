import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import tseslint from "typescript-eslint";

/* ---- The source-size guard -------------------------------------------
 * No hand-written .ts file under packages/compiler/src or packages/cli/src
 * (SIZE_DIRS: exactly what `pnpm lint` lints; every source file there is
 * .ts) grows past SIZE_CEILING lines, counting blank lines and comments
 * (the aim is 700; the ceiling leaves room for a small edit to a file at
 * the aim). packages/runtime/src holds C, not TypeScript, and is not
 * linted. Test files are not under it: 56 test files are over the
 * ceiling, and neither tests/ nor packages/<pkg>/test is linted at all.
 *
 * An inline directive could switch the rule off for one file without
 * touching the lists below, so none may: at config load every guarded
 * file is scanned, and lint fails naming the file if it has an
 * `eslint-disable…` directive that names max-lines or names no rule at
 * all (which disables every rule, max-lines included), or an inline
 * `eslint` config comment that sets max-lines.
 *
 * Three lists hold the files the rule skips, each checked here, at config
 * load, so a list can only shrink: a file in one that no longer belongs
 * there fails `pnpm lint` until its entry is removed. Paths are relative
 * to packages/compiler/src (every listed file is in the compiler). */
const SIZE_CEILING = 750;
const SIZE_ROOT = "packages/compiler/src";
const SIZE_DIRS = ["packages/compiler/src", "packages/cli/src"];

/* Generated files: their size is the size of what they encode (a table,
 * a vendored source), and they are rewritten by their generator, never
 * edited. Each must still start with the generators' header, a first line
 * `/* GENERATED …` or `// GENERATED …`, so a hand-written file cannot hide
 * here. Small generated files are listed too: being generated, not being
 * small, is what exempts them. */
const SIZE_EXEMPT = [
  "backend/openssl-sources.ts",
  "backend/wasm/casing-tables.ts",
  "backend/wasm/collation-tables.ts",
  "backend/wasm/ieee754-src.ts",
  "backend/wasm/llhttp-tables.ts",
  "backend/wasm/os-names.ts",
  "backend/wasm/regex-unicode-tables.ts",
  "backend/wasm/ryu-tables.ts",
  "backend/wasm/timsort-src.ts",
  "backend/wasm/tls-roots.ts",
  "backend/wasm/undici-llhttp.ts",
  "backend/wasm/url-tables.ts",
  "frontend/stub-builtin-exports.ts",
];

/* The legacy C and LLVM backends and library mode, deleted whole at
 * milestone N4 (AGENTS.md, "The legacy C and LLVM lanes"). Splitting code
 * that is about to be deleted buys nothing. Only the files over the
 * ceiling are listed; each entry goes when its file is deleted (or, if
 * one shrinks under the ceiling first, then). backend/cc.ts is not here:
 * the wasm-native lane links through it, so it outlives N4. */
const SIZE_LEGACY_N4 = [
  "backend/emission/emit-async.ts",
  "backend/emission/emit-exprs.ts",
  "backend/emission/emit-shapes.ts",
  "backend/emission/emit-stmts.ts",
  "backend/emission/emit-walkers.ts",
  "backend/emission/emitter.ts",
  "backend/llvm/dyn.ts",
  "backend/llvm/emitter.ts",
  "backend/llvm/shapes.ts",
  "backend/llvm/walkers.ts",
  "library/int-infer.ts",
  "library/sidecar.ts",
];

/* Files over the ceiling that are still to be split (the oversize-split
 * plan of 2026-12-03). A unit that brings one under the ceiling removes
 * its entry in the same PR; the check below fails lint until it does, so
 * this list is always exactly the work left. Nothing new may join it. */
const SIZE_PENDING = [
  // The six split first:
  // after E10b and E12, the Assembler's shell (3235 lines): the fields with their docs (~1840), the constructor (472; it
  // assigns readonly fields, which only the class's own constructor may), the imports (~420) and installPart calls (181),
  // walkExprValue's routing switch (244) and the facade (~55); constructor and fields are not cut by a pure move
  // (tools/split/e12-emitter-core.mjs says why)
  "backend/wasm/emitter.ts",
  // one 787-line method (shapeEndHelper) whose body is one build over shared locals and closures; not cut by a pure move
  "backend/wasm/assembler/assert/shape-end.ts",
  "frontend/lowering/lowerer.ts",
  // one 1721-line function (collectClassShapeInner); split in unit X2, not a pure move
  "frontend/lowering/classes/shape-inner.ts",
  // one 1089-line function (lowerNew); split in unit X1, not a pure move
  "frontend/lowering/classes/new.ts",
  // The later waves:
  "backend/cc.ts",
  "backend/wasm/abi.ts",
  "backend/wasm/bigint.ts",
  "backend/wasm/casing.ts",
  "backend/wasm/childasync.ts",
  "backend/wasm/childproc.ts",
  "backend/wasm/code.ts",
  "backend/wasm/collation.ts",
  "backend/wasm/csubset.ts",
  "backend/wasm/date.ts",
  "backend/wasm/dc.ts",
  "backend/wasm/dgram.ts",
  // one 712-line method (keyGetRaw: the keyed read) whose body is one build over shared locals; not cut by a pure move
  "backend/wasm/dynb/key-get.ts",
  // one 1452-line method (invokeRaw: the per-name prototype-method ladder) whose body is one build over shared locals
  // and closures (argAt, bailIfPending, loadArr, forLoop, ...); not cut by a pure move
  "backend/wasm/dynb/invoke-raw.ts",
  "backend/wasm/events.ts",
  "backend/wasm/fetch.ts",
  "backend/wasm/fs-ladders.ts",
  "backend/wasm/fs.ts",
  "backend/wasm/hostev.ts",
  "backend/wasm/http-llhttp.ts",
  // one 1096-line method (dynV: the dyn walker) whose body is one build over shared locals and closures; not cut by a
  // pure move
  "backend/wasm/inspb/dyn-walk.ts",
  // one 879-line method (cfValue: assert's failure-message printer) whose body is one build over shared locals and
  // closures; not cut by a pure move
  "backend/wasm/inspb/cf-value.ts",
  "backend/wasm/numfmt.ts",
  // one 841-line method (w32NormalizeRaw: win32 normalize's core) whose body is one build over shared locals; not cut
  // by a pure move
  "backend/wasm/pathb/win32-normalize-raw.ts",
  // one 722-line method (win32Resolve) whose body is one build over shared locals; not cut by a pure move
  "backend/wasm/pathb/win32-resolve.ts",
  "backend/wasm/pow.ts",
  "backend/wasm/process.ts",
  "backend/wasm/promises.ts",
  "backend/wasm/regex-compiler.ts",
  // one 1,526-line method (execAt: the lre_exec port proper, one dispatch loop over every opcode on shared
  // locals); not cut by a pure move
  "backend/wasm/reinterp/exec-at.ts",
  "backend/wasm/regex-state.ts",
  "backend/wasm/ropes.ts",
  "backend/wasm/statemachine.ts",
  "backend/wasm/strings.ts",
  "backend/wasm/timers.ts",
  "backend/wasm/tls-x509.ts",
  "backend/wasm/tls.ts",
  "backend/wasm/uri.ts",
  "backend/wasm/url-idna.ts",
  "backend/wasm/url-whatwg.ts",
  "backend/wasm/zlib.ts",
  "diagnostics/diagnostic.ts",
  "frontend/cjs-lexer.ts",
  "frontend/lowering/island-views.ts",
  // one 818-line function (lowerBuiltinModuleCall); cut in a later refactor unit, not a pure move
  "frontend/lowering/builtins/module-call.ts",
  // one 1708-line function (lowerCallInner); cut in a later refactor unit, not a pure move
  "frontend/lowering/calls/call-inner.ts",
  // one 732-line function (lowerObjectStaticCall); cut in a later refactor unit, not a pure move
  "frontend/lowering/calls/object-static.ts",
  "frontend/lowering/lower-child-options.ts",
  "frontend/lowering/lower-emitter.ts",
  // one 2480-line function (lowerExprInner); cut in a later refactor unit, not a pure move
  "frontend/lowering/exprs/expr-inner.ts",
  // one 1234-line function (lowerObjectLiteralCore); cut in a later refactor unit, not a pure move
  "frontend/lowering/exprs/object-literal.ts",
  // one 942-line function (lowerBinary); cut in a later refactor unit, not a pure move
  "frontend/lowering/exprs/binary.ts",
  "frontend/lowering/lower-inspect.ts",
  "frontend/lowering/lower-island.ts",
  // one 840-line function (collectGlobals); cut in a later refactor unit, not a pure move
  "frontend/lowering/modules/globals.ts",
  "frontend/lowering/lower-namespaces.ts",
  "frontend/lowering/lower-objmodel.ts",
  "frontend/lowering/lower-regex.ts",
  "frontend/lowering/lower-stdlib-members.ts",
  "frontend/lowering/lower-stream.ts",
  "frontend/lowering/record-order.ts",
  "frontend/lowering/surfaces.ts",
  "frontend/ts7/checker.ts",
  // one 2100-line function (mapTypeInner) and the five functions that assign its module-level counters with it (an ES module binding is assigned only in its own module); cut in a later refactor unit, not a pure move
  "frontend/types/map-type.ts",
];

/* Lines as the max-lines rule counts them: ESLint's line split, without
 * the empty "line" after a final newline. */
function lineCount(text) {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  return lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
}

/* Validates the three lists against the files on disk and returns the
 * repo-relative paths the size rule skips. Throws (failing every lint
 * run) on the first list entry that no longer belongs. */
function sizeGuardSkips() {
  const problems = [];
  const lists = { SIZE_EXEMPT, SIZE_LEGACY_N4, SIZE_PENDING };
  const seen = new Map();
  for (const [name, list] of Object.entries(lists)) {
    for (const rel of list) {
      if (seen.has(rel)) problems.push(`${rel} is listed in both ${seen.get(rel)} and ${name}`);
      seen.set(rel, name);
      const path = join(import.meta.dirname, SIZE_ROOT, rel);
      if (!existsSync(path)) {
        problems.push(`${name} lists ${rel}, which no longer exists: remove the entry`);
        continue;
      }
      const text = readFileSync(path, "utf8");
      if (name === "SIZE_EXEMPT") {
        if (!/^(\/\*|\/\/)\s*GENERATED\b/u.test(text)) {
          problems.push(`SIZE_EXEMPT lists ${rel}, but its first line is not a GENERATED header: only generated files are exempt`);
        }
      } else if (lineCount(text) <= SIZE_CEILING) {
        problems.push(`${name} lists ${rel}, which is ${lineCount(text)} lines, within the ${SIZE_CEILING}-line ceiling: remove the entry`);
      }
    }
  }
  if (problems.length > 0) throw new Error(`eslint.config.mjs, source-size guard:\n  ${problems.join("\n  ")}`);
  return [...seen.keys()].map((rel) => `${SIZE_ROOT}/${rel}`);
}

/* The repo-relative path of every file the size rule covers. */
function sizeGuardedFiles() {
  return SIZE_DIRS.flatMap((dir) =>
    readdirSync(join(import.meta.dirname, dir), { recursive: true })
      .filter((rel) => rel.endsWith(".ts"))
      .map((rel) => `${dir}/${rel}`),
  );
}

/* Throws, naming each file, if a guarded file carries an inline directive
 * that would switch max-lines off (see the guard's header). A plain text
 * scan: a string that merely looks like such a directive fails too, which
 * is loud and easy to reword, never a silent hole. */
function assertNoSizeGuardDirectives() {
  const directive = /eslint-disable(?:-next-line|-line)?\b([^\n]*)/gu;
  const inlineConfig = /\/\*\s*eslint\s[^*]*\bmax-lines\b(?!-)/u;
  const problems = [];
  for (const file of sizeGuardedFiles()) {
    const text = readFileSync(join(import.meta.dirname, file), "utf8");
    for (const m of text.matchAll(directive)) {
      // The rule list ends at the description (`-- why`) or the comment's end.
      const rules = m[1].split(/--|\*\//u, 1)[0].trim();
      if (rules === "") {
        problems.push(`${file}: an eslint-disable directive that names no rule disables max-lines too; name the rules it is for`);
      } else if (/(^|[\s,])max-lines(?=$|[\s,])/u.test(rules)) {
        problems.push(`${file}: an eslint-disable directive names max-lines; split the file instead`);
      }
    }
    if (inlineConfig.test(text)) {
      problems.push(`${file}: an inline /* eslint */ comment configures max-lines; the size rule is set only in eslint.config.mjs`);
    }
  }
  if (problems.length > 0) throw new Error(`eslint.config.mjs, source-size guard:\n  ${problems.join("\n  ")}`);
}
assertNoSizeGuardDirectives();

/* The 5.9.3 parser islands: the ONLY files that may import typescript5
 * (the alias pinning the old compiler). Everything else lives in the
 * 7.0.2 world — the two worlds' enums are renumbered and their nodes are
 * not interchangeable, so a stray cross-import is a correctness bug, not
 * a style problem. */
const TS5_ISLANDS = [
  "packages/compiler/src/frontend/npm/module-specifiers.ts",
  "packages/compiler/src/frontend/cjs-lexer.ts",
  "packages/compiler/src/frontend/lowering/lower-comptime.ts",
  "packages/compiler/src/frontend/ts7/world-check.ts",
  // The provenance prescan parses files BEFORE any program world exists
  // (the bare-import walk that decides what to fetch) — a parser island
  // exactly like npm/module-specifiers.ts's specifier scan.
  "packages/compiler/src/frontend/provenance.ts",
  // The bundler-emitted-CJS export rewrite runs inside the fs shadow,
  // BEFORE the 7.0.2 program reads the file — a text→text parser island
  // beside cjs-lexer.ts (only strings cross its boundary).
  "packages/compiler/src/frontend/npm-static-rewrite.ts",
  "packages/compiler/src/frontend/npm-static-rewrite/cjs-shapes.ts",
  "packages/compiler/src/frontend/npm-static-rewrite/to-esm-interop.ts",
  // Dev-runner resolution (SEMANTICS.md S130): tsconfig JSONC read with
  // the same 5.9.3 reader the oracle's loader uses (strings only), and the
  // source-graph scan that runs BEFORE the 7.0.2 program exists (the
  // checker's exact "paths" come out of it).
  "packages/compiler/src/frontend/dev-resolve.ts",
  "packages/compiler/src/frontend/dev-graph.ts",
];

const ts5Fence = {
  group: ["typescript5", "typescript5/*"],
  // The message names every island from the list itself, so it can't go stale.
  message: `typescript5 (the 5.9.3 island alias) is only for the parser islands (${TS5_ISLANDS.map((f) => f.replace("packages/compiler/src/frontend/", "")).join(", ")}) — everything else is the 7.0.2 world; the worlds never mix`,
};
/* The source world (frontend/world/, docs/design/location-independent-bytes.md
 * §4.1) is the frontend's only way to the file system: a read anywhere else
 * would bypass the compile's world and its names. */
const fsFence = {
  group: ["fs", "fs/*", "node:fs", "node:fs/*"],
  message: "frontend code reads files through its compile's source world (frontend/world/source-world.ts: currentWorld()), never node:fs directly",
};
const frontendFence = {
  group: ["**/frontend/*", "**/frontend/**"],
  message: "backend must not import frontend — the IR is the only interface",
};
const backendFence = {
  group: ["**/backend/*", "**/backend/**"],
  message: "frontend must not import backend — the IR is the only interface",
};

/* NOTE: no-restricted-imports does not MERGE across matching config
 * blocks — the last matching block replaces the whole rule config. Every
 * block below therefore carries its complete pattern set. */
export default tseslint.config(
  ...tseslint.configs.recommended,
  {
    // The IR is the only interface between frontend and backend.
    files: ["packages/compiler/src/backend/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [frontendFence, ts5Fence] }],
    },
  },
  {
    files: ["packages/compiler/src/frontend/**"],
    ignores: TS5_ISLANDS,
    rules: {
      "no-restricted-imports": ["error", { patterns: [backendFence, ts5Fence, fsFence] }],
    },
  },
  {
    files: TS5_ISLANDS,
    rules: {
      "no-restricted-imports": ["error", { patterns: [backendFence, fsFence] }],
    },
  },
  {
    files: ["packages/compiler/src/frontend/world/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [backendFence, ts5Fence] }],
    },
  },
  {
    // Everything in the compiler outside frontend/backend (ir, diagnostics,
    // index) is 7.0.2-world too.
    files: ["packages/compiler/src/**"],
    ignores: ["packages/compiler/src/frontend/**", "packages/compiler/src/backend/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [ts5Fence] }],
    },
  },
  {
    // The source-size guard (top of this file).
    files: SIZE_DIRS.map((dir) => `${dir}/**/*.ts`),
    ignores: sizeGuardSkips(),
    rules: {
      "max-lines": ["error", { max: SIZE_CEILING, skipBlankLines: false, skipComments: false }],
    },
  },
);

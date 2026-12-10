#!/usr/bin/env node
/* Unit CK1: frontend/ts7/checker.ts (778 lines: class CheckerFacade, the
 * 5.9.3-shaped checker over 7.0.2's sync client, and the module-level
 * helpers it uses) moves its helpers into two modules of their own beside
 * it, verbatim (lib/decls-to-modules.mjs), and keeps the class:
 *
 *   - ts7/checker-batch.ts: the array-overload chunking, the bisecting
 *     panic fence and the prefetch sweep's node walk (with its depth
 *     floor), which the batch prefetch uses;
 *   - ts7/dead-duplicates.ts: the GH #111 dead duplicate function
 *     declarations, which the declaration surface and getCallSignatures
 *     use.
 *
 * Why not parts (the partial-class pattern of the wasm builders): a part
 * is installed by backend/wasm/assembler/install-part.ts, and the frontend
 * must not import the backend (eslint.config.mjs's backendFence). The
 * class itself is 644 lines, within the limit, so the helpers moving out
 * bring checker.ts within it.
 *
 * checker.ts's header names where the helpers now live (COMMENT_EDITS);
 * checker.ts leaves eslint.config.mjs's SIZE_PENDING (REPOINTS). No other
 * file names checker.ts for a helper, and none imports one (they were not
 * exported).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/ck1-ts7-checker.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { replacedOnce } from "./lib/method-move-unit.mjs";

const TAG = "ck1";
const TS7 = "packages/compiler/src/frontend/ts7";
const HOST = { src: join(TS7, "checker.ts"), out: TS7, className: "CheckerFacade" };

const MODULES = {
  "checker-batch": {
    header:
      "CheckerFacade's batch querying (checker.ts): the array-overload\n" +
      " * chunking, the bisecting panic fence a batch runs behind, and the\n" +
      " * prefetch sweep's walk of a whole file, with its depth floor.",
    names: ["BATCH_CHUNK", "withPanicFence", "chunked", "PREFETCH_MAX_DEPTH", "collectNodes"],
  },
  "dead-duplicates": {
    header:
      "GH #111, for CheckerFacade's declaration surface and call signatures\n" +
      " * (checker.ts): a function declared more than once in one scope, whose\n" +
      " * earlier bodied declarations are dead.",
    names: ["isBodiedFunctionDeclaration", "declScopeOf", "deadDuplicates"],
  },
};

/* [file, exact text, replacement]: checker.ts's header, which describes
 * the facade's mechanisms, names where the helpers now live. Each text
 * occurs exactly once before the move (checked before anything is
 * written) and after it, where it is replaced. */
const COMMENT_EDITS = [
  [HOST.src,
    " *    object types. Both verified against the raw checker AND against 5.9.3\n" +
    " *    by the adapter's suites. */\n",
    " *    object types. Both verified against the raw checker AND against 5.9.3\n" +
    " *    by the adapter's suites.\n" +
    " *\n" +
    " * Helpers: checker-batch.ts (batching), dead-duplicates.ts (GH #111). */\n"],
];

/* [file, exact text, replacement]; a replacement of "" removes the text. */
const REPOINTS = [
  // checker.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "frontend/ts7/checker.ts",\n', ""],
];

const EDITS = [...COMMENT_EDITS, ...REPOINTS];

// Before anything is written, on a tree the move has not run on: every
// edit's text is there exactly once.
const before = readFileSync(HOST.src, "utf8");
const pending = MODULES["checker-batch"].names.some((n) => new RegExp(`^(const|function) ${n}\\b`, "m").test(before));
if (pending) for (const [file, from] of EDITS) replacedOnce(readFileSync(file, "utf8"), file, from, "", TAG);

declsToModules({ tag: TAG, host: HOST, modules: MODULES });

// Each edit: its text is replaced once, or (a re-run) is gone and its
// replacement is there once (a removal: the text is gone).
for (const [file, from, to] of EDITS) {
  const text = readFileSync(file, "utf8");
  if (text.includes(from)) writeFileSync(file, replacedOnce(text, file, from, to, TAG));
  else if (to !== "") replacedOnce(text, file, to, to, TAG);
}

// The result: checker.ts keeps the class and none of the helpers, and
// each module holds its names, exported.
const after = readFileSync(HOST.src, "utf8");
if (!after.includes("\nexport class CheckerFacade {\n")) throw new Error(`${TAG}: checker.ts lost its class`);
for (const [module, { names }] of Object.entries(MODULES)) {
  const text = readFileSync(join(TS7, `${module}.ts`), "utf8");
  for (const n of names) {
    if (new RegExp(`^(export )?(const|function) ${n}\\b`, "m").test(after)) throw new Error(`${TAG}: checker.ts still declares ${n}`);
    if (!new RegExp(`^export (const|function) ${n}\\b`, "m").test(text)) throw new Error(`${TAG}: ${module}.ts does not export ${n}`);
  }
}

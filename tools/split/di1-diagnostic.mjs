#!/usr/bin/env node
/* Unit DI1 of the oversize-file split: diagnostics/diagnostic.ts (1,159
 * lines: the diagnostic type, the UNSUPPORTED and FENCE_CODES tables and
 * the factory functions of every code band) becomes the
 * `diagnostics/registry/` directory, one module per responsibility, and is
 * deleted (no facade: every importer, the package entry index.ts among
 * them, is repointed at the module that now holds each name). index.ts's
 * `export type { ScrDiagnostic }` keeps the package's public surface; no
 * package.json export or doc names the file's path.
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (di1-diagnostic-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so diagnostic.ts
 *     leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (di1-diagnostic-repoints.mjs): comments that named
 *     diagnostic.ts name the module now holding what they mean.
 * The source's file comment (the code-band map of the whole registry)
 * would go with its import line, so it becomes the header of
 * registry/diagnostic.ts (the module of the diagnostic type), verbatim but
 * for HEADER_EDITS: its "below"s name the sibling module meant. Likewise
 * FENCE_DOC_EDIT: FENCE_CODES's doc comment, which moves to
 * registry/unsupported.ts, said its codes' factories were "below"; they
 * are in the sibling registry modules.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/di1-diagnostic.mjs
 * On a tree where the split is already applied (diagnostic.ts gone,
 * registry/ present) it does nothing. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { replacedOnce } from "./lib/method-move-unit.mjs";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./di1-diagnostic-modules.mjs";
import { REPOINTS } from "./di1-diagnostic-repoints.mjs";

const DIAGNOSTICS = "packages/compiler/src/diagnostics";
const SRC = join(DIAGNOSTICS, "diagnostic.ts");

/* [exact text, replacement] in the source's file comment; each text must
 * occur exactly once. */
const HEADER_EDITS = [
  ["/* Diagnostic codes live in ONE registry. Message strings are never inlined\n",
    "/* Diagnostic codes live in ONE registry, this directory (this module\n" +
    " * holds the diagnostic type). Message strings are never inlined\n"],
  ["LIB_RUNTIME_TRAP_CODES below)", "LIB_RUNTIME_TRAP_CODES in library.ts)"],
  ["(wasmLib* below)", "(wasmLib* in wasm-library.ts)"],
];

/* [file it moves to, exact text, replacement] in FENCE_CODES's doc
 * comment. The text must occur exactly once in the source (checked before
 * the split writes anything) and in the module it moves to (edited after). */
const FENCE_DOC_EDIT = [
  join(DIAGNOSTICS, "registry", "unsupported.ts"),
  "codes MINTED BY FACTORY FUNCTIONS below (never keys\n" +
    " * of UNSUPPORTED): the other half of the enumerable code registry, indexed\n",
  "codes MINTED BY FACTORY FUNCTIONS in the\n" +
    " * sibling registry modules (never keys of UNSUPPORTED): the other half of\n" +
    " * the enumerable code registry, indexed\n",
];

/* The source's file comment, edited, without its `/* ` and ` *\/` (the
 * module header is written inside them). */
function fileComment() {
  const text = readFileSync(SRC, "utf8");
  const end = text.indexOf("*/");
  if (!text.startsWith("/* ") || end < 0) throw new Error("di1: diagnostic.ts does not open with a file comment");
  let comment = text.slice(0, end + 2);
  if (!text.slice(end + 2).startsWith('\nimport type { SrcLoc } from "../ir/nodes.js";\n')) {
    throw new Error("di1: diagnostic.ts's file comment is not followed by its one import");
  }
  for (const [from, to] of HEADER_EDITS) comment = replacedOnce(comment, SRC, from, to, "di1");
  if (!comment.endsWith("\n */")) throw new Error("di1: diagnostic.ts's file comment does not end on its own line");
  return comment.slice("/* ".length, -" */".length);
}

const applying = existsSync(SRC);
if (applying) replacedOnce(readFileSync(SRC, "utf8"), SRC, FENCE_DOC_EDIT[1], FENCE_DOC_EDIT[2], "di1");

const modules = applying
  ? { ...MODULES, diagnostic: { ...MODULES.diagnostic, header: fileComment() } }
  : MODULES;

runModuleSplit({
  tag: "di1",
  base: DIAGNOSTICS,
  src: SRC,
  out: join(DIAGNOSTICS, "registry"),
  modules,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* UNSUPPORTED, FENCE_CODES, LIB_INBOUND_BYTES_TRAP_CODE,
   * LIB_RUNTIME_TRAP_CODES and WASMLIB_HINT are literals: they read no
   * import while their module evaluates. */
  safeSources: [],
});

if (applying) {
  const [file, from, to] = FENCE_DOC_EDIT;
  writeFileSync(file, replacedOnce(readFileSync(file, "utf8"), file, from, to, "di1"));
}

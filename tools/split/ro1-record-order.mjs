#!/usr/bin/env node
/* Unit RO1 of the oversize-file split: frontend/lowering/record-order.ts
 * (1,054 lines of top-level functions and IR shorthands: GH #132's
 * own-key order bookkeeping) becomes the `record-order/` directory, one
 * module per responsibility, and is deleted (no facade: every importer is
 * repointed at the module that now holds each name).
 *
 * A pure move, run by lib/module-split-unit.mjs (its header says what it
 * edits and what it refuses). This unit's tables:
 *   - MODULES (ro1-record-order-modules.mjs): each module's header and
 *     declarations; every module is within the ceiling, so
 *     record-order.ts leaves SIZE_PENDING with nothing in its place;
 *   - REPOINTS (ro1-record-order-repoints.mjs): comments that named
 *     record-order.ts name the module now holding the code they mean.
 * The source's file comment (the GH #132 design overview) would go with
 * its import lines, so it becomes the header of record-order/shape.ts
 * (the module of the ordered-shape rule), verbatim but for HEADER_EDITS:
 * its "the code here" names the directory and the module holding the one
 * write helper, and a closing paragraph says what this module holds.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/ro1-record-order.mjs
 * On a tree where the split is already applied (record-order.ts gone,
 * record-order/ present) it does nothing. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replacedOnce } from "./lib/method-move-unit.mjs";
import { runModuleSplit } from "./lib/module-split-unit.mjs";
import { MODULES, OVERSIZE_REASONS } from "./ro1-record-order-modules.mjs";
import { REPOINTS } from "./ro1-record-order-repoints.mjs";

const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "record-order.ts");

/* [exact text, replacement] in the source's file comment; each text must
 * occur exactly once. */
const HEADER_EDITS = [
  ["All the code here is per SHAPE, never\n * per field: one write helper takes the field number.\n",
    "All the code in this directory is per\n" +
    " * SHAPE, never per field: one write helper (writes.ts) takes the field\n" +
    " * number.\n"],
  [" * rule. */",
    " * rule.\n" +
    " *\n" +
    " * This module holds the ordered-shape rule (orderedShape), the\n" +
    " * order-field numbering, the fast path's presence test and the interning\n" +
    " * of the per-shape `%ord.<n>` helpers (lift). */"],
];

/* The source's file comment, edited, without its `/* ` and ` *\/` (the
 * module header is written inside them). */
function fileComment() {
  const text = readFileSync(SRC, "utf8");
  const end = text.indexOf("*/");
  if (!text.startsWith("/* ") || end < 0) throw new Error("ro1: record-order.ts does not open with a file comment");
  let comment = text.slice(0, end + 2);
  if (!text.slice(end + 2).startsWith('\nimport * as ts from "../ts7/adapter.js";\n')) {
    throw new Error("ro1: record-order.ts's file comment is not followed by its first import");
  }
  for (const [from, to] of HEADER_EDITS) comment = replacedOnce(comment, SRC, from, to, "ro1");
  if (!comment.endsWith(" (lift). */")) throw new Error("ro1: record-order.ts's edited file comment does not end with its closing paragraph");
  return comment.slice("/* ".length, -" */".length);
}

const modules = existsSync(SRC)
  ? { ...MODULES, shape: { ...MODULES.shape, header: fileComment() } }
  : MODULES;

runModuleSplit({
  tag: "ro1",
  base: LOWERING,
  src: SRC,
  out: join(LOWERING, "record-order"),
  modules,
  oversizeReasons: OVERSIZE_REASONS,
  repoints: REPOINTS,
  /* Import specifiers (as record-order.ts writes them) a top-level
   * statement may read while its module evaluates: NUMS and STRS read
   * arrayOf, F64 and STRING from the IR nodes module, which imports no
   * lowering module, so it has always finished evaluating first. Every
   * other initializer reads nothing at load: the IR shorthands are arrow
   * functions, MARKER is a literal, snapshotsByPass reads only the WeakMap
   * global (Lowerer is a type-only import), and declaredFields reads
   * orderFields, which stays in its module (shape). */
  safeSources: ["../../ir/nodes.js"],
});

#!/usr/bin/env node
/* NF1: backend/wasm/numfmt.ts is not cut by a pure move.
 *
 * The file is one exported function, buildF64ToStr (~1200 lines), plus two
 * ~10-line byte-encoding helpers (tableBytes, litUnits) that only it calls.
 * Its body is one build over shared locals: the tables' globals, the scratch
 * globals and the declared function indices (ensureTables, mulShift64,
 * pow5Factor, d2d, f64ToStr) that the later bare `{ ... }` blocks read.
 * Cutting it means turning those blocks into functions over a shared context,
 * which changes the body: a refactor unit, not a pure move. Moving only the two
 * helpers would leave ~1240 lines, so this unit moves nothing and records why
 * on numfmt.ts's SIZE_PENDING entry, like the other single-function entries.
 *
 * The codemod checks that claim against the source (it throws if the file no
 * longer has that shape, so a later change gets a fresh look), then adds the
 * comment. Idempotent; throws on a missing anchor.
 *
 * Run: node tools/split/nf1-numfmt.mjs */
import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_LINES, WASM, replaceOnce } from "./lib/assembler-parts.mjs";

const TAG = "nf1";
const SRC = join(WASM, "numfmt.ts");
const CONFIG = "eslint.config.mjs";
const ENTRY = `  "backend/wasm/numfmt.ts",\n`;

const text = readFileSync(SRC, "utf8");
const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line;
const total = lineOf(text.length) + (text.endsWith("\n") ? 0 : 1);
if (total <= MAX_LINES) throw new Error(`${TAG}: ${SRC} is ${total} lines, already under ${MAX_LINES}`);

const fns = sf.statements.filter(ts.isFunctionDeclaration);
const names = fns.map((f) => f.name?.text).join(",");
if (names !== "tableBytes,litUnits,buildF64ToStr") throw new Error(`${TAG}: ${SRC}: unexpected functions ${names}`);
const others = sf.statements.filter((s) => !ts.isFunctionDeclaration(s) && !ts.isImportDeclaration(s));
if (others.length) throw new Error(`${TAG}: ${SRC}: unexpected top-level statements (${others.length})`);
const build = fns[2];
const span = lineOf(build.getEnd()) - lineOf(build.getStart(sf)) + 1;
const rest = total - span;
if (span <= MAX_LINES) throw new Error(`${TAG}: buildF64ToStr is ${span} lines; a pure move can now cut ${SRC}`);
console.log(`${TAG}: buildF64ToStr ${span} lines; rest of ${SRC} ${rest} lines; nothing moves`);

const comment =
  `  // one ${span}-line function (buildF64ToStr: the Ryu port and Number::toString placement) whose body is one build\n` +
  `  // over shared locals (the table and scratch globals, the declared function indices); not cut by a pure move\n`;
const config = readFileSync(CONFIG, "utf8");
if (config.includes(comment + ENTRY)) {
  console.log(`${TAG}: ${CONFIG} already annotated`);
} else {
  if (config.includes("(buildF64ToStr:")) throw new Error(`${TAG}: ${CONFIG} has a stale buildF64ToStr comment`);
  replaceOnce(CONFIG, ENTRY, comment + ENTRY, TAG);
}
if (!readFileSync(CONFIG, "utf8").includes(comment + ENTRY)) throw new Error(`${TAG}: ${CONFIG}: comment not in place`);
console.log(`${TAG}: done`);

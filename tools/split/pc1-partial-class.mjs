#!/usr/bin/env node
/* Unit PC1: installPart, the partial-class machinery
 * (backend/wasm/assembler/install-part.ts), moves to
 * packages/compiler/src/partial-class/install-part.ts, outside both the
 * frontend and the backend, so a frontend class can be split into parts
 * too (unit F5: the Lowerer). eslint fences the frontend and the backend
 * from each other ("the IR is the only interface"); this directory is
 * fenced from neither, and holds nothing but the shared machinery.
 *
 * A PURE MOVE. The edits:
 *   1. The file moves unchanged, except for a first paragraph in its
 *      header saying what the directory is.
 *   2. Every import or re-export of it, in every .ts file under packages/
 *      and tests/, gets the new module specifier: only the string between
 *      the quotes changes.
 *   3. Comments that name it by path ("assembler/install-part.ts", with or
 *      without "backend/wasm/" in front) name the new path
 *      ("partial-class/install-part.ts"); each such occurrence must lie
 *      inside a comment.
 *   4. The declared edits (OTHER): tools/split/lib/assembler-parts.mjs's
 *      INSTALL_FILE and AGENTS.md's mention of the file name the new path,
 *      and wasm-dyn-array-access.test.ts's backend scan drops its filter
 *      for installPart's own file, which is no longer in the backend; the
 *      PR tier (ci-pr.yml, and AGENTS.md's table) runs the part-registry
 *      tests when a PR touches partial-class/ as well as the backend.
 * Each rewritten file is checked line by line: every line that differs is
 * the same line with one of the replacements above, and nothing else.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/pc1-partial-class.mjs
 * On a tree where it has already run it does nothing. */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const TAG = "pc1";
const OLD = "packages/compiler/src/backend/wasm/assembler/install-part.ts";
const NEW = "packages/compiler/src/partial-class/install-part.ts";
const ROOTS = ["packages", "tests"];
const HEADER_FROM = "/* Partial classes: a class too large for one file keeps its fields, its\n";
const HEADER_TO =
  "/* partial-class/: the machinery shared by every class split into parts,\n" +
  " * frontend and backend alike. It sits outside both directories, which\n" +
  " * eslint fences from each other (the IR is their only interface).\n" +
  " *\n" +
  " * Partial classes: a class too large for one file keeps its fields, its\n";
// Comment repoints, longest first (a backend-relative path, then the
// short form most comments use).
const COMMENT_FIXES = [
  ["backend/wasm/assembler/install-part.ts", "partial-class/install-part.ts"],
  ["assembler/install-part.ts", "partial-class/install-part.ts"],
];
const OTHER = [
  ["tools/split/lib/assembler-parts.mjs", 'export const INSTALL_FILE = join(OUT, "install-part.ts");', 'export const INSTALL_FILE = "packages/compiler/src/partial-class/install-part.ts";'],
  // The PR tier runs the part-registry tests when a PR touches the
  // backend; installPart itself now lives outside it, so a change to it
  // must trigger them too.
  [
    ".github/workflows/ci-pr.yml",
    "  # Plus the part registries: a PR that touches the wasm backend's source\n  # also runs every wasm-install-part*.test.ts. Those check that each builder's\n",
    "  # Plus the part registries: a PR that touches the wasm backend's source or\n  # installPart's (packages/compiler/src/partial-class/) also runs every\n  # wasm-install-part*.test.ts. Those check that each builder's\n",
  ],
  [
    ".github/workflows/ci-pr.yml",
    'echo "No part-registry tests: the PR does not touch packages/compiler/src/backend/wasm/."',
    'echo "No part-registry tests: the PR touches neither packages/compiler/src/backend/wasm/ nor partial-class/."',
  ],
  [".github/workflows/ci-pr.yml", "| grep '^packages/compiler/src/backend/wasm/' > /dev/null; then", "| grep -E '^packages/compiler/src/(backend/wasm|partial-class)/' > /dev/null; then"],
  [".github/workflows/ci-pr.yml", 'echo "Part-registry tests (the PR touches packages/compiler/src/backend/wasm/):"', 'echo "Part-registry tests (the PR touches packages/compiler/src/backend/wasm/ or partial-class/):"'],
  ["AGENTS.md", "when the PR touches `packages/compiler/src/backend/wasm/` |", "when the PR touches `packages/compiler/src/backend/wasm/` or `packages/compiler/src/partial-class/` |"],
  // The backend scan's exclusion of installPart's own file (its header
  // shows installPart calls): the file is no longer in the backend.
  ["packages/compiler/test/wasm-dyn-array-access.test.ts", '      .filter((f) => f !== "assembler/install-part.ts")\n', ""],
  ["AGENTS.md", "an object of methods that `installPart` (`assembler/install-part.ts`, whose", "an object of methods that `installPart` (`packages/compiler/src/partial-class/install-part.ts`, whose"],
];

function* tsFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* tsFiles(p);
    else if (/\.(m|c)?tsx?$/.test(e.name)) yield p;
  }
}

const specFor = (fromFile, target) => {
  let r = relative(dirname(fromFile), target).replace(/\.ts$/, ".js");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
};

if (existsSync(NEW) && !existsSync(OLD)) {
  console.log(`${TAG}: already applied; checking that nothing names the old path`);
} else if (existsSync(NEW) || !existsSync(OLD)) {
  throw new Error(`${TAG}: half applied (${NEW} and ${OLD} both or neither exist); start from a fresh checkout`);
}

// Every rewrite is computed and checked before anything is written.
const staged = new Map(); // file → new text
const oldText = existsSync(OLD) ? readFileSync(OLD, "utf8") : null;
const target = resolve(existsSync(OLD) ? OLD : NEW);
const oldTarget = resolve(OLD);
// The declared edits (OTHER) first: the scan below then sees their result,
// and the line check compares against it.
const declared = new Map(); // file → its text after the declared edits
for (const [file, from, to] of OTHER) {
  const text = declared.get(file) ?? readFileSync(file, "utf8");
  if (to !== "" && text.includes(to)) continue;
  const i = text.indexOf(from);
  if (i < 0 && to === "") continue;
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`${TAG}: ${file}: expected exactly one ${JSON.stringify(from)}`);
  declared.set(file, text.slice(0, i) + to + text.slice(i + from.length));
}
for (const [file, text] of declared) staged.set(file, text);
for (const root of ROOTS) {
  for (const file of tsFiles(root)) {
    if (resolve(file) === oldTarget) continue;
    const text = declared.get(file) ?? readFileSync(file, "utf8");
    if (!text.includes("install-part")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const edits = []; // [start, end, replacement]
    for (const s of sf.statements) {
      if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || !s.moduleSpecifier) continue;
      const m = s.moduleSpecifier;
      if (!m.text.startsWith(".")) continue;
      if (resolve(dirname(file), m.text.replace(/\.js$/, ".ts")) !== oldTarget) continue;
      const start = m.getStart(sf) + 1;
      const end = m.end - 1;
      edits.push([start, end, specFor(file, NEW)]);
    }
    // Comment occurrences: every one must sit in a comment. Every comment: the leading and trailing comment ranges around every
    // token of the parsed file (the end-of-file token included).
    const comments = [];
    const visit = (n) => {
      for (const r of ts.getLeadingCommentRanges(text, n.getFullStart()) ?? []) comments.push([r.pos, r.end]);
      for (const r of ts.getTrailingCommentRanges(text, n.end) ?? []) comments.push([r.pos, r.end]);
      n.getChildren(sf).forEach(visit);
    };
    visit(sf);
    const taken = [];
    for (const [from, to] of COMMENT_FIXES) {
      for (let i = text.indexOf(from); i >= 0; i = text.indexOf(from, i + 1)) {
        if (taken.some(([a, b]) => i >= a && i < b)) continue;
        if (!comments.some(([a, b]) => i >= a && i + from.length <= b)) {
          throw new Error(`${TAG}: ${file}: "${from}" at offset ${i} is not inside a comment`);
        }
        edits.push([i, i + from.length, to]);
        taken.push([i, i + from.length]);
      }
    }
    if (edits.length === 0) continue;
    edits.sort((a, b) => b[0] - a[0]);
    let out = text;
    for (const [a, b, r] of edits) out = out.slice(0, a) + r + out.slice(b);
    staged.set(file, out);
  }
}

// The line-by-line check: past the declared edits, each differing line is
// its old line with one of the replacements, nothing else.
const allowed = (a, b) => {
  // An import line: only the quoted specifier changed, to the new file.
  const x = a.replace(/"\.[^"]*\/install-part\.js"/, '"<spec>"');
  if (x !== a && x === b.replace(/"\.[^"]*\/partial-class\/install-part\.js"/, '"<spec>"')) return true;
  let c = a;
  for (const [from, to] of COMMENT_FIXES) c = c.split(from).join(to);
  return c === b;
};
for (const [file, out] of staged) {
  const before = (declared.get(file) ?? readFileSync(file, "utf8")).split("\n");
  const after = out.split("\n");
  if (before.length !== after.length) throw new Error(`${TAG}: ${file}: the line count changed`);
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i] && !allowed(before[i], after[i])) throw new Error(`${TAG}: ${file}:${i + 1}: a change other than the repoint: ${JSON.stringify(after[i])}`);
  }
}

// Write.
if (oldText !== null) {
  if (!oldText.startsWith(HEADER_FROM)) throw new Error(`${TAG}: ${OLD} does not start with the expected header`);
  mkdirSync(dirname(NEW), { recursive: true });
  writeFileSync(NEW, HEADER_TO + oldText.slice(HEADER_FROM.length));
  rmSync(OLD);
}
for (const [file, out] of staged) writeFileSync(file, out);
console.log(`${TAG}: ${staged.size} files rewritten${oldText !== null ? `; ${OLD} → ${NEW}` : ""}`);

// Nothing names the old file any more.
for (const root of ROOTS) {
  for (const file of tsFiles(root)) {
    const text = readFileSync(file, "utf8");
    if (/assembler\/install-part(\.js|\.ts)?\b/.test(text)) throw new Error(`${TAG}: ${file} still names assembler/install-part`);
  }
}
if (resolve(target) !== resolve(NEW) && existsSync(OLD)) throw new Error(`${TAG}: ${OLD} still exists`);

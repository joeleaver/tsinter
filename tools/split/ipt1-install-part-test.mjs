#!/usr/bin/env node
/* Unit IPT1 of the oversize-file split: packages/compiler/test/
 * wasm-install-part.test.ts (one file for the installPart mechanism and the
 * parts list of every split class) is split by responsibility:
 *
 *   wasm-install-part.test.ts            installPart itself (Probe and the
 *                                        "installPart" describe)
 *   wasm-install-part-assembler.test.ts  the Assembler's parts and a real
 *                                        Assembler instance
 *   wasm-install-part-values.test.ts     the builders of value
 *                                        representations: BytesBuilder,
 *                                        DynBuilder, VecBuilder, MapBuilder,
 *                                        ObjModel
 *   wasm-install-part-node-lib.test.ts   the builders of Node library
 *                                        modules: StreamBuilder, JsonBuilder,
 *                                        InspectBuilder, NetBuilder,
 *                                        PathBuilder, HttpBuilder, FsBuilder
 *   wasm-install-part-engines.test.ts    RegexInterpreterBuilder, UrlEngine
 *                                        and FunctionLowering
 *
 * A PURE MOVE: every top-level statement other than an import (the Probe
 * class, each describe with its parts list, tests and comments) is copied
 * verbatim from the TypeScript AST span of the original file, in its
 * original order within each new file. Each new file gets its own header
 * comment and the original imports its statements use (an import line kept
 * whole when all its names are used, else narrowed to the used names, in
 * the original order). install-part.ts's comment that names the test file
 * is repointed. Later units that split a class list its parts in the file
 * that its host names (`host.testFile`, lib/method-move-unit.mjs).
 *
 * Run from the repo root:
 *   node tools/split/ipt1-install-part-test.mjs
 * It refuses if a top-level statement of the original file is in no group
 * or in two, if a describe a group names is missing, if a new file would
 * exceed 700 lines, if a statement's text is not in its new file exactly
 * once, or if the repoint's text is not found exactly once. On a tree where
 * it has run (every new file exists and the original no longer holds a
 * parts list) it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { MAX_LINES, lineCount } from "./lib/assembler-parts.mjs";
import { replacedOnce } from "./lib/method-move-unit.mjs";

const TAG = "IPT1";
const DIR = "packages/compiler/test";
const ORIGINAL = `${DIR}/wasm-install-part.test.ts`;

/* The installPart mechanism tests: the top-level class Probe and the
 * "installPart" describe. Every other group names its describes. */
const MECHANISM = "mechanism";

const GROUPS = [
  {
    file: ORIGINAL,
    stmts: [MECHANISM],
    header: `/* installPart (backend/wasm/assembler/install-part.ts): a part's methods
 * land on the prototype exactly as class methods do, and a part can never
 * shadow a member. Each split class's own parts, as its file installs them,
 * and a real instance, whose fields must not hide them, are checked in
 * wasm-install-part-assembler.test.ts (the Assembler),
 * wasm-install-part-values.test.ts (the builders of value
 * representations), wasm-install-part-node-lib.test.ts (the builders of
 * Node library modules) and wasm-install-part-engines.test.ts (the regex
 * interpreter, the WHATWG URL engine and the resumable-function
 * lowering). */
`,
  },
  {
    file: `${DIR}/wasm-install-part-assembler.test.ts`,
    stmts: ["the Assembler's parts", "an Assembler instance"],
    header: `/* The Assembler's own parts, as emitter.ts installs them (parts under
 * backend/wasm/assembler/), and a real Assembler instance, whose fields
 * must not hide them. installPart itself: wasm-install-part.test.ts. */
`,
  },
  {
    file: `${DIR}/wasm-install-part-values.test.ts`,
    stmts: ["the BytesBuilder's parts", "the DynBuilder's parts", "the VecBuilder's parts", "the MapBuilder's parts", "the ObjModel's parts"],
    header: `/* The parts of the split builders of value representations, as each
 * class's file installs them, and a real instance of each, whose fields
 * must not hide them: BytesBuilder (typedarrays.ts, parts under typed/),
 * DynBuilder (dyn.ts, parts under dynb/), VecBuilder (arrays.ts, parts
 * under vec/), MapBuilder (maps.ts, parts under map/) and ObjModel
 * (objmodel.ts, parts under om/). installPart itself:
 * wasm-install-part.test.ts. */
`,
  },
  {
    file: `${DIR}/wasm-install-part-node-lib.test.ts`,
    stmts: [
      "the StreamBuilder's parts",
      "the JsonBuilder's parts",
      "the InspectBuilder's parts",
      "the NetBuilder's parts",
      "the PathBuilder's parts",
      "the HttpBuilder's parts",
      "the FsBuilder's parts",
    ],
    header: `/* The parts of the split builders of Node library modules, as each
 * class's file installs them, and a real instance of each, whose fields
 * must not hide them: StreamBuilder (stream.ts, parts under streamb/),
 * JsonBuilder (json.ts, parts under jsonb/), InspectBuilder (inspect.ts,
 * parts under inspb/), NetBuilder (net.ts, parts under netb/),
 * PathBuilder (path.ts, parts under pathb/), HttpBuilder (http.ts, parts
 * under httpb/) and FsBuilder (fs.ts, parts under fsb/). installPart
 * itself: wasm-install-part.test.ts. */
`,
  },
  {
    file: `${DIR}/wasm-install-part-engines.test.ts`,
    stmts: ["the RegexInterpreterBuilder's parts", "the UrlEngine's parts", "the FunctionLowering's parts"],
    header: `/* The parts of the split engines, as each class's file installs them,
 * and a real instance of each, whose fields must not hide them:
 * RegexInterpreterBuilder (regex-interpreter.ts, parts under reinterp/),
 * UrlEngine (url-whatwg.ts, parts under urlw/) and FunctionLowering
 * (smb/function-lowering.ts, parts under smb/). installPart itself:
 * wasm-install-part.test.ts. */
`,
  },
];

const REPOINTS = [
  [
    "packages/compiler/src/backend/wasm/assembler/install-part.ts",
    " * parts refuse such a name, and wasm-install-part.test.ts checks a real\n",
    " * parts refuse such a name, and wasm-install-part-assembler.test.ts checks a real\n",
  ],
  [
    "AGENTS.md",
    "are split the same way.\n\n## Semantics register\n",
    "are split the same way.\n" +
      "Each class's parts are listed, and checked against what its file installs,\n" +
      "in one of `packages/compiler/test/wasm-install-part-*.test.ts` (a split\n" +
      "unit's codemod names it as its host's `testFile`, see\n" +
      "`tools/split/lib/method-move-unit.mjs`); `installPart` itself is tested in\n" +
      "`wasm-install-part.test.ts`.\n\n## Semantics register\n",
  ],
];

const text = readFileSync(ORIGINAL, "utf8");
const sf = ts.createSourceFile(ORIGINAL, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const describeName = (s) => {
  if (!ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression)) return null;
  const call = s.expression;
  if (!ts.isIdentifier(call.expression) || call.expression.text !== "describe") return null;
  const [name] = call.arguments;
  return name && ts.isStringLiteral(name) ? name.text : null;
};

const others = GROUPS.filter((g) => g.file !== ORIGINAL);
if (others.every((g) => existsSync(g.file)) && !sf.statements.some((s) => describeName(s)?.endsWith("'s parts"))) {
  console.log(`${TAG}: already applied (every new file exists and ${ORIGINAL} lists no parts); nothing to do`);
  process.exit(0);
}
if (others.some((g) => existsSync(g.file))) throw new Error(`${TAG}: half converted: some new files exist but ${ORIGINAL} still lists parts`);

/* Each non-import statement → its group key: MECHANISM for Probe and the
 * "installPart" describe, else the describe's name. */
const imports = sf.statements.filter(ts.isImportDeclaration);
const body = sf.statements.filter((s) => !ts.isImportDeclaration(s));
if (sf.statements.indexOf(body[0]) !== imports.length) throw new Error(`${TAG}: an import follows other code`);
const keyOf = (s) => {
  if (ts.isClassDeclaration(s) && s.name?.text === "Probe") return MECHANISM;
  const d = describeName(s);
  if (d === "installPart") return MECHANISM;
  if (d !== null) return d;
  throw new Error(`${TAG}: unexpected top-level statement at line ${sf.getLineAndCharacterOfPosition(s.getStart(sf)).line + 1}`);
};
const groupOf = new Map();
for (const g of GROUPS) for (const k of g.stmts) {
  if (groupOf.has(k)) throw new Error(`${TAG}: ${k} is in two groups`);
  groupOf.set(k, g);
}
const byGroup = new Map(GROUPS.map((g) => [g, []]));
const seen = new Set();
for (const s of body) {
  const k = keyOf(s);
  const g = groupOf.get(k);
  if (!g) throw new Error(`${TAG}: describe ${JSON.stringify(k)} is in no group`);
  if (k !== MECHANISM && seen.has(k)) throw new Error(`${TAG}: describe ${JSON.stringify(k)} appears twice`);
  seen.add(k);
  byGroup.get(g).push(s);
}
for (const k of groupOf.keys()) if (!seen.has(k)) throw new Error(`${TAG}: ${JSON.stringify(k)} not found in ${ORIGINAL}`);

/* A statement's text with its leading comments, without the blank lines
 * before them. */
const stmtText = (s) => text.slice(s.getFullStart(), s.end).replace(/^\s*\n/, "");

const usedNames = (stmts) => {
  const names = new Set();
  const visit = (n) => {
    if (ts.isIdentifier(n)) names.add(n.text);
    ts.forEachChild(n, visit);
  };
  for (const s of stmts) visit(s);
  return names;
};

/* The original imports narrowed to `used`, in order: a line kept verbatim
 * when every name it binds is used, rebuilt from its kept specifiers'
 * text when only some are, dropped when none are. */
const importsFor = (used) => {
  const out = [];
  for (const imp of imports) {
    const clause = imp.importClause;
    const nb = clause?.namedBindings;
    if (!clause || clause.name || !nb || !ts.isNamedImports(nb)) throw new Error(`${TAG}: unexpected import form: ${imp.getText(sf)}`);
    const kept = nb.elements.filter((el) => used.has(el.name.text));
    if (kept.length === 0) continue;
    if (kept.length === nb.elements.length) out.push(imp.getText(sf));
    else {
      const typeOnly = clause.isTypeOnly ? "type " : "";
      out.push(`import ${typeOnly}{ ${kept.map((el) => el.getText(sf)).join(", ")} } from ${imp.moduleSpecifier.getText(sf)};`);
    }
  }
  return out;
};

const outputs = [];
for (const g of GROUPS) {
  const stmts = byGroup.get(g);
  const parts = stmts.map(stmtText);
  const out = g.header + importsFor(usedNames(stmts)).join("\n") + "\n\n" + parts.join("\n\n") + "\n";
  for (const p of parts) {
    const i = out.indexOf(p);
    if (i < 0 || out.indexOf(p, i + 1) >= 0) throw new Error(`${TAG}: ${g.file}: a moved statement is not in it exactly once`);
  }
  const n = lineCount(out);
  if (n > MAX_LINES) throw new Error(`${TAG}: ${g.file} would be ${n} lines (limit ${MAX_LINES})`);
  outputs.push([g.file, out, n]);
}
const staged = REPOINTS.map(([file, from, to]) => [file, replacedOnce(readFileSync(file, "utf8"), file, from, to, TAG)]);

for (const [file, out] of outputs) writeFileSync(file, out);
for (const [file, out] of staged) writeFileSync(file, out);
for (const [file, , n] of outputs) console.log(`${String(n).padStart(5)}  ${file}`);

// GL1: refactor modules/globals.ts (collectGlobals, one ~838-line function) into
// per-statement-kind collectors. Each extracted arm's body is copied verbatim and
// de-indented only; a `continue` of the loop the arm sat in becomes `return` (void
// arms) or `return true` (arms that may fall through: they end `return false`,
// and the dispatcher continues on true). The dispatcher keeps every guard in the
// original order and calls the collector under it.
// Run from the repo root: node tools/split/gl1-globals.mjs
// Input must be globals.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "a3dea86b50546be107cc1201e5369bf1c8e9a70f";
const dir = "packages/compiler/src/frontend/lowering/modules";
const blob = execFileSync("git", ["hash-object", `${dir}/globals.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 840-line function (collectGlobals); cut in a later refactor unit, not a pure move
  "frontend/lowering/modules/globals.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/globals-bindings.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("gl1: already applied");
    process.exit(0);
  }
  throw new Error(`gl1: globals.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
const src = fs.readFileSync(`${dir}/globals.ts`, "utf8").split("\n");
const L = (n) => src[n - 1];
const expect = (n, text) => {
  if (L(n) !== text) throw new Error(`gl1: anchor line ${n} is ${JSON.stringify(L(n))}, expected ${JSON.stringify(text)}`);
};
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(L(i)); return o; };
const ded = (n) => (s) => {
  if (s === "") return s;
  if (!s.startsWith(" ".repeat(n))) throw new Error("gl1: indent: " + s);
  return s.slice(n);
};
const code = (s) => s.replace(/\/\/.*$/, "");

// The guards and loop heads the dispatcher keeps (checked so a drifted base throws).
expect(47, "export function collectGlobals(L: Lowerer, sf: ts.SourceFile, topStmts: ts.Statement[]): void {");
expect(57, "    for (const stmt of topStmts) {");
expect(82, "      if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {");
expect(150, "        continue;");
expect(151, "      }");
expect(160, "      if (isJsSourceFile(sf)) {");
expect(314, "      }");
expect(325, "      if (ts.isImportEqualsDeclaration(stmt)) {");
expect(356, "        continue;");
expect(357, "      }");
expect(404, "      for (const decl of list.declarations) {");
expect(614, "        // Destructuring declarations register EVERY bound identifier (the");
expect(617, "        for (const nameNode of boundIdentifiersOf(decl.name)) {");
expect(619, "          try {");
expect(874, "          } catch (e) {");

// arm: body range, de-indent, loop `continue` lines → return, inner-loop continues kept.
const arms = {
  def: {
    fn: "collectDefaultExportGlobal", file: "exports", comment: [58, 81], body: [83, 149], indent: 6, kind: "void",
    params: ["sf: ts.SourceFile", "stmt: ts.ExportAssignment", "tag: string"], ret: [84, 101, 107, 124], keep: [],
  },
  cjs: {
    fn: "collectCjsExportGlobals", file: "exports", comment: [152, 159], body: [161, 313], indent: 6, kind: "bool",
    params: ["sf: ts.SourceFile", "stmt: ts.Statement", "tag: string"], ret: [240, 242, 301, 312], keep: [305, 306],
    note: ["// True when the statement was a CommonJS export form (the caller moves on to the", "// next statement); false lets the later arms see it."],
  },
  imp: {
    fn: "collectImportAliasGlobal", file: "import-alias", comment: [315, 324], body: [326, 355], indent: 6, kind: "void",
    params: ["sf: ts.SourceFile", "stmt: ts.ImportEqualsDeclaration", "tag: string"], ret: [326, 328, 336], keep: [],
  },
  stl: {
    fn: "collectStoragelessDecl", file: "storageless", comment: null, body: [405, 613], indent: 6, kind: "bool",
    params: ["sf: ts.SourceFile", "decl: ts.VariableDeclaration", "isConst: boolean"],
    ret: [411, 423, 483, 500, 510, 527, 538, 546, 562, 565, 581, 587, 591, 594, 598, 603, 608, 613], keep: [],
    note: [
      "// A module-scope declaration that registers no global storage: elided, trap,",
      "// nullish and dead bindings, generic / rest / implicit function bindings,",
      "// mixins, promisify, and the builtin alias-plumbing forms. Each registers what",
      "// it needs HERE, before any body lowers. True when the declaration is one of",
      "// them (the caller skips its per-name globals); the statement lowering skips",
      "// by the same tests.",
    ],
  },
  dyn: {
    fn: "collectJsDynBindingGlobal", file: "bindings", comment: null, body: [620, 747], indent: 10, kind: "bool",
    params: ["sf: ts.SourceFile", "decl: ts.VariableDeclaration", "nameNode: ts.Identifier", "tag: string", "nsPrefix: string", "isLet: boolean"],
    ret: [640, 673, 705, 726, 745, 747], keep: [],
    note: [
      "// JS file-scope bindings whose storage is checked-dynamic or an engine handle",
      "// (evolving arrays, object literals, any-residue values, getter literals,",
      "// untyped containers), and JS bindings whose strict type has no mapping (no",
      "// global). True when the name is settled here; false leaves it to",
      "// collectTypedBindingGlobal.",
    ],
  },
  typ: {
    fn: "collectTypedBindingGlobal", file: "bindings", comment: null, body: [748, 873], indent: 10, kind: "void",
    params: ["sf: ts.SourceFile", "decl: ts.VariableDeclaration", "nameNode: ts.Identifier", "tag: string", "nsPrefix: string", "isLet: boolean"],
    ret: [856], keep: [],
    note: ["// The ordinary registration of one bound name: its global's type, then the", "// global itself (merged `var` redeclarations register once)."],
  },
};
const sig = (fn, params, ret) => {
  const one = `export function ${fn}(L: Lowerer, ${params.join(", ")}): ${ret} {`;
  if (one.length <= 110) return one;
  return [`export function ${fn}(`, "  L: Lowerer,", ...params.map((p) => `  ${p},`), `): ${ret} {`].join("\n");
};
const files = {};
for (const a of Object.values(arms)) {
  const [b0, b1] = a.body;
  const retTo = a.kind === "bool" ? "return true;" : "return;";
  const body = [];
  for (let n = b0; n <= b1; n++) {
    let s = L(n);
    const hits = (code(s).match(/\bcontinue\b/g) ?? []).length;
    if (a.ret.includes(n)) {
      if (hits !== 1 || s.split("continue;").length !== 2) throw new Error(`gl1: line ${n} is not one loop continue: ${s}`);
      s = s.replace("continue;", retTo);
    } else if (hits !== 0 && !a.keep.includes(n)) {
      throw new Error(`gl1: unaccounted continue at line ${n}: ${s}`);
    }
    body.push(ded(a.indent)(s));
  }
  for (const n of [...a.ret, ...a.keep]) if (n < b0 || n > b1) throw new Error(`gl1: line ${n} outside ${a.fn}`);
  const comment = a.comment ? range(a.comment[0], a.comment[1]).map(ded(a.indent)) : [];
  const lines = [...comment, ...(a.note ?? []), sig(a.fn, a.params, a.kind === "bool" ? "boolean" : "void"), ...body];
  if (a.kind === "bool") lines.push("  return false;");
  lines.push("}");
  (files[a.file] ??= []).push(lines.join("\n"));
}

// imports: the original block, filtered per file by use outside comments
const importText = range(2, 45).join("\n");
const imports = [];
for (const m of importText.matchAll(/import (type )?(\* as (\w+)|\{([^}]*)\}) from "([^"]+)";/g)) {
  if (m[3]) imports.push({ star: m[3], from: m[5] });
  else imports.push({ type: !!m[1], names: m[4].split(",").map((s) => s.trim()).filter(Boolean), from: m[5] });
}
if (imports.length !== 30) throw new Error(`gl1: import block has ${imports.length} statements, expected 30`);
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(code).join("\n");
const importsFor = (text) => {
  const t = stripComments(text);
  const out = [];
  for (const im of imports) {
    if (im.star) { if (new RegExp(`\\b${im.star}\\.`).test(t)) out.push(`import * as ${im.star} from "${im.from}";`); continue; }
    const used = im.names.filter((n) => new RegExp(`(?<![.\\w])${n}\\b`).test(t));
    if (!used.length) continue;
    const kw = im.type ? "import type" : "import";
    const one = `${kw} { ${used.join(", ")} } from "${im.from}";`;
    out.push(one.length <= 110 ? one : `${kw} {\n${used.map((n) => `  ${n},`).join("\n")}\n} from "${im.from}";`);
  }
  return out;
};
const HEAD = {
  exports: "/* collectGlobals' export registrations: the `export default` binding and the\n * CommonJS export statements of JS files (modules/globals.ts dispatches here). */",
  "import-alias": "/* collectGlobals' snapshot storage for `import x = N.y` over a mutable binding\n * (modules/globals.ts dispatches here). */",
  storageless: "/* collectGlobals' module-scope declarations that register no global storage\n * (modules/globals.ts dispatches here). */",
  bindings: "/* collectGlobals' per-name global storage for module-scope declarations: the JS\n * checked-dynamic and handle forms, then the typed registration\n * (modules/globals.ts dispatches here). */",
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  out[`globals-${f}.ts`] = `${HEAD[f]}\n${importsFor(text).join("\n")}\n\n${text}\n`;
}

// dispatcher
const call = (a, args) => `${a.fn}(${["L", ...args].join(", ")})`;
const body = [
  ...range(47, 57),
  "      // `export default <expr>` (globals-exports.ts collectDefaultExportGlobal).",
  L(82),
  `        ${call(arms.def, ["sf", "stmt", "tag"])};`,
  L(150),
  L(151),
  "      // CommonJS export statements in JS files (globals-exports.ts",
  "      // collectCjsExportGlobals); other statements fall through.",
  L(160),
  `        if (${call(arms.cjs, ["sf", "stmt", "tag"])}) continue;`,
  L(314),
  "      // `import x = N.y` over a mutable binding: snapshot storage",
  "      // (globals-import-alias.ts collectImportAliasGlobal).",
  L(325),
  `        ${call(arms.imp, ["sf", "stmt", "tag"])};`,
  L(356),
  L(357),
  ...range(358, 404),
  "        // Declarations that register no global storage (trap, nullish, dead,",
  "        // generic/rest/implicit function bindings, mixins, promisify, alias",
  "        // plumbing): globals-storageless.ts collectStoragelessDecl.",
  `        if (${call(arms.stl, ["sf", "decl", "isConst"])}) continue;`,
  ...range(614, 619),
  "            // JS file-scope checked-dynamic / handle bindings, and unmapped JS",
  "            // bindings (globals-bindings.ts collectJsDynBindingGlobal).",
  `            if (${call(arms.dyn, ["sf", "decl", "nameNode", "tag", "nsPrefix", "isLet"])}) continue;`,
  "            // Everything else: typed storage (collectTypedBindingGlobal).",
  `            ${call(arms.typ, ["sf", "decl", "nameNode", "tag", "nsPrefix", "isLet"])};`,
  ...range(874, src.length),
];
const dispHead = [
  "/* collectGlobals: registering each file's module-scope bindings as module globals.",
  " * The dispatcher walks the top-level statements and keeps each arm's guard in",
  " * order; the collectors live in siblings: globals-exports.ts (`export default`,",
  " * CommonJS exports), globals-import-alias.ts (`import x = N.y` snapshots),",
  " * globals-storageless.ts (declarations with no storage) and globals-bindings.ts",
  " * (the per-name dynamic and typed globals). */",
];
expect(1, "/* collectGlobals: registering each file's module-scope bindings as module globals. */");
expect(46, "");
const dispText = body.join("\n");
const sibling = [
  `import { collectDefaultExportGlobal, collectCjsExportGlobals } from "./globals-exports.js";`,
  `import { collectImportAliasGlobal } from "./globals-import-alias.js";`,
  `import { collectStoragelessDecl } from "./globals-storageless.js";`,
  `import { collectJsDynBindingGlobal, collectTypedBindingGlobal } from "./globals-bindings.js";`,
];
out["globals.ts"] = [...dispHead, ...importsFor(dispText), ...sibling, "", dispText].join("\n");

// stale comments elsewhere that point at code now in a sibling (each exactly once)
const REPOINTS = [
  [
    "packages/compiler/src/frontend/lowering/erased-default-export.ts",
    " * Collection (modules/globals.ts collectGlobals) therefore registers the\n * default's own snapshot storage for such a default instead of the alias\n",
    " * Collection (modules/globals-exports.ts collectDefaultExportGlobal)\n * therefore registers the default's own snapshot storage for such a\n * default instead of the alias\n",
  ],
  [
    "packages/compiler/src/frontend/lowering/stmts/var-decl.ts",
    "    // checked-dynamic instead (the `let x = {}` stance, and modules/globals.ts'\n    // file-scope evolving-array rule)",
    "    // checked-dynamic instead (the `let x = {}` stance, and\n    // modules/globals-bindings.ts' file-scope evolving-array rule)",
  ],
];
const repointed = REPOINTS.map(([file, from, to]) => {
  const t = fs.readFileSync(file, "utf8");
  if (t.split(from).length !== 2) throw new Error(`gl1: repoint anchor not found exactly once in ${file}`);
  return [file, t.replace(from, to)];
});
const e = fs.readFileSync(ESLINT, "utf8");
if (e.split(PENDING).length !== 2) throw new Error("gl1: SIZE_PENDING entry not found exactly once");

for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
for (const [file, t] of repointed) fs.writeFileSync(file, t);
fs.writeFileSync(ESLINT, e.replace(PENDING, ""));
for (const f of Object.keys(out)) {
  const n = fs.readFileSync(`${dir}/${f}`, "utf8").split("\n").length - 1;
  if (n > 700) throw new Error(`gl1: ${f} has ${n} lines`);
}
console.log(`gl1: wrote ${Object.keys(out).join(", ")}`);

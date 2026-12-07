#!/usr/bin/env node
/* The wasm2c split (after unit X3 of the oversize-file split):
 * backend/wasm2c.ts (~2.4k lines) becomes the `backend/wasm2c/` directory,
 * one module per responsibility, and wasm2c.ts stays as the public entry.
 *
 * A PURE MOVE. Unit X3 turned translateBody's closure into a context object
 * (BodyTx) and its instruction switch into module-level groups, so every
 * top-level declaration can now move on its own. Each is copied verbatim,
 * with its leading comments, from the TypeScript AST span of the original
 * file. The only edits are around the declarations, never inside them:
 *   - each module gets a header comment and the imports its declarations
 *     use (the original import specifiers, re-pathed one level down, plus
 *     the sibling modules that hold the other moved declarations; a name
 *     used only in type positions is imported with `type`);
 *   - a declaration another module now uses gets an `export ` keyword;
 *   - wasm2c.ts keeps its header comment and its own re-export of
 *     wasm-decode's types, and re-exports what it exported before (from
 *     the modules that now hold it), so no importer changes;
 *   - comments elsewhere that name "wasm2c.ts translateBody" name its new
 *     module;
 *   - eslint.config.mjs's SIZE_PENDING list drops backend/wasm2c.ts (every
 *     module is under the ceiling; a module over it is refused).
 *
 * References are resolved with the type checker (one-file program), so a
 * local that shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/wasm2c-split.mjs
 * It refuses if a top-level declaration of wasm2c.ts is not assigned to a
 * module, or a module names an unknown declaration. On a tree where the
 * split is already applied (wasm2c/ present, wasm2c.ts holding only
 * re-exports) it does nothing.
 */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const BACKEND = "packages/compiler/src/backend";
const SRC = join(BACKEND, "wasm2c.ts");
const OUT_DIR = join(BACKEND, "wasm2c");

/* Module name → its header comment and the declarations it holds (by the
 * top-level name; a variable statement is named by its declarators joined
 * with commas). Declarations keep their original relative order. */
const MODULES = {
  "c-literals": {
    header: "C spellings both profiles share: i32 and i64 constants (the minimum\n * written so it does not overflow) and a C identifier made from a wasm\n * name.",
    decls: ["cI32", "cI64", "cName"],
  },
  "regex-subset": {
    header: "The regex profile's subset: the instructions it admits, the module\n * shapes it accepts (with each global's C initializer), and its C value\n * types.",
    decls: ["REGEX_OPS", "REGEX_GC_OPS", "regexSubsetGlobals", "regexCType"],
  },
  "regex-profile": {
    header: "The regex profile's entry point, wasmToC: a module inside the regex\n * subset translated to C against the RxObj object model\n * (packages/runtime/src/scr_regex_engine.h is its checked-in output).",
    decls: ["Wasm2cOptions", "Wasm2cResult", "wasmToC"],
  },
  "regex-prelude": {
    header: "The regex profile's fixed C text: the object model and checked\n * accessors a host sees, their implementation, and the collector's mark\n * and collect.",
    decls: ["preludeDecls", "preludeImpl", "gcMark", "gcCollect"],
  },
  "layout": {
    header: "The whole-program profile's object model: C types of values and\n * storage, which references the collector traces, canonical\n * (iso-recursive) type ids, and struct field layout.",
    decls: ["WT", "wholeCType", "STORAGE_CT", "STORAGE_SIZE", "ACC", "tracedHeap", "canonicalize", "StructLayout", "structLayout"],
  },
  "whole-program": {
    header: "The whole-program profile's entry point, wasmModuleToC: a WasmGC\n * program module translated to one C file for the native runner (type\n * tables, memories, tables, data, globals, bodies, instantiation and the\n * runner's exports), and the host-import refusal it throws.",
    decls: ["HostImportSig", "WholeOptions", "Wasm2cHostImportError", "cBytes", "wasmModuleToC"],
  },
  "body-state": {
    header: "One function body's translation state (BodyTx: the symbolic operand\n * stack, the control frames, the emitted lines and temporaries, the\n * reader) and the helpers every instruction group shares.",
    decls: [
      "SE", "NO_LOCALS", "Frame", "WholeCtx", "Ctx", "TEMP_LETTER", "DEPTH_LEAVE", "atom", "merge", "target",
      "U", "S", "U64", "S64", "nnc", "ACCESS_BYTES", "BodyTx",
    ],
  },
  "body": {
    header: "translateBody: one function body (or constant expression) to a C\n * function, dispatching each instruction to its group, then dropping\n * unused labels and adding the stack-depth count.",
    decls: ["translateBody"],
  },
  "control": {
    header: "The control instructions: blocks, branches, return, calls, drop and\n * select.",
    decls: ["translateControl"],
  },
  "variables-memory": {
    header: "Locals, globals, table.get, linear memory, and the 0xfc prefix\n * (saturating truncations, bulk memory).",
    decls: ["translateVariablesMemory"],
  },
  "numeric": {
    header: "The numeric instructions: constants, comparisons, arithmetic and\n * conversions over i32, i64, f32 and f64.",
    decls: ["translateNumeric"],
  },
  "gc": {
    header: "Reference instructions and the 0xfb (GC) prefix, in each profile's\n * object model (RxObj for regex, the runner's WObj for whole programs).",
    decls: ["translateReference", "translateRegexGc", "translateWholeGc"],
  },
};

/* Comments elsewhere that name a moved declaration's old home: each exact
 * text is replaced so the comment names the module that now holds it. */
const COMMENT_FIXES = [
  ["SEMANTICS.md", "(`w_depth`, wasm2c.ts\ntranslateBody;", "(`w_depth`, wasm2c/body.ts\ntranslateBody;"],
  ["packages/runtime/src/wasmnative/wn_rt.h", "(wasm2c.ts translateBody)", "(wasm2c/body.ts translateBody)"],
];

function main() {
  if (!existsSync(SRC)) throw new Error(`wasm2c-split: ${SRC} not found; run from the repo root`);
  const text = readFileSync(SRC, "utf8");
  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const onlyReexports = sf.statements.every((s) => ts.isExportDeclaration(s));
  if (existsSync(OUT_DIR)) {
    if (onlyReexports) {
      console.log("wasm2c-split: already applied (wasm2c/ exists, wasm2c.ts only re-exports); nothing to do");
      return;
    }
    throw new Error(`wasm2c-split: ${OUT_DIR} exists beside a full wasm2c.ts; start from a fresh checkout`);
  }
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(SRC);
  const { imports, importOrder, decls, reexports, header } = collect(psf, checker);

  // Assign every declaration to exactly one module.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`wasm2c-split: ${n} assigned twice`);
      moduleOf.set(n, mod);
    }
  }
  const byName = new Map(decls.map((d) => [d.name, d]));
  for (const n of moduleOf.keys()) if (!byName.has(n)) throw new Error(`wasm2c-split: ${n} is not a top-level declaration`);
  for (const d of decls) if (!moduleOf.has(d.name)) throw new Error(`wasm2c-split: ${d.name} is not assigned to a module`);

  // A declaration used from another module must be exported.
  const needsExport = new Set();
  for (const d of decls) {
    for (const r of d.localRefs.keys()) if (moduleOf.get(r) !== moduleOf.get(d.name)) needsExport.add(r);
  }

  const written = [];
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [mod, { header: modHeader }] of Object.entries(MODULES)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod);
    const usedImports = new Set();
    const siblings = new Map(); // module → (name → type-only)
    for (const d of members) {
      for (const i of d.importRefs) usedImports.add(i);
      for (const [r, typeOnly] of d.localRefs) {
        const m = moduleOf.get(r);
        if (m === mod) continue;
        if (!siblings.has(m)) siblings.set(m, new Map());
        const names = siblings.get(m);
        for (const n of byName.get(r).names) names.set(n, (names.get(n) ?? true) && (typeOnly || byName.get(r).typeDecl));
      }
    }
    const lines = [`/* ${modHeader} */`];
    // Original imports, grouped by source in the original's first-seen order.
    for (const source of importOrder) {
      const names = [...imports.entries()].filter(([n, i]) => i.source === source && usedImports.has(n));
      if (names.length === 0) continue;
      lines.push(importLine(names.map(([n, i]) => [n, i.typeOnly]), repath(source)));
    }
    for (const m of [...siblings.keys()].sort()) lines.push(importLine([...siblings.get(m)], `./${m}.js`));
    const bodies = members.map((d) => declText(text, d, needsExport.has(d.name) && !d.exported));
    const out = lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n";
    const file = join(OUT_DIR, `${mod}.ts`);
    writeFileSync(file, out);
    written.push([file, out.split("\n").length - 1]);
  }

  // The entry: the original header, a map of the modules, the original
  // exports re-exported from their new homes, and the original re-exports.
  const entry = [header, ""];
  entry.push(
    "/* The translator lives in wasm2c/: c-literals, layout and body-state (shared\n" +
      " * pieces); regex-subset, regex-profile and regex-prelude (the regex profile);\n" +
      " * whole-program (the whole-program profile); body, control,\n" +
      " * variables-memory, numeric and gc (the per-function translation). */",
  );
  for (const mod of Object.keys(MODULES)) {
    const exported = decls.filter((d) => moduleOf.get(d.name) === mod && d.exported);
    if (exported.length === 0) continue;
    const types = exported.filter((d) => d.typeDecl).flatMap((d) => d.names);
    const values = exported.filter((d) => !d.typeDecl).flatMap((d) => d.names);
    if (types.length > 0) entry.push(`export type { ${types.join(", ")} } from "./wasm2c/${mod}.js";`);
    if (values.length > 0) entry.push(`export { ${values.join(", ")} } from "./wasm2c/${mod}.js";`);
  }
  for (const r of reexports) entry.push(r);
  writeFileSync(SRC, entry.join("\n") + "\n");

  for (const [file, from, to] of COMMENT_FIXES) replaceOnce(file, from, to);
  updateSizeGuard(written);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
}

/* `import { a, type B } from "…";`, or `import type { … }` when every name
 * is type-only. */
function importLine(names, spec) {
  const allType = names.every(([, t]) => t);
  const list = names.map(([n, t]) => (!allType && t ? `type ${n}` : n)).join(", ");
  return `import ${allType ? "type " : ""}{ ${list} } from "${spec}";`;
}

/* A source specifier of wasm2c.ts, as seen from wasm2c/. */
function repath(spec) {
  if (!spec.startsWith(".")) return spec;
  let r = relative(OUT_DIR, join(BACKEND, spec));
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/* A declaration's verbatim text with its leading comments. The blank
 * lines before it are dropped (the module joins declarations with one);
 * `export ` goes in front of the declaration keyword when a sibling now
 * imports it. */
function declText(text, d, addExport) {
  const lead = text.slice(d.node.getFullStart(), d.node.getStart());
  if (!/^\s*\n/.test(lead)) {
    throw new Error(`wasm2c-split: ${d.name}: text on the previous declaration's last line would move with it`);
  }
  const body = text.slice(d.node.getStart(), d.node.end);
  return lead.replace(/^[ \t]*\n(\s*\n)*/, "") + (addExport ? "export " : "") + body;
}

function replaceOnce(file, from, to) {
  const text = readFileSync(file, "utf8");
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`wasm2c-split: ${file}: expected exactly one ${JSON.stringify(from)}`);
  writeFileSync(file, text.slice(0, i) + to + text.slice(i + from.length));
}

/* eslint.config.mjs's SIZE_PENDING: the wasm2c.ts entry goes; every new
 * module must be within SIZE_CEILING (lines counted as the max-lines rule
 * counts them, as the guard does). */
function updateSizeGuard(written) {
  const file = "eslint.config.mjs";
  const text = readFileSync(file, "utf8");
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error(`wasm2c-split: ${file}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(text)?.[1];
  if (!root) throw new Error(`wasm2c-split: ${file}: SIZE_ROOT not found`);
  for (const [path, n] of written) {
    if (n > ceiling) throw new Error(`wasm2c-split: ${relative(root, path)} is ${n} lines, over the ${ceiling}-line ceiling`);
  }
  replaceOnce(file, `  "${relative(root, SRC)}",\n`, "");
}

function oneFileHost(sf) {
  return {
    getSourceFile: (f) => (f === sf.fileName ? sf : undefined),
    getDefaultLibFileName: () => "lib.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => process.cwd(),
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (f) => f === sf.fileName,
    readFile: () => undefined,
  };
}

/* The original imports (name → { source, typeOnly }), its re-export
 * statements (verbatim), its header comment, and the top-level
 * declarations with their references (localRefs: name → used only in type
 * positions). */
function collect(sf, checker) {
  const imports = new Map();
  const importOrder = [];
  const importDeclOf = new Map(); // symbol declaration node → imported name
  const decls = [];
  const declOfNode = new Map(); // top-level statement → decl record
  const reexports = [];
  const first = sf.statements[0];
  if (!first || !ts.isImportDeclaration(first)) throw new Error("wasm2c-split: wasm2c.ts does not start with its import");
  const header = sf.text.slice(first.getFullStart(), first.getStart()).trim();
  if (!header.startsWith("/*") || !header.endsWith("*/")) throw new Error("wasm2c-split: wasm2c.ts's header comment not found");
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      const source = s.moduleSpecifier.text;
      if (!importOrder.includes(source)) importOrder.push(source);
      const clause = s.importClause;
      if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) {
        throw new Error(`wasm2c-split: unexpected import shape: ${s.getText(sf)}`);
      }
      for (const el of clause.namedBindings.elements) {
        if (el.propertyName) throw new Error(`wasm2c-split: renamed import not handled: ${el.getText(sf)}`);
        imports.set(el.name.text, { source, typeOnly: clause.isTypeOnly || el.isTypeOnly });
        importDeclOf.set(el, el.name.text);
      }
      continue;
    }
    if (ts.isExportDeclaration(s)) {
      if (!s.moduleSpecifier) throw new Error(`wasm2c-split: a local export list is not handled: ${s.getText(sf)}`);
      reexports.push(s.getText(sf));
      continue;
    }
    let names;
    let typeDecl = false;
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) names = [s.name.text];
    else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) {
      names = [s.name.text];
      typeDecl = true;
    } else if (ts.isVariableStatement(s)) names = s.declarationList.declarations.map((d) => d.name.text);
    else throw new Error(`wasm2c-split: unexpected top-level ${ts.SyntaxKind[s.kind]}`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const d = { name: names.join(","), names, node: s, exported, typeDecl, localRefs: new Map(), importRefs: new Set() };
    decls.push(d);
    declOfNode.set(s, d);
  }
  const topOf = (node) => {
    let n = node;
    while (n && n.parent !== sf) n = n.parent;
    return n;
  };
  for (const d of decls) {
    const visit = (n) => {
      if (ts.isIdentifier(n)) {
        const sym = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n
          ? checker.getShorthandAssignmentValueSymbol(n.parent)
          : checker.getSymbolAtLocation(n);
        for (const decl of sym?.declarations ?? []) {
          if (importDeclOf.has(decl)) d.importRefs.add(importDeclOf.get(decl));
          else {
            const top = topOf(decl);
            const owner = top && declOfNode.get(top);
            if (owner && owner !== d && isTopLevelBinding(decl, top)) {
              const typeOnly = inTypePosition(n, d.node);
              d.localRefs.set(owner.name, (d.localRefs.get(owner.name) ?? true) && typeOnly);
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(d.node);
  }
  return { imports, importOrder, decls, reexports, header };
}

/* The declaration IS the top-level binding (the function, class or
 * interface itself, or one of the variable statement's declarators), not
 * something nested in it. */
function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

/* Is this reference inside a type annotation (so a type-only import
 * serves it)? */
function inTypePosition(n, stop) {
  for (let p = n.parent; p && p !== stop; p = p.parent) if (ts.isTypeNode(p)) return true;
  return false;
}

main();

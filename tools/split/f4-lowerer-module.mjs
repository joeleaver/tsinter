#!/usr/bin/env node
/* Unit F4 of the oversize-file split: the module-level code of lowerer.ts
 * (everything outside the Lowerer class) moves into modules beside it, one
 * per responsibility. The Lowerer class stays in lowerer.ts, untouched
 * (unit F5 splits it).
 *
 * A PURE MOVE. Every top-level declaration other than the class is copied
 * verbatim, with its leading comments, from the TypeScript AST span of the
 * original file. The only edits are around the declarations, never inside
 * them:
 *   - each new module gets a header comment and the imports its
 *     declarations use (lowerer.ts's own import specifiers, unchanged since
 *     the modules sit in the same directory, plus the sibling modules that
 *     hold the other moved declarations, plus `Lowerer` from lowerer.ts:
 *     `import type` unless the module uses the class as a value);
 *   - a declaration another module (or the class) now uses gets an
 *     `export ` keyword;
 *   - lowerer.ts keeps its header comment, the class, and only the import
 *     specifiers the class still uses, and imports the moved names the
 *     class uses from their new modules;
 *   - every importer of lowerer.ts is repointed: `Lowerer` stays imported
 *     from lowerer.js, every moved name is imported from the module that
 *     now holds it (no re-exports are left in lowerer.ts);
 *   - comments elsewhere that name lowerer.ts for a moved declaration are
 *     repointed (COMMENT_FIXES).
 * lowerer.ts stays on eslint.config.mjs's SIZE_PENDING list (the class
 * alone is ~9.8k lines); a new module over the size ceiling is refused.
 *
 * Load order: nothing moved may run at module load against another
 * module's binding, so no import cycle the move creates (a module that
 * needs `new Lowerer` imports lowerer.ts, which imports it back) can reach
 * a binding in its temporal dead zone. The codemod refuses a moved
 * variable whose initializer reads an import or another top-level
 * declaration outside a function body, a moved class with a heritage
 * clause naming anything but a global, static members, decorators or
 * computed member names, any other top-level statement kind (a side
 * effect), and a Lowerer class with an `extends` clause, static members,
 * decorators or computed member names (its definition then reads nothing
 * from another module).
 *
 * References are resolved with the type checker (one-file program), so a
 * local that shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/f4-lowerer-module.mjs
 * It refuses if a moved declaration is not assigned to exactly one module
 * or a module name is unknown. On a tree where the move is already applied
 * (lowerer.ts holds only imports and the class, and the modules exist) it
 * does nothing. `--graph` prints the cross-declaration reference graph
 * (the class as `Lowerer`) and exits.
 */
import ts from "typescript";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, dirname, relative } from "node:path";

const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "lowerer.ts");
const CLASS = "Lowerer";

/* Module name → its header comment and the declarations it holds (by the
 * top-level name; a variable statement is named by its declarators joined
 * with commas). Declarations keep their original relative order. */
const MODULES = {
  "lower-api": {
    header: "The lowering's interface: the entry function's name, the build's\n * switches (LowerOptions), one pass's configuration (LowererMode), and\n * the result (LowerResult) with its statement statistics (LowerStats,\n * and stmtUsesIsland, which classifies a lowered statement for them).",
    decls: ["ENTRY_NAME", "LowerStats", "IR_STMT_KINDS", "stmtUsesIsland", "LowerResult", "LowerOptions", "LowererMode"],
  },
  "lower-entry": {
    header: "lowerToIr, the lowering's entry point: the narrowing set-up, then\n * the discovery, emit (arm rounds) and coverage-remainder passes, each a\n * fresh Lowerer over the same program.",
    decls: ["programHasJsSource", "lowerToIr", "lowerSetUp"],
  },
  "fn-ctx": {
    header: "The per-function lowering context (FnCtx) and its constructor, the\n * binding key for `this`, a function's lexical-receiver entry read, and\n * the identifiers a binding name binds.",
    decls: ["THIS_BINDING", "FnCtx", "lexThisEntry", "newFnCtx", "boundIdentifiersOf"],
  },
  "lower-errors": {
    header: "How lowering fails and fences: PoisonError (an unsupported construct\n * poisons its statement), internal-error positions (locText,\n * tagLowererBug), the type-mapping budget refusal's site name, Node-parity\n * throw expressions, validation-ladder fence strings, and S074's\n * reach-only stops.",
    decls: ["PoisonError", "mappingSiteName", "fspReachOnlyStop", "nodeThrowExpr", "ladderFenceExpr", "locText", "tagLowererBug"],
  },
  "binding-types": {
    header: "A binding's storage where the checker's type has no plain static\n * mapping: the checked-dynamic fallback (dynFallbackType) and its\n * function-shape arms, `never` residue in JavaScript and TypeScript\n * sources, JSDoc mixed object unions, island handles held from import()\n * and unchecked overloads, the dyn undefined a binding starts as, the\n * checked-dynamic array-pattern gate, and exact crossings into the dyn\n * rest array.",
    decls: [
      "isProducerInit", "importCallHandleType", "uncheckedOverloadHandleCall", "neverTaintedJsType", "neverDeclaredRead",
      "neverResidueTsBinding", "dynUndefinedExpr", "dynArmPattern", "jsMixedObjectUnion", "containsJsMixedUnion",
      "dynFallbackType", "pureSingleCallSignatureOf", "anyPiecedFuncType", "isPrimitiveArgType",
    ],
  },
  "fn-names": {
    header: "Function names Node's way: the `name` a definition gives a function\n * (syntacticFnName, esDefinedFuncNameOf, a let/var binding's name for the\n * anonymous functions written to it), and the best-effort name of a value\n * boxed into a dyn slot (jsFuncNameOf, esFuncNameOf, withEsFnName).",
    decls: [
      "stripTsWrappers", "jsFuncNameOf", "syntacticFnName", "objLitKeyName", "esFuncNameOf", "isArrayPatternTarget",
      "stripParens", "isValueAssignment", "anonLetNames", "anonLetFnName", "esDefinedFuncNameOf", "withEsFnName",
    ],
  },
  "fn-box-facts": {
    header: "What a boxed function value reports, Node's way (its name, length,\n * FN_PROTO bits and source text), and the definition behind it:\n * fnDefinitionOf, evaluatedOnce, and the program's binding writes that\n * leave a definition unsettled.",
    decls: [
      "fnProtoOfValueNode", "writtenBindings", "writtenSymbols", "reboundSymbols", "bindingWrites", "evaluatedOnce",
      "fnDefinitionOf", "boxFactsOf",
    ],
  },
  "width-lift": {
    header: "WidthLift: one step of the copy-reshape width relation (the Lowerer's\n * widthLiftPlan and applyWidthLift).",
    decls: ["WidthLift"],
  },
  "own": {
    header: "Own-property lookup for the lowering's surface tables.",
    decls: ["own"],
  },
};

/* Comment blocks in a moved declaration's leading comments that are not
 * about it, each moved to sit where it belongs instead of travelling with
 * the declaration into its module: `to` is another declaration (the block
 * goes in front of that one's leading comments) or "shell" (lowerer.ts,
 * just above the class). A block is named by its first characters and
 * runs to the first comment end after them. */
const DETACHED_COMMENTS = [
  // a section comment on the island boundary, whose one question is the
  // Lowerer's own boundarySafe()
  { from: "FnCtx", start: "/* ── the island boundary, in one voice", to: "shell" },
  // Docs that sit above an earlier declaration than the one they
  // document: each goes in front of its own declaration.
  { from: "boundIdentifiersOf", start: "/** True when a lowered statement's OWN expressions contain island", to: "stmtUsesIsland" },
  { from: "programHasJsSource", start: "/** Build lowering runs in two passes", to: "lowerToIr" },
  { from: "fspReachOnlyStop", start: "/** An always-throwing Node-parity error expression", to: "nodeThrowExpr" },
  { from: "dynArmPattern", start: "/** The checked-dynamic declaration fallback for unmappable binding types", to: "dynFallbackType" },
  { from: "stripTsWrappers", start: "/** The best-effort JS `Function.prototype.name`", to: "jsFuncNameOf" },
  { from: "writtenBindings", start: "/** What a box of the function `node`", to: "boxFactsOf" },
  { from: "evaluatedOnce", start: "/** The function-like DEFINITION whose function object", to: "fnDefinitionOf" },
];

/* Comments elsewhere that name lowerer.ts for a moved declaration: each
 * exact text is replaced so the comment names the module that now holds
 * it. (emitter.ts names lowerer.ts's nodeThrowExpr too; unit E1 is
 * rewriting emitter.ts meanwhile, so that comment is left for cleanup
 * unit C1.) */
const COMMENT_FIXES = [
  [
    "packages/compiler/src/frontend/lowering/surfaces.ts",
    "/** Own-property lookup — lowerer.ts's own(), duplicated locally because\n * lowerer.ts already imports surfaces.ts (a value import back would\n * cycle). The tables",
    "/** Own-property lookup — the same test as own() (own.ts), duplicated\n * here while own() lived in lowerer.ts, which imports surfaces.ts (a\n * value import back would have cycled). The tables",
  ],
  ["SEMANTICS.md", "(`lowerer.ts` `jsMixedObjectUnion`)", "(`binding-types.ts` `jsMixedObjectUnion`)"],
];

function main() {
  if (!existsSync(SRC)) throw new Error(`f4: ${SRC} not found; run from the repo root`);
  const text = readFileSync(SRC, "utf8");
  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(SRC);
  const { imports, importOrder, importStmts, decls, cls } = collect(psf, checker);
  if (process.argv.includes("--graph")) {
    for (const d of [...decls, cls]) {
      console.log(`${d.name} [${lineSpan(psf, d.node)}] -> ${[...d.localRefs].join(" ")}${d.classRef ? ` (${CLASS}: ${d.classRef})` : ""}`);
    }
    return;
  }
  const modFiles = Object.keys(MODULES).map((m) => join(LOWERING, `${m}.ts`));
  if (decls.length === 0) {
    if (modFiles.every((f) => existsSync(f))) {
      console.log("f4: already applied (lowerer.ts holds only imports and the Lowerer class); nothing to do");
      return;
    }
    throw new Error("f4: lowerer.ts holds only the class, but some target modules are missing");
  }
  for (const f of modFiles) if (existsSync(f)) throw new Error(`f4: ${f} exists already; start from a fresh checkout`);
  for (const d of decls) checkLoadSafe(d, imports, decls);
  checkClassLoadSafe(cls);

  // Assign every declaration to exactly one module.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`f4: ${n} assigned twice`);
      moduleOf.set(n, mod);
    }
  }
  const byName = new Map(decls.map((d) => [d.name, d]));
  for (const n of moduleOf.keys()) if (!byName.has(n)) throw new Error(`f4: ${n} is not a moved top-level declaration`);
  for (const d of decls) if (!moduleOf.has(d.name)) throw new Error(`f4: ${d.name} is not assigned to a module`);

  // A declaration used from another module, or from the class, must be
  // exported.
  const needsExport = new Set();
  for (const d of decls) {
    for (const r of d.localRefs) if (moduleOf.get(r) !== moduleOf.get(d.name)) needsExport.add(r);
  }
  for (const r of cls.localRefs) needsExport.add(r);

  // Each declaration's leading comments, with the detached blocks moved.
  const leads = new Map(decls.map((d) => [d.name, leadOf(text, d)]));
  const shellBlocks = [];
  for (const { from, start, to } of DETACHED_COMMENTS) {
    const lead = leads.get(from);
    if (lead === undefined) throw new Error(`f4: DETACHED_COMMENTS: ${from} is not a moved declaration`);
    const i = lead.indexOf(start);
    if (i < 0 || lead.indexOf(start, i + 1) >= 0) throw new Error(`f4: ${from}: expected one comment starting ${JSON.stringify(start)}`);
    const j = lead.indexOf("*/", i) + 2;
    const block = lead.slice(i, j);
    leads.set(from, lead.slice(0, i) + lead.slice(j).replace(/^[ \t]*\n(\s*\n)*/, ""));
    if (to === "shell") shellBlocks.push(block);
    else if (!leads.has(to)) throw new Error(`f4: DETACHED_COMMENTS: ${to} is not a moved declaration`);
    else leads.set(to, `${block}\n${leads.get(to)}`);
  }

  const written = [];
  for (const [mod, { header }] of Object.entries(MODULES)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod);
    const usedImports = new Set();
    const siblings = new Map(); // module → names
    let classUse = null; // null | "type" | "value"
    for (const d of members) {
      for (const i of d.importRefs) usedImports.add(i);
      for (const r of d.localRefs) {
        const m = moduleOf.get(r);
        if (m === mod) continue;
        if (!siblings.has(m)) siblings.set(m, []);
        for (const n of byName.get(r).names) if (!siblings.get(m).includes(n)) siblings.get(m).push(n);
      }
      if (d.classRef === "value" || (d.classRef === "type" && classUse === null)) classUse = d.classRef;
    }
    const lines = [`/* ${header} */`];
    lines.push(...importLinesFor(imports, importOrder, usedImports));
    const declOrder = decls.flatMap((x) => x.names);
    for (const m of [...siblings.keys()].sort()) {
      const names = siblings.get(m).sort((a, b) => declOrder.indexOf(a) - declOrder.indexOf(b));
      lines.push(importLine(names.map((n) => [n, byName.get(n).typeOnly]), `./${m}.js`));
    }
    if (classUse !== null) lines.push(importLine([[CLASS, classUse === "type"]], "./lowerer.js"));
    const bodies = members.map((d) => leads.get(d.name) + declText(text, d, needsExport.has(d.name) && !d.exported));
    const out = lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n";
    const file = join(LOWERING, `${mod}.ts`);
    written.push([file, out, classUse]);
  }

  const shell = rewriteShell(text, psf, importStmts, cls, byName, moduleOf, shellBlocks);
  checkSizes(written);
  for (const [file, out] of written) writeFileSync(file, out);
  writeFileSync(SRC, shell);
  repointImporters(byName, moduleOf);
  for (const [file, from, to] of COMMENT_FIXES) replaceOnce(file, from, to);
  for (const [file, out, classUse] of written) {
    console.log(`${String(out.split("\n").length - 1).padStart(5)}  ${relative(process.cwd(), file)}${classUse === "value" ? "  (imports Lowerer as a value)" : ""}`);
  }
  console.log(`${String(shell.split("\n").length - 1).padStart(5)}  ${SRC}`);
}

function lineSpan(sf, node) {
  const a = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const b = sf.getLineAndCharacterOfPosition(node.end).line + 1;
  return `${a}-${b}`;
}

/* The original imports a set of names needs, grouped by source in the
 * original's first-seen order. */
function importLinesFor(imports, importOrder, used) {
  const lines = [];
  for (const source of importOrder) {
    const names = [...imports.entries()].filter(([n, i]) => i.source === source && used.has(n));
    if (names.length === 0) continue;
    const ns = names.find(([, i]) => i.kind === "ns");
    if (ns) {
      if (names.length !== 1) throw new Error(`f4: namespace import ${source} mixed with named`);
      lines.push(`import ${ns[1].typeOnly ? "type " : ""}* as ${ns[0]} from "${source}";`);
      continue;
    }
    lines.push(importLine(names.map(([, i]) => [i.spec, i.typeOnly]), source));
  }
  return lines;
}

/* One named import: `import type { … }` when every name is a type,
 * otherwise `type ` in front of each type-only name. */
function importLine(names, spec) {
  const allType = names.every(([, t]) => t);
  const list = names.map(([n, t]) => (!allType && t ? `type ${n}` : n)).join(", ");
  return `import ${allType ? "type " : ""}{ ${list} } from "${spec}";`;
}

/* A declaration's leading comments, verbatim. The blank lines before them
 * are dropped (a module joins declarations with one). */
function leadOf(text, d) {
  const lead = text.slice(d.node.getFullStart(), d.node.getStart());
  if (!/^\s*\n/.test(lead)) {
    throw new Error(`f4: ${d.name}: text on the previous statement's last line would move with it`);
  }
  return lead.replace(/^[ \t]*\n(\s*\n)*/, "");
}

/* A declaration's verbatim text; `export ` goes in front of the
 * declaration keyword when a sibling or the class now imports it. */
function declText(text, d, addExport) {
  return (addExport ? "export " : "") + text.slice(d.node.getStart(), d.node.end);
}

/* lowerer.ts after the move: its text up to the end of the import block
 * with every import specifier the class no longer uses removed (a
 * statement left empty goes whole), then one import per new module for
 * the moved names the class uses, then the detached comment blocks that
 * belong here, then the class with its leading comments, verbatim. */
function rewriteShell(text, sf, importStmts, cls, byName, moduleOf, shellBlocks) {
  const lastImport = importStmts[importStmts.length - 1];
  const used = cls.importRefs;
  const edits = [];
  for (const s of importStmts) {
    const clause = s.importClause;
    const nb = clause.namedBindings;
    if (ts.isNamespaceImport(nb)) {
      if (!used.has(nb.name.text)) edits.push(wholeStatement(text, s));
      continue;
    }
    const els = nb.elements;
    const keep = els.filter((el) => used.has(el.name.text));
    if (keep.length === els.length) continue;
    if (keep.length === 0) {
      edits.push(wholeStatement(text, s));
      continue;
    }
    // The statement again with the kept specifiers, in its own layout (one
    // line, or one specifier per line with a trailing comma); the layout
    // is checked by rendering every specifier back to the original text.
    const render = (list) => {
      const kw = clause.isTypeOnly ? "import type" : "import";
      const from = s.moduleSpecifier.getText(sf);
      if (!s.getText(sf).includes("\n")) return `${kw} { ${list.map((e) => e.getText(sf)).join(", ")} } from ${from};`;
      return `${kw} {\n${list.map((e) => `  ${e.getText(sf)},`).join("\n")}\n} from ${from};`;
    };
    if (render(els) !== s.getText(sf)) throw new Error(`f4: import of ${s.moduleSpecifier.text} has a layout the codemod does not reproduce`);
    edits.push([s.getStart(sf), s.end, render(keep)]);
  }
  let head = text.slice(0, lastImport.end);
  for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) head = head.slice(0, a) + rep + head.slice(b);
  const groups = new Map(); // module → [name, typeOnly][]
  for (const d of byName.values()) {
    if (!cls.localRefs.has(d.name)) continue;
    const mod = moduleOf.get(d.name);
    if (!groups.has(mod)) groups.set(mod, []);
    for (const n of d.names) groups.get(mod).push([n, d.typeOnly]);
  }
  const order = Object.keys(MODULES);
  const added = [...groups.keys()]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .map((m) => importLine(groups.get(m), `./${m}.js`));
  const clsLead = text.slice(cls.node.getFullStart(), cls.node.getStart());
  if (!/^\s*\n/.test(clsLead)) throw new Error(`f4: ${CLASS}: text on the previous statement's last line`);
  // The class runs to the end of the file once the declarations after it
  // have moved; its text ends with one line break.
  const clsText = text.slice(cls.node.getStart(), cls.node.end) + "\n";
  const blocks = shellBlocks.map((b) => `${b}\n\n`).join("");
  return head + "\n" + added.join("\n") + "\n\n" + blocks + clsLead.replace(/^[ \t]*\n(\s*\n)*/, "") + clsText;
}

/* An import statement removed whole, with its line break. */
function wholeStatement(text, s) {
  let end = s.end;
  if (text[end] === "\n") end++;
  return [s.getStart(), end, ""];
}

/* Every new module within the ceiling: eslint.config.mjs's SIZE_CEILING,
 * lines counted as the max-lines rule counts them. */
function checkSizes(written) {
  const text = readFileSync("eslint.config.mjs", "utf8");
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error("f4: eslint.config.mjs: SIZE_CEILING not found");
  for (const [file, out] of written) {
    const n = out.split("\n").length - 1;
    if (n > ceiling) throw new Error(`f4: ${file} would be ${n} lines, over the ${ceiling}-line ceiling`);
  }
}

/* Every module under packages/ that imports lowerer.js: `Lowerer` stays
 * imported from it, every moved name is imported from its new module. An
 * `import("./lowerer.js").Name` type names the new module too. */
function repointImporters(byName, moduleOf) {
  const target = SRC.replace(/\.ts$/, ".js");
  const moduleOfName = new Map();
  for (const d of byName.values()) for (const n of d.names) moduleOfName.set(n, moduleOf.get(d.name));
  for (const file of walk("packages")) {
    if (file === SRC) continue;
    const text = readFileSync(file, "utf8");
    if (!text.includes("lowerer.js")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const edits = [];
    const specFor = (mod) => {
      const p = relative(dirname(file), join(LOWERING, `${mod}.js`));
      return p.startsWith(".") ? p : `./${p}`;
    };
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) continue;
      const specNode = s.moduleSpecifier;
      if (!specNode || join(dirname(file), specNode.text) !== target) continue;
      if (ts.isExportDeclaration(s)) throw new Error(`f4: ${file} re-exports lowerer; not handled`);
      const clause = s.importClause;
      if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) {
        throw new Error(`f4: ${file}: unexpected import shape of lowerer`);
      }
      const groups = new Map();
      for (const el of clause.namedBindings.elements) {
        const name = (el.propertyName ?? el.name).text;
        const mod = name === CLASS ? null : moduleOfName.get(name);
        if (mod === undefined) throw new Error(`f4: ${file} imports ${name}, which lowerer.ts does not declare`);
        if (!groups.has(mod)) groups.set(mod, []);
        groups.get(mod).push(el.getText(sf));
      }
      if (!groups.has(null) && groups.size === 0) continue;
      const lines = [...groups.entries()].map(([mod, els]) => {
        const p = mod === null ? specNode.text : specFor(mod);
        return `import ${clause.isTypeOnly ? "type " : ""}{ ${els.join(", ")} } from "${p}";`;
      });
      edits.push([s.getStart(sf), s.end, lines.join("\n")]);
    }
    const visit = (n) => {
      if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal) &&
          join(dirname(file), n.argument.literal.text) === target) {
        const q = n.qualifier;
        if (!q || !ts.isIdentifier(q)) throw new Error(`f4: ${file}: unexpected import() type of lowerer`);
        const mod = q.text === CLASS ? null : moduleOfName.get(q.text);
        if (mod === undefined) throw new Error(`f4: ${file}: import("…lowerer.js").${q.text} names no declaration`);
        if (mod !== null) {
          const lit = n.argument.literal;
          edits.push([lit.getStart(sf), lit.end, JSON.stringify(specFor(mod))]);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    // Only an import of nothing but `Lowerer` (an edit that rewrites the
    // statement to itself) leaves the file unchanged.
    let out = text;
    for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + rep + out.slice(b);
    if (/lowerer\.js["']/.test(out)) {
      const left = out.split("\n").filter((l) => /lowerer\.js["']/.test(l));
      for (const l of left) {
        if (!/^import (type )?\{ [^}]*\} from "[./]*(frontend\/lowering\/)?lowerer\.js";$/.test(l) &&
            !/^import (type )?\{$/.test(l) && !/^\} from /.test(l)) {
          throw new Error(`f4: ${file} names lowerer.js outside a static import: ${l}`);
        }
      }
    }
    if (out !== text) {
      writeFileSync(file, out);
      console.log(`f4: repointed imports in ${file}`);
    }
  }
}

function* walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "dist") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) yield* walk(p);
    else if (/\.(ts|mts|cts)$/.test(ent.name) && !ent.name.endsWith(".d.ts")) yield p;
  }
}

function replaceOnce(file, from, to) {
  const text = readFileSync(file, "utf8");
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`f4: ${file}: expected exactly one ${JSON.stringify(from)}`);
  writeFileSync(file, text.slice(0, i) + to + text.slice(i + from.length));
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

/* Is `n` (an identifier inside a declaration) in a type position: under a
 * type node, a type alias or interface, so the reference is erased? */
function inTypePosition(n) {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isTypeNode(p) && !ts.isExpressionWithTypeArguments(p)) return true;
    if (ts.isExpressionWithTypeArguments(p)) {
      // `implements X` is a type; `extends X` of a class is a value
      const clause = p.parent;
      return ts.isHeritageClause(clause) && (clause.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(clause.parent));
    }
    if (ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) return true;
    if (ts.isSourceFile(p)) return false;
  }
  return false;
}

/* The original imports (local name → { source, typeOnly, kind, spec: the
 * specifier as written, `a as b` for a renamed one }), the import
 * statements, the class, and the moved top-level declarations with their
 * references: other moved declarations (localRefs), imports (importRefs),
 * and the class (classRef: "value" if any reference is a value one,
 * "type" if all are erased, null if none). */
function collect(sf, checker) {
  const imports = new Map();
  const importOrder = [];
  const importStmts = [];
  const importDeclOf = new Map(); // symbol declaration node → imported name
  const decls = [];
  let cls = null;
  const declOfNode = new Map(); // top-level statement → decl record
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      if (decls.length > 0 || cls) throw new Error(`f4: an import after a declaration: ${s.getText(sf)}`);
      importStmts.push(s);
      const source = s.moduleSpecifier.text;
      if (!importOrder.includes(source)) importOrder.push(source);
      const clause = s.importClause;
      if (!clause || clause.name) throw new Error(`f4: unexpected import shape: ${s.getText(sf)}`);
      const nb = clause.namedBindings;
      if (ts.isNamespaceImport(nb)) {
        imports.set(nb.name.text, { source, typeOnly: clause.isTypeOnly, kind: "ns" });
        importDeclOf.set(nb, nb.name.text);
      } else {
        for (const el of nb.elements) {
          const prior = imports.get(el.name.text);
          if (prior && prior.source !== source) throw new Error(`f4: ${el.name.text} imported twice`);
          const typeOnly = clause.isTypeOnly || el.isTypeOnly;
          // the same name imported twice from one source: a value import wins
          const spec = el.propertyName ? `${el.propertyName.text} as ${el.name.text}` : el.name.text;
          imports.set(el.name.text, { source, typeOnly: prior ? prior.typeOnly && typeOnly : typeOnly, kind: "named", spec });
          importDeclOf.set(el, el.name.text);
        }
      }
      continue;
    }
    let names;
    let typeOnly = false;
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) names = [s.name.text];
    else if (ts.isVariableStatement(s)) {
      names = s.declarationList.declarations.map((d) => {
        if (!ts.isIdentifier(d.name)) throw new Error(`f4: destructuring top-level variable not handled: ${d.getText(sf)}`);
        return d.name.text;
      });
    } else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) {
      names = [s.name.text];
      typeOnly = true;
    } else throw new Error(`f4: unexpected top-level ${ts.SyntaxKind[s.kind]} (a side effect cannot move safely)`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const d = { name: names.join(","), names, node: s, exported, typeOnly, localRefs: new Set(), importRefs: new Set(), classRef: null };
    declOfNode.set(s, d);
    if (ts.isClassDeclaration(s) && s.name.text === CLASS) {
      if (cls) throw new Error(`f4: two ${CLASS} classes`);
      cls = d;
    } else decls.push(d);
  }
  if (!cls) throw new Error(`f4: class ${CLASS} not found`);
  const topOf = (node) => {
    let n = node;
    while (n && n.parent !== sf) n = n.parent;
    return n;
  };
  for (const d of [...decls, cls]) {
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
            if (!owner || owner === d || !isTopLevelBinding(decl, top)) continue;
            if (owner === cls) {
              const kind = inTypePosition(n) ? "type" : "value";
              if (d.classRef !== "value") d.classRef = kind;
            } else d.localRefs.add(owner.name);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(d.node);
  }
  return { imports, importOrder, importStmts, decls, cls };
}

/* The declaration IS the top-level binding (the function, class,
 * interface or type itself, or one of the variable statement's
 * declarators), not something nested in it. */
function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

/* Nothing in a moved declaration may run at module load against another
 * module's binding (see the header). */
function checkLoadSafe(d, imports, decls) {
  const s = d.node;
  const topNames = new Set([...imports.keys(), CLASS, ...decls.flatMap((x) => x.names)]);
  // Identifiers evaluated at load time: not inside a function-like body,
  // not in a type position.
  const loadTimeRefs = (root) => {
    const out = [];
    const visit = (n) => {
      if (ts.isFunctionLike(n) && n !== root) return;
      if (ts.isIdentifier(n) && topNames.has(n.text) && !inTypePosition(n) && !isNameSlot(n)) out.push(n.text);
      ts.forEachChild(n, visit);
    };
    visit(root);
    return out;
  };
  if (ts.isVariableStatement(s)) {
    for (const v of s.declarationList.declarations) {
      const refs = v.initializer ? loadTimeRefs(v.initializer) : [];
      if (refs.length > 0) throw new Error(`f4: ${d.name}: its initializer reads ${refs.join(", ")} at module load`);
    }
  } else if (ts.isClassDeclaration(s)) {
    checkClassShape(d);
    for (const h of s.heritageClauses ?? []) {
      for (const t of h.types) {
        if (!ts.isIdentifier(t.expression) || topNames.has(t.expression.text) || !["Error", "TypeError", "RangeError"].includes(t.expression.text)) {
          throw new Error(`f4: ${d.name}: heritage clause ${t.getText()} is not a builtin error class`);
        }
      }
    }
  }
}

/* A property name, a property access's name, a declaration's own name:
 * an identifier that is no reference. */
function isNameSlot(n) {
  const p = n.parent;
  if (!p) return false;
  if (ts.isPropertyAccessExpression(p) && p.name === n) return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p)) && p.name === n) return true;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p)) && p.name === n) return true;
  return false;
}

/* No static members, decorators or computed member names: the class's
 * definition evaluates nothing from another module. */
function checkClassShape(d) {
  const s = d.node;
  if (ts.canHaveDecorators(s) && (ts.getDecorators(s) ?? []).length > 0) throw new Error(`f4: ${d.name} is decorated`);
  for (const m of s.members) {
    if ((ts.getModifiers(m) ?? []).some((x) => x.kind === ts.SyntaxKind.StaticKeyword) || ts.isClassStaticBlockDeclaration(m)) {
      throw new Error(`f4: ${d.name} has a static member`);
    }
    if (ts.canHaveDecorators(m) && (ts.getDecorators(m) ?? []).length > 0) throw new Error(`f4: ${d.name} has a decorated member`);
    if (m.name && ts.isComputedPropertyName(m.name)) throw new Error(`f4: ${d.name} has a computed member name`);
  }
}

function checkClassLoadSafe(cls) {
  if ((cls.node.heritageClauses ?? []).length > 0) throw new Error(`f4: ${CLASS} has a heritage clause`);
  checkClassShape(cls);
}

main();

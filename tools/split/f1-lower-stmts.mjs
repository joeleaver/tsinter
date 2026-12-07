#!/usr/bin/env node
/* Unit F1 of the oversize-file split: lower-stmts.ts (~9.4k lines) becomes
 * the `stmts/` directory, one module per responsibility.
 *
 * A PURE MOVE. Every top-level declaration is copied verbatim, with its
 * leading comments, from the TypeScript AST span of the original file. The
 * only edits are around the declarations, never inside them:
 *   - each module gets a header comment and the imports its declarations
 *     use (the original import specifiers, re-pathed one level down, plus
 *     the sibling modules that hold the other moved declarations);
 *   - a declaration another module now uses gets an `export ` keyword;
 *   - every importer of lower-stmts.ts is repointed at the module that now
 *     holds each name, and lower-stmts.ts is deleted (no barrel);
 *   - eslint.config.mjs's SIZE_PENDING list drops lower-stmts.ts and, in
 *     its place, lists each new module still over the size ceiling, with
 *     its reason from OVERSIZE_REASONS (a module over the ceiling without
 *     a reason there is refused).
 *
 * References are resolved with the type checker (one-file program), so a
 * local that shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/f1-lower-stmts.mjs
 * It refuses if a top-level declaration of lower-stmts.ts is not assigned
 * to a module, or a module name is unknown. On a tree where the split is
 * already applied (lower-stmts.ts gone, stmts/ present) it does nothing.
 * `--graph` prints the cross-declaration reference graph and exits.
 */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname, relative } from "node:path";

const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "lower-stmts.ts");
const OUT_DIR = join(LOWERING, "stmts");

/* Module name → its header comment and the declarations it holds (by the
 * top-level name; a variable statement is named by its declarators joined
 * with commas). Declarations keep their original relative order. */
const MODULES = {
  "dispatch": {
    header: "The statement dispatch: lowerStmts (a statement list, with its\n * per-statement PoisonError fence) and lowerStmt (one statement), plus\n * the scoped block.",
    decls: ["lowerStmts", "lowerScopedBlock", "lowerStmt"],
  },
  "control-flow": {
    header: "Control flow beside the dispatch: labeled statements, jumps that\n * cross a finally (the fence), try/catch/finally, the C-style for loop,\n * and the never-return note.",
    decls: ["rejectJumpCrossingFinally", "lowerLabeled", "lowerTry", "lowerForStatement", "noteNeverReturn"],
  },
  "hoisting": {
    header: "Forward declarations and hoisting: TDZ boxes for forward captures,\n * hoisted function declarations, `var` hoisting, and blocked-binding\n * poisoning.",
    decls: [
      "TDZ_KINDS", "predeclareForwardCapture", "predeclareForwardFnDecl", "isVarDeclared",
      "hostVariableDeclarationOf", "hostIsVar", "forOfVarTarget", "varBindingType", "hoistVarBinding",
      "predeclareForwardVar", "noteBlockedBindings", "isBlockedBinding",
    ],
  },
  "destructure-common": {
    header: "Helpers shared by destructuring declarations and assignments: the\n * undefined/null source checks and Node's TypeError messages, parameter\n * pattern guards, pattern key names and static string sources.",
    decls: [
      "undefDestrCheck", "undefDestrGuard", "renderDestrSource", "destructureNullishMessage",
      "destructurePatternMessage", "paramPatternGuards", "patternBindingType", "patternKeyNameOf",
      "checkerStringSource", "staticStringPattern", "checkBindingElement",
    ],
  },
  "var-statement": {
    header: "Variable statements and declaration lists: the statement-level entry\n * (module TDZ flags, numeric-iterator and matchAll-drain declarations),\n * the declaration list, and provenance-elided constants.",
    decls: [
      "pureAnnotatedDeadConst", "provenanceElidedConstDecl", "lowerVarStatement", "withModuleTdzFlags",
      "numericIteratorSourceOf", "lowerNumericIteratorDecl", "lowerMatchAllDrainDecl", "lowerVarDeclList",
      "forInitCaptured",
    ],
  },
  "var-decl": {
    header: "One variable declaration with a plain identifier name (lowerVarDecl).",
    decls: ["jsLetAssignedUnion", "lowerVarDecl"],
  },
  "destructuring-decl": {
    header: "Destructuring declarations: the entry (lowerDestructuringDecl) and the\n * stdlib-global token destructure.",
    decls: ["lowerDestructuringDecl", "TOKEN_OPAQUE_GLOBALS", "CONSOLE_CALL_MEMBERS", "findLocalRef", "stdlibGlobalTokenDestructure"],
  },
  "binding-pattern": {
    header: "One binding-pattern level of a destructuring declaration\n * (lowerBindingPattern).",
    decls: ["lowerBindingPattern"],
  },
  "binding-defaults": {
    header: "The values a binding-pattern element binds: defaults (applied on the\n * undefined arm), array positions, tuple tails and object rests.",
    decls: [
      "applyBindingDefault", "undefArmDefault", "arrayPositionDefault", "arrayPositionDefaultValue",
      "tupleRestValue", "tupleTailValue", "objectRestValue",
    ],
  },
  "jsval-patterns": {
    header: "Destructuring through the JS engine: the engine pattern spec, jsval\n * binding patterns and their targets, and jsval destructuring-assignment\n * chains.",
    decls: [
      "transportableDefaultText", "enginePatternSpec", "lowerJsvalBindingPattern", "jsvalFlavoredType",
      "bindPatternTarget", "islandRunnablePattern", "lowerJsvalDestructuringChain",
    ],
  },
  "switch": {
    header: "switch statements: clause TDZ, hoisted function declarations in\n * clauses, the discriminant, and the union switch.",
    decls: ["switchClauseTdz", "hoistSwitchFnDecls", "armSwitchDisc", "lowerSwitch", "lowerUnionSwitch"],
  },
  "expr-statement": {
    header: "Expression statements (lowerExprStatement) and the void-ternary\n * statement form.",
    decls: ["lowerVoidTernaryStatement", "lowerExprStatement"],
  },
  "expr-statement-helpers": {
    header: "The arms lowerExprStatement delegates to: delete statements, nullish\n * member assignment, assignment-target binding, compound and\n * increment/decrement targets, and dropped pure stdlib calls.",
    decls: [
      "lowerDeleteStatement", "pureMemberChain", "noAccessor", "lowerMemberNullishAssign",
      "mayWriteBindings", "stablePart", "bindAssignTargetParts", "droppedPureStdlibStatement",
      "PURE_PROTOTYPE_METHODS", "lowerIncDecToTarget", "lowerCompoundToTarget",
    ],
  },
  "cjs-exports": {
    header: "CommonJS export statements (`module.exports = …`, `exports.x = …`)\n * and the __esModule stamp.",
    decls: ["isEsModuleStamp", "lowerCjsExportStatement", "lowerCjsSingleValueExport"],
  },
  "destructuring-assign": {
    header: "Destructuring assignments: the entries and the object-pattern walk\n * (destructuringAssignInto).",
    decls: ["lowerDestructuringAssign", "destrSpellingOf", "lowerDestructuringAssignParts", "destructuringAssignInto"],
  },
  "destructuring-assign-targets": {
    header: "Destructuring-assignment targets: one target, one object-pattern\n * piece, and the array-pattern walk.",
    decls: ["lowerAssignTargetInto", "destructAssignPiece", "lowerArrayAssignInto"],
  },
  "for-of": {
    header: "for-of: the entry, the not-iterable check, live tuple reads, and the\n * main iterable dispatch (lowerForOfImpl0).",
    decls: ["lowerForOf", "notIterableCheck", "iterableSpelling", "liveTuples", "lowerForOfImpl", "lowerForOfImpl0"],
  },
  "for-of-iterators": {
    header: "for-of over specific iterables: bytes, stored numeric iterators,\n * matchAll, class iterators and strings.",
    decls: [
      "lowerForOfBytes", "lowerForOfStoredNumericIterator", "directMatchAllCallOf", "lowerForOfMatchAll",
      "lowerForOfClassIterator", "lowerForOfString",
    ],
  },
  "for-of-dynamic": {
    header: "for-of over dynamic values and island (JS engine) iterables.",
    decls: ["forOfSpelling", "lowerForOfDyn", "lowerForOfIsland"],
  },
  "for-in": {
    header: "for-in: the entry, over record keys, and over arrays.",
    decls: ["lowerForIn", "lowerForInOverKeys", "lowerForInArray"],
  },
  "for-await": {
    header: "for-await over process.stdin and Readable streams.",
    decls: ["lowerForAwaitStdin", "lowerForAwaitReadable"],
  },
};

/* Comments elsewhere that name lower-stmts: each exact text is replaced
 * so the comment names the module that now holds the code. */
const COMMENT_FIXES = [
  ["packages/compiler/src/frontend/lowering/lowerer.ts", "(lower-stmts.ts jsLetAssignedUnion)", "(stmts/var-decl.ts jsLetAssignedUnion)"],
  ["packages/compiler/src/frontend/lowering/tuple-length.ts", "(predeclareForwardCapture, lower-stmts.ts)", "(predeclareForwardCapture, stmts/hoisting.ts)"],
  ["packages/compiler/src/frontend/lowering/lower-exprs.ts", "(bindAssignTargetParts, lower-stmts.ts)", "(bindAssignTargetParts, stmts/expr-statement-helpers.ts)"],
  ["packages/compiler/src/frontend/lowering/lower-exprs.ts", "(lower-stmts.ts bindAssignTargetParts)", "(stmts/expr-statement-helpers.ts bindAssignTargetParts)"],
  ["packages/compiler/src/frontend/lowering/lower-builtins.ts", "for-of head (lower-stmts\n", "for-of head (stmts/for-of.ts\n"],
  ["packages/compiler/src/frontend/lowering/lower-server.ts", "assignment — lower-stmts\n", "assignment — stmts/expr-statement.ts\n"],
  ["packages/compiler/src/frontend/lowering/lower-server.ts", "routed from lower-stmts' property-assignment", "routed from stmts/expr-statement.ts's property-assignment"],
  ["tests/harness/wasm-differential.test.ts", "(lower-stmts.ts's own lowerForOfMatchAll)", "(stmts/for-of-iterators.ts's own lowerForOfMatchAll)"],
  ["SEMANTICS.md", "see lower-stmts.ts's per-statement PoisonError", "see stmts/dispatch.ts's per-statement PoisonError"],
  ["packages/compiler/test/wasm-emitter.test.ts", "a change to lower-stmts.ts's synthesis", "a change to stmts/jsval-patterns.ts's synthesis"],
];

/* Modules that stay over eslint.config.mjs's SIZE_CEILING after the move,
 * and why: each becomes a SIZE_PENDING entry with this as its comment. */
const OVERSIZE_REASONS = {
  "binding-pattern": "one 741-line function; split in unit X4 (array/object arms), not a pure move",
};

/* Tests that pin a source file by path and an anchor text in it: each
 * lower-stmts.ts path is repointed at the module holding the anchor. */
const PINNED_TESTS = ["tests/harness/wasm-differential.test.ts"];

function main() {
  if (!existsSync(SRC)) {
    if (existsSync(OUT_DIR)) {
      console.log("f1: already applied (lower-stmts.ts is gone, stmts/ exists); nothing to do");
      return;
    }
    throw new Error(`f1: ${SRC} not found; run from the repo root`);
  }
  if (existsSync(OUT_DIR)) throw new Error(`f1: ${OUT_DIR} exists beside lower-stmts.ts; start from a fresh checkout`);
  const text = readFileSync(SRC, "utf8");
  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(SRC);
  const { imports, importOrder, decls } = collect(psf, checker);
  if (process.argv.includes("--graph")) {
    for (const d of decls) console.log(`${d.name} -> ${[...d.localRefs].join(" ")}`);
    return;
  }

  // Assign every declaration to exactly one module.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`f1: ${n} assigned twice`);
      moduleOf.set(n, mod);
    }
  }
  const byName = new Map(decls.map((d) => [d.name, d]));
  for (const n of moduleOf.keys()) if (!byName.has(n)) throw new Error(`f1: ${n} is not a top-level declaration`);
  for (const d of decls) if (!moduleOf.has(d.name)) throw new Error(`f1: ${d.name} is not assigned to a module`);

  // A declaration used from another module must be exported.
  const needsExport = new Set();
  for (const d of decls) {
    for (const r of d.localRefs) if (moduleOf.get(r) !== moduleOf.get(d.name)) needsExport.add(r);
  }

  const written = [];
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [mod, { header }] of Object.entries(MODULES)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod);
    const usedImports = new Set();
    const siblings = new Map(); // module → names
    for (const d of members) {
      for (const i of d.importRefs) usedImports.add(i);
      for (const r of d.localRefs) {
        const m = moduleOf.get(r);
        if (m === mod) continue;
        if (!siblings.has(m)) siblings.set(m, []);
        for (const n of byName.get(r).names) if (!siblings.get(m).includes(n)) siblings.get(m).push(n);
      }
    }
    const lines = [`/* ${header} */`];
    // Original imports, grouped by source in the original's first-seen order.
    for (const source of importOrder) {
      const names = [...imports.entries()].filter(([n, i]) => i.source === source && usedImports.has(n));
      if (names.length === 0) continue;
      const spec = repath(source);
      const ns = names.find(([, i]) => i.kind === "ns");
      if (ns) {
        if (names.length !== 1) throw new Error(`f1: namespace import ${source} mixed with named`);
        lines.push(`import ${ns[1].typeOnly ? "type " : ""}* as ${ns[0]} from "${spec}";`);
        continue;
      }
      const allType = names.every(([, i]) => i.typeOnly);
      const list = names.map(([n, i]) => (!allType && i.typeOnly ? `type ${n}` : n)).join(", ");
      lines.push(`import ${allType ? "type " : ""}{ ${list} } from "${spec}";`);
    }
    for (const m of [...siblings.keys()].sort()) {
      lines.push(`import { ${siblings.get(m).join(", ")} } from "./${m}.js";`);
    }
    const bodies = members.map((d) => declText(text, d, needsExport.has(d.name) && !d.exported));
    const out = lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n";
    const file = join(OUT_DIR, `${mod}.ts`);
    writeFileSync(file, out);
    written.push([file, out.split("\n").length - 1]);
  }

  repointImporters(byName, moduleOf);
  for (const [file, from, to] of COMMENT_FIXES) replaceOnce(file, from, to);
  repointPinnedTests();
  updateSizeGuard(written);
  rmSync(SRC);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
}

/* A source specifier of lower-stmts.ts, as seen from stmts/. */
function repath(spec) {
  if (!spec.startsWith(".")) return spec;
  let r = relative(OUT_DIR, join(LOWERING, spec));
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/* A declaration's verbatim text with its leading comments. The blank
 * lines before it are dropped (the module joins declarations with one);
 * `export ` goes in front of the declaration keyword when a sibling now
 * imports it. */
function declText(text, d, addExport) {
  const lead = text.slice(d.node.getFullStart(), d.node.getStart());
  if (!/^\s*\n/.test(lead) && d.node.getFullStart() !== 0) {
    throw new Error(`f1: ${d.name}: text on the previous declaration's last line would move with it`);
  }
  const body = text.slice(d.node.getStart(), d.node.end);
  return lead.replace(/^[ \t]*\n(\s*\n)*/, "") + (addExport ? "export " : "") + body;
}

/* Every module under packages/ that imports lower-stmts.js gets one
 * import per new module instead. */
function repointImporters(byName, moduleOf) {
  const target = SRC.replace(/\.ts$/, ".js");
  const moduleOfName = new Map();
  for (const d of byName.values()) for (const n of d.names) moduleOfName.set(n, moduleOf.get(d.name));
  for (const file of walk("packages")) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("lower-stmts.js")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const edits = [];
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) continue;
      const specNode = s.moduleSpecifier;
      if (!specNode || join(dirname(file), specNode.text) !== target) continue;
      if (ts.isExportDeclaration(s)) throw new Error(`f1: ${file} re-exports lower-stmts; not handled`);
      const clause = s.importClause;
      if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) {
        throw new Error(`f1: ${file}: unexpected import shape of lower-stmts`);
      }
      const groups = new Map();
      for (const el of clause.namedBindings.elements) {
        const name = (el.propertyName ?? el.name).text;
        const mod = moduleOfName.get(name);
        if (!mod) throw new Error(`f1: ${file} imports ${name}, which lower-stmts does not declare`);
        if (!groups.has(mod)) groups.set(mod, []);
        groups.get(mod).push(el.getText(sf));
      }
      const base = relative(dirname(file), OUT_DIR);
      const lines = [...groups.entries()].map(([mod, els]) => {
        const p = `${base.startsWith(".") ? base : `./${base}`}/${mod}.js`;
        return `import ${clause.isTypeOnly ? "type " : ""}{ ${els.join(", ")} } from "${p}";`;
      });
      edits.push([s.getStart(sf), s.end, lines.join("\n")]);
    }
    if (edits.length === 0) continue;
    let out = text;
    for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + rep + out.slice(b);
    writeFileSync(file, out);
    console.log(`f1: repointed imports in ${file}`);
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
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`f1: ${file}: expected exactly one ${JSON.stringify(from)}`);
  writeFileSync(file, text.slice(0, i) + to + text.slice(i + from.length));
}

/* `{ file: ".../lower-stmts.ts", anchor: "..." }` pins: the file becomes
 * the stmts/ module whose text holds the anchor. */
function repointPinnedTests() {
  const mods = Object.keys(MODULES).map((m) => [m, readFileSync(join(OUT_DIR, `${m}.ts`), "utf8")]);
  for (const file of PINNED_TESTS) {
    let text = readFileSync(file, "utf8");
    const re = /file: "packages\/compiler\/src\/frontend\/lowering\/lower-stmts\.ts",(\s*)anchor: ("(?:[^"\\]|\\.)*")/g;
    let n = 0;
    text = text.replace(re, (_, ws, anchorLit) => {
      const anchor = JSON.parse(anchorLit);
      const hits = mods.filter(([, t]) => t.includes(anchor));
      if (hits.length !== 1) throw new Error(`f1: ${file}: anchor ${anchorLit} found in ${hits.length} modules`);
      n++;
      return `file: "${OUT_DIR}/${hits[0][0]}.ts",${ws}anchor: ${anchorLit}`;
    });
    if (n === 0) throw new Error(`f1: ${file}: no lower-stmts.ts pin found`);
    writeFileSync(file, text);
  }
}

/* eslint.config.mjs's SIZE_PENDING: the lower-stmts.ts entry is replaced
 * by one entry per module still over SIZE_CEILING (lines counted as the
 * max-lines rule counts them, as the guard does). */
function updateSizeGuard(written) {
  const file = "eslint.config.mjs";
  const text = readFileSync(file, "utf8");
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error(`f1: ${file}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(text)?.[1];
  if (!root) throw new Error(`f1: ${file}: SIZE_ROOT not found`);
  const entries = [];
  for (const [path, n] of written) {
    const mod = relative(OUT_DIR, path).replace(/\.ts$/, "");
    if (n <= ceiling) {
      if (OVERSIZE_REASONS[mod]) throw new Error(`f1: ${mod} is ${n} lines, within the ceiling; drop its OVERSIZE_REASONS entry`);
      continue;
    }
    if (!OVERSIZE_REASONS[mod]) throw new Error(`f1: ${mod} is ${n} lines, over the ${ceiling}-line ceiling, with no OVERSIZE_REASONS entry`);
    entries.push(`  // ${OVERSIZE_REASONS[mod]}\n  "${relative(root, path)}",\n`);
  }
  replaceOnce(file, `  "${relative(root, SRC)}",\n`, entries.join(""));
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

/* The original imports (name → { source, typeOnly, kind }) and the
 * top-level declarations with their verbatim text and their references. */
function collect(sf, checker) {
  const imports = new Map();
  const importOrder = [];
  const importDeclOf = new Map(); // symbol declaration node → imported name
  const decls = [];
  const declOfNode = new Map(); // top-level statement → decl record
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      const source = s.moduleSpecifier.text;
      if (!importOrder.includes(source)) importOrder.push(source);
      const clause = s.importClause;
      if (!clause || clause.name) throw new Error(`f1: unexpected import shape: ${s.getText(sf)}`);
      const nb = clause.namedBindings;
      if (ts.isNamespaceImport(nb)) {
        imports.set(nb.name.text, { source, typeOnly: clause.isTypeOnly, kind: "ns" });
        importDeclOf.set(nb, nb.name.text);
      } else {
        for (const el of nb.elements) {
          if (el.propertyName) throw new Error(`f1: renamed import not handled: ${el.getText(sf)}`);
          const prior = imports.get(el.name.text);
          if (prior && prior.source !== source) throw new Error(`f1: ${el.name.text} imported twice`);
          imports.set(el.name.text, { source, typeOnly: clause.isTypeOnly || el.isTypeOnly, kind: "named" });
          importDeclOf.set(el, el.name.text);
        }
      }
      continue;
    }
    let names;
    if (ts.isFunctionDeclaration(s)) names = [s.name.text];
    else if (ts.isVariableStatement(s)) names = s.declarationList.declarations.map((d) => d.name.text);
    else throw new Error(`f1: unexpected top-level ${ts.SyntaxKind[s.kind]}`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const d = { name: names.join(","), names, node: s, exported, localRefs: new Set(), importRefs: new Set() };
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
        let sym = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n
          ? checker.getShorthandAssignmentValueSymbol(n.parent)
          : checker.getSymbolAtLocation(n);
        for (const decl of sym?.declarations ?? []) {
          if (importDeclOf.has(decl)) d.importRefs.add(importDeclOf.get(decl));
          else {
            const top = topOf(decl);
            const owner = top && declOfNode.get(top);
            if (owner && owner !== d && isTopLevelBinding(decl, top)) d.localRefs.add(owner.name);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(d.node);
  }
  return { imports, importOrder, decls };
}

/* The declaration IS the top-level binding (the function itself, or one
 * of the variable statement's declarators), not something nested in it. */
function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

main();

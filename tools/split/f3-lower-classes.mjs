#!/usr/bin/env node
/* Unit F3 of the oversize-file split: lower-classes.ts (~6.5k lines)
 * becomes the `classes/` directory, one module per responsibility.
 *
 * A PURE MOVE. Every top-level declaration is copied verbatim, with its
 * leading comments, from the TypeScript AST span of the original file. The
 * only edits are around the declarations, never inside them:
 *   - each module gets a header comment and the imports its declarations
 *     use (the original import specifiers, re-pathed one level down, plus
 *     the sibling modules that hold the other moved declarations; a
 *     sibling interface is imported with `type`);
 *   - a declaration another module now uses gets an `export ` keyword;
 *   - every importer of lower-classes.ts is repointed at the module that
 *     now holds each name, and lower-classes.ts is deleted (no barrel);
 *   - comments elsewhere that name lower-classes are repointed at the
 *     module now holding the code they mean (COMMENT_FIXES);
 *   - eslint.config.mjs's SIZE_PENDING list drops lower-classes.ts and, in
 *     its place, lists each new module still over the size ceiling, with
 *     its reason from OVERSIZE_REASONS (a module over the ceiling without
 *     a reason there is refused).
 *
 * References are resolved with the type checker (one-file program), so a
 * local that shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/f3-lower-classes.mjs
 * It refuses if a top-level declaration of lower-classes.ts is not
 * assigned to a module, or a module name is unknown. On a tree where the
 * split is already applied (lower-classes.ts gone, classes/ present) it
 * does nothing. `--graph` prints the cross-declaration reference graph
 * and exits.
 */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname, relative } from "node:path";

const LOWERING = "packages/compiler/src/frontend/lowering";
const SRC = join(LOWERING, "lower-classes.ts");
const OUT_DIR = join(LOWERING, "classes");

/* Module name → its header comment and the declarations it holds (by the
 * top-level name; a variable statement is named by its declarators joined
 * with commas). Declarations keep their original relative order. */
const MODULES = {
  "class-info": {
    header: "The class records the lowerer keeps per class: ClassInfo (shape,\n * hierarchy, members and lowering state), a decorated class's\n * ClassDecorationInfo, and a generic class's GenericClassInfo.",
    decls: ["ClassInfo", "ClassDecorationInfo", "GenericClassInfo"],
  },
  "builtin-bases": {
    header: "The runtime-provided base classes (the builtin Error hierarchy,\n * node:events EventEmitter, node:stream): their eagerly registered\n * ClassInfos, the value-symbol lookups that resolve to them, and the\n * inherited-constructor tests for program classes that extend them.",
    decls: [
      "registerBuiltinErrorClasses", "registerBuiltinEmitterClass", "registerBuiltinStreamClasses",
      "builtinStreamInfoOf", "builtinEmitterInfoOf", "builtinErrorInfoOf", "EMITTER_API_MEMBERS",
      "inheritsBuiltinErrorCtor", "inheritsBuiltinEmitterCtor", "inheritsBuiltinStreamCtor",
    ],
  },
  "decorators": {
    header: "Class decorators: the decorator nodes, the legacy-decorator refusal\n * (S136), guaranteed decoration throws and their fence, and the\n * post-collection analysis and %init lowering of a decorated class.",
    decls: [
      "decoratorNodesOf", "firstDecoratorOf", "refuseLegacyDecorators", "ambientDecoratorThrowNameOf",
      "guaranteedDecorationThrow", "analyzeClassDecoration", "lowerClassDecoration", "fenceDecorationThrows",
    ],
  },
  "shape": {
    header: "Class shape collection: the entry (collectClassShape) and the\n * field and member analyses its walk (shape-inner.ts) consults:\n * late-bound symbol keys, JS field inference, the instance member names\n * of S138, dynamic-field admission and generic field initializers.",
    decls: [
      "lateBoundKeySymOf", "symbolSlotReturnType", "undefArmedFieldType", "classInstanceMemberNames",
      "assignsThisMemberConditionally", "errorDynLossy", "declaresStaticNameOrLength", "collectClassShape",
      "isAnonymousDefaultClass", "abstractMemberSignature", "isThisMethodRead", "classReassignsDynamically",
      "classInitsEmptyLiteral", "genericFieldFnNodeOf", "dynClassFieldAdmitted",
    ],
  },
  "shape-inner": {
    header: "The class shape walk itself (collectClassShapeInner): fields,\n * methods, accessors, statics and the constructor ABI of one class\n * declaration or expression, registered as its ClassInfo.",
    decls: ["collectClassShapeInner"],
  },
  "generics": {
    header: "Generic classes and generic methods: instantiation on demand\n * (genericClassInstanceType), lowering under an instantiation's\n * bindings, and statically dispatched generic method calls with their\n * `return this` narrowing.",
    decls: [
      "genericClassInstanceType", "withInstanceBindings", "genericIfaceBindingKeepsClass",
      "lowerClassGenericMethodCall", "thisReturnNarrow", "deferredExtends", "returnsOnlyThis",
    ],
  },
  "hierarchy": {
    header: "The single-inheritance class graph at compile time: nearest\n * declarers of static, instance and generic members, the\n * devirtualization tests (overrides and shadows below a class), exact\n * receiver classes, upcasts, and accessor calls.",
    decls: [
      "findStaticOn", "staticShadowBelow", "findGenericStaticOn", "findMethodOn", "isSubclassOf",
      "inHierarchy", "overrideBelow", "findGenericMethodOn", "genericOverrideBelow", "exactInstanceClassOf",
      "upcastTo", "superBaseOf", "accessorCall",
    ],
  },
  "statics": {
    header: "The static side of a class: static field initializers and blocks,\n * the class taken as a value, static field reads, and static method\n * calls and member access on the class name or a class value.",
    decls: [
      "lowerStaticFieldInits", "lowerStaticFieldInitsInner", "staticMethodValue", "classValueRef",
      "ctorAbiEquals", "lowerStaticFieldRead", "exactClassOfReceiver", "lowerStaticMethodCall",
      "classValueIsExactlyOwn", "staticCallOn", "lowerClassValueProperty",
    ],
  },
  "class-expressions": {
    header: "Class expressions: NamedEvaluation's `.name`, collection on first\n * encounter, the expression's value, and the class a property-assignment\n * binding (`exports.I = class {…}`) pins.",
    decls: [
      "namedEvaluationName", "lowerClassExpressionInfo", "lowerClassExpression", "propertyAssignedClassInfoOf",
      "enclosingTopLevelClassAssignment", "countAssignmentsTo",
    ],
  },
  "members": {
    header: "Member lowering: a class's methods, accessors and static methods as\n * module functions, member names, and synthesized throwing setters.",
    decls: [
      "mixinForwardingCtor", "lowerClassMembers", "classMemberNameOf", "lowerClassMethodMember",
      "lowerClassMethodBodyAs", "lowerClassMethodMemberInner", "lowerStaticMethod", "throwingSetterFn",
    ],
  },
  "constructors": {
    header: "Constructors: the `%C.constructor` function (synthesized when\n * absent), field and parameter-property initializers, and a derived\n * constructor's body around its super() call.",
    decls: [
      "lowerClassCtor", "lowerClassCtorInner", "fieldInitStmts", "paramPropInitStmts", "lowerDerivedCtorBody",
      "commaOperandsOf",
    ],
  },
  "super": {
    header: "super: the super() call, super.method() calls, and super accessor\n * reads and writes, all dispatched statically to the base chain.",
    decls: ["superCallStmt", "lowerSuperMethodCall", "superThisRef", "lowerSuperAccessorRead", "lowerSuperAccessorWrite"],
  },
  "iterators": {
    header: "Class iterables: a class's statically resolved iterator protocol and\n * the open, next and drain calls over it.",
    decls: [
      "ClassIteratorInfo", "classIteratorOf", "classIteratorNextCall", "classIteratorOpenCall",
      "classIteratorDrainCall", "classIteratorRestDrainCall",
    ],
  },
  "new": {
    header: "`new` expressions (lowerNew).",
    decls: ["lowerNew"],
  },
  "construct": {
    header: "Construction helpers lowerNew delegates to: the builtin Error\n * message argument, `new` of a registered program class (and the\n * generic instantiation it names), and the WeakSet seed helper.",
    decls: ["errorMessageArg", "genericNewTarget", "lowerProgramClassNew", "weakSetSeedHelper"],
  },
};

/* Comments elsewhere that name lower-classes: each exact text is replaced
 * so the comment names the module that now holds the code. */
const COMMENT_FIXES = [
  ["packages/compiler/test/fixtures/async-ir.ts", "IrClassDef shape, lower-classes.ts:326-368)", "IrClassDef shape, classes/builtin-bases.ts)"],
  ["packages/compiler/src/frontend/lowering/lower-modules.ts", " * object lower-classes builds. */", " * object classes/new.ts builds. */"],
  ["packages/compiler/src/frontend/lowering/lower-containers.ts", "the pair-literal form lower-classes handles inline", "the pair-literal form classes/new.ts handles inline"],
  ["packages/compiler/src/frontend/types.ts", "opaque stand-in (lower-classes), not", "opaque stand-in (classes/new.ts), not"],
  ["packages/compiler/src/backend/wasm/fs-ladders.ts", "(lower-classes.ts:5026 refuses", "(classes/new.ts refuses"],
  ["packages/compiler/src/backend/wasm/stream.ts", "(lower-classes.ts's own underscore-method fence", "(classes/shape-inner.ts's own underscore-method fence"],
];

/* Modules that stay over eslint.config.mjs's SIZE_CEILING after the move,
 * and why: each becomes a SIZE_PENDING entry with this as its comment. */
const OVERSIZE_REASONS = {
  "shape-inner": "one 1721-line function (collectClassShapeInner); split in unit X2, not a pure move",
  "new": "one 1089-line function (lowerNew); split in unit X1, not a pure move",
};

function main() {
  if (!existsSync(SRC)) {
    if (existsSync(OUT_DIR)) {
      console.log("f3: already applied (lower-classes.ts is gone, classes/ exists); nothing to do");
      return;
    }
    throw new Error(`f3: ${SRC} not found; run from the repo root`);
  }
  if (existsSync(OUT_DIR)) throw new Error(`f3: ${OUT_DIR} exists beside lower-classes.ts; start from a fresh checkout`);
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
      if (moduleOf.has(n)) throw new Error(`f3: ${n} assigned twice`);
      moduleOf.set(n, mod);
    }
  }
  const byName = new Map(decls.map((d) => [d.name, d]));
  for (const n of moduleOf.keys()) if (!byName.has(n)) throw new Error(`f3: ${n} is not a top-level declaration`);
  for (const d of decls) if (!moduleOf.has(d.name)) throw new Error(`f3: ${d.name} is not assigned to a module`);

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
        if (names.length !== 1) throw new Error(`f3: namespace import ${source} mixed with named`);
        lines.push(`import ${ns[1].typeOnly ? "type " : ""}* as ${ns[0]} from "${spec}";`);
        continue;
      }
      lines.push(importLine(names.map(([n, i]) => [n, i.typeOnly]), spec));
    }
    for (const m of [...siblings.keys()].sort()) {
      lines.push(importLine(siblings.get(m).map((n) => [n, byName.get(n).typeOnly]), `./${m}.js`));
    }
    const bodies = members.map((d) => declText(text, d, needsExport.has(d.name) && !d.exported));
    const out = lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n";
    const file = join(OUT_DIR, `${mod}.ts`);
    writeFileSync(file, out);
    written.push([file, out.split("\n").length - 1]);
  }

  repointImporters(byName, moduleOf);
  for (const [file, from, to] of COMMENT_FIXES) replaceOnce(file, from, to);
  updateSizeGuard(written);
  rmSync(SRC);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
}

/* One named import: `import type { … }` when every name is a type,
 * otherwise `type ` in front of each type-only name. */
function importLine(names, spec) {
  const allType = names.every(([, t]) => t);
  const list = names.map(([n, t]) => (!allType && t ? `type ${n}` : n)).join(", ");
  return `import ${allType ? "type " : ""}{ ${list} } from "${spec}";`;
}

/* A source specifier of lower-classes.ts, as seen from classes/. */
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
    throw new Error(`f3: ${d.name}: text on the previous declaration's last line would move with it`);
  }
  const body = text.slice(d.node.getStart(), d.node.end);
  return lead.replace(/^[ \t]*\n(\s*\n)*/, "") + (addExport ? "export " : "") + body;
}

/* Every module under packages/ that imports lower-classes.js gets one
 * import per new module instead. */
function repointImporters(byName, moduleOf) {
  const target = SRC.replace(/\.ts$/, ".js");
  const moduleOfName = new Map();
  for (const d of byName.values()) for (const n of d.names) moduleOfName.set(n, moduleOf.get(d.name));
  for (const file of walk("packages")) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("lower-classes.js")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const edits = [];
    for (const s of sf.statements) {
      if (!ts.isImportDeclaration(s) && !ts.isExportDeclaration(s)) continue;
      const specNode = s.moduleSpecifier;
      if (!specNode || join(dirname(file), specNode.text) !== target) continue;
      if (ts.isExportDeclaration(s)) throw new Error(`f3: ${file} re-exports lower-classes; not handled`);
      const clause = s.importClause;
      if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) {
        throw new Error(`f3: ${file}: unexpected import shape of lower-classes`);
      }
      const groups = new Map();
      for (const el of clause.namedBindings.elements) {
        const name = (el.propertyName ?? el.name).text;
        const mod = moduleOfName.get(name);
        if (!mod) throw new Error(`f3: ${file} imports ${name}, which lower-classes does not declare`);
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
    if (edits.length === 0) {
      if (/lower-classes\.js["']/.test(text)) throw new Error(`f3: ${file} names lower-classes.js outside a static import`);
      continue;
    }
    let out = text;
    for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + rep + out.slice(b);
    writeFileSync(file, out);
    console.log(`f3: repointed imports in ${file}`);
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
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`f3: ${file}: expected exactly one ${JSON.stringify(from)}`);
  writeFileSync(file, text.slice(0, i) + to + text.slice(i + from.length));
}

/* eslint.config.mjs's SIZE_PENDING: the lower-classes.ts entry is replaced
 * by one entry per module still over SIZE_CEILING (lines counted as the
 * max-lines rule counts them, as the guard does). */
function updateSizeGuard(written) {
  const file = "eslint.config.mjs";
  const text = readFileSync(file, "utf8");
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error(`f3: ${file}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(text)?.[1];
  if (!root) throw new Error(`f3: ${file}: SIZE_ROOT not found`);
  const entries = [];
  for (const [path, n] of written) {
    const mod = relative(OUT_DIR, path).replace(/\.ts$/, "");
    if (n <= ceiling) {
      if (OVERSIZE_REASONS[mod]) throw new Error(`f3: ${mod} is ${n} lines, within the ceiling; drop its OVERSIZE_REASONS entry`);
      continue;
    }
    if (!OVERSIZE_REASONS[mod]) throw new Error(`f3: ${mod} is ${n} lines, over the ${ceiling}-line ceiling, with no OVERSIZE_REASONS entry`);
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
      if (!clause || clause.name) throw new Error(`f3: unexpected import shape: ${s.getText(sf)}`);
      const nb = clause.namedBindings;
      if (ts.isNamespaceImport(nb)) {
        imports.set(nb.name.text, { source, typeOnly: clause.isTypeOnly, kind: "ns" });
        importDeclOf.set(nb, nb.name.text);
      } else {
        for (const el of nb.elements) {
          if (el.propertyName) throw new Error(`f3: renamed import not handled: ${el.getText(sf)}`);
          const prior = imports.get(el.name.text);
          if (prior && prior.source !== source) throw new Error(`f3: ${el.name.text} imported twice`);
          imports.set(el.name.text, { source, typeOnly: clause.isTypeOnly || el.isTypeOnly, kind: "named" });
          importDeclOf.set(el, el.name.text);
        }
      }
      continue;
    }
    let names;
    let typeOnly = false;
    if (ts.isFunctionDeclaration(s)) names = [s.name.text];
    else if (ts.isVariableStatement(s)) names = s.declarationList.declarations.map((d) => d.name.text);
    else if (ts.isInterfaceDeclaration(s)) {
      names = [s.name.text];
      typeOnly = true;
    } else throw new Error(`f3: unexpected top-level ${ts.SyntaxKind[s.kind]}`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const d = { name: names.join(","), names, node: s, exported, typeOnly, localRefs: new Set(), importRefs: new Set() };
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

/* The declaration IS the top-level binding (the function or interface
 * itself, or one of the variable statement's declarators), not something
 * nested in it. */
function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

main();

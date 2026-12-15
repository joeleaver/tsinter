#!/usr/bin/env node
/* Unit R1 (issue #579) of the oversize-file split: backend/wasm/emitter.ts,
 * the last file on eslint.config.mjs's SIZE_PENDING, goes under the
 * ceiling. After E10b and E12 it held the Assembler's fields (452 of
 * them, ~2,250 lines with their docs), its constructor (472 lines, which
 * assigns 83 `readonly` fields and reads them back as it goes),
 * walkExprValue, the imports, the installs and the facade. A pure move
 * could not cut the constructor or the fields it assigns
 * (e12-emitter-core.mjs says why), so this unit changes how an Assembler
 * is built. Every `this.x` in the parts stays as it is.
 *
 * Four steps, each refusing before it writes; if one refuses, the files
 * the earlier ones wrote get their text back and the files they created
 * are removed:
 *
 *   1. walkExprValue moves verbatim into the part expr/dispatch
 *      (lib/method-move-unit.mjs), next to stmt/dispatch.
 *   2. The fields move verbatim into a chain of state base classes under
 *      assembler/fields/ (lib/state-bases.mjs, as unit F5 did for the
 *      Lowerer), one per responsibility, cut at the class's section
 *      comments (SECTIONS). The fields the constructor assigns, with no
 *      initializer, go into the root base, fields/constructed.ts, each
 *      declared `readonly x!: T` (the lib's constructor-set base). Every
 *      other field goes into its section's base, and the lib checks that
 *      its initializer is inert (this unit opts in to `-1` and
 *      `undefined`). The class keeps the fields in STAY: `mb`, built by
 *      a constructor; `i32Plan`, `libRandomFunc` and `libWriteFunc`,
 *      which have an initializer and are also assigned by the
 *      constructor; `i32Lookup`, an arrow that captures `this`; and
 *      `fn`, declared `!` and set per function.
 *   3. The constructor's body, after the `super();` that step 2 put
 *      first, moves verbatim into assembler/init.ts as
 *      `initAssembler(asm, <the parameters it reads>)`. Each `this`
 *      becomes `asm` (refused if one sits in a non-arrow function, where
 *      it would mean something else, or if the body already names
 *      `asm`), and each line loses two spaces of indent (refused if a
 *      string or template literal spans lines, whose text that would
 *      change). The statements, their order, the calls and the reads
 *      are unchanged, so the module's bytes are too. The constructor
 *      becomes `super(); initAssembler(this, ...);`.
 *      `asm` is an AssemblerInit: the Assembler with the fields in
 *      ASSEMBLER_INIT_FIELDS writable. That list is exactly the fields
 *      the body assigns (checked here), and every reader outside init.ts
 *      still sees them `readonly`. TypeScript cannot follow the
 *      assignments into another function (hence step 2's `!`), so a new
 *      test in wasm-install-part-assembler.test.ts checks on a real
 *      instance that every field in the list is set.
 *   4. Bookkeeping. emitter.ts leaves SIZE_PENDING, and the list is left
 *      empty. Comments that place the constructor's code in emitter.ts
 *      are repointed (REPOINTS).
 *
 * What stays in emitter.ts: its header, the facade (emitWasmModule,
 * surveyWasmModule, WasmUnsupportedError) and fenceSourceTexts, which
 * only it sets; the class with the STAY fields, the constructor shell
 * and fenceSiteTag (it reads fenceSourceTexts); and the installs (so
 * lib/method-move-unit.mjs still works for this class).
 *
 * Nothing reads an Assembler's own-key order or its prototype depth (no
 * Object.keys, for-in, Reflect.ownKeys or JSON over one), and those are
 * the only things that change for a program.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/r1-emitter-init.mjs
 * On a tree where it has already run it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  SRC,
  OUT,
  applyEdits,
  collect,
  importLines,
  importPruneEdits,
  isValueDecl,
  lineCount,
  loadEmitter,
  makeRefs,
  spec,
  writeOut,
} from "./lib/assembler-parts.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { moveToStateBases, reaches } from "./lib/state-bases.mjs";

const TAG = "r1";
const INIT_FILE = join(OUT, "init.ts");
const TEST_FILE = "packages/compiler/test/wasm-install-part-assembler.test.ts";
const ESLINT = "eslint.config.mjs";
const WASM = dirname(SRC);

/* ── step 1: walkExprValue into a part ─────────────────────────────────── */

const PARTS = {
  "expr/dispatch": {
    header:
      "Assembler part: the expression walk. walkExprValue routes each\n * expression kind to its segment (expr/core, expr/collections, ...,\n * expr/jsop, expr/libcall) and refuses the rest.",
    exportName: "exprDispatchPart",
    methods: ["walkExprValue"],
  },
};

/* ── step 2: the fields into state bases ──────────────────────────────── */

/* The fields that stay in the class (step 2 says why). */
const STAY = ["mb", "i32Plan", "libRandomFunc", "libWriteFunc", "fn", "i32Lookup"];

/* The bases, root first. `constructorSet` takes the fields the constructor
 * assigns that have no initializer; the others take their sections'. */
const BASES = [
  {
    module: "fields/constructed",
    className: "AssemblerConstructed",
    constructorSet: true,
    header:
      "The Assembler's fields that the constructor sets (initAssembler,\n * assembler/init.ts): the module's types and gates, decided once from\n * the whole IR before the walk, and the host imports' indices. Each is\n * declared `!` because TypeScript cannot see an assignment in another\n * function; wasm-install-part-assembler.test.ts checks that a real\n * Assembler has every one set (ASSEMBLER_INIT_FIELDS).",
  },
  {
    module: "fields/core",
    className: "AssemblerCoreState",
    header:
      "The Assembler's state for the core walk: the module's tables, the\n * exception protocol, DOMException, structuredClone, closures, records,\n * the resumable lowering's runtime and the top-level-await root.",
  },
  {
    module: "fields/host",
    className: "AssemblerHostState",
    header:
      "The Assembler's state for Node's host-facing modules: listener\n * adapters, the island engine, timers and the loop, process.nextTick,\n * events, streams, node:net, node:http, node:dgram,\n * diagnostics_channel and queueMicrotask.",
  },
  {
    module: "fields/dynamic",
    className: "AssemblerDynamicState",
    header:
      "The Assembler's state for typed and dynamic values: unions, the\n * checked-dynamic surface, JSON, util.inspect, the dyn walkers and\n * serializers, the function boundary, classes and virtual dispatch,\n * the expression walk's caches, object keys and the Function-eval\n * emitter.",
  },
  {
    module: "fields/promises",
    className: "AssemblerPromiseState",
    header:
      "The Assembler's state for promises: new Promise, typed and dyn\n * adoption, Promise.all and Promise.race, the import bridge, and the\n * dyn promise side.",
  },
  {
    module: "fields/helpers",
    className: "AssemblerHelperState",
    header:
      "The Assembler's state for the standalone runtime helpers it emits on\n * first use: increment 23's helpers, node:assert's deepStrictEqual memo\n * and throws shapes, library mode's globals, the scalar runtime and the\n * string-to-number caches.",
  },
];

/* Each section of the class (by the start of its `/* ── ` header) → its
 * base. The fields before the first header are "core". */
const SECTIONS = [
  ["the exception protocol", "fields/core"],
  ["DOMException", "fields/core"],
  ["structuredClone over the dynamic tree", "fields/core"],
  ["closures", "fields/core"],
  ["board #75: listeners()/rawListeners()", "fields/host"],
  ["records", "fields/core"],
  ["the dynamic-keyed record surface", "fields/core"],
  ["the resumable lowering's runtime", "fields/core"],
  ["the top-level-await root", "fields/core"],
  ["the island engine", "fields/host"],
  ["the timer runtime", "fields/host"],
  ["the process.nextTick queue", "fields/host"],
  ["the EventEmitter registry", "fields/host"],
  ["the Readable stream state machine", "fields/host"],
  ["unions", "fields/dynamic"],
  ["the checked-dynamic surface", "fields/dynamic"],
  ["JSON.parse", "fields/dynamic"],
  ["util.inspect", "fields/dynamic"],
  ["INC-29 U1 — node:net", "fields/host"],
  ["INC-29 U1 — the checked-dynamic HANDLE surface", "fields/host"],
  ["INC-29 U2 — node:http", "fields/host"],
  ["INC-29 U4 — node:dgram", "fields/host"],
  ["the type-directed dyn walkers", "fields/dynamic"],
  ["the type-directed JSON serializers", "fields/dynamic"],
  ["the checked-dynamic FUNCTION boundary", "fields/dynamic"],
  ["classes as VALUES", "fields/dynamic"],
  ["classes", "fields/dynamic"],
  ["virtual dispatch", "fields/dynamic"],
  ["statements", "fields/dynamic"],
  ["expressions", "fields/dynamic"],
  ["object keys", "fields/dynamic"],
  ["increment 21 stage B, gate 3: the Function-eval EMITTER", "fields/dynamic"],
  ["increment 23 P1's standalone helpers", "fields/helpers"],
  ["the deepStrictEqual cycle memo", "fields/helpers"],
  ["assert.throws(fn, {name/code/message})", "fields/helpers"],
  ["increment 23 P3, rider 3: timers.queueMicrotask", "fields/host"],
  ["Unit B: node:diagnostics_channel", "fields/host"],
  ["new Promise(executor)", "fields/promises"],
  ["board #234: a TYPED destination", "fields/promises"],
  ["Promise.all / Promise.race", "fields/promises"],
  ["the import bridge's promise machinery", "fields/promises"],
  ["the dyn promise side", "fields/promises"],
  ["adopting a promise held in dyn", "fields/promises"],
  ["library mode", "fields/helpers"],
  ["the scalar runtime", "fields/helpers"],
  ["increment 21 stage B: the caches of the string-to-number", "fields/helpers"],
];

/* The bases' field lists, read from emitter.ts's class by section. */
function baseFields() {
  const text = readFileSync(SRC, "utf8");
  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true);
  const cls = sf.statements.find((s) => ts.isClassDeclaration(s) && s.name?.text === "Assembler");
  const lists = new Map(BASES.map((b) => [b.module, []]));
  const used = new Set();
  let base = "fields/core";
  for (const m of cls.members) {
    const header = /\/\* ── ([^\n]*)/.exec(text.slice(m.getFullStart(), m.getStart(sf)));
    if (header) {
      const hit = SECTIONS.find(([start]) => header[1].startsWith(start));
      if (!hit) throw new Error(`${TAG}: the section "${header[1]}" is in no base (SECTIONS)`);
      used.add(hit[0]);
      base = hit[1];
    }
    if (!ts.isPropertyDeclaration(m) || !ts.isIdentifier(m.name) || STAY.includes(m.name.text)) continue;
    lists.get(m.initializer ? base : "fields/constructed").push(m.name.text);
  }
  const unused = SECTIONS.filter(([start]) => !used.has(start));
  // "expressions" heads walkExprValue, which step 1 moves first.
  if (unused.some(([start]) => start !== "expressions")) throw new Error(`${TAG}: SECTIONS names sections the class does not have: ${unused.map(([s]) => s).join(", ")}`);
  return BASES.map((b) => ({ ...b, fields: lists.get(b.module) }));
}

/* ── step 3: the constructor's body into initAssembler ────────────────── */

const INIT_HEADER = `/* The Assembler's construction (unit R1): the constructor's body, which
 * sets the module's types and gates and the host imports' indices from
 * the whole IR before the walk. The constructor calls initAssembler right
 * after the state bases' fields (assembler/fields/) and its own are
 * defined; the statements run in the order they always did, each \`this\`
 * written \`asm\`. */`;

/* The constructor's body as initAssembler, and the edits to emitter.ts. */
function moveConstructor() {
  const text = readFileSync(SRC, "utf8");
  if (existsSync(INIT_FILE)) {
    if (!text.includes("    initAssembler(this")) throw new Error(`${TAG}: ${INIT_FILE} exists but the constructor does not call it; start from a fresh checkout`);
    console.log(`${TAG}: the constructor already calls initAssembler; nothing to do`);
    return null;
  }
  const { checker, psf } = loadEmitter();
  const { imports, importDecls, decls, cls } = collect(psf, TAG);
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const ctor = cls.members.find(ts.isConstructorDeclaration);
  const stmts = ctor.body.statements;
  const first = stmts[0];
  if (!first || first.getText(psf) !== "super();") throw new Error(`${TAG}: the constructor does not start with super() (step 2 puts it there)`);
  const moved = stmts.slice(1);
  if (moved.length === 0) throw new Error(`${TAG}: the constructor has nothing after super()`);

  // The body's text: from the line after `super();` to the line of the closing brace.
  const from = text.indexOf("\n", first.end) + 1;
  const close = ctor.body.end - 1;
  const to = text.lastIndexOf("\n", close) + 1;
  if (text.slice(to, close).trim() !== "") throw new Error(`${TAG}: the constructor's closing brace shares a line with code`);

  // The rewrites: `this` → `asm`; the parameters it reads become initAssembler's.
  const edits = [];
  const params = new Set();
  const paramDecls = new Map(ctor.parameters.map((p) => [p, p.name.getText(psf)]));
  const assigned = [];
  const boundary = (n) =>
    ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isClassLike(n) ||
    ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isConstructorDeclaration(n);
  const visit = (n, inFunction) => {
    const isThis = n.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(n) && n.text === "this");
    if (isThis) {
      if (inFunction) throw new Error(`${TAG}: \`this\` inside a non-arrow function in the constructor: ${n.parent.getText(psf).slice(0, 60)}`);
      edits.push([n.getStart(psf) - from, n.end - from, "asm"]);
    }
    if (n.kind === ts.SyntaxKind.SuperKeyword || (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.NewKeyword)) {
      throw new Error(`${TAG}: the constructor's body uses super or new.target after super()`);
    }
    if (ts.isIdentifier(n)) {
      if (n.text === "asm") throw new Error(`${TAG}: the constructor's body already names asm`);
      if (n.text === "arguments" && !inFunction) throw new Error(`${TAG}: the constructor's body reads arguments`);
      // A parameter read by name; `this.mod` names the parameter property's field, not the parameter.
      const member = (ts.isPropertyAccessExpression(n.parent) || ts.isPropertyAssignment(n.parent)) && n.parent.name === n;
      const sym = member ? undefined : checker.getSymbolAtLocation(n);
      for (const d of sym?.declarations ?? []) if (paramDecls.has(d)) params.add(d);
    }
    if ((ts.isStringLiteral(n) || ts.isTemplateLiteral(n)) && n.getText(psf).includes("\n")) {
      throw new Error(`${TAG}: a literal spans lines in the constructor; re-indenting would change it`);
    }
    // `this.x = ...` (and any other write to `this.x`): x is a field initAssembler sets.
    if (ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const p = n.parent;
      const op = ts.isBinaryExpression(p) && p.left === n ? p.operatorToken.kind : null;
      const write = (op !== null && op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) ||
        ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) && (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken));
      if (write && !assigned.includes(n.name.text)) assigned.push(n.name.text);
      if (!write && (ts.isArrayLiteralExpression(p) || ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p)) && ts.isBinaryExpression(p.parent)) {
        throw new Error(`${TAG}: a destructuring write to this.${n.name.text} in the constructor`);
      }
    }
    ts.forEachChild(n, (c) => visit(c, inFunction || boundary(c)));
  };
  for (const s of moved) visit(s, false);

  let body = applyEdits(text.slice(from, to), edits, TAG);
  body = body
    .split("\n")
    .map((line, i, all) => {
      if (line.trim() === "") return i === all.length - 1 ? line : "";
      if (!line.startsWith("    ")) throw new Error(`${TAG}: a constructor line is indented less than its body: ${line.slice(0, 60)}`);
      return line.slice(2);
    })
    .join("\n");

  // The fields it assigns are exactly the constructor-set base's, plus the STAY fields it assigns.
  const constructed = BASES_DONE.find((b) => b.constructorSet).fields;
  const missing = constructed.filter((f) => !assigned.includes(f));
  if (missing.length) throw new Error(`${TAG}: the constructor-set base declares fields the body does not assign: ${missing.join(", ")}`);
  const strays = assigned.filter((f) => !constructed.includes(f) && !STAY.includes(f));
  if (strays.length) throw new Error(`${TAG}: the body assigns fields outside the constructor-set base and STAY: ${strays.join(", ")}`);

  // Imports: what the body and the parameters' types use; a local of emitter.ts only as a type.
  const paramList = ctor.parameters.filter((p) => params.has(p));
  const users = [...moved, ...paramList.map((p) => p.type)].map((n) => refsOf(n, null));
  const locals = new Set(users.flatMap((u) => [...u.locals]));
  for (const l of locals) {
    if (isValueDecl(byName.get(l))) throw new Error(`${TAG}: the constructor's body uses ${l}, which stays in emitter.ts (an import cycle)`);
    if (!byName.get(l).exported) throw new Error(`${TAG}: the constructor's body uses the type ${l}, which emitter.ts does not export`);
  }
  const dir = dirname(INIT_FILE);
  const lines = importLines(users.map((u) => ({ imports: u.imports, locals: new Set() })), imports, importDecls, dir, "init", new Map(), byName, TAG);
  lines.push(`import type { ${["Assembler", ...[...locals].sort()].join(", ")} } from "${spec(dir, SRC)}";`);

  const fieldList = wrapList(assigned.map((f) => `"${f}"`), 2, 100);
  const signature = paramList.map((p) => `${p.name.getText(psf)}: ${p.type.getText(psf)}`).join(", ");
  const out = `${INIT_HEADER}
${lines.join("\n")}

/** The fields initAssembler sets, in the order it first sets them. */
export const ASSEMBLER_INIT_FIELDS = [
${fieldList},
] as const;

/** An Assembler under construction: the fields in ASSEMBLER_INIT_FIELDS
 * are writable here, and only here; every other reader sees them as
 * the Assembler declares them. */
export type AssemblerInit = Omit<Assembler, (typeof ASSEMBLER_INIT_FIELDS)[number]> & {
  -readonly [K in (typeof ASSEMBLER_INIT_FIELDS)[number]]: Assembler[K];
};

/** Sets the fields in ASSEMBLER_INIT_FIELDS on a new Assembler (its
 * constructor's body). */
export function initAssembler(asm: AssemblerInit, ${signature}): void {
${body}}
`;

  // emitter.ts: the body replaced by the call, the imports it alone used pruned.
  const skip = new Set(moved);
  const kept = new Set();
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    for (const x of refsOf(s, null, skip).imports) kept.add(x);
  }
  const call = `    initAssembler(this${paramList.map((p) => `, ${p.name.getText(psf)}`).join("")});\n`;
  const srcEdits = [[from, to, call], ...importPruneEdits(text, psf, kept)];
  const lastImport = psf.statements.filter(ts.isImportDeclaration).at(-1);
  const at = text.indexOf("\n", lastImport.end) + 1;
  srcEdits.push([at, at, `import { initAssembler } from "${spec(WASM, INIT_FILE)}";\n`]);
  const src = applyEdits(text, srcEdits, TAG);

  const hit = reaches(INIT_FILE, out, SRC, new Set([INIT_FILE]));
  if (hit) throw new Error(`${TAG}: ${INIT_FILE}'s imports reach emitter.ts (${hit.join(" → ")})`);
  return { out, src };
}

/* `items` joined by ", " into lines of at most `width` columns, each indented `indent`. */
function wrapList(items, indent, width) {
  const pad = " ".repeat(indent);
  const lines = [];
  let line = "";
  for (const item of items) {
    if (line !== "" && pad.length + line.length + 2 + item.length + 1 > width) {
      lines.push(`${pad}${line},`);
      line = item;
    } else line = line === "" ? item : `${line}, ${item}`;
  }
  return [...lines, `${pad}${line}`].join("\n");
}

/* ── step 4: the test, SIZE_PENDING, comments ─────────────────────────── */

const TEST_OLD = `  test("has no own property named like a method installPart put on Assembler.prototype", () => {
    const loc: SrcLoc = { file: "shadow.ts", start: 0, end: 0 };
    const mod: IrModule = {
      irVersion: 3,
      sourceFile: "shadow.ts",
      entry: "%main",
      functions: [{ name: "%main", params: [], returnType: VOID, locals: [], body: [], loc }],
    };
    const refuse = (kind: string): never => {
      throw new Error(\`unexpected refusal: \${kind}\`);
    };
    const asm = new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse);
    const names`;
const TEST_NEW = `  const emptyAssembler = (): Assembler => {
    const loc: SrcLoc = { file: "shadow.ts", start: 0, end: 0 };
    const mod: IrModule = {
      irVersion: 3,
      sourceFile: "shadow.ts",
      entry: "%main",
      functions: [{ name: "%main", params: [], returnType: VOID, locals: [], body: [], loc }],
    };
    const refuse = (kind: string): never => {
      throw new Error(\`unexpected refusal: \${kind}\`);
    };
    return new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse);
  };

  test("has no own property named like a method installPart put on Assembler.prototype", () => {
    const asm = emptyAssembler();
    const names`;
const TEST_TAIL_OLD = `    expect(Object.hasOwn(asm, "mb")).toBe(true);
  });
});
`;
const TEST_TAIL_NEW = `    expect(Object.hasOwn(asm, "mb")).toBe(true);
  });

  // initAssembler (assembler/init.ts) sets these; assembler/fields/
  // constructed.ts declares them \`!\`, as TypeScript cannot follow the
  // assignments there, so this checks what tsc used to.
  test("has every field initAssembler sets set", () => {
    const asm = emptyAssembler();
    expect(ASSEMBLER_INIT_FIELDS.length).toBeGreaterThan(0);
    expect(ASSEMBLER_INIT_FIELDS.filter((f) => !Object.hasOwn(asm, f) || asm[f] === undefined)).toEqual([]);
    // And the list names every field constructed.ts declares (each is an
    // own property of a bare AssemblerConstructed under define semantics),
    // so a new \`!\` field left out of initAssembler cannot pass unchecked.
    const declared = Object.keys(new AssemblerConstructed());
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((f) => !(ASSEMBLER_INIT_FIELDS as readonly string[]).includes(f))).toEqual([]);
  });
});
`;
const TEST_IMPORT_OLD = `import { Assembler } from "../src/backend/wasm/emitter.js";\n`;
const TEST_IMPORT_NEW = `${TEST_IMPORT_OLD}import { ASSEMBLER_INIT_FIELDS } from "../src/backend/wasm/assembler/init.js";\nimport { AssemblerConstructed } from "../src/backend/wasm/assembler/fields/constructed.js";\n`;

const ESLINT_OLD = `const SIZE_PENDING = [
  // The six split first:
  // after E10b and E12, the Assembler's shell (3235 lines): the fields with their docs (~1840), the constructor (472; it
  // assigns readonly fields, which only the class's own constructor may), the imports (~420) and installPart calls (181),
  // walkExprValue's routing switch (244) and the facade (~55); constructor and fields are not cut by a pure move
  // (tools/split/e12-emitter-core.mjs says why)
  "backend/wasm/emitter.ts",
  // The later waves:
];`;
const ESLINT_NEW = `const SIZE_PENDING = [];`;
const ESLINT_DOC_OLD = " * this list is always exactly the work left. Nothing new may join it. */";
const ESLINT_DOC_NEW = " * this list is always exactly the work left. Nothing new may join it.\n * Unit R1 (issue #579) split the last one, emitter.ts: it is empty. */";

/* Text that places the constructor's code in emitter.ts: [file, exact
 * text, replacement]. wasm-host-fs-p5.test.ts's static audit finds the
 * host-import block by its markers, which moved with the body into
 * init.ts: it now reads init.ts, exempts only init.ts from the
 * assembler/** scan, and requires emitter.ts to have no import site. */
const FS_P5 = "packages/compiler/test/wasm-host-fs-p5.test.ts";
const REPOINTS = [
  [
    FS_P5,
    'test("every `.importFunc(` call site in emitter.ts sits inside the ONE',
    'test("every `.importFunc(` call site in the Assembler\'s construction (assembler/init.ts) sits inside the ONE',
  ],
  [
    FS_P5,
    '    const src = readFileSync(new URL("../src/backend/wasm/emitter.ts", import.meta.url), "utf8");\n    // Board #139',
    '    const src = readFileSync(new URL("../src/backend/wasm/assembler/init.ts", import.meta.url), "utf8");\n    // Board #139',
  ],
  [
    FS_P5,
    "    // emitter.ts's constructor, bracketing the import block — the fsp",
    "    // the Assembler's constructor, bracketing the import block (unit R1\n    // moved the constructor's body, block and markers, into\n    // assembler/init.ts's initAssembler) — the fsp",
  ],
  [
    FS_P5,
    `    // The Assembler's other files (backend/wasm/assembler/**: its parts and
    // the module-level code split out of emitter.ts) are outside the block
    // by construction, so none of them may call importFunc at all.
    const { readdirSync } = await import("node:fs");
    const assemblerDir = new URL("../src/backend/wasm/assembler/", import.meta.url);
    const assemblerFiles = readdirSync(assemblerDir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));`,
    `    // The Assembler's other files (emitter.ts, and backend/wasm/assembler/**
    // but init.ts: its parts, its state bases and the module-level code
    // split out of emitter.ts) are outside the block by construction, so
    // none of them may call importFunc at all.
    expect(readFileSync(new URL("../src/backend/wasm/emitter.ts", import.meta.url), "utf8").includes(".importFunc(")).toBe(false);
    const { readdirSync } = await import("node:fs");
    const assemblerDir = new URL("../src/backend/wasm/assembler/", import.meta.url);
    const assemblerFiles = readdirSync(assemblerDir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && f !== "init.ts");`,
  ],
  [
    "AGENTS.md",
    "`Assembler` (`backend/wasm/emitter.ts`) keeps its fields, constructor and\nremaining methods, and part files",
    "`Assembler` (`backend/wasm/emitter.ts`) keeps its constructor and a few\nfields (the others are in state base classes under\n`backend/wasm/assembler/fields/`, and its construction is\n`initAssembler` in `backend/wasm/assembler/init.ts`), and part files",
  ],
];

/* ── the run ──────────────────────────────────────────────────────────── */

let BASES_DONE = null;
const touched = [SRC, TEST_FILE, ESLINT, ...REPOINTS.map(([f]) => f)];
const backup = new Map(touched.map((f) => [f, readFileSync(f, "utf8")]));
const created = [];
try {
  // 1.
  const dispatch = join(OUT, "expr/dispatch.ts");
  const hadDispatch = existsSync(dispatch);
  runMethodMoveUnit({ tag: TAG, parts: PARTS });
  if (!hadDispatch) created.push(dispatch);

  // 2.
  const baseFiles = BASES.map((b) => join(OUT, `${b.module}.ts`));
  const applied = baseFiles.every((f) => existsSync(f));
  BASES_DONE = applied ? basesFromFiles(baseFiles) : baseFields();
  created.push(...moveToStateBases({ tag: TAG, host: { src: SRC, out: OUT, className: "Assembler" }, bases: BASES_DONE, inert: { constructors: [], calls: [], negatedNumbers: true, undefined: true }, hostOverCeiling: true }));

  // 3.
  const moved = moveConstructor();
  if (moved) {
    writeOut(INIT_FILE, moved.out, TAG);
    created.push(INIT_FILE);
    writeFileSync(SRC, moved.src);
    console.log(`${String(lineCount(moved.out)).padStart(5)}  ${INIT_FILE}`);
    console.log(`${String(lineCount(moved.src)).padStart(5)}  ${SRC}`);
  }

  // 4.
  let test = readFileSync(TEST_FILE, "utf8");
  if (!test.includes(TEST_IMPORT_NEW)) {
    test = replacedOnce(test, TEST_FILE, TEST_IMPORT_OLD, TEST_IMPORT_NEW, TAG);
    test = replacedOnce(test, TEST_FILE, TEST_OLD, TEST_NEW, TAG);
    test = replacedOnce(test, TEST_FILE, TEST_TAIL_OLD, TEST_TAIL_NEW, TAG);
    writeFileSync(TEST_FILE, test);
  }
  let eslint = readFileSync(ESLINT, "utf8");
  if (!eslint.includes(ESLINT_NEW)) {
    eslint = replacedOnce(eslint, ESLINT, ESLINT_OLD, ESLINT_NEW, TAG);
    eslint = replacedOnce(eslint, ESLINT, ESLINT_DOC_OLD, ESLINT_DOC_NEW, TAG);
    writeFileSync(ESLINT, eslint);
  }
  for (const [file, from, to] of REPOINTS) {
    const t = readFileSync(file, "utf8");
    if (!t.includes(to)) writeFileSync(file, replacedOnce(t, file, from, to, TAG));
  }
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file, { force: true });
  console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

// Checked on every run, a no-op included.
const final = readFileSync(SRC, "utf8");
if (lineCount(final) > 700) throw new Error(`${TAG}: emitter.ts is ${lineCount(final)} lines, over 700`);
if (!final.includes("    super();\n    initAssembler(this")) throw new Error(`${TAG}: the constructor is not super() then initAssembler`);
for (const [file, from, to] of REPOINTS) {
  const t = readFileSync(file, "utf8");
  if (!t.includes(to) || (!to.includes(from) && t.includes(from))) throw new Error(`${TAG}: ${file}: the edit ${JSON.stringify(to.slice(0, 80))} has not landed`);
}

/* On a tree where step 2 has run: the bases' field lists from their files. */
function basesFromFiles(files) {
  return BASES.map((b, i) => {
    const sf = ts.createSourceFile(files[i], readFileSync(files[i], "utf8"), ts.ScriptTarget.Latest, true);
    const cls = sf.statements.find(ts.isClassDeclaration);
    return { ...b, fields: cls.members.filter(ts.isPropertyDeclaration).map((m) => m.name.getText(sf)) };
  });
}

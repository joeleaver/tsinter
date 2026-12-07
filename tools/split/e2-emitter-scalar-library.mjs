#!/usr/bin/env node
/* Unit E2 of the oversize-file split: the tail regions of
 * backend/wasm/emitter.ts, library mode and the scalar runtime, move out
 * of the Assembler class into part files under backend/wasm/assembler/
 * (the machinery E1 built: assembler/install-part.ts).
 *
 * A PURE MOVE. Every method is copied verbatim, with its leading comments
 * (and a comment trailing its last line), from the TypeScript AST span of
 * emitter.ts. The fields the moved methods use (their caches, library
 * mode's globals) stay in the class, under their section comments. The
 * edits:
 *   1. The methods in PARTS move into part files: `export const <name> =
 *      { <methods> } satisfies ThisType<Assembler> & PartMethods;` plus a
 *      module augmentation of emitter.ts declaring each method on the
 *      Assembler interface. A method keeps its original relative order in
 *      its part. A method that would mean something else outside a class
 *      body is refused (super, arguments, new.target, a #private name, the
 *      polymorphic this type, an accessor, a static, an overload, a
 *      decorator, a computed name, an untyped parameter), and so is one
 *      whose name another Assembler member (a field included) also has,
 *      or one that references a declaration emitter.ts keeps (a cycle).
 *   2. A doc comment that sat detached from its method (other members had
 *      been inserted between them) moves with the method (DETACHED_DOCS).
 *   3. emitter.ts drops the imports only moved code used, imports the new
 *      parts after its last import, and installs them after the parts E1
 *      installed.
 *   4. wasm-install-part.test.ts lists the new parts, and comments that
 *      name a moved method's file are repointed (REPOINTS).
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/e2-emitter-scalar-library.mjs
 * It refuses if a named method is missing or cannot move, a name is
 * assigned twice, a new file would exceed 700 lines, or the tree is half
 * converted. On a tree where it has already run (every part file present
 * and installed by emitter.ts) it does nothing. */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  OUT,
  SRC,
  WASM,
  applyEdits,
  checkMovableMethod,
  collect,
  importPruneEdits,
  lineCount,
  loadEmitter,
  makeRefs,
  makeSpan,
  memberName,
  renderPart,
  replaceOnce,
  spec,
  writeOut,
} from "./lib/assembler-parts.mjs";

const TAG = "e2";
const INSTALL_PART_TEST_FILE = "packages/compiler/test/wasm-install-part.test.ts";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "library/failure": {
    header:
      "Assembler part: library mode (docs/design/wasm-library-mode.md), how a\n" +
      " * failure ends a call. Setup from the constructor, %lib.write and\n" +
      " * %lib.trap, staging a failure's text and code, the depth limit\n" +
      " * (S142) and the fence (S143).",
    exportName: "libFailurePart",
    methods: ["libInit", "libBuildWrite", "libBuildTrap", "libStageFailure", "libFailureBegins", "libDepthFail", "libFence"],
  },
  "library/boundary": {
    header:
      "Assembler part: library mode, values across the boundary. The\n" +
      " * integer range checks (%lib.toI32, %lib.toI64{S,U}), TS values to and\n" +
      " * from their wasm values per boundary class, and host import calls.",
    exportName: "libBoundaryPart",
    methods: ["libToI32", "libToI64", "libOutbound", "libInbound", "walkHostCall"],
  },
  "library/memory": {
    header:
      "Assembler part: library mode, linear memory (tsinter:memory, design\n" +
      " * §3.2). The scratch arena and its reset, range checks and the memory\n" +
      " * fence, copying between typed arrays, strings and memory, and the call\n" +
      " * that dispatches the tsinter:memory surface.",
    exportName: "libMemoryPart",
    methods: [
      "libResetScratch", "libMemFence", "libCheckRange", "libMemToBytes", "libStageStr", "libStageList", "walkMemCall",
      "libBytesToMem", "libScratch",
    ],
  },
  "library/heap": {
    header:
      "Assembler part: library mode, the persistent heap (SEMANTICS.md S147).\n" +
      " * Growing memory, the corrupt-header failure, %lib.alloc and %lib.free.",
    exportName: "libHeapPart",
    methods: ["libGrow", "libCorrupt", "libAlloc", "libFree"],
  },
  "library/run": {
    header:
      "Assembler part: library mode, the module's shape. The poisoned-instance\n" +
      " * check at an export's entry, and runLibrary, which builds module\n" +
      " * evaluation, the exports and the recursion audit.",
    exportName: "libRunPart",
    methods: ["libPoisonCheck", "runLibrary"],
  },
  "scalar/math-random": {
    header:
      "Assembler part: Math.random. V8's xorshift128+ with MurmurHash3\n" +
      " * seeding (SEMANTICS.md S068), and library mode's host-stream draw\n" +
      " * (S141).",
    exportName: "mathRandomPart",
    methods: ["murmur3Helper", "libRandomBody", "randomHelper"],
  },
  "output/staging": {
    header:
      "Assembler part: the output runtime. Staging UTF-16 strings and raw\n" +
      " * bytes into linear memory at the cursor (stage, putc, flush,\n" +
      " * stageBytes, stageStrUtf16), and growing memory to fit.",
    exportName: "outputStagingPart",
    methods: ["ensureHelpers", "stageBytesHelper", "stageStrUtf16Helper", "emitEnsureCapacity"],
  },
  "scalar/number-to-string": {
    header:
      "Assembler part: the scalar runtime, numbers to strings. Ryū's\n" +
      " * shortest digits (numfmt.ts), toExponential, toString(radix), and\n" +
      " * util.inspect's number form.",
    exportName: "numberToStringPart",
    methods: ["f64ToStrHelper", "d2dHelper", "ensureRyuTablesHelper", "toExponentialHelper", "toRadixHelper", "inspF64Helper"],
  },
  "scalar/intl-number-format": {
    header:
      "Assembler part: the scalar runtime, the en-US number format\n" +
      " * (`intl.numFormatEnUs`), and its append-one-unit helper.",
    exportName: "intlNumberFormatPart",
    methods: ["emitArrPush", "intlNumFormatEnUsHelper"],
  },
  "scalar/to-int32-fmod": {
    header:
      "Assembler part: the scalar runtime, modular arithmetic. ECMA\n" +
      " * ToInt32/ToUint32 by exponent and mantissa surgery, and musl's\n" +
      " * bit-exact fmod (JS `%`).",
    exportName: "toInt32FmodPart",
    methods: ["toInt32Helper", "fmodHelper"],
  },
  "scalar/math": {
    header:
      "Assembler part: the scalar runtime, Math. The MATH_LIB_FNS calls,\n" +
      " * V8's Math.hypot, and Math.f16round.",
    exportName: "mathPart",
    methods: ["emitMath", "emitHypot", "f16roundHelper"],
  },
  "scalar/pow": {
    header:
      "Assembler part: the scalar runtime, `**` (SEMANTICS.md S079). glibc's\n" +
      " * pow core (pow.ts) and ECMA-262 Number::exponentiate over it.",
    exportName: "powPart",
    methods: ["powCoreHelper", "jsPowHelper"],
  },
  "scalar/strings": {
    header:
      "Assembler part: the scalar runtime, strings over UTF-16 unit arrays\n" +
      " * (S002). Equality, ordering (S005), Error.prototype.toString, the\n" +
      " * too-long error, and concatenation.",
    exportName: "scalarStringsPart",
    methods: ["strEqHelper", "strCmpHelper", "errToStrHelper", "strTooLongHelper", "concatHelper"],
  },
};

/* Doc comments that sat above the wrong member (others were inserted
 * between a comment and the method it documents): the comment in member
 * `in`'s leading comments that starts with `startsWith` moves to the
 * front of moved method `to`'s; the blank line after it goes too. */
const DETACHED_DOCS = [{ in: "libStateG", startsWith: "/** `Math.random()`'s wasm-tier body", to: "randomHelper" }];

/* Comments elsewhere that name the file a moved method lived in: each
 * exact text is replaced once. */
const REPOINTS = [
  [
    "packages/compiler/test/wasm-pow-u6.test.ts",
    " * (emitter.ts jsPowHelper, pow.ts, pow-tables.ts; SEMANTICS.md S079):",
    " * (assembler/scalar/pow.ts jsPowHelper, pow.ts, pow-tables.ts; SEMANTICS.md S079):",
  ],
  [
    "packages/compiler/test/wasm-assert-dyn.test.ts",
    "  // %w.strCmpU16 is emitter.ts's private strCmpHelper, not importable).",
    "  // %w.strCmpU16 is the Assembler's strCmpHelper, not importable).",
  ],
  [
    "packages/compiler/src/backend/wasm/fs-ladders.ts",
    "  /** `%w.strConcat`-equivalent (emitter.ts's `concatHelper`). */",
    "  /** `%w.strConcat`-equivalent (assembler/scalar/strings.ts's `concatHelper`). */",
  ],
  [
    "packages/compiler/src/backend/wasm/dyn.ts",
    "   * see emitter.ts's toRadixHelper for the transcription's own notes.",
    "   * see assembler/scalar/number-to-string.ts's toRadixHelper for the transcription's own notes.",
  ],
  [
    "tests/harness/libmode/memory.mjs",
    " * Keep it in step with emitter.ts's %lib.alloc/%lib.free/%lib.scratch/",
    " * Keep it in step with the wasm emitter's %lib.alloc/%lib.free/%lib.scratch/",
  ],
  [
    "tests/harness/libmode/memory.mjs",
    "   * runLibrary, backend/wasm/emitter.ts). */",
    "   * runLibrary, backend/wasm/assembler/library/run.ts). */",
  ],
  [
    "SEMANTICS.md",
    "through one helper (`emitter.ts` jsPowHelper): the ECMA-262 special-value ladder",
    "through one helper (`assembler/scalar/pow.ts` jsPowHelper): the ECMA-262 special-value ladder",
  ],
  [
    "packages/runtime/src/scr_lib.c",
    " * computes the same arms (emitter.ts: emitMath, emitHypot, f16roundHelper,\n * jsPowHelper). */",
    " * computes the same arms (backend/wasm/assembler/scalar/math.ts: emitMath,\n * emitHypot, f16roundHelper; scalar/pow.ts: jsPowHelper). */",
  ],
  [
    "packages/runtime/src/scr_jsmath.h",
    " * (emitter.ts: emitMath, emitHypot, f16roundHelper, jsPowHelper).",
    " * (backend/wasm/assembler/scalar/math.ts: emitMath, emitHypot, f16roundHelper; scalar/pow.ts: jsPowHelper).",
  ],
];

function main() {
  const text = readFileSync(SRC, "utf8");
  const parts = Object.entries(PARTS);
  const installed = parts.filter(([, { exportName }]) => text.includes(`installPart(Assembler, ${exportName});`));
  const present = parts.filter(([part]) => existsSync(join(OUT, `${part}.ts`)));
  if (installed.length === parts.length && present.length === parts.length) {
    console.log("e2: already applied (every part file exists and emitter.ts installs it); nothing to do");
    return;
  }
  if (installed.length > 0 || present.length > 0) {
    throw new Error(`e2: half converted (${present.length} part files, ${installed.length} installed); start from a fresh checkout`);
  }
  if (!text.includes("installPart(Assembler, ")) throw new Error("e2: emitter.ts installs no parts; E1 has not run");

  const { checker, psf } = loadEmitter();
  const { imports, importDecls, decls, cls, installs } = collect(psf, TAG);
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));

  // The methods, each exactly one Assembler member (a field included).
  const memberNames = new Map(); // name → count, over every class member
  for (const m of cls.members) {
    const n = memberName(m);
    if (n !== null) memberNames.set(n, (memberNames.get(n) ?? 0) + 1);
  }
  const span = makeSpan(text, psf, TAG);
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const partOf = new Map(); // method name → part
  const methodNode = new Map(); // method name → { node, span, imports, locals }
  for (const [part, { methods }] of parts) {
    for (const n of methods) {
      if (partOf.has(n)) throw new Error(`e2: method ${n} assigned twice`);
      partOf.set(n, part);
      const nodes = cls.members.filter((m) => memberName(m) === n);
      if (nodes.length === 0) throw new Error(`e2: Assembler has no member ${n}`);
      if (memberNames.get(n) !== 1) throw new Error(`e2: ${n} names ${memberNames.get(n)} Assembler members (an overload or a field of the same name)`);
      checkMovableMethod(nodes[0], n, psf, TAG);
      const rec = { node: nodes[0], span: span(nodes[0], false), ...refsOf(nodes[0], null) };
      // Every top-level declaration left in emitter.ts is an entry point,
      // its state, or the class: a reference to one would be a cycle.
      for (const l of rec.locals) throw new Error(`e2: Assembler.${n} references ${l}, which stays in emitter.ts (an import cycle)`);
      methodNode.set(n, rec);
    }
  }

  // Detached doc comments move to the method they document.
  const docEdits = []; // [start, end, ""] in emitter.ts
  for (const { in: holder, startsWith, to } of DETACHED_DOCS) {
    const members = cls.members.filter((m) => memberName(m) === holder);
    if (members.length !== 1) throw new Error(`e2: DETACHED_DOCS: Assembler has ${members.length} members named ${holder}`);
    if (!methodNode.has(to)) throw new Error(`e2: DETACHED_DOCS: ${to} is not a moved method`);
    const m = members[0];
    const at = text.indexOf(startsWith, m.getFullStart());
    if (at < 0 || at >= m.getStart(psf)) throw new Error(`e2: DETACHED_DOCS: ${JSON.stringify(startsWith)} does not lead ${holder}`);
    const lineStart = text.lastIndexOf("\n", at) + 1;
    if (!/^[ \t]*$/.test(text.slice(lineStart, at))) throw new Error(`e2: DETACHED_DOCS: ${JSON.stringify(startsWith)} does not start a line`);
    const close = text.indexOf("*/", at) + 2;
    if (close < 2 || close > m.getStart(psf) || text[close] !== "\n") throw new Error(`e2: DETACHED_DOCS: ${JSON.stringify(startsWith)} is not closed at a line's end`);
    // The comment's lines, and the blank lines after it.
    let end = close + 1;
    while (/^[ \t]*\n/.test(text.slice(end))) end = text.indexOf("\n", end) + 1;
    docEdits.push([lineStart, end, ""]);
    const rec = methodNode.get(to);
    rec.span.lead = text.slice(lineStart, close) + "\n" + rec.span.lead;
  }

  // What stays in emitter.ts: every statement, minus the moved methods.
  const moved = new Set([...methodNode.values()].map((r) => r.node));
  const keptImports = new Set();
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    for (const x of refsOf(s, null, moved).imports) keptImports.add(x);
  }

  // The parts.
  const written = [];
  for (const [part, { header, exportName, methods }] of parts) {
    const ordered = [...methods].sort((a, b) => methodNode.get(a).node.pos - methodNode.get(b).node.pos);
    const out = renderPart({
      part, header, exportName, methods: ordered, recs: ordered.map((n) => methodNode.get(n)), section: undefined,
      imports, importDecls, moduleOf: new Map(), byName, psf, tag: TAG,
    });
    written.push(writeOut(join(OUT, `${part}.ts`), out, TAG));
  }

  // emitter.ts.
  const edits = [...docEdits, ...importPruneEdits(text, psf, keptImports)];
  for (const { span: s } of methodNode.values()) edits.push([s.cut, s.end, ""]);
  const lastImport = [...psf.statements].filter(ts.isImportDeclaration).at(-1);
  const partImports = parts.map(([part, { exportName }]) => `import { ${exportName} } from "${spec(WASM, join(OUT, `${part}.ts`))}";`);
  edits.push([lastImport.end, lastImport.end, "\n" + partImports.join("\n")]);
  const lastInstall = installs.at(-1).node;
  edits.push([lastInstall.end, lastInstall.end, parts.map(([, { exportName }]) => `\ninstallPart(Assembler, ${exportName});`).join("")]);
  writeFileSync(SRC, applyEdits(text, edits, TAG));

  updateInstallTest(parts);
  for (const [file, from, to] of REPOINTS) replaceOnce(file, from, to, TAG);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
  console.log(`${String(lineCount(readFileSync(SRC, "utf8"))).padStart(5)}  ${SRC}`);
}

/* wasm-install-part.test.ts imports each part and lists it with the parts
 * emitter.ts installs. */
function updateInstallTest(parts) {
  const file = INSTALL_PART_TEST_FILE;
  let text = readFileSync(file, "utf8");
  const dir = dirname(file);
  const importRe = /^import \{ \w+Part \} from "\.\.\/src\/backend\/wasm\/assembler\/[\w/-]+\.js";\n/gm;
  const lastImport = [...text.matchAll(importRe)].at(-1);
  if (!lastImport) throw new Error(`e2: ${file}: no part imports found`);
  const at = lastImport.index + lastImport[0].length;
  const imports = parts.map(([part, { exportName }]) => `import { ${exportName} } from "${spec(dir, join(OUT, `${part}.ts`))}";\n`);
  text = text.slice(0, at) + imports.join("") + text.slice(at);
  const listStart = text.indexOf("  const parts: [string, object][] = [\n");
  const listEnd = text.indexOf("\n  ];\n", listStart);
  if (listStart < 0 || listEnd < 0) throw new Error(`e2: ${file}: no parts list found`);
  const entries = parts.map(([, { exportName }]) => `\n    ["${exportName}", ${exportName}],`);
  text = text.slice(0, listEnd) + entries.join("") + text.slice(listEnd);
  writeFileSync(file, text);
}

main();

/* The run of a codemod that moves Assembler methods, and only methods,
 * out of backend/wasm/emitter.ts into part files under
 * backend/wasm/assembler/ (units E2 onward; E1 built the machinery,
 * now partial-class/install-part.ts). A unit's codemod names its parts and calls
 * runMethodMoveUnit.
 *
 * A PURE MOVE. Every method is copied verbatim, with its leading comments
 * (and a comment trailing its last line), from the TypeScript AST span of
 * emitter.ts. The fields the moved methods use stay in the class, under
 * their section comments. The edits:
 *   1. The methods in `parts` move into part files: `export const <name> =
 *      { <methods> } satisfies ThisType<Assembler> & PartMethods;` plus a
 *      module augmentation of emitter.ts declaring each method on the
 *      Assembler interface. A method whose parameter default reads `this`
 *      gains a leading `this: Assembler` parameter, erased at emit
 *      (assembler-parts.mjs's withThisParam). A method keeps its original relative order in
 *      its part. A method that would mean something else outside a class
 *      body is refused (super, arguments, new.target, a #private name, the
 *      polymorphic this type, an accessor, a static, an overload, a
 *      decorator, a computed name, an untyped parameter), and so is one
 *      whose name another Assembler member (a field included) also has,
 *      or one that references a declaration emitter.ts keeps (a cycle).
 *      A get-only accessor moves the same way into a part of accessors
 *      (`accessors` in place of `methods`): `satisfies ThisType<Assembler>
 *      & PartAccessors`, each declared `readonly` on the interface, and
 *      installPart defines it as the class body did (units E12 onward;
 *      one with a setter, or without a type annotation, is refused).
 *   2. A doc comment that sat detached from its method (other members had
 *      been inserted between them) moves with the method (`detachedDocs`:
 *      the comment in member `in`'s leading comments that starts with
 *      `startsWith` moves to the front of moved method `to`'s; the blank
 *      lines after it go too. `in` may stay or move, and so may `to`: a
 *      `to` that stays gets the comment on the line before its first token).
 *      A comment that leads a moved method but belongs to the members after
 *      it, such as a section header for fields that stay, stays in
 *      emitter.ts where the method was (`keptComments`: the comment that
 *      starts with `startsWith` must be moved method `in`'s first leading
 *      comment; it keeps the blank lines before it, and the blank lines
 *      after it leave with the method's lead).
 *   3. emitter.ts drops the imports only moved code used, imports the new
 *      parts after its last import, and installs them after the parts
 *      already installed.
 *   4. the host's `testFile` (for the Assembler,
 *      wasm-install-part-assembler.test.ts) lists the new parts, and
 *      comments that
 *      name a moved method's file are repointed (`repoints`: [file, exact
 *      text, replacement], each text replaced exactly once).
 *   5. A part named in `oversize` (part → reason) must exceed 700 lines.
 *      If it is also over eslint.config.mjs's SIZE_CEILING, it is listed in
 *      SIZE_PENDING after emitter.ts, with the reason as its comment (one
 *      within the ceiling is allowed by the max-lines rule as it is, and
 *      the guard refuses a pending file within the ceiling). This is only
 *      for a single method too long for any part that a pure move cannot
 *      cut.
 *
 * It refuses if a named method is missing or cannot move, a name is
 * assigned twice, a new file other than an `oversize` part would exceed
 * 700 lines, an `oversize` part is within 700 lines, or the tree is half
 * converted. Every check runs before anything is written, so a refused run
 * leaves the tree untouched. On a tree where the unit has already run
 * (every part file present and installed by emitter.ts) it does nothing.
 *
 * A unit that first cuts switches into segments (lib/segment-switch.mjs)
 * and then moves them runs both through runSegmentedMoveUnit: the segment
 * steps write emitter.ts before the move's checks run, so if any step
 * refuses, emitter.ts is put back as it was and the tree is untouched.
 *
 * ANOTHER CLASS. `host` (assembler-parts.mjs's host, plus `testFile`, the
 * packages/compiler/test/wasm-install-part-*.test.ts that lists its parts,
 * and `listStart`, the line that opens its parts list there) names the
 * class, its file and its parts directory; it defaults to the Assembler.
 * A host other than the Assembler must name its `testFile` (the file must
 * exist; the run refuses if it would exceed 700 lines). The first unit of a class that has no parts yet passes
 * `init`, which also does what E1 did for the Assembler:
 *   - `private` comes off every member that stays and off the
 *     constructor's parameter properties (a part is outside the class
 *     body, so it reaches only public members);
 *   - the module-level declarations in `init.shared.names` (consts and
 *     functions the moved methods use) move verbatim into
 *     `<out>/<init.shared.module>.ts`, each exported, so the class's file
 *     and the parts both import them (no cycle); the class's file imports
 *     the ones its remaining code uses;
 *   - the class's file imports installPart and installs the parts after
 *     the class, under `init.installComment`;
 *   - the host's `testFile` gets `init.testImports` after its last
 *     import and `init.testBlock` (which holds `host.listStart` and an
 *     empty list) at its end, and the parts are listed there.
 * On a tree where it has run, it does nothing (as above). */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import {
  ASSEMBLER,
  INSTALL_FILE,
  MAX_LINES,
  SRC,
  applyEdits,
  checkMovableAccessor,
  checkMovableMethod,
  collect,
  importLine,
  importLines,
  importPruneEdits,
  isValueDecl,
  lineCount,
  loadEmitter,
  makeRefs,
  makeSpan,
  memberName,
  renderPart,
  spec,
  writeOut,
} from "./assembler-parts.mjs";
import { segmentSwitchMethod } from "./segment-switch.mjs";

/* Cuts each of `switches` ({ method, segments, keep? }, in order) with
 * segmentSwitchMethod, then runs each of `cuts` (functions taking no
 * argument that, like it, write only emitter.ts: lib/segment-if-chain.mjs
 * and lib/segment-inner-switch.mjs bound to their arguments), then runs
 * runMethodMoveUnit with the rest of the arguments. If any step throws,
 * emitter.ts gets back the text it had before the first step (the move
 * writes nothing until all its checks pass, and the segment steps write
 * only emitter.ts), and the error is rethrown. */
export function runSegmentedMoveUnit({ tag, switches = [], cuts = [], ...move }) {
  const before = readFileSync(SRC, "utf8");
  try {
    for (const { method, segments, keep } of switches) segmentSwitchMethod({ tag, method, segments, keep });
    for (const cut of cuts) cut();
    runMethodMoveUnit({ tag, ...move });
  } catch (err) {
    if (readFileSync(SRC, "utf8") !== before) {
      writeFileSync(SRC, before);
      console.error(`${tag}: refused; emitter.ts restored to its text before the segment steps`);
    }
    throw err;
  }
}

const SIZE_CONFIG_FILE = "eslint.config.mjs";

/* The Assembler's unit host: its parts list in
 * wasm-install-part-assembler.test.ts. */
const ASSEMBLER_UNIT = Object.freeze({
  ...ASSEMBLER,
  testFile: "packages/compiler/test/wasm-install-part-assembler.test.ts",
  listStart: "  const parts: [string, object][] = [\n",
});

/* `parts`: part path under the host's `out` (assembler/ by default; no
 * extension) → { header (the part file's header comment, without its
 * opening), exportName, and either methods (the class's method names it
 * holds) or accessors (the names of get-only accessors it holds, units
 * E12 onward: a part of accessors, checked by checkMovableAccessor) }.
 * `host` and `init`: see the header (ANOTHER CLASS). */
export function runMethodMoveUnit({ tag, host = ASSEMBLER_UNIT, init = null, parts: partsSpec, detachedDocs = [], keptComments = [], repoints = [], oversize = {} }) {
  const { src: HOST_FILE, out: PARTS_DIR, className: CLS } = host;
  const base = basename(HOST_FILE);
  const text = readFileSync(HOST_FILE, "utf8");
  const parts = Object.entries(partsSpec);
  for (const part of Object.keys(oversize)) if (!partsSpec[part]) throw new Error(`${tag}: oversize names ${part}, which is not a part`);
  const sharedFile = init?.shared ? join(PARTS_DIR, `${init.shared.module}.ts`) : null;
  const installed = parts.filter(([, { exportName }]) => text.includes(`installPart(${CLS}, ${exportName});`));
  const present = parts.filter(([part]) => existsSync(join(PARTS_DIR, `${part}.ts`)));
  if (installed.length === parts.length && present.length === parts.length && (!sharedFile || existsSync(sharedFile))) {
    console.log(`${tag}: already applied (every part file exists and ${base} installs it); nothing to do`);
    return;
  }
  if (installed.length > 0 || present.length > 0 || (sharedFile && existsSync(sharedFile))) {
    throw new Error(`${tag}: half converted (${present.length} part files, ${installed.length} installed); start from a fresh checkout`);
  }
  const installsAny = text.includes(`installPart(${CLS}, `);
  if (init && installsAny) throw new Error(`${tag}: init, but ${base} already installs parts on ${CLS}`);
  if (!init && !installsAny) throw new Error(`${tag}: ${base} installs no parts; ${CLS}'s first unit (init) has not run`);

  const { checker, psf } = loadEmitter(host);
  const { imports, importDecls, decls, cls, installs } = collect(psf, tag, { className: CLS });
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));

  // The methods, each exactly one class member (a field included).
  const memberNames = new Map(); // name → count, over every class member
  for (const m of cls.members) {
    const n = memberName(m);
    if (n !== null) memberNames.set(n, (memberNames.get(n) ?? 0) + 1);
  }
  const span = makeSpan(text, psf, tag);
  const refsOf = makeRefs(checker, psf, imports, declOfNode);

  // init: the module-level declarations that move into the shared module.
  const moduleOf = new Map(); // shared declaration name → its module
  const shared = []; // collect's declarations, in source order
  if (init?.shared) {
    for (const n of init.shared.names) {
      const d = byName.get(n);
      if (!d) throw new Error(`${tag}: init.shared names ${n}, which is not a top-level declaration of ${base}`);
      if (d.node === cls) throw new Error(`${tag}: init.shared names the class`);
      if (d.exported) throw new Error(`${tag}: init.shared names ${n}, which ${base} exports (its importers are not repointed)`);
      moduleOf.set(n, init.shared.module);
    }
    for (const d of decls) {
      if (!moduleOf.has(d.name)) continue;
      Object.assign(d, { span: span(d.node, false), ...refsOf(d.node, d) });
      for (const l of d.locals) {
        if (!moduleOf.has(l)) throw new Error(`${tag}: ${d.name} references ${l}, which stays in ${base}; add it to init.shared`);
      }
      shared.push(d);
    }
  }

  const partOf = new Map(); // method name → part
  const methodNode = new Map(); // method name → { node, span, imports, locals }
  for (const [part, { methods = [], accessors = [] }] of parts) {
    if ((methods.length === 0) === (accessors.length === 0)) throw new Error(`${tag}: part ${part} must hold methods or accessors, not both or neither`);
    for (const n of [...methods, ...accessors]) {
      if (partOf.has(n)) throw new Error(`${tag}: method ${n} assigned twice`);
      partOf.set(n, part);
      const nodes = cls.members.filter((m) => memberName(m) === n);
      if (nodes.length === 0) throw new Error(`${tag}: ${CLS} has no member ${n}`);
      if (memberNames.get(n) !== 1) throw new Error(`${tag}: ${n} names ${memberNames.get(n)} ${CLS} members (an overload or a field of the same name)`);
      if (accessors.includes(n)) checkMovableAccessor(nodes[0], n, psf, tag, CLS);
      else checkMovableMethod(nodes[0], n, psf, tag, CLS);
      const rec = { node: nodes[0], span: span(nodes[0], false), ...refsOf(nodes[0], null) };
      // A method that names its own class only in types (unit N1's
      // `NetBuilder["globalsField"]`) needs no value from the class's
      // file: the part imports the class as a type anyway.
      if (rec.locals.has(CLS) && selfRefsTypeOnly(nodes[0], cls, checker)) rec.locals.delete(CLS);
      // A top-level value declaration left in the class's file is an
      // entry point, its state, or the class: a reference to one would be
      // a cycle. One moving to the shared module is imported from there;
      // an exported interface or type alias, erased at run time, is
      // imported as a type (renderPart).
      for (const l of rec.locals) {
        if (moduleOf.has(l)) continue;
        const d = byName.get(l);
        if (isValueDecl(d)) throw new Error(`${tag}: ${CLS}.${n} references ${l}, which stays in ${base} (an import cycle)`);
        if (!d.exported) throw new Error(`${tag}: ${CLS}.${n} references the type ${l}, which ${base} does not export`);
      }
      methodNode.set(n, rec);
    }
  }

  // Comments that lead a moved method but belong to what stays (a section
  // header) stay in the class's file: the method's cut keeps the text from the
  // end of the previous code's line through the comment's close.
  const keptText = new Map(); // moved method name → the text its cut leaves
  for (const { in: holder, startsWith } of keptComments) {
    const rec = methodNode.get(holder);
    if (!rec) throw new Error(`${tag}: keptComments: ${holder} is not a moved method`);
    if (keptText.has(holder)) throw new Error(`${tag}: keptComments: ${holder} named twice`);
    const lead = rec.span.lead;
    const at = lead.indexOf(startsWith);
    if (at < 0 || !/^[ \t]*$/.test(lead.slice(0, at))) throw new Error(`${tag}: keptComments: ${JSON.stringify(startsWith)} is not ${holder}'s first leading comment`);
    const close = lead.indexOf("*/", at) + 2;
    if (close < 2 || lead[close] !== "\n") throw new Error(`${tag}: keptComments: ${JSON.stringify(startsWith)} is not closed at a line's end`);
    let end = close + 1;
    while (/^[ \t]*\n/.test(lead.slice(end))) end = lead.indexOf("\n", end) + 1;
    const absAt = text.indexOf(startsWith, rec.span.cut);
    const absClose = text.indexOf("*/", absAt) + 2;
    if (absAt < 0 || absClose > rec.node.getStart(psf)) throw new Error(`${tag}: keptComments: ${JSON.stringify(startsWith)} not found before ${holder}`);
    keptText.set(holder, text.slice(rec.span.cut, absClose));
    rec.span.lead = lead.slice(end);
  }

  // Detached doc comments move to the method they document. The comment
  // is cut from the class's file when its holder stays, and from the
  // holder's moved leading comments when the holder moves too.
  const docEdits = []; // [start, end, ""] in the class's file
  for (const { in: holder, startsWith, to } of detachedDocs) {
    const members = cls.members.filter((m) => memberName(m) === holder);
    if (members.length !== 1) throw new Error(`${tag}: detachedDocs: ${CLS} has ${members.length} members named ${holder}`);
    // The member the comment documents: a moved method, or one that stays.
    const toRec = methodNode.get(to);
    const toMembers = toRec ? [] : cls.members.filter((x) => memberName(x) === to);
    if (!toRec && toMembers.length !== 1) throw new Error(`${tag}: detachedDocs: ${CLS} has ${toMembers.length} members named ${to}`);
    if (holder === to) throw new Error(`${tag}: detachedDocs: ${holder} already leads with the comment`);
    const m = members[0];
    const held = methodNode.get(holder);
    // Where the holder's leading comments are: [from, until) of `src`.
    const [src, from, until] = held ? [held.span.lead, 0, held.span.lead.length] : [text, m.getFullStart(), m.getStart(psf)];
    const at = src.indexOf(startsWith, from);
    if (at < 0 || at >= until) throw new Error(`${tag}: detachedDocs: ${JSON.stringify(startsWith)} does not lead ${holder}`);
    const lineStart = src.lastIndexOf("\n", at) + 1;
    if (lineStart < from || !/^[ \t]*$/.test(src.slice(lineStart, at))) throw new Error(`${tag}: detachedDocs: ${JSON.stringify(startsWith)} does not start a line`);
    const close = src.indexOf("*/", at) + 2;
    if (close < 2 || close > until || src[close] !== "\n") throw new Error(`${tag}: detachedDocs: ${JSON.stringify(startsWith)} is not closed at a line's end`);
    // The comment's lines, and the blank lines after it.
    let end = close + 1;
    while (/^[ \t]*\n/.test(src.slice(end))) end = src.indexOf("\n", end) + 1;
    if (held) held.span.lead = src.slice(0, lineStart) + src.slice(end);
    else docEdits.push([lineStart, end, ""]);
    if (toRec) toRec.span.lead = src.slice(lineStart, close) + "\n" + toRec.span.lead;
    else {
      // A member that stays gets it on the line before its first token.
      const at = text.lastIndexOf("\n", toMembers[0].getStart(psf)) + 1;
      docEdits.push([at, at, src.slice(lineStart, close) + "\n"]);
    }
  }

  // What stays in the class's file: every statement, minus the moved
  // methods and the shared declarations.
  const moved = new Set([...methodNode.values()].map((r) => r.node));
  const keptImports = new Set();
  const keptShared = new Set(); // shared declarations the kept code uses
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    if (moduleOf.has(declOfNode.get(s)?.name)) continue;
    const r = refsOf(s, null, moved);
    for (const x of r.imports) keptImports.add(x);
    for (const l of r.locals) if (moduleOf.has(l)) keptShared.add(l);
  }

  // Every file's new text is computed, and every check made, before
  // anything is written: a refused run leaves the tree untouched.
  const staged = new Map(); // file → its new text
  const stagedText = (file) => staged.get(file) ?? readFileSync(file, "utf8");

  // The parts, and the shared module.
  const rendered = []; // [file, text, line count, oversize]
  for (const [part, { header, exportName, methods = [], accessors = [] }] of parts) {
    const ordered = [...methods, ...accessors].sort((a, b) => methodNode.get(a).node.pos - methodNode.get(b).node.pos);
    const out = renderPart({
      part, header, exportName, methods: ordered, recs: ordered.map((n) => methodNode.get(n)), section: undefined,
      imports, importDecls, moduleOf, byName, psf, tag: tag, host, accessors: accessors.length > 0,
    });
    rendered.push([join(PARTS_DIR, `${part}.ts`), out, part in oversize]);
  }
  if (sharedFile) {
    const lines = [`/* ${init.shared.header} */`];
    lines.push(...importLines(shared, imports, importDecls, dirname(sharedFile), init.shared.module, moduleOf, byName, tag, host));
    let body = "";
    shared.forEach((d, i) => {
      // Declarations adjacent in the original stay adjacent.
      if (i > 0) body += /\n[ \t]*\n/.test(text.slice(shared[i - 1].span.end, d.node.getStart(psf))) ? "\n\n" : "\n";
      body += d.span.lead + (d.exported ? "" : "export ") + d.span.body;
    });
    rendered.push([sharedFile, lines.join("\n") + "\n\n" + body + "\n", false]);
  }
  // Repoints of a new file apply to its rendered text.
  const newFiles = new Set(rendered.map(([file]) => file));
  for (const r of rendered) {
    for (const [file, from, to] of repoints) if (file === r[0]) r[1] = replacedOnce(r[1], file, from, to, tag);
  }
  for (const r of rendered) {
    const [file, out, isOversize] = r;
    const n = lineCount(out);
    const part = relative(PARTS_DIR, file).replace(/\.ts$/, "");
    if (isOversize) {
      if (n <= MAX_LINES) throw new Error(`${tag}: ${part} is ${n} lines, within ${MAX_LINES}; drop it from oversize`);
    } else if (n > MAX_LINES) {
      throw new Error(`${tag}: ${file} would be ${n} lines, over ${MAX_LINES}`);
    }
    r.splice(2, 1, n, isOversize);
  }

  // The class's file.
  const edits = [...docEdits, ...importPruneEdits(text, psf, keptImports)];
  for (const [n, { span: s }] of methodNode) edits.push([s.cut, s.end, keptText.get(n) ?? ""]);
  for (const d of shared) edits.push([d.span.cut, d.span.end, ""]);
  const lastImport = [...psf.statements].filter(ts.isImportDeclaration).at(-1);
  const newImports = [];
  if (keptShared.size > 0) {
    const names = shared.flatMap((d) => (keptShared.has(d.name) ? d.names : []));
    newImports.push(importLine(false, names, spec(dirname(HOST_FILE), sharedFile)));
  }
  if (init) newImports.push(`import { installPart } from "${spec(dirname(HOST_FILE), INSTALL_FILE)}";`);
  newImports.push(...parts.map(([part, { exportName }]) => `import { ${exportName} } from "${spec(dirname(HOST_FILE), join(PARTS_DIR, `${part}.ts`))}";`));
  // After the last import; or, when the move drops that whole import (unit
  // D1: the statics step's import, of names only moved code reads), in its
  // place.
  const lastGone = importDropped(lastImport, keptImports, tag);
  if (lastGone) {
    const at = text.lastIndexOf("\n", lastImport.getStart(psf)) + 1;
    edits.push([at, at, newImports.join("\n") + "\n"]);
  } else edits.push([lastImport.end, lastImport.end, "\n" + newImports.join("\n")]);
  const installLines = parts.map(([, { exportName }]) => `\ninstallPart(${CLS}, ${exportName});`).join("");
  if (init) edits.push([cls.end, cls.end, `\n\n${init.installComment}${installLines}`]);
  else edits.push([installs.at(-1).node.end, installs.at(-1).node.end, installLines]);
  if (init) edits.push(...privateEdits(text, psf, cls, moved, tag));
  staged.set(HOST_FILE, applyEdits(text, edits, tag));

  const testFile = host.testFile;
  if (!testFile) throw new Error(`${tag}: host ${CLS} names no testFile (the wasm-install-part-*.test.ts that lists its parts)`);
  if (!existsSync(testFile)) throw new Error(`${tag}: ${testFile}: no such file (host ${CLS}'s testFile)`);
  let testText = stagedText(testFile);
  if (init) testText = initTestText(testText, testFile, init, tag);
  testText = installTestText(testText, testFile, parts, host, tag);
  if (lineCount(testText) > MAX_LINES) throw new Error(`${tag}: ${testFile} would be ${lineCount(testText)} lines (limit ${MAX_LINES}); give ${CLS} another testFile`);
  staged.set(testFile, testText);
  const pending = sizePendingText(stagedText(SIZE_CONFIG_FILE), rendered, oversize, host, tag);
  if (pending !== null) staged.set(SIZE_CONFIG_FILE, pending);
  for (const [file, from, to] of repoints) if (!newFiles.has(file)) staged.set(file, replacedOnce(stagedText(file), file, from, to, tag));

  // Every check has passed: write.
  for (const [file, out, , isOversize] of rendered) writeOut(file, out, tag, isOversize);
  for (const [file, out] of staged) writeFileSync(file, out);
  for (const [file, , n] of rendered) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
  console.log(`${String(lineCount(readFileSync(HOST_FILE, "utf8"))).padStart(5)}  ${HOST_FILE}`);
}

/* init: the edits that take `private` off every class member that stays
 * (not in `moved`) and off the constructor's parameter properties. A
 * protected member is refused (a part could not reach it either). */
function privateEdits(text, sf, cls, moved, tag) {
  const edits = [];
  const drop = (mod) => {
    const after = /^[ \t]+/.exec(text.slice(mod.end));
    if (!after) throw new Error(`${tag}: no space after a private modifier`);
    edits.push([mod.getStart(sf), mod.end + after[0].length, ""]);
  };
  const visit = (mods, label) => {
    for (const mod of mods ?? []) {
      if (mod.kind === ts.SyntaxKind.ProtectedKeyword) throw new Error(`${tag}: ${label} is protected`);
      if (mod.kind === ts.SyntaxKind.PrivateKeyword) drop(mod);
    }
  };
  for (const m of cls.members) {
    if (moved.has(m)) continue;
    visit(m.modifiers, memberName(m) ?? "a member");
    if (ts.isConstructorDeclaration(m)) for (const p of m.parameters) visit(p.modifiers, p.name.getText(sf));
  }
  return edits;
}

/* init: the host's test file with `init.testImports` after its last
 * import and `init.testBlock` at its end. */
function initTestText(text, file, init, tag) {
  if (!init.testBlock.includes("\n  ];\n")) throw new Error(`${tag}: init.testBlock has no parts list`);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const last = sf.statements.filter(ts.isImportDeclaration).at(-1);
  if (!last) throw new Error(`${tag}: ${file}: no imports found`);
  const at = text.indexOf("\n", last.end) + 1;
  text = text.slice(0, at) + init.testImports.map((l) => `${l}\n`).join("") + text.slice(at);
  return text + "\n" + init.testBlock;
}

/* `text` with `from`, which must occur exactly once, replaced by `to`. */
export function replacedOnce(text, file, from, to, tag) {
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`${tag}: ${file}: expected exactly one ${JSON.stringify(from.slice(0, 80))}`);
  return text.slice(0, i) + to + text.slice(i + from.length);
}

/* eslint.config.mjs's SIZE_PENDING lists each `oversize` part over its
 * SIZE_CEILING after the class's file, with its reason; the new config
 * text, or null when there is none. An `oversize` part over MAX_LINES but
 * within the ceiling is not listed: the max-lines rule allows it, and the
 * guard refuses a pending file that is already within the ceiling. Lines
 * are counted the way the max-lines rule and the guard count them. */
function sizePendingText(text, rendered, oversize, host, tag) {
  const file = SIZE_CONFIG_FILE;
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error(`${tag}: ${file}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(text)?.[1];
  if (!root) throw new Error(`${tag}: ${file}: SIZE_ROOT not found`);
  const entries = [];
  for (const [path, , n, isOversize] of rendered) {
    if (!isOversize || n <= ceiling) continue;
    const part = relative(host.out, path).replace(/\.ts$/, "");
    entries.push(`  // ${oversize[part]}\n  "${relative(root, path)}",\n`);
  }
  if (entries.length === 0) return null;
  const hostEntry = `  "${relative(root, host.src)}",\n`;
  return replacedOnce(text, file, hostEntry, hostEntry + entries.join(""), tag);
}

/* The host's test file imports each part (after the host's last part
 * import, or after its last import when the host has none yet) and lists
 * it with the parts the host's file installs (the list that `listStart`
 * opens). */
function installTestText(text, file, parts, host, tag) {
  const dir = dirname(file);
  const outSpec = spec(dir, host.out + ".ts").replace(/\.js$/, "");
  const esc = outSpec.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const importRe = new RegExp(`^import \\{ \\w+Part \\} from "${esc}\\/[\\w/-]+\\.js";\\n`, "gm");
  let at;
  const lastImport = [...text.matchAll(importRe)].at(-1);
  if (lastImport) at = lastImport.index + lastImport[0].length;
  else {
    // The host's own file may sit in its parts directory (unit SM1's
    // smb/function-lowering.ts): its import is not a part's.
    const hostSpec = spec(dir, host.src);
    const others = [...text.matchAll(new RegExp(`from "(${esc}\\/[^"]+)"`, "g"))].filter((m) => m[1] !== hostSpec);
    if (others.length) throw new Error(`${tag}: ${file}: imports from ${outSpec} but no part imports found`);
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const last = sf.statements.filter(ts.isImportDeclaration).at(-1);
    if (!last) throw new Error(`${tag}: ${file}: no imports found`);
    at = text.indexOf("\n", last.end) + 1;
  }
  const imports = parts.map(([part, { exportName }]) => `import { ${exportName} } from "${spec(dir, join(host.out, `${part}.ts`))}";\n`);
  text = text.slice(0, at) + imports.join("") + text.slice(at);
  const listStart = text.indexOf(host.listStart);
  const listEnd = text.indexOf("\n  ];\n", listStart);
  if (listStart < 0 || listEnd < 0 || text.indexOf(host.listStart, listStart + 1) >= 0) throw new Error(`${tag}: ${file}: no single parts list found`);
  const entries = parts.map(([, { exportName }]) => `\n    ["${exportName}", ${exportName}],`);
  return text.slice(0, listEnd) + entries.join("") + text.slice(listEnd);
}

/* Whether every reference under `root` to the class `cls` is in a type
 * (a type reference, an indexed access, a `typeof` query): erased at run
 * time, so a type import of the class serves it. An instantiation
 * expression (`Cls<T>`, an ExpressionWithTypeArguments, which TypeScript
 * counts as a type node) is a value. */
function selfRefsTypeOnly(root, cls, checker) {
  let typeOnly = true;
  const visit = (n) => {
    if (!typeOnly) return;
    if (ts.isIdentifier(n) && n.text !== "this" && checker.getSymbolAtLocation(n)?.declarations?.includes(cls)) {
      let inType = false;
      for (let p = n.parent; p && p !== root; p = p.parent) if (ts.isTypeNode(p) && !ts.isExpressionWithTypeArguments(p)) inType = true;
      if (!inType) typeOnly = false;
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return typeOnly;
}

/* Whether importPruneEdits drops the whole import `imp`: a side-effect
 * import binds nothing and stays; a default import is refused there, and
 * here by name. */
function importDropped(imp, keptImports, tag) {
  const clause = imp.importClause;
  if (clause === undefined) return false;
  if (clause.name !== undefined) throw new Error(`${tag}: the import of "${imp.moduleSpecifier.text}" has a default binding, which the import pruning does not handle`);
  const nb = clause.namedBindings;
  return ts.isNamespaceImport(nb) ? !keptImports.has(nb.name.text) : nb.elements.every((el) => !keptImports.has(el.name.text));
}

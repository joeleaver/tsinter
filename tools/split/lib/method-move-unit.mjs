/* The run of a codemod that moves Assembler methods, and only methods,
 * out of backend/wasm/emitter.ts into part files under
 * backend/wasm/assembler/ (units E2 onward; E1 built the machinery,
 * assembler/install-part.ts). A unit's codemod names its parts and calls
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
 *   2. A doc comment that sat detached from its method (other members had
 *      been inserted between them) moves with the method (`detachedDocs`:
 *      the comment in member `in`'s leading comments that starts with
 *      `startsWith` moves to the front of moved method `to`'s; the blank
 *      lines after it go too. `in` may stay or move).
 *      A comment that leads a moved method but belongs to the members after
 *      it, such as a section header for fields that stay, stays in
 *      emitter.ts where the method was (`keptComments`: the comment that
 *      starts with `startsWith` must be moved method `in`'s first leading
 *      comment; it keeps the blank lines before it, and the blank lines
 *      after it leave with the method's lead).
 *   3. emitter.ts drops the imports only moved code used, imports the new
 *      parts after its last import, and installs them after the parts
 *      already installed.
 *   4. wasm-install-part.test.ts lists the new parts, and comments that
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
 * refuses, emitter.ts is put back as it was and the tree is untouched. */
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  MAX_LINES,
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
  spec,
  writeOut,
} from "./assembler-parts.mjs";
import { segmentSwitchMethod } from "./segment-switch.mjs";

/* Cuts each of `switches` ({ method, segments }, in order) with
 * segmentSwitchMethod, then runs runMethodMoveUnit with the rest of the
 * arguments. If any step throws, emitter.ts gets back the text it had
 * before the first step (the move writes nothing until all its checks
 * pass, and the segment steps write only emitter.ts), and the error is
 * rethrown. */
export function runSegmentedMoveUnit({ tag, switches, ...move }) {
  const before = readFileSync(SRC, "utf8");
  try {
    for (const { method, segments } of switches) segmentSwitchMethod({ tag, method, segments });
    runMethodMoveUnit({ tag, ...move });
  } catch (err) {
    if (readFileSync(SRC, "utf8") !== before) {
      writeFileSync(SRC, before);
      console.error(`${tag}: refused; emitter.ts restored to its text before the segment steps`);
    }
    throw err;
  }
}

const INSTALL_PART_TEST_FILE = "packages/compiler/test/wasm-install-part.test.ts";
const SIZE_CONFIG_FILE = "eslint.config.mjs";

/* `parts`: part path under assembler/ (no extension) → { header (the part
 * file's header comment, without its opening), exportName, methods (the
 * Assembler method names it holds) }. */
export function runMethodMoveUnit({ tag, parts: partsSpec, detachedDocs = [], keptComments = [], repoints = [], oversize = {} }) {
  const text = readFileSync(SRC, "utf8");
  const parts = Object.entries(partsSpec);
  for (const part of Object.keys(oversize)) if (!partsSpec[part]) throw new Error(`${tag}: oversize names ${part}, which is not a part`);
  const installed = parts.filter(([, { exportName }]) => text.includes(`installPart(Assembler, ${exportName});`));
  const present = parts.filter(([part]) => existsSync(join(OUT, `${part}.ts`)));
  if (installed.length === parts.length && present.length === parts.length) {
    console.log(`${tag}: already applied (every part file exists and emitter.ts installs it); nothing to do`);
    return;
  }
  if (installed.length > 0 || present.length > 0) {
    throw new Error(`${tag}: half converted (${present.length} part files, ${installed.length} installed); start from a fresh checkout`);
  }
  if (!text.includes("installPart(Assembler, ")) throw new Error(`${tag}: emitter.ts installs no parts; E1 has not run`);

  const { checker, psf } = loadEmitter();
  const { imports, importDecls, decls, cls, installs } = collect(psf, tag);
  const declOfNode = new Map(decls.map((d) => [d.node, d]));
  const byName = new Map(decls.map((d) => [d.name, d]));

  // The methods, each exactly one Assembler member (a field included).
  const memberNames = new Map(); // name → count, over every class member
  for (const m of cls.members) {
    const n = memberName(m);
    if (n !== null) memberNames.set(n, (memberNames.get(n) ?? 0) + 1);
  }
  const span = makeSpan(text, psf, tag);
  const refsOf = makeRefs(checker, psf, imports, declOfNode);
  const partOf = new Map(); // method name → part
  const methodNode = new Map(); // method name → { node, span, imports, locals }
  for (const [part, { methods }] of parts) {
    for (const n of methods) {
      if (partOf.has(n)) throw new Error(`${tag}: method ${n} assigned twice`);
      partOf.set(n, part);
      const nodes = cls.members.filter((m) => memberName(m) === n);
      if (nodes.length === 0) throw new Error(`${tag}: Assembler has no member ${n}`);
      if (memberNames.get(n) !== 1) throw new Error(`${tag}: ${n} names ${memberNames.get(n)} Assembler members (an overload or a field of the same name)`);
      checkMovableMethod(nodes[0], n, psf, tag);
      const rec = { node: nodes[0], span: span(nodes[0], false), ...refsOf(nodes[0], null) };
      // Every top-level declaration left in emitter.ts is an entry point,
      // its state, or the class: a reference to one would be a cycle.
      for (const l of rec.locals) throw new Error(`${tag}: Assembler.${n} references ${l}, which stays in emitter.ts (an import cycle)`);
      methodNode.set(n, rec);
    }
  }

  // Comments that lead a moved method but belong to what stays (a section
  // header) stay in emitter.ts: the method's cut keeps the text from the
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
  // is cut from emitter.ts when its holder stays, and from the holder's
  // moved leading comments when the holder moves too.
  const docEdits = []; // [start, end, ""] in emitter.ts
  for (const { in: holder, startsWith, to } of detachedDocs) {
    const members = cls.members.filter((m) => memberName(m) === holder);
    if (members.length !== 1) throw new Error(`${tag}: detachedDocs: Assembler has ${members.length} members named ${holder}`);
    if (!methodNode.has(to)) throw new Error(`${tag}: detachedDocs: ${to} is not a moved method`);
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
    const rec = methodNode.get(to);
    rec.span.lead = src.slice(lineStart, close) + "\n" + rec.span.lead;
  }

  // What stays in emitter.ts: every statement, minus the moved methods.
  const moved = new Set([...methodNode.values()].map((r) => r.node));
  const keptImports = new Set();
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    for (const x of refsOf(s, null, moved).imports) keptImports.add(x);
  }

  // Every file's new text is computed, and every check made, before
  // anything is written: a refused run leaves the tree untouched.
  const staged = new Map(); // file → its new text
  const stagedText = (file) => staged.get(file) ?? readFileSync(file, "utf8");

  // The parts.
  const rendered = []; // [file, text, line count, oversize]
  for (const [part, { header, exportName, methods }] of parts) {
    const ordered = [...methods].sort((a, b) => methodNode.get(a).node.pos - methodNode.get(b).node.pos);
    const out = renderPart({
      part, header, exportName, methods: ordered, recs: ordered.map((n) => methodNode.get(n)), section: undefined,
      imports, importDecls, moduleOf: new Map(), byName, psf, tag: tag,
    });
    const file = join(OUT, `${part}.ts`);
    const n = lineCount(out);
    if (part in oversize) {
      if (n <= MAX_LINES) throw new Error(`${tag}: ${part} is ${n} lines, within ${MAX_LINES}; drop it from oversize`);
    } else if (n > MAX_LINES) {
      throw new Error(`${tag}: ${file} would be ${n} lines, over ${MAX_LINES}`);
    }
    rendered.push([file, out, n, part in oversize]);
  }

  // emitter.ts.
  const edits = [...docEdits, ...importPruneEdits(text, psf, keptImports)];
  for (const [n, { span: s }] of methodNode) edits.push([s.cut, s.end, keptText.get(n) ?? ""]);
  const lastImport = [...psf.statements].filter(ts.isImportDeclaration).at(-1);
  const partImports = parts.map(([part, { exportName }]) => `import { ${exportName} } from "${spec(WASM, join(OUT, `${part}.ts`))}";`);
  edits.push([lastImport.end, lastImport.end, "\n" + partImports.join("\n")]);
  const lastInstall = installs.at(-1).node;
  edits.push([lastInstall.end, lastInstall.end, parts.map(([, { exportName }]) => `\ninstallPart(Assembler, ${exportName});`).join("")]);
  staged.set(SRC, applyEdits(text, edits, tag));

  staged.set(INSTALL_PART_TEST_FILE, installTestText(stagedText(INSTALL_PART_TEST_FILE), parts, tag));
  const pending = sizePendingText(stagedText(SIZE_CONFIG_FILE), rendered, oversize, tag);
  if (pending !== null) staged.set(SIZE_CONFIG_FILE, pending);
  for (const [file, from, to] of repoints) staged.set(file, replacedOnce(stagedText(file), file, from, to, tag));

  // Every check has passed: write.
  for (const [file, out, , isOversize] of rendered) writeOut(file, out, tag, isOversize);
  for (const [file, out] of staged) writeFileSync(file, out);
  for (const [file, , n] of rendered) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
  console.log(`${String(lineCount(readFileSync(SRC, "utf8"))).padStart(5)}  ${SRC}`);
}

/* `text` with `from`, which must occur exactly once, replaced by `to`. */
function replacedOnce(text, file, from, to, tag) {
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`${tag}: ${file}: expected exactly one ${JSON.stringify(from.slice(0, 80))}`);
  return text.slice(0, i) + to + text.slice(i + from.length);
}

/* eslint.config.mjs's SIZE_PENDING lists each `oversize` part over its
 * SIZE_CEILING after emitter.ts, with its reason; the new config text, or
 * null when there is none. An `oversize` part over MAX_LINES but within the
 * ceiling is not listed: the max-lines rule allows it, and the guard
 * refuses a pending file that is already within the ceiling. Lines are
 * counted the way the max-lines rule and the guard count them. */
function sizePendingText(text, rendered, oversize, tag) {
  const file = SIZE_CONFIG_FILE;
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error(`${tag}: ${file}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(text)?.[1];
  if (!root) throw new Error(`${tag}: ${file}: SIZE_ROOT not found`);
  const entries = [];
  for (const [path, , n, isOversize] of rendered) {
    if (!isOversize || n <= ceiling) continue;
    const part = relative(OUT, path).replace(/\.ts$/, "");
    entries.push(`  // ${oversize[part]}\n  "${relative(root, path)}",\n`);
  }
  if (entries.length === 0) return null;
  const emitterEntry = `  "${relative(root, SRC)}",\n`;
  return replacedOnce(text, file, emitterEntry, emitterEntry + entries.join(""), tag);
}

/* wasm-install-part.test.ts imports each part and lists it with the parts
 * emitter.ts installs. */
function installTestText(text, parts, tag) {
  const file = INSTALL_PART_TEST_FILE;
  const dir = dirname(file);
  const importRe = /^import \{ \w+Part \} from "\.\.\/src\/backend\/wasm\/assembler\/[\w/-]+\.js";\n/gm;
  const lastImport = [...text.matchAll(importRe)].at(-1);
  if (!lastImport) throw new Error(`${tag}: ${file}: no part imports found`);
  const at = lastImport.index + lastImport[0].length;
  const imports = parts.map(([part, { exportName }]) => `import { ${exportName} } from "${spec(dir, join(OUT, `${part}.ts`))}";\n`);
  text = text.slice(0, at) + imports.join("") + text.slice(at);
  const listStart = text.indexOf("  const parts: [string, object][] = [\n");
  const listEnd = text.indexOf("\n  ];\n", listStart);
  if (listStart < 0 || listEnd < 0) throw new Error(`${tag}: ${file}: no parts list found`);
  const entries = parts.map(([, { exportName }]) => `\n    ["${exportName}", ${exportName}],`);
  return text.slice(0, listEnd) + entries.join("") + text.slice(listEnd);
}

/* What the codemods that split backend/wasm/emitter.ts's Assembler into
 * parts share (tools/split/e1-emitter-plumbing.mjs, which built the
 * machinery, and the units after it): reading emitter.ts with a one-file
 * type checker, verbatim member spans, reference resolution, the refusals
 * for a method that cannot leave a class body, writing a part file, the
 * import lines and edits of the rewritten emitter.ts, the cycle check over
 * new modules, and repointing the importers of a moved declaration. (The
 * whole run of a methods-only unit is lib/method-move-unit.mjs.)
 *
 * A class split has a HOST ({ src, out, className }: the class's file,
 * the directory its parts go in, and the class's name). Every helper that
 * needs one takes it as an optional last argument (or a `host` field),
 * defaulting to ASSEMBLER (emitter.ts's Assembler, parts under
 * assembler/), so the Assembler units run exactly as before; another
 * class's split (tools/split/t1-typedarrays.mjs: typedarrays.ts's
 * BytesBuilder, parts under typed/) passes its own.
 *
 * Every helper throws (with the caller's tag) rather than guess. */
import ts from "typescript";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

export const WASM = "packages/compiler/src/backend/wasm";
export const SRC = join(WASM, "emitter.ts");
export const OUT = join(WASM, "assembler");
export const INSTALL_FILE = "packages/compiler/src/partial-class/install-part.ts";
export const MAX_LINES = 700;

/* The Assembler split: every helper's default host. */
export const ASSEMBLER = Object.freeze({ src: SRC, out: OUT, className: "Assembler" });

/* The host's file (emitter.ts by default) parsed, with a one-file
 * program's type checker (no imports resolved, no lib), so references to
 * its own top-level names and imports resolve exactly and a shadowing
 * local never counts. */
export function loadEmitter(host = ASSEMBLER) {
  const src = host.src;
  const text = readFileSync(src, "utf8");
  const sf = ts.createSourceFile(src, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [src],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  return { text, checker: program.getTypeChecker(), psf: program.getSourceFile(src) };
}

/* A node's span for a move: `body` is its verbatim text (plus a one-line
 * comment trailing its last line), `lead` its own leading comments (from
 * the line after the previous code, blank lines dropped), and [cut, end)
 * the range to remove (from the end of the previous code's line). */
export function makeSpan(text, psf, tag) {
  return (node, first) => {
    const full = node.getFullStart();
    const start = node.getStart(psf);
    const lead = text.slice(full, start);
    const nl = lead.indexOf("\n");
    if (nl < 0 && !first) throw new Error(`${tag}: ${text.slice(start, start + 40)}… starts on the line of the previous code`);
    const cut = nl < 0 ? full : full + nl;
    let end = node.end;
    for (const r of ts.getTrailingCommentRanges(text, node.end) ?? []) {
      if (r.kind === ts.SyntaxKind.MultiLineCommentTrivia && text.slice(r.pos, r.end).includes("\n")) {
        throw new Error(`${tag}: a multi-line comment trails ${text.slice(start, start + 40)}…`);
      }
      end = r.end;
    }
    const ownLead = (nl < 0 ? lead : lead.slice(nl + 1)).replace(/^([ \t]*\n)+/, "");
    return { cut, end, lead: ownLead, body: text.slice(start, end) };
  };
}

/* refsOf(root, self, skip): the original imports (local names) and the
 * top-level declarations (by collect's name, other than `self`) that the
 * code under `root` references, not descending into the nodes in `skip`. */
export function makeRefs(checker, psf, imports, declOfNode) {
  const importDeclOf = new Map(); // import specifier node → local name
  for (const [name, i] of imports) importDeclOf.set(i.node, name);
  const topOf = (node) => {
    let n = node;
    while (n && n.parent !== psf) n = n.parent;
    return n;
  };
  return (root, self, skip) => {
    const out = { imports: new Set(), locals: new Set() };
    const visit = (n) => {
      if (skip && skip.has(n)) return;
      // `this` in a type query (`typeof this.field`) is parsed as a name
      // and resolves to the class, but it means the instance, as `this`
      // in code does: not a reference to the class's binding.
      if (ts.isIdentifier(n) && n.text === "this") return;
      if (ts.isIdentifier(n)) {
        const sym = ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n
          ? checker.getShorthandAssignmentValueSymbol(n.parent)
          : checker.getSymbolAtLocation(n);
        for (const decl of sym?.declarations ?? []) {
          if (importDeclOf.has(decl)) out.imports.add(importDeclOf.get(decl));
          else {
            const top = topOf(decl);
            const owner = top && declOfNode.get(top);
            if (owner && owner !== self && isTopLevelBinding(decl, top)) out.locals.add(owner.name);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    return out;
  };
}

/* A part file: `export const <exportName> = { <methods> } satisfies
 * ThisType<Assembler> & PartMethods;` (with `accessors`, a part of get-only
 * accessors: `& PartAccessors`, each declared `readonly` below) (each method's text verbatim minus
 * its `private`, plus a leading `this: Assembler` parameter when a
 * parameter default reads `this` (withThisParam), followed by a comma),
 * then the augmentation of emitter.ts
 * that declares each method on the Assembler interface. `recs` are the
 * methods ({ node, span, imports, locals }) in order; `section` is an
 * optional comment that heads the object. For another `host`, its class
 * and file stand in for Assembler and emitter.ts.
 *
 * A local a method uses that no module in `moduleOf` holds is a type the
 * class's file keeps and exports (the caller refuses anything else): it
 * is imported, as a type, with the class. */
export function renderPart({ part, header, exportName, methods, recs, section, imports, importDecls, moduleOf, byName, psf, tag, host = ASSEMBLER, accessors = false }) {
  const { src, out, className } = host;
  const dir = join(out, dirname(part));
  const lines = [`/* ${header}\n *\n * Installed on ${className}.prototype by installPart (${basename(src)}). */`];
  const kept = (l) => !moduleOf.get(l);
  const hostTypes = [...new Set(recs.flatMap((r) => [...r.locals].filter(kept)))]
    .sort((a, b) => byName.get(a).node.pos - byName.get(b).node.pos)
    .flatMap((l) => byName.get(l).names);
  const users = hostTypes.length === 0 ? recs : recs.map((r) => ({ ...r, locals: new Set([...r.locals].filter((l) => !kept(l))) }));
  lines.push(...importLines(users, imports, importDecls, dir, `part:${part}`, moduleOf, byName, tag, host));
  if (hostTypes.length === 0) lines.push(`import type { ${className} } from "${spec(dir, src)}";`);
  else lines.push(importLine(true, [className, ...hostTypes], spec(dir, src)));
  const partType = accessors ? "PartAccessors" : "PartMethods";
  lines.push(`import type { ${partType} } from "${spec(dir, INSTALL_FILE)}";`);
  const bodies = recs.map((r) => r.span.lead + stripAccessibility(r.node, withThisParam(r.node, r.span.body, psf, className), psf, tag) + ",");
  // A get-only accessor is read-only on the class; so it stays.
  const iface = methods.map((n) => `    ${accessors ? "readonly " : ""}${n}: (typeof ${exportName})["${n}"];`);
  return (
    lines.join("\n") +
    `\n\nexport const ${exportName} = {\n` +
    (section ? `  ${section}\n\n` : "") +
    bodies.join("\n\n") +
    `\n} satisfies ThisType<${className}> & ${partType};\n\n` +
    `declare module "${spec(dir, src)}" {\n  interface ${className} {\n${iface.join("\n")}\n  }\n}\n`
  );
}

/* The edits that drop from emitter.ts's imports every name the code that
 * stays (`keptImports`, local names) no longer uses: a whole import whose
 * names all went, or the gone names of a named import (which becomes
 * `import type` when only type-only names are left). */
export function importPruneEdits(text, sf, keptImports) {
  const edits = [];
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s)) continue;
    const clause = s.importClause;
    // A side-effect import binds nothing: it stays. A default binding is
    // refused by name rather than pruned as if it were not there.
    if (clause === undefined) continue;
    if (clause.name !== undefined) throw new Error(`importPruneEdits: the import of "${s.moduleSpecifier.text}" has a default binding, which the import pruning does not handle`);
    const nb = clause.namedBindings;
    if (ts.isNamespaceImport(nb)) {
      if (!keptImports.has(nb.name.text)) edits.push(lineRange(text, s));
      continue;
    }
    const keep = nb.elements.filter((el) => keptImports.has(el.name.text));
    if (keep.length === nb.elements.length) continue;
    if (keep.length === 0) {
      edits.push(lineRange(text, s));
      continue;
    }
    const multi = text.slice(nb.getStart(sf), nb.end).includes("\n");
    // Only type-only specifiers left: the whole import becomes `import type`.
    const allType = !clause.isTypeOnly && keep.every((el) => el.isTypeOnly);
    const els = keep.map((el) => (allType ? el.getText(sf).replace(/^type\s+/, "") : el.getText(sf)));
    edits.push([nb.getStart(sf), nb.end, multi ? `{\n${els.map((e) => `  ${e},\n`).join("")}}` : `{ ${els.join(", ")} }`]);
    if (allType) edits.push([clause.getStart(sf), clause.getStart(sf), "type "]);
  }
  return edits;
}

/* Applies [start, end, replacement] edits to `text`; refuses overlaps. */
export function applyEdits(text, edits, tag) {
  const sorted = [...edits].sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][1] > sorted[i - 1][0]) {
      throw new Error(`${tag}: overlapping edits at ${sorted[i][0]}..${sorted[i][1]} and ${sorted[i - 1][0]}..${sorted[i - 1][1]}`);
    }
  }
  let out = text;
  for (const [a, b, rep] of sorted) out = out.slice(0, a) + rep + out.slice(b);
  return out;
}

/* `oversize`: the file may exceed MAX_LINES (its unit lists it in
 * eslint.config.mjs's SIZE_PENDING with the reason). */
export function writeOut(file, out, tag, oversize = false) {
  const n = lineCount(out);
  if (n > MAX_LINES && !oversize) throw new Error(`${tag}: ${file} would be ${n} lines, over ${MAX_LINES}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, out);
  return [file, n];
}

/* Lines as eslint's max-lines counts them. */
export function lineCount(text) {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  return lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
}

/* A module specifier for `target` (a .ts path) as seen from `dir`. */
export function spec(dir, target) {
  let r = relative(dir, target).replace(/\.ts$/, ".js");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/* An original import specifier (relative to `base`, the host file's
 * directory: backend/wasm by default), as seen from `dir`. */
export function repath(dir, source, base = WASM) {
  if (!source.startsWith(".")) return source;
  return spec(dir, join(base, source).replace(/\.js$/, ".ts"));
}

/* The import lines of a new file: the original imports its code uses
 * (grouped by source, in the original's order, each keeping its `type`
 * and its `as`), then the moved declarations it uses from other modules
 * (each a module path under `host.out`, without its extension). `host`
 * is a class split's host (ASSEMBLER by default: the original's import
 * specifiers are relative to dirname(host.src)), or, for a module-function
 * split, `{ base, out }`: the split file's directory and the new modules'. */
export function importLines(users, imports, importDecls, dir, self, moduleOf, byName, tag, host = ASSEMBLER) {
  const base = host.base ?? dirname(host.src);
  const usedImports = new Set();
  const locals = new Set();
  for (const u of users) {
    for (const i of u.imports) usedImports.add(i);
    for (const l of u.locals) if (moduleOf.get(l) !== self) locals.add(l);
  }
  const lines = [];
  for (const source of importDecls) {
    const names = [...imports.entries()].filter(([n, i]) => i.source === source && usedImports.has(n));
    if (names.length === 0) continue;
    const ns = names.find(([, i]) => i.kind === "ns");
    if (ns) {
      if (names.length !== 1) throw new Error(`${tag}: namespace import ${source} mixed with named`);
      lines.push(`import ${ns[1].typeOnly ? "type " : ""}* as ${ns[0]} from "${repath(dir, source, base)}";`);
      continue;
    }
    const def = names.find(([, i]) => i.kind === "default");
    if (def) {
      if (names.length !== 1) throw new Error(`${tag}: default import ${source} mixed with named`);
      lines.push(`import ${def[1].typeOnly ? "type " : ""}${def[0]} from "${repath(dir, source, base)}";`);
      continue;
    }
    const allType = names.every(([, i]) => i.typeOnly);
    const els = names.map(([n, i]) => `${!allType && i.typeOnly ? "type " : ""}${i.imported !== n ? `${i.imported} as ` : ""}${n}`);
    lines.push(importLine(allType, els, repath(dir, source, base)));
  }
  const byModule = new Map();
  for (const l of [...locals].sort((a, b) => byName.get(a).node.pos - byName.get(b).node.pos)) {
    const m = moduleOf.get(l);
    if (!byModule.has(m)) byModule.set(m, []);
    byModule.get(m).push(l);
  }
  for (const m of [...byModule.keys()].sort()) {
    const names = byModule.get(m).flatMap((l) => byName.get(l).names.map((n) => [n, !isValueDecl(byName.get(l))]));
    const allType = names.every(([, t]) => t);
    const els = names.map(([n, t]) => (!allType && t ? `type ${n}` : n));
    lines.push(importLine(allType, els, spec(dir, join(host.out, `${m}.ts`))));
  }
  return lines;
}

export function importLine(typeOnly, els, from) {
  const one = `import ${typeOnly ? "type " : ""}{ ${els.join(", ")} } from "${from}";`;
  if (one.length <= 120) return one;
  return `import ${typeOnly ? "type " : ""}{\n${els.map((e) => `  ${e},\n`).join("")}} from "${from}";`;
}

/* A declaration that exists at run time (so importing it evaluates its module). */
export function isValueDecl(d) {
  return !ts.isTypeAliasDeclaration(d.node) && !ts.isInterfaceDeclaration(d.node);
}

export function memberName(m) {
  if (ts.isConstructorDeclaration(m) || ts.isClassStaticBlockDeclaration(m) || ts.isIndexSignatureDeclaration(m) || !m.name) return null;
  if (ts.isComputedPropertyName(m.name)) return null;
  return m.name.text;
}

/* Refuses a method whose meaning would change outside a class body. */
export function checkMovableMethod(m, name, sf, tag, className = "Assembler") {
  const why = (r) => {
    throw new Error(`${tag}: ${className}.${name} cannot move into a part: ${r}`);
  };
  if (!ts.isMethodDeclaration(m)) why(`it is a ${ts.SyntaxKind[m.kind]}, not a method`);
  if (!m.body) why("it has no body (an overload signature)");
  if (ts.isComputedPropertyName(m.name) || ts.isPrivateIdentifier(m.name)) why("its name is computed or private");
  for (const mod of m.modifiers ?? []) {
    if (ts.isDecorator(mod)) why("it has a decorator");
    if (mod.kind !== ts.SyntaxKind.PrivateKeyword && mod.kind !== ts.SyntaxKind.AsyncKeyword) {
      why(`it has the modifier ${mod.getText(sf)}`);
    }
  }
  for (const p of m.parameters) {
    // An untyped parameter would take its type from PartMethods, except one
    // defaulted to a literal: tsc gives it the literal's widened type
    // (`reset = false` is `reset?: boolean`) in a part as in the class.
    if (!p.type && !(p.initializer && isPlainLiteral(p.initializer))) why(`its parameter ${p.name.getText(sf)} has no type annotation`);
    if (ts.getModifiers(p)?.length) why("it has a parameter property");
  }
  const visit = (n) => {
    if (n.kind === ts.SyntaxKind.SuperKeyword) why("it uses super");
    if (ts.isMetaProperty(n)) why(`it uses ${n.getText(sf)}`);
    if (ts.isPrivateIdentifier(n)) why(`it uses the private name ${n.text}`);
    if (n.kind === ts.SyntaxKind.ThisType) why("it uses the polymorphic this type");
    if (ts.isIdentifier(n) && n.text === "arguments" && !isPropertyNameish(n)) why("it uses arguments");
    ts.forEachChild(n, visit);
  };
  visit(m);
}

/* Refuses a get-only accessor whose meaning would change outside a class
 * body (units E12 onward; installPart defines it as the class body does).
 * The caller has checked that no other member, a setter included, has
 * its name. */
export function checkMovableAccessor(m, name, sf, tag, className = "Assembler") {
  const why = (r) => {
    throw new Error(`${tag}: ${className}.${name} cannot move into a part: ${r}`);
  };
  if (!ts.isGetAccessorDeclaration(m)) why(`it is a ${ts.SyntaxKind[m.kind]}, not a get accessor`);
  if (!m.body) why("it has no body");
  if (!m.type) why("its type is not annotated");
  if (ts.isComputedPropertyName(m.name) || ts.isPrivateIdentifier(m.name)) why("its name is computed or private");
  for (const mod of m.modifiers ?? []) {
    if (ts.isDecorator(mod)) why("it has a decorator");
    if (mod.kind !== ts.SyntaxKind.PrivateKeyword) why(`it has the modifier ${mod.getText(sf)}`);
  }
  const visit = (n) => {
    if (n.kind === ts.SyntaxKind.SuperKeyword) why("it uses super");
    if (ts.isMetaProperty(n)) why(`it uses ${n.getText(sf)}`);
    if (ts.isPrivateIdentifier(n)) why(`it uses the private name ${n.text}`);
    if (n.kind === ts.SyntaxKind.ThisType) why("it uses the polymorphic this type");
    if (ts.isIdentifier(n) && n.text === "arguments" && !isPropertyNameish(n)) why("it uses arguments");
    ts.forEachChild(n, visit);
  };
  visit(m);
}

/* A boolean, number or string literal, or a negated number. */
function isPlainLiteral(e) {
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return true;
  if (ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true;
  return ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(e.operand);
}

function isPropertyNameish(n) {
  const p = n.parent;
  return (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n);
}

/* A moved method's text with `this: Assembler, ` inserted before its first
 * parameter when a parameter's default reads the method's `this`
 * (`code: Code = this.fn.code`). The object literal's ThisType<Assembler>
 * types `this` in a method's body but not in its parameter defaults, which
 * tsc then reads as an implicit-any `this` (TS2683); an explicit `this`
 * parameter types both. It is erased from the emitted JavaScript, so the
 * method's code is unchanged, and callers (`this.m(...)` on an Assembler)
 * already satisfy it. `body` starts at the method's first token. */
export function withThisParam(m, body, sf, className = "Assembler") {
  const readsThis = (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword) return true;
    // A non-arrow function or a class binds its own `this`.
    if (ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isClassLike(n)) return false;
    return ts.forEachChild(n, readsThis) ?? false;
  };
  if (!m.parameters.some((p) => p.initializer && readsThis(p.initializer))) return body;
  const at = m.parameters[0].getStart(sf) - m.getStart(sf);
  return body.slice(0, at) + `this: ${className}, ` + body.slice(at);
}

/* A moved method's text without `private`. */
export function stripAccessibility(m, body, sf, tag) {
  const start = m.getStart(sf);
  let out = body;
  const mods = (m.modifiers ?? []).filter((x) => x.kind === ts.SyntaxKind.PrivateKeyword).sort((a, b) => b.getStart(sf) - a.getStart(sf));
  for (const mod of mods) {
    const a = mod.getStart(sf) - start;
    const ws = /^[ \t]+/.exec(out.slice(a + "private".length));
    if (!ws) throw new Error(`${tag}: no space after a private modifier`);
    out = out.slice(0, a) + out.slice(a + "private".length + ws[0].length);
  }
  return out;
}

/* A whole statement with its line (from the line's start through its newline). */
export function lineRange(text, s) {
  const a = text.lastIndexOf("\n", s.getStart()) + 1;
  const b = text.indexOf("\n", s.end) + 1;
  return [a, b, ""];
}

export function* walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "dist" || ent.name === "corpus") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) yield* walk(p);
    else if (/\.(ts|mts|cts)$/.test(ent.name) && !ent.name.endsWith(".d.ts")) yield p;
  }
}

export function replaceOnce(file, from, to, tag) {
  const text = readFileSync(file, "utf8");
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`${tag}: ${file}: expected exactly one ${JSON.stringify(from.slice(0, 80))}`);
  writeFileSync(file, text.slice(0, i) + to + text.slice(i + from.length));
}

export function oneFileHost(sf) {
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

/* The original imports (local name → { source, imported, typeOnly, kind,
 * node }), the import sources in order, the top-level declarations, the
 * Assembler class, and the `installPart(Assembler, <part>);` statements
 * (the export names, in order). An import's `kind` is "named", "ns" (a
 * `* as` import) or "default" (a lone default import, `imported` then
 * "default"). `className` names the host class (Assembler by default);
 * a module-function split (a file of top-level
 * functions, no host class) passes `{ requireClass: false }`, and `cls`
 * is then null. With `{ localReexports: true }` a local export list of
 * imported names (`import { a } from "../x.js"; export { a };`, a facade
 * re-export) is accepted and returned in `reexports` (name → its import
 * record); any other local export list is refused. */
export function collect(sf, tag, { className = "Assembler", requireClass = true, localReexports = false } = {}) {
  const imports = new Map();
  const importDecls = [];
  const decls = [];
  const installs = [];
  const reexportLists = [];
  let cls = null;
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      const source = s.moduleSpecifier.text;
      if (!importDecls.includes(source)) importDecls.push(source);
      const clause = s.importClause;
      // A lone default import (`import ts from "typescript5";`); a default
      // beside named or namespace bindings is not handled.
      if (clause && clause.name && !clause.namedBindings) {
        const name = clause.name.text;
        if (imports.has(name)) throw new Error(`${tag}: ${name} imported twice`);
        imports.set(name, { source, imported: "default", typeOnly: clause.isTypeOnly, kind: "default", node: clause });
        continue;
      }
      if (!clause || clause.name || !clause.namedBindings) throw new Error(`${tag}: unexpected import shape: ${s.getText(sf)}`);
      const nb = clause.namedBindings;
      if (ts.isNamespaceImport(nb)) {
        imports.set(nb.name.text, { source, imported: nb.name.text, typeOnly: clause.isTypeOnly, kind: "ns", node: nb });
      } else {
        for (const el of nb.elements) {
          if (imports.has(el.name.text)) throw new Error(`${tag}: ${el.name.text} imported twice`);
          imports.set(el.name.text, {
            source,
            imported: (el.propertyName ?? el.name).text,
            typeOnly: clause.isTypeOnly || el.isTypeOnly,
            kind: "named",
            node: el,
          });
        }
      }
      continue;
    }
    if (ts.isExportDeclaration(s)) {
      if (!s.moduleSpecifier) {
        if (!localReexports) throw new Error(`${tag}: a local export list is not handled`);
        reexportLists.push(s);
        continue;
      }
      continue; // a re-export (`export { X } from "./y.js"`) stays
    }
    const install = installedPart(s, className);
    if (install !== null) {
      installs.push({ exportName: install, node: s });
      continue;
    }
    let names;
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) names = [s.name.text];
    else if (ts.isVariableStatement(s)) names = s.declarationList.declarations.map((d) => d.name.text);
    else throw new Error(`${tag}: unexpected top-level ${ts.SyntaxKind[s.kind]}`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    decls.push({ name: names.join(","), names, node: s, exported });
    if (ts.isClassDeclaration(s) && s.name.text === className) cls = s;
  }
  if (!cls && requireClass) throw new Error(`${tag}: no ${className} class`);
  // Every element of a local export list must name an import, unaliased
  // (the imports are only known once every statement has been read).
  const reexports = new Map();
  for (const s of reexportLists) {
    if (s.isTypeOnly || !s.exportClause || !ts.isNamedExports(s.exportClause)) {
      throw new Error(`${tag}: unexpected local export list: ${s.getText(sf)}`);
    }
    for (const el of s.exportClause.elements) {
      const name = el.name.text;
      if (el.propertyName || el.isTypeOnly || !imports.has(name) || imports.get(name).kind !== "named" || reexports.has(name)) {
        throw new Error(`${tag}: a local export of ${name} is not a plain re-export of an import`);
      }
      reexports.set(name, imports.get(name));
    }
  }
  return { imports, importDecls, decls, cls, installs, reexports };
}

/* `installPart(<className>, <name>);` → <name>; anything else → null. */
function installedPart(s, className) {
  if (!ts.isExpressionStatement(s) || !ts.isCallExpression(s.expression)) return null;
  const { expression: callee, arguments: args } = s.expression;
  if (!ts.isIdentifier(callee) || callee.text !== "installPart" || args.length !== 2) return null;
  if (!ts.isIdentifier(args[0]) || args[0].text !== className || !ts.isIdentifier(args[1])) return null;
  return args[1].text;
}

/* The declaration IS the top-level binding (the declaration itself, or one
 * of the variable statement's declarators), not something nested in it. */
export function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

/* Refuses a module graph (module → the modules it imports at run time)
 * with a cycle. */
export function assertAcyclic(graph, tag) {
  const state = new Map();
  const visit = (m, path) => {
    if (state.get(m) === "done") return;
    if (state.get(m) === "active") throw new Error(`${tag}: the new modules would import each other in a cycle: ${[...path, m].join(" → ")}`);
    state.set(m, "active");
    for (const n of graph.get(m) ?? []) visit(n, [...path, m]);
    state.set(m, "done");
  };
  for (const m of graph.keys()) visit(m, []);
}

/* Importers of emitter.js that name a moved declaration get it from its module. */
export function repointImporters(moduleOf, tag) {
  const target = SRC.replace(/\.ts$/, ".js");
  for (const file of [...walk("packages"), ...walk("tests")]) {
    if (file === SRC) continue;
    const text = readFileSync(file, "utf8");
    if (!text.includes("emitter.js")) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const edits = [];
    const check = (specNode) => specNode && ts.isStringLiteral(specNode) && join(dirname(file), specNode.text) === target;
    ts.forEachChild(sf, function visit(n) {
      if (ts.isImportDeclaration(n) && check(n.moduleSpecifier)) {
        const nb = n.importClause?.namedBindings;
        if (!nb || !ts.isNamedImports(nb)) return;
        const moved = nb.elements.filter((el) => moduleOf.get((el.propertyName ?? el.name).text));
        if (moved.length === 0) return;
        const stay = nb.elements.filter((el) => !moved.includes(el));
        const groups = new Map();
        for (const el of moved) {
          const m = moduleOf.get((el.propertyName ?? el.name).text);
          if (!groups.has(m)) groups.set(m, []);
          groups.get(m).push(el.getText(sf));
        }
        const lines = [];
        if (stay.length) lines.push(`import { ${stay.map((el) => el.getText(sf)).join(", ")} } from "${n.moduleSpecifier.text}";`);
        for (const [m, els] of groups) {
          lines.push(`import { ${els.join(", ")} } from "${spec(dirname(file), join(OUT, `${m}.ts`))}";`);
        }
        edits.push([n.getStart(sf), n.end, lines.join("\n")]);
        return;
      }
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && check(n.arguments[0])) {
        // `await import(".../emitter.js")`: a destructured moved name is refused (none exists today).
        const p = n.parent?.parent;
        if (p && ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name)) {
          for (const el of p.name.elements) {
            const nm = (el.propertyName ?? el.name).getText(sf);
            if (moduleOf.get(nm)) throw new Error(`${tag}: ${file} imports ${nm} dynamically from emitter.js; not handled`);
          }
        }
      }
      ts.forEachChild(n, visit);
    });
    if (edits.length === 0) continue;
    let out = text;
    for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + rep + out.slice(b);
    writeFileSync(file, out);
    console.log(`${tag}: repointed imports in ${file}`);
  }
}

#!/usr/bin/env node
/* Unit X5 of the oversize-file split: the two IR unions too large for one
 * file — IrLibFn (ir/nodes/lib-fn.ts) and IrExpr (ir/nodes/expr.ts) — are
 * each split into named family types, one module per family under
 * ir/nodes/lib-fn/ and ir/nodes/expr/, and the union becomes the union of
 * its families:
 *
 *   export type IrLibFn =
 *     | IrLibFnIslandDyn
 *     | IrLibFnFsPathOs
 *     | …;
 *
 * A TYPE-ONLY MOVE, no change to the public surface:
 *   - each family is a contiguous run of the union's members in their
 *     original order, named by its first and last member below; every
 *     member's text (its doc comment, its `|`, the member itself) is copied
 *     verbatim from the TypeScript AST span of the original file;
 *   - the family modules are internal: the ir barrel (ir/nodes.ts) is not
 *     touched and does not re-export them, so the public `ir` namespace
 *     (src/index.ts's `export * as ir`) gains no names. IrLibFn and IrExpr
 *     keep their doc comments and denote exactly the same member sets;
 *   - a family module imports (`import type`) the names its members use:
 *     the original file's imports, re-pathed one level down, and the
 *     original file's own declarations (IrExpr itself, IrNumBinOp, …) from
 *     it. The original file drops an import its remaining text no longer
 *     uses, and imports its families;
 *   - eslint.config.mjs's SIZE_PENDING list drops both files (with the
 *     comment line above each entry).
 *
 * Run from the repo root:
 *   node tools/split/x5-ir-unions.mjs
 * It refuses if a member falls outside every family (a member added
 * between one family's last member and the next one's first), if a
 * family's first or last member is missing or out of order, if a member
 * is keyed twice, if a family module would exceed 700 lines, or if a
 * comment trails a member across a family boundary. A member added
 * inside a family's run joins that family. On a file already split (the
 * union is exactly its family names, in order) it does nothing, so it is
 * idempotent; to take in members a branch added to an unsplit file,
 * re-run it on that file. */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

const NODES = "packages/compiler/src/ir/nodes";
const GUARD_FILE = "eslint.config.mjs";
const MAX_LINES = 700;

/* Each union: its file, its alias, the directory of its family modules,
 * how a member is keyed (`literal`: the string literal member itself;
 * `kind`: the string literal type of the object member's `kind`
 * property), and its families in union order. A family runs from its
 * `first` member to its `last` member inclusive; `about` opens the
 * module's header comment. */
const UNIONS = [
  {
    file: join(NODES, "lib-fn.ts"),
    alias: "IrLibFn",
    dir: "lib-fn",
    key: "literal",
    listPrefixes: true,
    families: [
      { name: "IrLibFnIslandDyn", file: "island-dyn", first: "island.eval", last: "dyn.toString",
        about: "The island hooks, json.parse and the dyn value helpers" },
      { name: "IrLibFnFsPathOs", file: "fs-path-os", first: "fs.readFileSync", last: "os.networkInterfaces",
        about: "The core fs calls, node:path and node:os" },
      { name: "IrLibFnMathNumStr", file: "math-num-str", first: "math.maxArr", last: "num.sameValue",
        about: "Math, number formatting and parsing, and string helpers" },
      { name: "IrLibFnUrlSymbol", file: "url-symbol", first: "intl.numFormatEnUs", last: "sym.toString",
        about: "Intl number formatting, URL, URLSearchParams, querystring and Symbol" },
      { name: "IrLibFnBigint", file: "bigint", first: "big.lit", last: "big.dvSet",
        about: "BigInt" },
      { name: "IrLibFnFileChild", file: "file-child", first: "fs.statSync", last: "procStream.write",
        about: "fs stats, fs/promises, file handles, and child processes" },
      { name: "IrLibFnNetHttp", file: "net-http", first: "net.createServer", last: "http.requestConnCb",
        about: "node:net, node:dgram, node:dns, node:test and node:http" },
      { name: "IrLibFnTlsHttp2", file: "tls-http2", first: "tls.createServer", last: "http.clientOnClose",
        about: "node:tls, node:https, node:http2 and the http client" },
      { name: "IrLibFnBufferProcess", file: "buffer-process", first: "crypto.randomUUID", last: "process.stderrWrite",
        about: "crypto, Buffer, more fs and fs/promises, zlib, and process" },
      { name: "IrLibFnTimersStdin", file: "timers-stdin", first: "timers.setTimeout", last: "stdin.nextChunk",
        about: "Timers, process events and exit, and stdin" },
      { name: "IrLibFnErrorObject", file: "error-object", first: "error.new", last: "dyn.cloneMissing",
        about: "Errors, globals, Object methods, console and structured clone" },
      { name: "IrLibFnEmitterStream", file: "emitter-stream", first: "regex.new", last: "error.errno",
        about: "RegExp construction, EventEmitter and node:stream" },
      { name: "IrLibFnAssertInspect", file: "assert-inspect", first: "assert.ok", last: "process.offRejectionHandled",
        about: "node:assert, util.inspect, string_decoder, readline, diagnostics_channel and async_hooks" },
      { name: "IrLibFnDateBytes", file: "date-bytes", first: "number.isFinite", last: "text.decode",
        about: "Number statics, Date, ArrayBuffer, tty, String statics and TextDecoder" },
      { name: "IrLibFnFsSyncCp", file: "fs-sync-cp", first: "fs.unlinkSync", last: "atomics.wait",
        about: "The remaining sync fs calls, fs.watch, X509 certificates, spawn options and Atomics" },
    ],
  },
  {
    file: join(NODES, "expr.ts"),
    alias: "IrExpr",
    dir: "expr",
    key: "kind",
    listPrefixes: false,
    families: [
      { name: "IrExprLiteral", file: "literal", first: "numLit", last: "varRef",
        about: "Literals, undefined and hole tests, and local reads" },
      { name: "IrExprOperator", file: "operator", first: "bin", last: "chainRecv",
        about: "Operators: arithmetic, update, assignment, logical, string, conditional and optional chaining" },
      { name: "IrExprBuiltin", file: "builtin", first: "strIntrinsic", last: "setIntrinsic",
        about: "String and regex intrinsics, template strings, arrays, bytes, maps and sets" },
      { name: "IrExprCall", file: "call", first: "call", last: "promiseWithResolvers",
        about: "Calls, closures, generators, await and promises" },
      { name: "IrExprClass", file: "class", first: "new", last: "recordKeyGet",
        about: "Classes, casts, fields and records" },
      { name: "IrExprDyn", file: "dyn", first: "dynFrom", last: "recordOrder",
        about: "The checked-dynamic (dyn) values, sequence expressions and record key order" },
      { name: "IrExprUnion", file: "union", first: "unionWrap", last: "unionEq",
        about: "Tagged unions and caught values" },
      { name: "IrExprLibIsland", file: "lib-island", first: "intrinsic", last: "jsBridgePromise",
        about: "Intrinsics, library calls, JSON and the island boundary" },
    ],
  },
];

function fail(msg) {
  console.error(`x5-ir-unions: ${msg}`);
  process.exit(1);
}

/* Wraps `text` into a block comment's lines of at most 78 columns: the
 * first starts with "/* ", the rest with " * ". */
function wrapComment(text) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && 3 + line.length + 1 + word.length > 78) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  lines.push(line);
  return lines.map((l, i) => (i === 0 ? "/* " : " * ") + l).join("\n");
}

function memberKey(u, node, sf) {
  if (u.key === "literal") {
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return node.literal.text;
  } else if (ts.isTypeLiteralNode(node)) {
    for (const m of node.members) {
      if (ts.isPropertySignature(m) && m.name && ts.isIdentifier(m.name) && m.name.text === "kind" && m.type
        && ts.isLiteralTypeNode(m.type) && ts.isStringLiteral(m.type.literal)) return m.type.literal.text;
    }
  }
  const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  return fail(`${u.file}:${line + 1}: a ${u.alias} member with no ${u.key === "literal" ? "string literal" : "`kind` literal"} key`);
}

/* The leftmost identifiers of every type reference and type query in
 * `node`: the names a member uses that something must declare. */
function referencedNames(node, out) {
  const leftmost = (n) => {
    while (ts.isQualifiedName(n)) n = n.left;
    while (ts.isPropertyAccessExpression(n)) n = n.expression;
    return ts.isIdentifier(n) ? n.text : null;
  };
  const visit = (n) => {
    if (ts.isTypeReferenceNode(n)) { const id = leftmost(n.typeName); if (id) out.add(id); }
    if (ts.isTypeQueryNode(n)) { const id = leftmost(n.exprName); if (id) out.add(id); }
    ts.forEachChild(n, visit);
  };
  visit(node);
}

function declaredNames(stmt) {
  if (ts.isVariableStatement(stmt)) return stmt.declarationList.declarations.map((d) => d.name.getText());
  return stmt.name ? [stmt.name.text] : [];
}

function isExported(stmt) {
  return (ts.getCombinedModifierFlags(stmt) & ts.ModifierFlags.Export) !== 0
    || (ts.isVariableStatement(stmt) && (ts.getCombinedModifierFlags(stmt.declarationList.declarations[0]) & ts.ModifierFlags.Export) !== 0);
}

function splitUnion(u) {
  const text = readFileSync(u.file, "utf8");
  const sf = ts.createSourceFile(u.file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const alias = sf.statements.find((s) => ts.isTypeAliasDeclaration(s) && s.name.text === u.alias);
  if (!alias) fail(`${u.file}: no type alias ${u.alias}`);
  const union = alias.type;
  if (!ts.isUnionTypeNode(union)) fail(`${u.file}: ${u.alias} is not a union`);
  const names = u.families.map((f) => f.name);

  // Already split: the union is exactly its families, in order.
  if (union.types.every((t) => ts.isTypeReferenceNode(t))) {
    const got = union.types.map((t) => t.typeName.getText(sf));
    if (got.join() !== names.join()) fail(`${u.file}: ${u.alias} is a union of [${got.join(", ")}], not of its families [${names.join(", ")}]`);
    console.log(`x5-ir-unions: ${u.file} already split; nothing to do`);
    return false;
  }
  if (union.types.some((t) => ts.isTypeReferenceNode(t))) fail(`${u.file}: ${u.alias} mixes family references and members (half split?)`);
  const after = text.slice(union.end, alias.end);
  if (after !== ";") fail(`${u.file}: unexpected text after the last ${u.alias} member: ${JSON.stringify(after)}`);

  // Key every member and assign it to its family.
  const members = union.types.map((node, i) => ({
    node,
    key: memberKey(u, node, sf),
    // The member's text: from the end of the one before (or the `=`) to its end,
    // so its doc comment and its `|` come with it.
    text: text.slice(i === 0 ? union.pos : union.types[i - 1].end, node.end),
  }));
  const index = new Map();
  for (const [i, m] of members.entries()) {
    if (index.has(m.key)) fail(`${u.file}: ${u.alias} member "${m.key}" appears twice`);
    index.set(m.key, i);
  }
  let next = 0;
  const runs = u.families.map((f) => {
    const a = index.get(f.first), b = index.get(f.last);
    if (a === undefined) fail(`${u.file}: family ${f.name}'s first member "${f.first}" is not in ${u.alias}`);
    if (b === undefined) fail(`${u.file}: family ${f.name}'s last member "${f.last}" is not in ${u.alias}`);
    if (b < a) fail(`${u.file}: family ${f.name}'s last member "${f.last}" comes before its first "${f.first}"`);
    if (a !== next) {
      const loose = members.slice(next, a).map((m) => `"${m.key}"`).join(", ");
      fail(a < next
        ? `${u.file}: family ${f.name} starts at "${f.first}", inside the family before it`
        : `${u.file}: ${u.alias} members not assigned to any family (before ${f.name}): ${loose}; widen a family or add one`);
    }
    next = b + 1;
    return members.slice(a, b + 1);
  });
  if (next !== members.length) {
    fail(`${u.file}: ${u.alias} members not assigned to any family (after the last): ${members.slice(next).map((m) => `"${m.key}"`).join(", ")}`);
  }
  for (const [i, run] of runs.entries()) {
    const head = run[0].text;
    const firstLine = head.slice(0, Math.max(0, head.indexOf("\n")));
    if (head.indexOf("\n") < 0 || firstLine.trim() !== "") {
      fail(`${u.file}: family ${u.families[i].name} would start with ${JSON.stringify(firstLine)} (a comment trailing the member before it, or a member not on its own line)`);
    }
  }

  // Where each name a member may use is declared: the original imports
  // (re-pathed one level down) and the original file's own declarations.
  const famDir = join(dirname(u.file), u.dir);
  const base = u.file.slice(dirname(u.file).length + 1).replace(/\.ts$/, ".js");
  const imports = sf.statements.filter(ts.isImportDeclaration);
  const source = new Map(); // name → { spec, order }
  for (const [di, decl] of imports.entries()) {
    const spec = decl.moduleSpecifier.text;
    const bindings = decl.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings) || decl.importClause.name) fail(`${u.file}: only named imports are handled: ${decl.getText(sf)}`);
    for (const [si, el] of bindings.elements.entries()) {
      if (el.propertyName) fail(`${u.file}: renamed imports are not handled: ${decl.getText(sf)}`);
      let target = posix.relative(posix.normalize(famDir), posix.join(posix.dirname(u.file), spec));
      if (!target.startsWith(".")) target = "./" + target;
      source.set(el.name.text, { spec: target, order: di * 1000 + si });
    }
  }
  for (const [si, stmt] of sf.statements.entries()) {
    if (ts.isImportDeclaration(stmt)) continue;
    for (const n of declaredNames(stmt)) {
      source.set(n, { spec: "../" + base, order: 1e9 + si, local: true, exported: isExported(stmt) });
    }
  }

  // The family modules.
  const out = [];
  for (const [i, f] of u.families.entries()) {
    const run = runs[i];
    const used = new Set();
    for (const m of run) referencedNames(m.node, used);
    const bySpec = new Map();
    for (const n of [...used].filter((n) => source.has(n)).sort((x, y) => source.get(x).order - source.get(y).order)) {
      const s = source.get(n);
      if (s.local && !s.exported) fail(`${u.file}: family ${f.name} uses ${n}, which ${base} does not export`);
      if (!bySpec.has(s.spec)) bySpec.set(s.spec, []);
      bySpec.get(s.spec).push(n);
    }
    let about = `${f.about}: the ${u.alias} members from "${f.first}" to "${f.last}". One family of the ${u.alias} union (../${base.replace(/\.js$/, ".ts")}), which is the union of its families, each a contiguous run of the members in their original order. Internal: the ir barrel does not re-export this module, so the family's name is not part of the public \`ir\` namespace.`;
    if (u.listPrefixes) {
      const prefixes = [...new Set(run.map((m) => m.key.split(".")[0]))];
      about += ` Member prefixes, in order of first appearance: ${prefixes.join(", ")}.`;
    }
    const header = wrapComment(about) + " */";
    const importLines = [...bySpec].sort((x, y) => source.get(x[1][0]).order - source.get(y[1][0]).order)
      .map(([spec, ns]) => `import type { ${ns.join(", ")} } from "${spec}";`);
    const body = `export type ${f.name} =${run.map((m) => m.text).join("")};\n`;
    const content = header + "\n" + (importLines.length ? importLines.join("\n") + "\n" : "") + "\n" + body;
    const lines = content.split("\n").length - 1;
    if (lines > MAX_LINES) fail(`${famDir}/${f.file}.ts would be ${lines} lines (over ${MAX_LINES}); split ${f.name}`);
    out.push([join(famDir, f.file + ".ts"), content]);
  }

  // The original file: the union of the families, its now-unused imports
  // dropped, the families imported after its other imports.
  const restUsed = new Set();
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt)) continue;
    if (stmt === alias) continue;
    referencedNames(stmt, restUsed);
  }
  const edits = []; // [start, end, replacement], applied back to front
  const famImports = u.families.map((f) => `import type { ${f.name} } from "./${u.dir}/${f.file}.js";`);
  if (imports.length > 0) {
    // The import block (from the first import's start, after the file
    // header, to the last one's end) is rebuilt: an import kept whole is
    // copied verbatim, one partly used keeps only its used names, one
    // unused is dropped; the family imports follow.
    const first = sf.statements.indexOf(imports[0]);
    if (imports.some((decl, i) => sf.statements.indexOf(decl) !== first + i)) fail(`${u.file}: its imports are not one contiguous block`);
    const kept = [];
    for (const decl of imports) {
      const els = decl.importClause.namedBindings.elements;
      const keep = els.filter((el) => restUsed.has(el.name.text));
      if (keep.length === els.length) kept.push(decl.getText(sf));
      else if (keep.length > 0) {
        const typeKw = decl.importClause.isTypeOnly ? "type " : "";
        kept.push(`import ${typeKw}{ ${keep.map((el) => el.getText(sf)).join(", ")} } from ${decl.moduleSpecifier.getText(sf)};`);
      }
    }
    edits.push([imports[0].getStart(sf), imports.at(-1).end, [...kept, ...famImports].join("\n")]);
  } else {
    const ranges = ts.getLeadingCommentRanges(text, sf.statements[0].getFullStart()) ?? [];
    if (ranges.length < 2) fail(`${u.file}: no file header comment to place the family imports after`);
    edits.push([ranges[0].end, ranges[0].end, "\n\n" + famImports.join("\n")]);
  }
  edits.push([union.pos, union.end, names.map((n) => `\n  | ${n}`).join("")]);
  edits.sort((a, b) => b[0] - a[0]);
  let result = text;
  for (const [s, e, r] of edits) result = result.slice(0, s) + r + result.slice(e);
  out.push([u.file, result]);

  mkdirSync(famDir, { recursive: true });
  for (const [p, c] of out) {
    if (p !== u.file && existsSync(p) && readFileSync(p, "utf8") !== c) fail(`${p} exists with other content; remove it first`);
  }
  for (const [p, c] of out) writeFileSync(p, c);
  console.log(`x5-ir-unions: ${u.alias}: ${members.length} members into ${u.families.length} families under ${famDir}/`);
  return true;
}

/* Drops `entry` (and the `//` comment line right above it) from the
 * SIZE_PENDING list. */
function dropPending(entry) {
  const lines = readFileSync(GUARD_FILE, "utf8").split("\n");
  const at = lines.findIndex((l) => l.trim() === `"${entry}",`);
  if (at < 0) return;
  const from = at > 0 && lines[at - 1].trim().startsWith("//") ? at - 1 : at;
  lines.splice(from, at - from + 1);
  writeFileSync(GUARD_FILE, lines.join("\n"));
  console.log(`x5-ir-unions: dropped ${entry} from SIZE_PENDING`);
}

function main() {
  if (!existsSync(NODES)) fail(`run from the repo root (no ${NODES})`);
  for (const u of UNIONS) {
    splitUnion(u);
    dropPending(u.file.slice("packages/compiler/src/".length));
  }
}

main();

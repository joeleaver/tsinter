#!/usr/bin/env node
/* Unit F2 of the oversize-file split: ir/nodes.ts (~8.4k lines) becomes the
 * `ir/nodes/` directory, one module per responsibility, and ir/nodes.ts
 * stays as the IR's barrel.
 *
 * A PURE MOVE. Every top-level declaration is copied verbatim, with its
 * leading comments, from the TypeScript AST span of the original file. The
 * only edits are around the declarations, never inside them:
 *   - each module gets a header comment and the imports its declarations
 *     use: the original `import type { CheckedNarrowing }`, re-pathed one
 *     level down, and the sibling modules that hold the other moved
 *     declarations (`import type` where every use is a type);
 *   - ir/nodes.ts keeps its file header and its `export type
 *     { CheckedNarrowing }` re-export, and re-exports every module
 *     (`export type *` for a module that declares only types). Its
 *     importers (161 files, and the package's `export * as ir`) are not
 *     touched;
 *   - eslint.config.mjs's SIZE_PENDING list drops ir/nodes.ts and, in its
 *     place, lists each new module still over the size ceiling, with its
 *     reason from OVERSIZE_REASONS (a module over the ceiling without a
 *     reason there is refused).
 *
 * No `export` keyword is added: a declaration the original did not export
 * must stay in the module of every declaration that uses it (refused
 * otherwise), so the barrel's `export *` re-exports exactly the original
 * surface. No value is read across modules while a module loads in a
 * cycle: a load-time (top-level initializer) use of another module's value
 * is refused when that module imports this one back, directly or not.
 *
 * References are resolved with the type checker (one-file program), so a
 * local that shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/f2-ir-nodes.mjs
 * It refuses if a top-level declaration of ir/nodes.ts is not assigned to
 * a module, or a module name is unknown. On a tree where the split is
 * already applied (ir/nodes/ present, ir/nodes.ts the barrel) it does
 * nothing. `--graph` prints the cross-declaration reference graph and
 * exits.
 */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const IR = "packages/compiler/src/ir";
const SRC = join(IR, "nodes.ts");
const OUT_DIR = join(IR, "nodes");
const GUARD_FILE = "eslint.config.mjs";
const BARREL_MARK = "The IR's public surface, re-exported from its parts under nodes/.";

/* Module name → its header comment, the one-line summary the barrel shows
 * above its re-export, and the declarations it holds (by the top-level
 * name; a variable statement is named by its declarators joined with
 * commas). Declarations keep their original relative order. */
const MODULES = {
  "types": {
    header: "IR types: source locations, the IrType union, the shared type\n * constants (F64, STRING, VOID, the FN_PROTO_* prototypes, …) and the type\n * constructors (arrayOf, bytesOf, mapOf, setOf, funcOf).",
    summary: "SrcLoc, IrType, the type constants and constructors",
    decls: [
      "SrcLoc", "IrBytesElem", "IrType", "REF_TRUTHY_KINDS", "F64", "BYTES_U8", "ARRAYBUFFER_T", "STRING", "BOOL",
      "REGEX", "URL_T", "SEARCH_PARAMS_T", "SYMBOL_T", "BIGINT_T", "STATS_T", "SPAWNRES_T", "CHILD_T", "NETSERVER_T",
      "NETSOCKET_T", "HTTP2SESSION_T", "HTTP2STREAM_T", "DGRAMSOCK_T", "TESTCTX_T", "HTTPREQ_T", "HTTPRES_T",
      "HTTPCLIENTREQ_T", "SECURECTX_T", "FSWATCHER_T", "FILEHANDLE_T", "CHILDSTREAM_T", "PROCSTREAM_T", "VOID", "DYN",
      "JSVAL", "CAUGHT", "UNDEFINED_T", "NULL_T", "FN_PROTO_ASYNC", "FN_PROTO_GENERATOR", "FN_PROTO_SRC_TS",
      "FN_PROTO_STUB", "isUnitType", "arrayOf", "bytesOf", "mapOf", "setOf", "funcOf",
    ],
  },
  "type-rules": {
    header: "Questions about IR types: supported map keys, set elements, map and\n * index values, func-set union arms, typeKey and typeEquals, the pure\n * arity drop, and which types are reference-counted.",
    summary: "isSupportedMapKey…, typeKey, typeEquals, pureArityDrop, isRefCounted",
    decls: [
      "isSupportedMapKey", "isSupportedSetElem", "isPrimitiveMapKey", "isSupportedMapValue", "isSupportedIndexValue",
      "unionFuncSetArmsOk", "typeKey", "typeEquals", "pureArityDrop", "isRefCounted",
    ],
  },
  "module": {
    header: "The module and its top-level definitions: IrModule, wasm-library\n * classes, FFI imports, library-mode exports, trap overlays, sections and\n * identity, union definitions, functions, parameters, globals and locals.",
    summary: "IrModule, IrWasmLib, IrLib*, IrUnionDef, IrFunction, IrParam, IrGlobal, IrLocal",
    decls: [
      "IrModule", "IrWasmLibClass", "IrWasmLib", "WASMLIB_MEMORY_FNS", "wasmLibClassType", "IrFfiImport",
      "IrLibExport", "IrLibTrapOverlay", "IrLibSection", "IrLibIdentity", "IrUnionDef", "IrFunction", "IrParam",
      "IrGlobal", "IrLocal",
    ],
  },
  "classes": {
    header: "Classes and record shapes: IrClassDef, the runtime's built-in error,\n * emitter and stream classes, IrRecordShape, and the shape-field helpers\n * (accessor slots, internal and reserved fields, Node class labels, array\n * index keys, record order).",
    summary: "IrClassDef, RUNTIME_*_CLASSES, IrRecordShape and its field helpers",
    decls: [
      "IrClassDef", "RUNTIME_ERROR_CLASSES", "RUNTIME_EMITTER_CLASS", "RUNTIME_STREAM_CLASSES", "IrRecordShape",
      "accessorSlotProp", "isInternalField", "NODE_CLASS_SLOTS", "nodeClassLabel", "isOpaqueBuiltinShape",
      "isNodeClassShape", "shapeFieldCopy", "isReservedField", "shapeHasReservedFields", "isArrayIndexKey",
      "recordOrderFields", "shapeHasAccessorSlots",
    ],
  },
  "stmts": {
    header: "Statements: the IrStmt union.",
    summary: "IrStmt",
    decls: ["IrStmt"],
  },
  "intrinsics": {
    header: "Intrinsic method names: arrays, maps, sets, strings, bytes and\n * regexes, with the may-throw sets of the array and bytes methods.",
    summary: "Ir*IntrinsicMethod, MAY_THROW_ARR_METHODS, MAY_THROW_BYTES_METHODS",
    decls: [
      "IrArrIntrinsicMethod", "MAY_THROW_ARR_METHODS", "IrMapIntrinsicMethod", "IrSetIntrinsicMethod",
      "IrStrIntrinsicMethod", "IrBytesIntrinsicMethod", "MAY_THROW_BYTES_METHODS", "IrRegexIntrinsicMethod",
    ],
  },
  "lib-fn": {
    header: "The standard-library call surface: the IrLibFn union (every libCall\n * member).",
    summary: "IrLibFn",
    decls: ["IrLibFn"],
  },
  "expr": {
    header: "Expressions: the IrExpr union, its operator and narrowing-mark types,\n * and the error-encoding keys declared beside them (ERRV_PROBE,\n * ERR_OWN_NAME, ERR_MSG_UNSURE).",
    summary: "IrExpr, IrNumBinOp, IrStrCmpOp, NarrowingAssertMark, the ERR* encoding keys",
    decls: ["ERRV_PROBE", "ERR_OWN_NAME", "ERR_MSG_UNSURE", "IrNumBinOp", "IrStrCmpOp", "NarrowingAssertMark", "IrExpr"],
  },
  "island": {
    header: "The dynamic island (the JS engine): the IrJsOp surface and its\n * result kinds, and which values may cross into and out of the island\n * (callbacks, promises, marshalled values).",
    summary: "IrJsOp, jsOpResultKind, canCrossIslandBoundary, canMarshal*IntoIsland, canExitIslandToType",
    decls: [
      "IrJsOp", "keyedReadRecv", "jsOpResultKind", "canCrossIslandBoundary", "MAX_ISLAND_CALLBACK_ARITY",
      "canMarshalFuncIntoIsland", "isIslandCallbackParamType", "islandCallbackRet", "canMarshalTypedFuncIntoIsland",
      "canMarshalIntoIsland", "islandPromisePayloadTag", "canExitIslandToType",
    ],
  },
  "dyn": {
    header: "The checked-dynamic (dyn) boundary and the JSON fences it shares with\n * jsonStringify: undefined-armed unions (optional-flavored slots), JSON-safe\n * types and their recursion budget, the dyn handle kinds, which typed\n * values convert to dyn, which dyn values check back to a type, and\n * function boxing and adaptation across it.",
    summary: "isUndefinedArmedUnion, isJsonSafeType, DYN_HANDLE_KINDS, canConvertToDyn, canDynCheckTo, canBoxFuncIntoDyn, canAdaptDynFuncTo",
    decls: [
      "isUndefinedArmedUnion", "isJsonSafeType", "JSON_SAFE_DEPTH_BUDGET", "isJsonSafeAt", "DYN_HANDLE_KINDS",
      "canConvertToDyn", "canBoxBytesComposite", "canDynCheckTo", "canBoxFuncIntoDyn", "canAdaptDynFuncTo",
    ],
  },
  "link-switches": {
    header: "Link switches for the language and core runtime units: which optional\n * pieces a module needs (regex, copying, the island engine, fetch, process\n * events, EventEmitter, streams, embedded builtins and compressed npm\n * text, zlib, ieee754, diagnostics_channel, assert, dyn invoke and async,\n * inspect).",
    summary: "moduleUsesRegex … moduleUsesInspect, NPM_COMPRESS_MIN, IR_IEEE754_FNS",
    decls: [
      "moduleUsesRegex", "moduleUsesCopying", "moduleUsesIslandEngine", "moduleUsesFetch", "PROCESS_EVENT_LIB_FNS",
      "moduleUsesProcessEvents", "moduleUsesEmitter", "moduleUsesStream", "moduleEmbedsBuiltin", "NPM_COMPRESS_MIN",
      "moduleEmbedsCompressedNpm", "moduleUsesZlib", "IR_IEEE754_FNS", "moduleUsesIeee754", "moduleUsesDc",
      "moduleUsesAssert", "moduleUsesDynInvoke", "moduleUsesDynAsync", "moduleUsesInspect",
    ],
  },
  "link-switches-node": {
    header: "Link switches for the Node platform surfaces (net, URLSearchParams,\n * querystring, fs.watch, node:test, dgram, http, http2, tls and its CA\n * store) and for the value kinds that pull in runtime units (symbols,\n * bigints, dyn and jsval values).",
    summary: "moduleUsesNet … moduleUsesTlsCa, firstBigintSite, moduleHasDynValues, moduleHasJsvalValues",
    decls: [
      "moduleUsesNet", "moduleUsesSymbol", "LEGACY_REFUSED_FNS", "firstBigintSite", "moduleUsesBigint",
      "moduleUsesSearchParams", "moduleHasDynValues", "moduleHasJsvalValues", "moduleHasTypeKind", "moduleUsesQs",
      "moduleUsesFsWatch", "moduleUsesNodeTest", "moduleUsesDgram", "moduleUsesHttpServer", "HTTP2_LEGACY_FNS",
      "moduleUsesHttp2", "moduleUsesTls", "moduleUsesTlsCa",
    ],
  },
  "lib-surfaces": {
    header: "Library-mode surfaces: the async and nondeterministic parts of the\n * standard library a library-mode module reaches, and the prefix and kind\n * tables they are judged by.",
    summary: "moduleLibAsyncSurface, LIB_NONDETERMINISTIC_PREFIXES, moduleLibNondeterministicSurface",
    decls: [
      "LIB_MODE_REFUSED_PREFIXES", "LIB_MODE_REFUSED_KINDS", "moduleLibAsyncSurface", "LIB_NONDETERMINISTIC_PREFIXES",
      "moduleLibNondeterministicSurface",
    ],
  },
  "lib-may-throw": {
    header: "The may-throw seed of the standard library: MAY_THROW_LIB_FNS.",
    summary: "MAY_THROW_LIB_FNS",
    decls: ["MAY_THROW_LIB_FNS"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING after the move,
 * and why: each becomes a SIZE_PENDING entry with this as its comment. */
const OVERSIZE_REASONS = {
  "lib-fn": "one 2.7k-line union (IrLibFn); split into named member families in a later unit, not a pure move",
  "expr": "one 1.2k-line union (IrExpr); split into named node families in a later unit, not a pure move",
};

function main() {
  if (existsSync(OUT_DIR)) {
    if (existsSync(SRC) && readFileSync(SRC, "utf8").includes(BARREL_MARK)) {
      console.log("f2: already applied (ir/nodes/ exists, ir/nodes.ts is the barrel); nothing to do");
      return;
    }
    throw new Error(`f2: ${OUT_DIR} exists beside an unsplit nodes.ts; start from a fresh checkout`);
  }
  if (!existsSync(SRC)) throw new Error(`f2: ${SRC} not found; run from the repo root`);
  const text = readFileSync(SRC, "utf8");
  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(SRC);
  const { header, imports, importOrder, reexports, decls } = collect(psf, checker);
  if (process.argv.includes("--graph")) {
    for (const d of decls) {
      const refs = [...d.refs].map(([n, r]) => `${n}${r.value ? "" : ":t"}${r.loadTime ? "!" : ""}`);
      console.log(`${d.name} -> ${refs.join(" ")}`);
    }
    return;
  }

  // Assign every declaration to exactly one module.
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`f2: ${n} assigned twice`);
      moduleOf.set(n, mod);
    }
  }
  const byName = new Map(decls.map((d) => [d.name, d]));
  for (const n of moduleOf.keys()) if (!byName.has(n)) throw new Error(`f2: ${n} is not a top-level declaration`);
  for (const d of decls) if (!moduleOf.has(d.name)) throw new Error(`f2: ${d.name} is not assigned to a module`);

  // A declaration used from another module must already be exported: the
  // barrel's `export *` must re-export exactly the original surface.
  for (const d of decls) {
    for (const r of d.refs.keys()) {
      if (moduleOf.get(r) !== moduleOf.get(d.name) && !byName.get(r).exported) {
        throw new Error(`f2: ${r} is not exported but ${d.name} (module ${moduleOf.get(d.name)}) uses it from module ${moduleOf.get(r)}`);
      }
    }
  }

  // Value imports between modules, and the load-time uses among them.
  const valueEdges = new Map(Object.keys(MODULES).map((m) => [m, new Set()]));
  const loadTimeUses = [];
  for (const d of decls) {
    const from = moduleOf.get(d.name);
    for (const [r, use] of d.refs) {
      const to = moduleOf.get(r);
      if (to === from || !use.value) continue;
      valueEdges.get(from).add(to);
      if (use.loadTime) loadTimeUses.push([d.name, from, r, to]);
    }
  }
  const reaches = (a, b) => {
    const seen = new Set();
    const stack = [a];
    while (stack.length) {
      const m = stack.pop();
      if (m === b) return true;
      if (seen.has(m)) continue;
      seen.add(m);
      stack.push(...valueEdges.get(m));
    }
    return false;
  };
  for (const [name, from, r, to] of loadTimeUses) {
    if (reaches(to, from)) throw new Error(`f2: ${name} (${from}) reads ${r} (${to}) at load time, and ${to} imports ${from} back`);
  }

  // Every output is built before anything is written: a refusal leaves the
  // tree untouched.
  const written = []; // [path, lines, text]
  const typeOnlyModule = new Map();
  for (const [mod, { header: modHeader }] of Object.entries(MODULES)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod);
    typeOnlyModule.set(mod, members.every((d) => d.typeOnly));
    const usedImports = new Set();
    const siblings = new Map(); // module → Map(name → used as a value?)
    for (const d of members) {
      for (const i of d.importRefs) usedImports.add(i);
      for (const [r, use] of d.refs) {
        const m = moduleOf.get(r);
        if (m === mod) continue;
        if (!siblings.has(m)) siblings.set(m, new Map());
        const names = siblings.get(m);
        names.set(r, (names.get(r) ?? false) || use.value);
      }
    }
    const lines = [`/* ${modHeader} */`];
    // Original imports, grouped by source in the original's first-seen order.
    for (const source of importOrder) {
      const names = [...imports.entries()].filter(([n, i]) => i.source === source && usedImports.has(n));
      if (names.length === 0) continue;
      lines.push(importLine(names.map(([n, i]) => [n, !i.typeOnly]), repath(source)));
    }
    for (const m of [...siblings.keys()].sort()) {
      lines.push(importLine([...siblings.get(m).entries()], `./${m}.js`));
    }
    const bodies = members.map((d) => declText(text, d));
    const out = lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n";
    written.push([join(OUT_DIR, `${mod}.ts`), lineCount(out), out]);
  }
  const barrel = barrelText(text, header, reexports, typeOnlyModule);
  const guard = sizeGuardText(written, lineCount(barrel));

  mkdirSync(OUT_DIR);
  for (const [file, , out] of written) writeFileSync(file, out);
  writeFileSync(SRC, barrel);
  writeFileSync(GUARD_FILE, guard);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
  console.log(`${String(lineCount(barrel)).padStart(5)}  ${SRC}`);
}

/* `import { a, type B } from "spec";`, or `import type { … }` when every
 * name is used as a type only. `names` is [name, usedAsValue][]. */
function importLine(names, spec) {
  const allType = names.every(([, v]) => !v);
  const list = names.map(([n, v]) => (!allType && !v ? `type ${n}` : n)).join(", ");
  return `import ${allType ? "type " : ""}{ ${list} } from "${spec}";`;
}

/* A source specifier of ir/nodes.ts, as seen from ir/nodes/. */
function repath(spec) {
  if (!spec.startsWith(".")) return spec;
  let r = relative(OUT_DIR, join(IR, spec));
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/* A declaration's verbatim text: its leading comments, its own text, and
 * the comments that trail its last line (`| { kind: "void" }; // …`),
 * which TypeScript files under the NEXT statement's leading trivia; they
 * stay with the declaration they annotate. The blank lines before it are
 * dropped (the module joins declarations with one). */
function declText(text, d) {
  const fullStart = d.node.getFullStart();
  const trailingOfPrevious = ts.getTrailingCommentRanges(text, fullStart) ?? [];
  const leadStart = trailingOfPrevious.length ? trailingOfPrevious.at(-1).end : fullStart;
  const lead = text.slice(leadStart, d.node.getStart());
  if (!/^\s*\n/.test(lead)) {
    throw new Error(`f2: ${d.name}: text on the previous declaration's last line would move with it`);
  }
  const trailing = ts.getTrailingCommentRanges(text, d.node.end) ?? [];
  const end = trailing.length ? trailing.at(-1).end : d.node.end;
  return lead.replace(/^[ \t]*\n(\s*\n)*/, "") + text.slice(d.node.getStart(), end);
}

/* The text ir/nodes.ts becomes, the barrel: the original file header, a
 * note on the barrel, one re-export per module, and the original
 * re-exports verbatim. */
function barrelText(text, header, reexports, typeOnlyModule) {
  const parts = Object.entries(MODULES).map(([mod, { summary }]) => {
    const kw = typeOnlyModule.get(mod) ? "export type *" : "export *";
    return `// ${summary}\n${kw} from "./nodes/${mod}.js";`;
  });
  const note = [
    `/* ${BARREL_MARK}`,
    " * This barrel is the IR's import point, and a permanent one: the frontend,",
    " * the backends and the package's `ir` namespace (src/index.ts) import from",
    " * here, never from a part, so a declaration can move between parts without",
    " * touching them. A comment elsewhere that cites \"nodes.ts\" for a",
    " * declaration means the part listed below that declares it. `export type *`",
    " * marks a part that declares only types. */",
  ].join("\n");
  const tail = reexports.map((s) => declText(text, { name: "re-export", node: s }));
  return `${header.replace(/\s+$/, "")}\n\n${note}\n\n${parts.join("\n")}\n\n${tail.join("\n\n")}\n`;
}

/* Lines as the max-lines rule counts them (eslint.config.mjs lineCount). */
function lineCount(text) {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  return lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
}

/* The text eslint.config.mjs becomes: SIZE_PENDING's ir/nodes.ts entry is
 * replaced by one entry per module still over SIZE_CEILING. */
function sizeGuardText(written, barrelLines) {
  const text = readFileSync(GUARD_FILE, "utf8");
  const ceiling = Number(/^const SIZE_CEILING = (\d+);$/m.exec(text)?.[1]);
  if (!ceiling) throw new Error(`f2: ${GUARD_FILE}: SIZE_CEILING not found`);
  const root = /^const SIZE_ROOT = "([^"]+)";$/m.exec(text)?.[1];
  if (!root) throw new Error(`f2: ${GUARD_FILE}: SIZE_ROOT not found`);
  const entries = [];
  for (const [path, n] of written) {
    const mod = relative(OUT_DIR, path).replace(/\.ts$/, "");
    if (n <= ceiling) {
      if (OVERSIZE_REASONS[mod]) throw new Error(`f2: ${mod} is ${n} lines, within the ceiling; drop its OVERSIZE_REASONS entry`);
      continue;
    }
    if (!OVERSIZE_REASONS[mod]) throw new Error(`f2: ${mod} is ${n} lines, over the ${ceiling}-line ceiling, with no OVERSIZE_REASONS entry`);
    entries.push(`  // ${OVERSIZE_REASONS[mod]}\n  "${relative(root, path)}",\n`);
  }
  if (barrelLines > ceiling) throw new Error(`f2: the barrel ${SRC} is ${barrelLines} lines, over the ceiling`);
  const from = `  "${relative(root, SRC)}",\n`;
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`f2: ${GUARD_FILE}: expected exactly one ${JSON.stringify(from)}`);
  return text.slice(0, i) + entries.join("") + text.slice(i + from.length);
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

/* The file header (the first statement's leading comment), the original
 * imports (name → { source, typeOnly }), the re-export statements, and the
 * top-level declarations with their references: name → { value, loadTime }
 * (`value`: some use is a value, not a type; `loadTime`: some value use
 * runs while the module loads, i.e. outside any function body). */
function collect(sf, checker) {
  const imports = new Map();
  const importOrder = [];
  const importDeclOf = new Map(); // import specifier node → imported name
  const reexports = [];
  const decls = [];
  const declOfNode = new Map(); // top-level statement → decl record
  const first = sf.statements[0];
  if (!first || !ts.isImportDeclaration(first)) throw new Error("f2: expected the file header on a leading import");
  const header = sf.text.slice(0, first.getStart());
  if (!header.trimStart().startsWith("/*")) throw new Error("f2: expected a file header comment");
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      const source = s.moduleSpecifier.text;
      if (!importOrder.includes(source)) importOrder.push(source);
      const clause = s.importClause;
      const nb = clause?.namedBindings;
      if (!clause || clause.name || !nb || !ts.isNamedImports(nb)) throw new Error(`f2: unexpected import shape: ${s.getText(sf)}`);
      for (const el of nb.elements) {
        if (el.propertyName) throw new Error(`f2: renamed import not handled: ${el.getText(sf)}`);
        if (imports.has(el.name.text)) throw new Error(`f2: ${el.name.text} imported twice`);
        imports.set(el.name.text, { source, typeOnly: clause.isTypeOnly || el.isTypeOnly });
        importDeclOf.set(el, el.name.text);
      }
      continue;
    }
    if (ts.isExportDeclaration(s)) {
      if (!s.moduleSpecifier) throw new Error(`f2: local export list not handled: ${s.getText(sf)}`);
      reexports.push(s);
      continue;
    }
    let names;
    let typeOnly = false;
    if (ts.isFunctionDeclaration(s)) names = [s.name.text];
    else if (ts.isVariableStatement(s)) names = s.declarationList.declarations.map((d) => d.name.text);
    else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) {
      names = [s.name.text];
      typeOnly = true;
    } else throw new Error(`f2: unexpected top-level ${ts.SyntaxKind[s.kind]}`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const d = { name: names.join(","), names, node: s, exported, typeOnly, refs: new Map(), importRefs: new Set() };
    decls.push(d);
    declOfNode.set(s, d);
  }
  if (decls.some((d) => d.names.length > 1)) throw new Error("f2: a multi-declarator variable statement is not handled");
  const topOf = (node) => {
    let n = node;
    while (n && n.parent !== sf) n = n.parent;
    return n;
  };
  const inType = (n, stop) => {
    for (let p = n.parent; p && p !== stop; p = p.parent) {
      if (ts.isTypeNode(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) return true;
      if (ts.isExpressionWithTypeArguments(p) && ts.isHeritageClause(p.parent)) return true;
    }
    return false;
  };
  const inFunctionBody = (n, stop) => {
    for (let p = n.parent; p && p !== stop; p = p.parent) {
      if (ts.isFunctionLike(p)) return true;
    }
    return false;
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
              const value = !owner.typeOnly && !inType(n, d.node);
              const loadTime = value && ts.isVariableStatement(d.node) && !inFunctionBody(n, d.node);
              const prior = d.refs.get(owner.name) ?? { value: false, loadTime: false };
              d.refs.set(owner.name, { value: prior.value || value, loadTime: prior.loadTime || loadTime });
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(d.node);
  }
  return { header, imports, importOrder, reexports, decls };
}

/* The declaration IS the top-level binding (the function, interface or
 * type alias itself, or the variable statement's declarator), not
 * something nested in it. */
function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

main();

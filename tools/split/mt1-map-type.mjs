// MT1: refactor types/map-type.ts's mapTypeInner (one ~2036-line function, the
// type mapper's dispatch) into per-kind mappers in sibling modules. Each extracted
// body is the base lines copied verbatim (the function body's top level is already
// at the new functions' indentation, so nothing is even de-indented); mapTypeInner
// keeps the statements that several mappers read and calls the mappers in the
// original order.
// How control flow and state are kept:
//  - mapTypeInner's body is a flat list of top-level statements: guarded arms that
//    `return` an answer, or fall through to the next arm. Each mapper is a
//    contiguous run of those statements (with their leading comments); its type is
//    `IrType | null | undefined`, it ends `return undefined;` (fall through), and
//    mapTypeInner calls it as `mapped = mapX(...); if (mapped !== undefined) return
//    mapped;`. Every return in the moved runs returns an `IrType | null` (the base
//    typechecks them against mapTypeInner's `IrType | null`; the generator checks
//    each has an expression), so `undefined` means exactly "no arm answered";
//  - the run has no loop around it, so no `continue`/`break` leaves a mapper (the
//    generator checks that every return/continue/break in a run targets the run's
//    own function or a loop/function inside it);
//  - the locals several runs read stay in mapTypeInner, at their base positions:
//    the ctx destructuring (base line 240), `widened`/`flags` (310-311), and `psym`
//    with `isStdlibInterface` and their comment (776-787); a mapper receives the
//    ones it reads as parameters of the same names and types (all are consts, and
//    the closure and the ctx registries are passed by reference). Locals only one
//    run reads (osym, npmSym, npmDecls, arrayIface, widenedSym, classDecl, weakMap,
//    weakSet, callSigs) move with it;
//  - recursion still goes through the same entries: the mappers call mapType (and
//    the callable/record mapper mapTypeStep and mapRecordType) imported from
//    map-type.ts, which are the same functions, so depth/step counters behave
//    identically;
//  - the module-level counters: an ES module binding is assigned only in its own
//    module, so the two counters the moved runs bump are bumped through two
//    exported functions of map-type.ts whose bodies are the base statement
//    (`contextResolutions++;`, `mapRecordBackRefs++;`). The base statements are
//    expression statements whose value is unused, so the call is the same write at
//    the same moment. `contextResolutions` (already an `export let`, read by
//    record-type.ts) is READ by mapUnionType through its live import binding, which
//    always shows the current value.
// Non-verbatim pieces (all named here):
//  - BUMPS: base lines 274, 288, 297, 306, 664, 705, 735 `contextResolutions++;` →
//    `bumpContextResolutions();`; base line 2120 `mapRecordBackRefs++;` →
//    `bumpMapRecordBackRefs();`;
//  - EDITS: comments whose "above"/"below" pointed at code now in another function
//    name that function (base lines 293, 320, 387, 393, 402, 437, 479, 791, 823, 997,
//    1467, 1573, 2132, 2153), and the Map<K, V> comment kept in mapTypeInner
//    above psym (base line 776) names the mapper whose Map rule it describes;
//  - map-type.ts: the header comment, the two bump functions (inserted after the
//    declarations of their counters), `export` on mapTypeStep and mapRecordType,
//    the import list (the names only moved code used are dropped, the mappers
//    imported), and mapTypeInner's doc comment, `let mapped` and call lines;
//  - REPOINTS: comments in other files naming map-type.ts or mapTypeInner for
//    code that moved (ambient-globals.ts, bytes-new.ts, generators.ts,
//    sole-class.ts, program-dts.ts, blockers.ts ×3);
//  - the new files' header comments, imports, each mapper's doc comment, signature
//    and `return undefined;` epilogue; the SIZE_PENDING entry is removed.
// Run from the repo root: node tools/split/mt1-map-type.mjs
// Input must be map-type.ts as of the unit's base (blob BASE_BLOB); a second run is
// a no-op. Throws on any drift and checks, before writing, that the old function
// body is reconstructed exactly from the new files' text.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";

const BASE_BLOB = "c845560fbf614f85289e583f83081587fe09b41b";
const DIR = "packages/compiler/src/frontend/types";
const FILE = `${DIR}/map-type.ts`;
const ESLINT = "eslint.config.mjs";
const PENDING =
  "  // one 2100-line function (mapTypeInner) and the five functions that assign its module-level counters with it (an ES module binding is assigned only in its own module); cut in a later refactor unit, not a pure move\n" +
  '  "frontend/types/map-type.ts",\n';
const fail = (m) => {
  throw new Error(`mt1: ${m}`);
};

// ── the mappers, in call order ───────────────────────────────────────────────
const P = {
  type: "type: ts.Type",
  ctx: "ctx: TypeMapperCtx",
  checker: "checker: ts.TypeChecker",
  unions: 'unions: TypeMapperCtx["unions"]',
  classNamer: 'classNamer: TypeMapperCtx["classNamer"]',
  resolveTypeParam: 'resolveTypeParam: TypeMapperCtx["resolveTypeParam"]',
  widened: "widened: ts.Type",
  flags: "flags: ts.TypeFlags",
  psym: "psym: ts.Symbol | undefined",
  isStdlibInterface: "isStdlibInterface: (name: string) => boolean",
};
const PARAM_ORDER = Object.keys(P);
const SEGS = [
  { name: "mapUnwidenedType", file: "map-type-unwidened.ts", from: 241, to: 309,
    params: ["type", "ctx", "checker", "resolveTypeParam"],
    doc: ["/** The rules that read the type before literal widening: stub-declared types,",
      " * Date/FormData/Blob values, and type parameters and the generic forms the",
      " * caller's context hooks resolve (each such resolution bumps contextResolutions). */"] },
  { name: "mapPrimitiveType", file: "map-type-primitive.ts", from: 312, to: 471,
    params: ["ctx", "checker", "unions", "widened", "flags"],
    doc: ["/** The flag-dispatched kinds: uninhabited records, literal unions, the",
      " * primitives and the lib's boxed/primitive-constructor interfaces, symbol,",
      " * bigint, void/undefined/null/never/unknown/object/any, the dynamic build's",
      " * unions, and enums. */"] },
  { name: "mapForeignOrArrayType", file: "map-type-structural.ts", from: 472, to: 600,
    params: ["ctx", "checker", "unions", "widened"],
    doc: ["/** Types a shipped declaration file declares (the declaration-file fence),",
      " * arrays, tuples, array-like interfaces and intersections, and the",
      " * `string & {}` suggestion idiom. */"] },
  { name: "mapClassType", file: "map-type-structural.ts", from: 601, to: 775,
    params: ["ctx", "checker", "classNamer", "widened"],
    doc: ["/** Class instances (and refined handle intersections, mixin instances),",
      " * declared-dynamic types, the class static side, and constructor-signature",
      " * types. */"] },
  { name: "mapRuntimeClassType", file: "map-type-stdlib.ts", from: 788, to: 1061,
    params: ["ctx", "checker", "widened", "flags", "psym", "isStdlibInterface"],
    doc: ["/** Standard-library interfaces with a runtime-provided class or handle: the",
      " * Error hierarchy, Object/Function, events, readline, diagnostics channels,",
      " * AsyncLocalStorage, StringDecoder, WeakRef, Intl, the text codecs, and the",
      " * promise result records and ErrnoException. */"] },
  { name: "mapStdlibCollectionType", file: "map-type-stdlib.ts", from: 1062, to: 1208,
    params: ["ctx", "checker", "widened", "psym", "isStdlibInterface"],
    doc: ["/** child_process's exec errors, the fetch ambient slice, Map/Set, RegExp and its",
      " * results, timers, ArrayBuffer, the typed arrays and DataView. */"] },
  { name: "mapNodeHandleType", file: "map-type-node.ts", from: 1209, to: 1394,
    params: ["ctx", "checker", "psym"],
    doc: ["/** Node module types held as handles or records: Buffer, URL and",
      " * URLSearchParams, fs, child_process, net, tls, FSWatcher, FileHandle and the",
      " * piped child-output stream. */"] },
  { name: "mapNodeStreamType", file: "map-type-node.ts", from: 1395, to: 1615,
    params: ["ctx", "checker", "widened", "psym", "isStdlibInterface"],
    doc: ["/** The node:stream classes, dgram, node:test's context, ErrnoException, http,",
      " * http2, ProcessEnv and Promise. */"] },
  { name: "mapLibResultType", file: "map-type-stdlib-data.ts", from: 1616, to: 1730,
    params: ["ctx", "checker", "unions", "widened", "isStdlibInterface"],
    doc: ["/** Generators and their IteratorResult, PromiseSettledResult's parts, the",
      " * ExecFileSync string-encoding options and AddressInfo. */"] },
  { name: "mapNodeDataRecordType", file: "map-type-stdlib-data.ts", from: 1731, to: 1927,
    params: ["ctx", "checker", "widened", "psym", "isStdlibInterface"],
    doc: ["/** Node's plain data interfaces interned as records: Dirent, UserInfo,",
      " * X509Certificate, CPU and resource usage, RemoteInfo, network interfaces. */"] },
  { name: "mapCallableOrRecordType", file: "map-type-callable.ts", from: 1928, to: 2096,
    params: ["ctx", "checker", "widened", "flags", "psym"],
    doc: ["/** Function types and callable intersections, declared callables, and",
      " * records (the sole-class interface rule, utility aliases, mapRecordType). */"] },
  { name: "mapUnionType", file: "map-type-union.ts", from: 2097, to: 2272,
    params: ["ctx", "unions", "widened"],
    doc: ["/** Unions: deduplicated arms, tagged and named recursive unions (a",
      " * back-reference bumps mapRecordBackRefs). */"] },
];
// The statements mapTypeInner keeps, and where the calls go between them.
const KEEP_BEFORE = { 0: [240, 240], 1: [310, 311], 4: [776, 787] };
const KEEP_END = [2273, 2273];
const FN_FROM = 239;
const FN_TO = 2274;

const FILE_DOC = {
  "map-type-unwidened.ts": ["/* mapTypeInner's first mapper (map-type.ts): the rules that run on the type",
    " * as asked, before literal widening. */"],
  "map-type-primitive.ts": ["/* mapTypeInner's flag-dispatched mapper (map-type.ts): primitives, units, the",
    " * top types and enums. */"],
  "map-type-structural.ts": ["/* mapTypeInner's structural mappers (map-type.ts): declaration-file types,",
    " * arrays and tuples, then classes and their static sides. */"],
  "map-type-stdlib.ts": ["/* mapTypeInner's standard-library mappers (map-type.ts): lib interfaces with",
    " * runtime classes, then collections, RegExp and binary data. Provenance, not",
    " * the name: each rule asks isStdlibInterface or checks the declaring module. */"],
  "map-type-node.ts": ["/* mapTypeInner's Node module mappers (map-type.ts): handles and records of",
    " * fs/net/tls/child_process, then streams, http and Promise. */"],
  "map-type-stdlib-data.ts": ["/* mapTypeInner's data-record mappers (map-type.ts): generator and promise",
    " * result records, option records, and Node's plain data interfaces. */"],
  "map-type-callable.ts": ["/* mapTypeInner's callable and record mapper (map-type.ts). */"],
  "map-type-union.ts": ["/* mapTypeInner's union mapper (map-type.ts). */"],
};

const BUMP_LINES = [274, 288, 297, 306, 664, 705, 735];
const BUMP_FROM = "contextResolutions++;";
const BUMP_TO = "bumpContextResolutions();";
const BACKREF_LINE = 2120;
const BACKREF_FROM = "mapRecordBackRefs++;";
const BACKREF_TO = "bumpMapRecordBackRefs();";

const EDITS = [
  [293, "    // inside the body — the object-gated utility-alias hook below never",
    "    // inside the body — the object-gated utility-alias hook (mapCallableOrRecordType) never"],
  [320, "  // stays the one record it always was (the full two-record mapping below",
    "  // stays the one record it always was (the full two-record mapping in mapRuntimeClassType"],
  [387, "  // `bigint` (literal types widen above): the arbitrary-precision integer",
    "  // `bigint` (literal types widen in mapTypeInner): the arbitrary-precision integer"],
  [393, "  // the union branch below). VALUE positions that today receive VOID",
    "  // mapUnionType). VALUE positions that today receive VOID"],
  [402, "  // branch below never recurses here for null parts).",
    "  // branch, mapUnionType, never recurses here for null parts)."],
  [437, "  // falls through to the general union branch below, whose per-part",
    "  // falls through to the general union branch (mapUnionType), whose per-part"],
  [479, "  // structural mapping (they were handled above or recurse normally); this",
    "  // structural mapping (they were handled earlier in mapTypeInner or recurse normally); this"],
  [791, "  // resolved through the class-instance branch above, and a user",
    "  // resolved through the class-instance branch (mapClassType), and a user"],
  [823, "  // class-instance branch above). Both type layers declare it in the",
    "  // class-instance branch, mapClassType). Both type layers declare it in the"],
  [997, "    // falls through to the HONEST SUBSET record { status } below",
    "    // falls through to the HONEST SUBSET record { status } (mapLibResultType)"],
  [1467, "  // above; the optional errno/code/path/syscall extras fence per member",
    "  // (mapRuntimeClassType); the optional errno/code/path/syscall extras fence per member"],
  [1573, "  // declarations' anonymous env type takes the pureIndexShape path below",
    "  // declarations' anonymous env type takes the pureIndexShape path of the record mapping"],
  [2132, "        // void stays VOID (the return-position mapping above).",
    "        // void stays VOID (the return-position mapping in mapPrimitiveType)."],
  [2153, "        // rule above).", "        // rule in mapPrimitiveType)."],
  [776, "  // Map<K, V>: a reference to the standard library's Map interface —",
    "  // Map<K, V> (mapStdlibCollectionType): a reference to the standard library's Map interface —"],
];

const REPOINTS = [
  ["packages/compiler/src/frontend/lowering/ambient-globals.ts",
    " * function`'s type, an interface) has no mapping of its own (map-type.ts,\n",
    " * function`'s type, an interface) has no mapping of its own (map-type-structural.ts,\n"],
  ["packages/compiler/src/frontend/lowering/containers/bytes-new.ts",
    " * the WasmGC lanes (frontend/types/map-type.ts maps it there alone). The other\n",
    " * the WasmGC lanes (frontend/types/map-type-stdlib.ts maps it there alone). The other\n"],
  ["packages/compiler/src/backend/wasm/generators.ts",
    "      // Unreachable in practice: mapType's own generator arm (frontend/types/map-type.ts)\n",
    "      // Unreachable in practice: mapType's own generator arm (frontend/types/map-type-stdlib-data.ts)\n"],
  ["packages/compiler/src/frontend/types/sole-class.ts",
    "/** mapType's interface rule (map-type.ts, before the record mapping):\n",
    "/** mapType's interface rule (map-type-callable.ts, before the record mapping):\n"],
  ["packages/compiler/src/frontend/types/program-dts.ts",
    " * The type mapper's rule for declaration files (map-type.ts, the\n",
    " * The type mapper's rule for declaration files (map-type-structural.ts, the\n"],
  ["packages/compiler/src/frontend/types/blockers.ts",
    "/** The `string | object`-family collapse domain (mapTypeInner's union\n",
    "/** The `string | object`-family collapse domain (mapUnionType's union\n"],
  ["packages/compiler/src/frontend/types/blockers.ts",
    "/** Arm kinds with no home in a compiled union (mapTypeInner's union rule):\n",
    "/** Arm kinds with no home in a compiled union (mapUnionType's union rule):\n"],
  ["packages/compiler/src/frontend/types/blockers.ts",
    "    // dyn-subsumable (mapTypeInner's collapse) — so when such a union\n",
    "    // dyn-subsumable (mapUnionType's collapse) — so when such a union\n"],
];

const OLD_HEADER = [
  "/* mapType: a checker type → its IR type. The entry, its depth and step",
  " * budgets and memo state, the main dispatch (mapTypeInner), and the",
  " * record-mapping driver with its recursive-group walk: every function",
  " * that assigns the module-level counters and flags declared here. */",
];
const NEW_HEADER = [
  "/* mapType: a checker type → its IR type. The entry, its depth and step",
  " * budgets and memo state, the main dispatch (mapTypeInner, which calls the",
  " * per-kind mappers of the sibling map-type-*.ts modules in order), and the",
  " * record-mapping driver with its recursive-group walk: every function",
  " * that assigns the module-level counters and flags declared here (the",
  " * mappers bump two counters through bumpContextResolutions and",
  " * bumpMapRecordBackRefs). */",
];
const BUMP_CTX_AFTER = [101, "export let contextResolutions = 0;"];
const BUMP_CTX_FN = [
  "",
  "/** `contextResolutions++` for the mappers in the sibling map-type-*.ts",
  " * modules (an ES module binding is assigned only in its own module). */",
  "export function bumpContextResolutions(): void {",
  "  contextResolutions++;",
  "}",
];
const BUMP_BACKREF_AFTER = [123, "let mapRecordBackRefs = 0;"];
const BUMP_BACKREF_FN = [
  "",
  "/** `mapRecordBackRefs++` for mapUnionType (map-type-union.ts). */",
  "export function bumpMapRecordBackRefs(): void {",
  "  mapRecordBackRefs++;",
  "}",
];
const EXPORTS = [
  [200, "function mapTypeStep(type: ts.Type, ctx: TypeMapperCtx): IrType | null {"],
  [2276, "function mapRecordType(widened: ts.Type, ctx: TypeMapperCtx): IrType | null {"],
];
const DISPATCH_DOC = [
  "/** The main dispatch: the per-kind mappers in order, each answering",
  " * undefined when none of its rules applies (the next one is asked then), and",
  " * null when the type is unmappable. */",
];

// ── idempotency and anchors ──────────────────────────────────────────────────
const blob = execFileSync("git", ["hash-object", FILE], { encoding: "utf8" }).trim();
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${DIR}/map-type-union.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("mt1: already applied");
    process.exit(0);
  }
  fail(`map-type.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
const eslintText = fs.readFileSync(ESLINT, "utf8");
if (eslintText.split(PENDING).length !== 2) fail("SIZE_PENDING entry not found exactly once");
const repointTexts = new Map();
for (const [f, from] of REPOINTS) {
  const t = repointTexts.get(f) ?? fs.readFileSync(f, "utf8");
  repointTexts.set(f, t);
  if (t.split(from).length !== 2) fail(`repoint anchor not found exactly once in ${f}: ${from.trim()}`);
}
for (const f of new Set(SEGS.map((s) => s.file))) if (fs.existsSync(`${DIR}/${f}`)) fail(`${f} exists`);

const baseText = fs.readFileSync(FILE, "utf8");
const base = baseText.split("\n");
if (base.length !== 2501 || base[2500] !== "") fail(`base has ${base.length} lines`);
const expect = (n, text) => {
  if (base[n - 1] !== text) fail(`anchor line ${n} is ${JSON.stringify(base[n - 1])}, expected ${JSON.stringify(text)}`);
};
OLD_HEADER.forEach((l, i) => expect(i + 1, l));
expect(BUMP_CTX_AFTER[0], BUMP_CTX_AFTER[1]);
expect(BUMP_BACKREF_AFTER[0], BUMP_BACKREF_AFTER[1]);
for (const [n, t] of EXPORTS) expect(n, t);
expect(FN_FROM, "function mapTypeInner(type: ts.Type, ctx: TypeMapperCtx): IrType | null {");
expect(240, "  const { checker, unions, classNamer, resolveTypeParam } = ctx;");
expect(310, "  const widened = checker.getBaseTypeOfLiteralType(type);");
expect(311, "  const flags = widened.flags;");
expect(782, "  const psym = widened.getSymbol();");
expect(2273, "  return null;");
expect(FN_TO, "}");
for (const n of BUMP_LINES) if (base[n - 1].trim() !== BUMP_FROM) fail(`base line ${n} is not ${BUMP_FROM}`);
if (base[BACKREF_LINE - 1].trim() !== BACKREF_FROM) fail(`base line ${BACKREF_LINE} is not ${BACKREF_FROM}`);
for (const [n, from] of EDITS) expect(n, from);
// The runs and kept statements tile the body exactly.
{
  const pieces = [];
  SEGS.forEach((s, i) => {
    if (KEEP_BEFORE[i]) pieces.push(KEEP_BEFORE[i]);
    pieces.push([s.from, s.to]);
  });
  pieces.push(KEEP_END);
  let next = FN_FROM + 1;
  for (const [a, b] of pieces) {
    if (a !== next || b < a) fail(`body tiling breaks at ${a}`);
    next = b + 1;
  }
  if (next !== FN_TO) fail("body tiling does not reach the end");
}

// ── AST checks: statement boundaries, free locals, control-flow targets ──────
const sf = ts.createSourceFile(FILE, baseText, ts.ScriptTarget.Latest, true);
const lineOf = (p) => sf.getLineAndCharacterOfPosition(p).line + 1;
let fn;
ts.forEachChild(sf, (n) => {
  if (ts.isFunctionDeclaration(n) && n.name?.text === "mapTypeInner") fn = n;
});
if (!fn || lineOf(fn.getStart()) !== FN_FROM || lineOf(fn.end) !== FN_TO) fail("mapTypeInner moved");
const stmts = fn.body.statements;
// Each piece starts at a statement's leading comment or the statement itself and
// ends at a statement's last line.
const stmtLines = stmts.map((s) => [lineOf(s.getFullStart()) + (baseText[s.getFullStart()] === "\n" ? 1 : 0), lineOf(s.getStart()), lineOf(s.end)]);
const boundaryOk = (a, b) => {
  const first = stmtLines.find(([, st]) => st >= a);
  const last = [...stmtLines].reverse().find(([, , e]) => e <= b);
  if (!first || !last) return false;
  const between = base.slice(a - 1, first[1] - 1);
  if (!between.every((l) => /^\s*(\/\/.*)?$/.test(l))) return false;
  if (last[2] !== b) return false;
  return stmtLines.every(([, st, e]) => (st >= a && e <= b) || e < a || st > b);
};
for (const s of SEGS) if (!boundaryOk(s.from, s.to)) fail(`${s.name}: ${s.from}-${s.to} is not a run of whole statements`);
// The locals of mapTypeInner each run reads must be exactly its parameters; the
// names of module-level declarations it reads decide its imports.
const program = ts.createProgram([FILE], { noResolve: true, noLib: true, target: ts.ScriptTarget.Latest });
const psf = program.getSourceFile(FILE);
const checker = program.getTypeChecker();
const plineOf = (p) => psf.getLineAndCharacterOfPosition(p).line + 1;
let pfn;
ts.forEachChild(psf, (n) => {
  if (ts.isFunctionDeclaration(n) && n.name?.text === "mapTypeInner") pfn = n;
});
const localDecl = new Map();
for (const p of pfn.parameters) localDecl.set(checker.getSymbolAtLocation(p.name), p.name.text);
const localLine = new Map();
for (const s of pfn.body.statements) {
  if (!ts.isVariableStatement(s)) continue;
  for (const d of s.declarationList.declarations) {
    if (!(s.declarationList.flags & ts.NodeFlags.Const)) fail(`mapTypeInner local at ${plineOf(s.getStart())} is not a const`);
    const names = ts.isIdentifier(d.name) ? [d.name] : d.name.elements.map((e) => e.name);
    for (const n of names) {
      localDecl.set(checker.getSymbolAtLocation(n), n.text);
      localLine.set(n.text, plineOf(s.getStart()));
    }
  }
}
const imports = []; // { spec, text, typeOnly, ns?, elems: [{name, typeOnly}] }
const moduleDecl = new Map();
for (const s of psf.statements) {
  if (ts.isImportDeclaration(s)) {
    const c = s.importClause;
    const rec = { spec: s.moduleSpecifier.text, text: s.getText(psf), typeOnly: c.isTypeOnly, elems: [], line: plineOf(s.getStart()) };
    const nb = c.namedBindings;
    if (ts.isNamespaceImport(nb)) {
      rec.ns = nb.name.text;
      moduleDecl.set(checker.getSymbolAtLocation(nb.name), nb.name.text);
    } else {
      for (const e of nb.elements) {
        if (e.propertyName) fail("renamed import");
        rec.elems.push({ name: e.name.text, typeOnly: e.isTypeOnly });
        moduleDecl.set(checker.getSymbolAtLocation(e.name), e.name.text);
      }
    }
    imports.push(rec);
  } else if (ts.isVariableStatement(s)) {
    for (const d of s.declarationList.declarations) moduleDecl.set(checker.getSymbolAtLocation(d.name), d.name.text);
  } else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) {
    moduleDecl.set(checker.getSymbolAtLocation(s.name), s.name.text);
  }
}
const IMPORT_END = Math.max(...imports.map((r) => plineOf(psf.statements.find((s) => ts.isImportDeclaration(s) && s.moduleSpecifier.text === r.spec).end)));
// References by line: local name / module name, per line.
const refs = []; // [line, kind, name]
const visitRefs = (n) => {
  if (ts.isIdentifier(n)) {
    let sym = checker.getSymbolAtLocation(n);
    if (ts.isShorthandPropertyAssignment(n.parent) && n.parent.name === n) sym = checker.getShorthandAssignmentValueSymbol(n.parent);
    if (sym && localDecl.has(sym)) refs.push([plineOf(n.getStart()), "local", localDecl.get(sym)]);
    if (sym && moduleDecl.has(sym)) refs.push([plineOf(n.getStart()), "module", moduleDecl.get(sym)]);
  }
  ts.forEachChild(n, visitRefs);
};
for (const s of psf.statements) if (!ts.isImportDeclaration(s)) visitRefs(s);
const BUMP_NAMES = new Set(["contextResolutions@write", "mapRecordBackRefs@write"]);
void BUMP_NAMES;
const writeLines = new Set([...BUMP_LINES, BACKREF_LINE]);
const MAP_TYPE_EXPORTS = new Set(["mapType", "mapTypeStep", "mapRecordType", "contextResolutions"]);
for (const s of SEGS) {
  const inRun = (l) => l >= s.from && l <= s.to;
  const locals = new Set(refs.filter(([l, k, nm]) => inRun(l) && k === "local" && !(localLine.get(nm) >= s.from && localLine.get(nm) <= s.to)).map(([, , n]) => n));
  const want = new Set(s.params);
  if (locals.size !== want.size || [...want].some((n) => !locals.has(n))) {
    fail(`${s.name} reads locals [${[...locals]}], parameters are [${s.params}]`);
  }
  if (s.params.join() !== PARAM_ORDER.filter((n) => want.has(n)).join()) fail(`${s.name}: parameters out of order`);
  // Locals declared in the run are read only inside it.
  for (const [nm, l] of localLine) {
    if (!inRun(l)) continue;
    if (refs.some(([rl, k, n]) => k === "local" && n === nm && !inRun(rl))) fail(`${nm} (declared in ${s.name}) is read outside it`);
  }
  s.mods = new Set(refs.filter(([l, k]) => inRun(l) && k === "module").map(([, , n]) => n));
  // Module-level names of map-type.ts other than imports: only the exported ones
  // (and the counters through their bump functions on the BUMP lines).
  for (const n of s.mods) {
    const isImport = imports.some((r) => r.ns === n || r.elems.some((e) => e.name === n));
    if (isImport || MAP_TYPE_EXPORTS.has(n)) continue;
    if (n === "contextResolutions" || n === "mapRecordBackRefs") continue;
    fail(`${s.name} reads map-type.ts's ${n}`);
  }
  for (const [l, k, n] of refs) {
    if (!inRun(l) || k !== "module") continue;
    if (n === "mapRecordBackRefs" && l !== BACKREF_LINE) fail(`mapRecordBackRefs read at ${l}`);
    if (n === "contextResolutions" && !writeLines.has(l) && s.name !== "mapUnionType") fail(`contextResolutions read at ${l}`);
  }
  // Control flow: every return in the run targets mapTypeInner (now the mapper)
  // with a value, or a function inside the run; every break/continue targets a
  // loop or switch inside the run.
  const check = (n, inFn, loops) => {
    if (ts.isFunctionLike(n) && n !== pfn) {
      ts.forEachChild(n, (c) => check(c, true, 0));
      return;
    }
    if (ts.isReturnStatement(n) && !inFn && n.expression === undefined) fail(`bare return at ${plineOf(n.getStart())}`);
    if ((ts.isBreakStatement(n) || ts.isContinueStatement(n)) && !inFn && (loops === 0 || n.label)) {
      fail(`break/continue at ${plineOf(n.getStart())} may leave the run`);
    }
    const loop = ts.isIterationStatement(n, false) || ts.isSwitchStatement(n) ? 1 : 0;
    ts.forEachChild(n, (c) => check(c, inFn, loops + loop));
  };
  for (const st of pfn.body.statements) {
    const l = plineOf(st.getStart());
    if (inRun(l)) check(st, false, 0);
    if (ts.isLabeledStatement(st)) fail("labeled statement");
  }
}
const modsWritten = (s) => {
  const out = new Set(s.mods);
  out.delete("contextResolutions");
  out.delete("mapRecordBackRefs");
  const lines = [...BUMP_LINES, BACKREF_LINE].filter((l) => l >= s.from && l <= s.to);
  if (lines.some((l) => BUMP_LINES.includes(l))) out.add("bumpContextResolutions");
  if (lines.includes(BACKREF_LINE)) out.add("bumpMapRecordBackRefs");
  // A read of contextResolutions (not a bump line) keeps the live-binding import.
  if (refs.some(([l, k, n]) => k === "module" && n === "contextResolutions" && l >= s.from && l <= s.to && !BUMP_LINES.includes(l))) out.add("contextResolutions");
  return out;
};

// ── build the body lines (bumps and comment edits applied) ───────────────────
const src = [...base];
for (const n of BUMP_LINES) src[n - 1] = base[n - 1].replace(BUMP_FROM, BUMP_TO);
src[BACKREF_LINE - 1] = base[BACKREF_LINE - 1].replace(BACKREF_FROM, BACKREF_TO);
for (const [n, , to] of EDITS) src[n - 1] = to;
const range = (a, b) => src.slice(a - 1, b);

// ── import formatting ────────────────────────────────────────────────────────
const fmtImport = (names, spec, typeOnlyDecl) => {
  const kw = typeOnlyDecl ? "import type" : "import";
  const one = `${kw} { ${names.join(", ")} } from "${spec}";`;
  if (one.length <= 100) return [one];
  return [`${kw} {`, ...names.map((n) => `  ${n},`), `} from "${spec}";`];
};
const importLinesFor = (needed, extra) => {
  const out = [];
  for (const r of imports) {
    if (r.ns) {
      if (needed.has(r.ns)) out.push(`import * as ${r.ns} from "${r.spec}";`);
      continue;
    }
    const names = r.elems.filter((e) => needed.has(e.name)).map((e) => (e.typeOnly ? `type ${e.name}` : e.name));
    if (names.length === 0) continue;
    const all = names.length === r.elems.length;
    if (all) out.push(...r.text.split("\n"));
    else out.push(...fmtImport(names, r.spec, r.typeOnly));
  }
  out.push(...extra);
  return out;
};

// ── the new files ────────────────────────────────────────────────────────────
const signature = (s) => {
  const params = s.params.map((p) => P[p]);
  const one = `export function ${s.name}(${params.join(", ")}): IrType | null | undefined {`;
  if (one.length <= 110) return [one];
  return [`export function ${s.name}(`, ...params.map((p) => `  ${p},`), "): IrType | null | undefined {"];
};
const files = new Map();
for (const s of SEGS) {
  if (!files.has(s.file)) files.set(s.file, []);
  files.get(s.file).push(s);
}
const out = new Map();
for (const [file, segs] of files) {
  const needed = new Set(["ts", "IrType", "TypeMapperCtx"]);
  const fromMapType = new Set();
  for (const s of segs) {
    for (const n of modsWritten(s)) {
      if (["mapType", "mapTypeStep", "mapRecordType", "contextResolutions", "bumpContextResolutions", "bumpMapRecordBackRefs"].includes(n)) fromMapType.add(n);
      else needed.add(n);
    }
  }
  const order = ["contextResolutions", "bumpContextResolutions", "bumpMapRecordBackRefs", "mapType", "mapTypeStep", "mapRecordType"];
  const mt = order.filter((n) => fromMapType.has(n));
  const lines = [...FILE_DOC[file], ...importLinesFor(needed, mt.length ? fmtImport(mt, "./map-type.js", false) : [])];
  for (const s of segs) {
    lines.push("", ...s.doc, ...signature(s), ...range(s.from, s.to), "  return undefined;", "}");
  }
  lines.push("");
  out.set(file, lines.join("\n"));
}

// ── map-type.ts ──────────────────────────────────────────────────────────────
const keptLines = new Set();
for (let l = 1; l <= base.length; l++) if (l < FN_FROM + 1 || l > FN_TO - 1) keptLines.add(l);
for (const k of [...Object.values(KEEP_BEFORE), KEEP_END]) for (let l = k[0]; l <= k[1]; l++) keptLines.add(l);
const keptMods = new Set(refs.filter(([l, k]) => k === "module" && keptLines.has(l)).map(([, , n]) => n));
const mapperImports = [];
for (const [file, segs] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
  mapperImports.push(...fmtImport(segs.map((s) => s.name), `./${file.replace(/\.ts$/, ".js")}`, false));
}
const mtLines = [...NEW_HEADER];
mtLines.push(...importLinesFor(keptMods, mapperImports));
const callLines = (s, first) => {
  const args = s.params.join(", ");
  return [first ? `  let mapped: IrType | null | undefined = ${s.name}(${args});` : `  mapped = ${s.name}(${args});`,
    "  if (mapped !== undefined) return mapped;"];
};
for (let l = IMPORT_END + 1; l <= base.length; l++) {
  if (l === FN_FROM) {
    mtLines.push(...DISPATCH_DOC, base[l - 1]);
    SEGS.forEach((s, i) => {
      if (KEEP_BEFORE[i]) mtLines.push(...range(...KEEP_BEFORE[i]));
      mtLines.push(...callLines(s, i === 0));
    });
    mtLines.push(...range(...KEEP_END), base[FN_TO - 1]);
    l = FN_TO;
    continue;
  }
  const exp = EXPORTS.find(([n]) => n === l);
  mtLines.push(exp ? `export ${base[l - 1]}` : base[l - 1]);
  if (l === BUMP_CTX_AFTER[0]) mtLines.push(...BUMP_CTX_FN);
  if (l === BUMP_BACKREF_AFTER[0]) mtLines.push(...BUMP_BACKREF_FN);
}
const mtText = mtLines.join("\n");

// ── reconstruction check: the old body from the new files' text ──────────────
{
  const bodyOf = (text, name) => {
    const ls = text.split("\n");
    let i = ls.findIndex((l) => l.startsWith(`export function ${name}(`));
    if (i < 0) fail(`${name} not found`);
    while (!ls[i].endsWith("): IrType | null | undefined {")) i++;
    const body = [];
    for (i++; !(ls[i] === "  return undefined;" && ls[i + 1] === "}"); i++) body.push(ls[i]);
    return body;
  };
  const unEdit = (lines) => lines.map((l) => {
    const e = EDITS.find(([, , to]) => to === l);
    if (e) return e[1];
    if (l.trim() === BUMP_TO) return l.replace(BUMP_TO, BUMP_FROM);
    if (l.trim() === BACKREF_TO) return l.replace(BACKREF_TO, BACKREF_FROM);
    return l;
  });
  const bodies = new Map(SEGS.map((s) => [s.name, unEdit(bodyOf(out.get(s.file), s.name))]));
  const ml = mtText.split("\n");
  const start = ml.indexOf(base[FN_FROM - 1]);
  const rebuilt = [];
  const called = [];
  for (let i = start + 1; ml[i] !== "}"; i++) {
    const m = /^ {2}(?:let mapped: IrType \| null \| undefined = |mapped = )(\w+)\(([^)]*)\);$/.exec(ml[i]);
    if (m) {
      const s = SEGS.find((x) => x.name === m[1]);
      if (!s || m[2] !== s.params.join(", ")) fail(`call ${ml[i]}`);
      if (ml[i + 1] !== "  if (mapped !== undefined) return mapped;") fail("call guard");
      called.push(m[1]);
      rebuilt.push(...bodies.get(m[1]));
      i++;
      continue;
    }
    rebuilt.push(...unEdit([ml[i]]));
  }
  if (called.join() !== SEGS.map((s) => s.name).join()) fail("calls out of order");
  const old = base.slice(FN_FROM, FN_TO - 1);
  if (rebuilt.length !== old.length || rebuilt.some((l, i) => l !== old[i])) fail("the old body is not reconstructed");
  // The rest of map-type.ts: base after the imports, minus the declared edits.
  const tail = ml.slice(ml.findIndex((l, i) => i > 0 && l === base[IMPORT_END]) );
  const back = [];
  for (let i = 0; i < tail.length; i++) {
    if (tail[i] === DISPATCH_DOC[0]) { i += DISPATCH_DOC.length - 1; continue; }
    if (tail[i] === base[FN_FROM - 1]) {
      back.push(...old.length ? [base[FN_FROM - 1], ...rebuilt] : []);
      while (tail[i] !== "}") i++;
      back.push("}");
      continue;
    }
    if (tail[i] === BUMP_CTX_FN[1] || tail[i] === BUMP_BACKREF_FN[1]) {
      const blk = tail[i] === BUMP_CTX_FN[1] ? BUMP_CTX_FN : BUMP_BACKREF_FN;
      if (back.at(-1) !== "") fail("bump block");
      back.pop();
      i += blk.length - 2;
      continue;
    }
    back.push(EXPORTS.some(([, t]) => tail[i] === `export ${t}`) ? tail[i].slice(7) : tail[i]);
  }
  const baseTail = base.slice(IMPORT_END);
  if (back.length !== baseTail.length || back.some((l, i) => l !== baseTail[i])) fail("map-type.ts outside the imports is not the base plus the declared edits");
}

// ── size checks ──────────────────────────────────────────────────────────────
for (const [f, t] of [...out, ["map-type.ts", mtText]]) {
  const n = t.split("\n").length - 1;
  if (n > 700) fail(`${f} has ${n} lines`);
}

// ── write ────────────────────────────────────────────────────────────────────
for (const [f, t] of out) fs.writeFileSync(`${DIR}/${f}`, t);
fs.writeFileSync(FILE, mtText);
fs.writeFileSync(ESLINT, eslintText.replace(PENDING, ""));
for (const [f, from, to] of REPOINTS) {
  const t = fs.readFileSync(f, "utf8");
  if (t.split(from).length !== 2) fail(`repoint ${f}`);
  fs.writeFileSync(f, t.replace(from, to));
}
for (const [f, t] of [...out, ["map-type.ts", mtText]]) console.log(`mt1: ${f} ${t.split("\n").length - 1} lines`);

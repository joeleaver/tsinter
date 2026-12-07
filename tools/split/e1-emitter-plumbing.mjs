#!/usr/bin/env node
/* Unit E1 of the oversize-file split: the plumbing that lets
 * backend/wasm/emitter.ts (one Assembler class of ~63k lines) be split
 * into parts, and the first moves out of it. Everything new lives under
 * backend/wasm/assembler/.
 *
 * A PURE MOVE. Every declaration and method is copied verbatim, with its
 * leading comments (and a comment trailing its last line), from the
 * TypeScript AST span of the original file. The edits:
 *   1. assembler/install-part.ts (written from INSTALL_PART_TS below):
 *      `installPart(cls, part)` defines each method of a part object on
 *      cls.prototype as a class method is defined (writable, configurable,
 *      not enumerable), and throws if the name is already there (a class
 *      method or accessor, an earlier part's method, or anything inherited
 *      from Object.prototype). emitter.ts calls it once per part right
 *      after the class, so a part can never shadow a class member.
 *   2. Every `private` modifier on an Assembler member or constructor
 *      parameter property is removed (a part's methods are outside the
 *      class body, so they can only reach public members), and the class
 *      is exported (`export class Assembler`) so the parts can augment it.
 *      Assembler is not reachable from the package: src/index.ts does not
 *      re-export backend/wasm/emitter.ts, and package.json exports only ".".
 *   3. The module-level code outside the class moves into the modules in
 *      MODULES, except the KEEP declarations (the entry points and the
 *      `let` they set). A declaration another file now uses gets an
 *      `export ` keyword. A few doc comments that sat detached from their
 *      declaration (another declaration had been inserted between them)
 *      move with the declaration they document (DETACHED_DOCS).
 *   4. The Assembler methods in PARTS move into part files. Each part is
 *      `export const <name> = { <methods> } satisfies ThisType<Assembler> &
 *      PartMethods;` — the method texts verbatim, minus their `private`,
 *      each followed by a comma — plus a module augmentation of emitter.ts
 *      that declares each method on the Assembler interface (interface
 *      merging carries the types). A method that would mean something else
 *      outside a class body is refused: `super`, `arguments`, `new.target`,
 *      a private `#name`, the polymorphic `this` type, an accessor, a
 *      static, an overload or a bodiless method, a decorator, a computed
 *      name, or a parameter with no type annotation (it would take its type
 *      from PartMethods). So is a part method whose name another Assembler
 *      member (a field included) still uses.
 *   5. emitter.ts imports what its remaining text uses from the new
 *      modules (after its last original import, so the original imports
 *      still evaluate first and in their order), drops the imports only
 *      moved code used, and imports and installs the parts.
 *   6. The importers of a moved exported name (tests) are repointed, and
 *      the tests that scan backend/wasm's sources are widened to its
 *      subdirectories (SOURCE_SCANS).
 *
 * References are resolved with the type checker (one-file program), so a
 * local that shadows a top-level name never produces a spurious import.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/e1-emitter-plumbing.mjs
 * It refuses if a top-level declaration is not assigned to a module, a
 * name is assigned twice or unknown, moved code would reference a KEEP
 * declaration (a cycle back into emitter.ts), the new modules would import
 * each other in a cycle, or a new file would exceed 700 lines. On a tree
 * where it has already run (assembler/install-part.ts present and
 * emitter.ts installing parts) it does nothing. */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const WASM = "packages/compiler/src/backend/wasm";
const SRC = join(WASM, "emitter.ts");
const OUT = join(WASM, "assembler");
const MAX_LINES = 700;
const INSTALL_PART_TEST_FILE = "packages/compiler/test/wasm-install-part.test.ts";

/* Top-level declarations that stay in emitter.ts: the two entry points,
 * the source-text `let` emitWasmModule sets, and the class itself. */
const KEEP = ["fenceSourceTexts", "emitWasmModule", "surveyWasmModule", "Assembler"];

/* Module (path under assembler/, no extension) → its header comment and
 * the top-level declarations it holds, by name (a variable statement is
 * named by its declarators joined with commas). Declarations keep their
 * original relative order. */
const MODULES = {
  "consts/limits": {
    header: "Fixed limits and messages of the wasm emitter: the constant folder's\n * hop cap, the fence's stderr prefix, and the named run-time refusals.",
    decls: ["FOLD_DEPTH_CAP", "FENCE_FATAL_PREFIX", "NULL_PROTO_TOSTR_REFUSAL", "ACCESSOR_READ_REFUSAL", "PROTO_LINK_REFUSAL"],
  },
  "consts/env-flags": {
    header: "Debug and A/B switches of the wasm emitter, read from the environment\n * once, when the compiler loads.",
    decls: ["FLAT_CHECK", "NO_LITPOOL", "NO_I32", "LIT_CHECK"],
  },
  "consts/layout": {
    header: "The wasm value layout the Assembler shares with its builders: the\n * exception cell's kind tags, the error struct's field indices, the\n * process stream handle tags, the promise and dynThen tags, and the\n * abstract heap types' encodings.",
    decls: [
      "PS_TAG_STDOUT", "PS_TAG_STDERR",
      "EXC_F64", "EXC_BOOL", "EXC_STR", "EXC_REF", "EXC_OBJ", "EXC_GENRET",
      "ERR_NAME", "ERR_MESSAGE", "ERR_CODE", "ERR_BOX", "ERR_IDH",
      "DOMEX_HAS_CAUSE", "DOMEX_CAUSE", "FETCH_CAUSE", "SYSERR_SYSCALL",
      "CANONICAL_NAN", "DYNTHEN_THEN", "DYNTHEN_CATCH", "DYNTHEN_FINALLY", "PROM_KIND_ADOPTING",
      "ANY_HEAP", "ANY_REF", "STR_VAL", "EQ_HEAP", "EQ_REF", "FRAME_SHAPE_PREFIX",
    ],
  },
  "consts/library": {
    header: "Library mode's constants (docs/design/wasm-library-mode.md): the linear\n * memory map, the failure codes, the instance states, the heap's block\n * tags, and the wasm parameters of a library class.",
    decls: [
      "LIB_ERR_BASE", "LIB_ERR_CAP", "LIB_STAGE_BASE", "LIB_CODE_UNCAUGHT", "LIB_CODE_FENCE", "LIB_CODE_DEPTH",
      "LIB_CODE_POISONED", "LIB_FRESH", "LIB_IDLE", "LIB_IN_CALL", "LIB_STOPPED", "LIB_MEM_CAP_PAGES",
      "LIB_TAG_LIVE", "LIB_TAG_FREE", "MEMORY_MODULE", "isPointerCls", "wasmLibValTypes",
    ],
  },
  "consts/surfaces": {
    header: "Name tables of the surfaces the Assembler emits: open flags, Object's\n * statics, the Math functions, the promise reaction and timer callees,\n * the runtime's plain error tags, the flat string kinds, and dynTest's\n * kind sets.",
    decls: [
      "OPEN_FLAG_CODES", "OBJECT_STATICS", "MATH_LIB_FNS", "PROMISE_REACTION_METHODS", "TIMER_SCHEDULE_FNS",
      "RUNTIME_PLAIN_ERROR_TAGS", "FOREIGN_ERROR_TAG", "FLAT_STRING_EXPRS", "DynTestKind", "DYN_TEST_KINDS",
    ],
  },
  "consts/proto-members": {
    header: "jsOp:getProp's prototype-member tables: the Number.prototype methods\n * with real placeholders, and the Object, Function, Array, String and\n * Boolean prototype method names that fence.",
    decls: [
      "NUM_PROTO_METHOD_ARITY", "OBJECT_PROTO_MEMBERS", "FUNCTION_PROTO_MEMBERS", "ARRAY_PROTO_MEMBERS",
      "STRING_PROTO_MEMBERS", "BOOLEAN_PROTO_MEMBERS",
    ],
  },
  "state": {
    header: "The types of the Assembler's own state: per-function state, record\n * representations, the allSettled plan, a dyn walker under construction\n * and the Function-eval thunk's scratch.",
    decls: ["TypedDynResolution", "FnState", "RecordInfo", "recordOrderSlot", "SettledPlan", "FnEvalCtx", "WalkerCtx"],
  },
  "ir-facts": {
    header: "Questions the Assembler asks of IR nodes and source locations: slot\n * undefined-ness, canonical bools, records a dynamic value can fill,\n * self-capturing initializers, reserved symbol keys, identity keys, the\n * object model's nodes, zone-free date literals and JavaScript sources.",
    decls: [
      "mayBeSlotUndef", "canonicalBool", "moduleCanLackKey", "capturesOwnBinding", "irHasReservedKeyLit",
      "moduleHasIdentityKeys", "zoneFreeDateLiteral", "isObjModelNode", "isIslandObjectCreate", "isJsSourceLoc",
    ],
  },
  "code-helpers": {
    header: "Small helpers over wasm types and Code: a value type's key, and a\n * BigInt comparison's relation test.",
    decls: ["valKey", "emitBigRel"],
  },
  "string-prescan": {
    header: "The strings units' module prescans: which bindings are read flat, read\n * through a window, or accumulate (S1-S3), and whether the module builds\n * concatenations or slice views at all.",
    decls: [
      "VALUE_POSITIONS", "ROPE_VALUE_POSITIONS", "flatReadIds", "windowReadIds", "accumulatingIds", "hasStrConcat",
      "VIEW_PRODUCER_METHODS", "VIEW_READER_METHODS", "VIEW_REGEX_PIECE_METHODS", "VIEW_REGEX_SUBJECT_RECV",
      "VIEW_REGEX_SUBJECT_ARG0", "hasStrView",
    ],
  },
  "reach/core": {
    header: "Reachability prescans run before the Assembler exists: the reachable\n * function names, and the host imports, timers, Math.random, Date.now and\n * performance.now that reachable code calls.",
    decls: ["reachableFunctionNames", "timerSurfaceReachable", "hostCallsReachable", "mathRandomReachable", "dateNowReachable", "perfNowReachable"],
  },
  "reach/process": {
    header: "Reachability prescans of the process surface: host facts (argv, env,\n * cwd, platform, counts), the output streams, emitWarning, kill, chdir,\n * umask, exit, and the exit and rejection listeners.",
    decls: [
      "hostStrReachable", "hostNumReachable", "procStreamReachable", "emitWarningReachable", "killReachable",
      "chdirReachable", "umaskReachable", "exitReachable", "exitListenerSurfaceReachable",
      "unhandledRejectionReachable", "rejectionHandledReachable",
    ],
  },
  "reach/fs-child": {
    header: "Reachability prescans of node:fs and node:child_process: the fsCall\n * keys, the spawnSync may-throw view, the cpCall keys, event modules and\n * piped child output.",
    decls: ["fsCallReachable", "spawnSyncMayThrowView", "cpCallReachable", "eventModuleReachable", "pipeModuleReachable"],
  },
  "reach/net": {
    header: "Reachability prescans of the network surface: fetch, node:net,\n * node:http, TLS and crypto keys, and a server's close override.",
    decls: [
      "fetchModuleReachable", "netModuleReachable", "httpModuleReachable", "libCallWhere", "tlsHostKey",
      "isCryptoRandomKey", "isTlsKey", "TLS_SOCKETLESS_KEYS", "closeOverrideReachable",
    ],
  },
  "fn-eval/parser": {
    header: "The Function-eval recognizer's parser: the plan types and the parser\n * over the compiler's own synthesized `new Function` bodies.",
    decls: [
      "FnEvalValue", "FnEvalSub", "FnEvalKey", "FnEvalElem", "FnEvalProp", "FnEvalPattern", "FnEvalPlan",
      "FnEvalBodyParser", "parseFnEvalConstruct",
    ],
  },
};

/* Part (path under assembler/, no extension) → its header comment, the
 * name of the part object it exports, and the Assembler methods it holds
 * (kept in their original order). */
const PARTS = {
  "coerce/radix-int": {
    header: "Assembler part: string-to-number coercion, the integer cores. The\n * digit value of a code unit, and V8's correctly rounded power-of-two\n * radix and chunked generic radix integer conversions.",
    exportName: "radixIntPart",
    methods: ["digitValHelper", "radixIntPow2Helper", "radixIntGenericHelper"],
  },
  "coerce/radix-scan": {
    header: "Assembler part: string-to-number coercion, the radix scanners. The\n * digit loop, the power-of-two radix test, and the whole-string (0x/0o/0b)\n * and prefix (parseInt) radix scans.",
    exportName: "radixScanPart",
    methods: ["emitRadixDigitLoop", "log2Pow2RadixHelper", "radixScanWholeHelper", "radixScanPrefixHelper"],
  },
  "coerce/decimal-scan": {
    header: "Assembler part: string-to-number coercion, the decimal scanners. The\n * mantissa scan, the whole-string and prefix decimal conversions, and\n * the Infinity match.",
    exportName: "decimalScanPart",
    methods: ["emitDecimalMantissaScan", "decimalWholeHelper", "decimalPrefixHelper", "matchInfinityHelper"],
  },
  "coerce/to-number": {
    header: "Assembler part: string-to-number coercion, the entry points.\n * parseFloat, parseInt, StringToNumber, ToNumber over a dynamic value,\n * and whether ToPrimitive of a dynamic value is a string.",
    exportName: "toNumberPart",
    methods: ["parseFloatHelper", "parseIntHelper", "strToNumHelper", "jsToNumberHelper", "jsIsStrLikeHelper"],
  },
};

/* Doc comments that sat above the wrong declaration (one was inserted
 * between a comment and the declaration it documents): the comment in
 * `from`'s leading comments that starts with `startsWith` moves to the
 * front of `to`'s. */
const DETACHED_DOCS = [
  { from: "mayBeSlotUndef", startsWith: "/** Does `init` build a closure that captures `localId`", to: "capturesOwnBinding" },
  { from: "ROPE_VALUE_POSITIONS", startsWith: "/** The ids among `ids` that some `varRef` in `roots` reads", to: "flatReadIds" },
  { from: "irHasReservedKeyLit", startsWith: "/** The entry's transitive closure over function-name references", to: "reachableFunctionNames" },
  { from: "LIB_ERR_BASE", startsWith: "/** Does any reachable function call `math.random`?", to: "mathRandomReachable" },
  { from: "fetchModuleReachable", startsWith: "/** INC-29 U1: is this a NET MODULE", to: "netModuleReachable" },
  { from: "OBJECT_STATICS", startsWith: "/** Unit A2: the island's `Object.create(...)` call", to: "isIslandObjectCreate" },
  { from: "OBJECT_STATICS", startsWith: "/** Units U3 + U4: an IR node that needs the object model", to: "isObjModelNode" },
  { from: "RUNTIME_PLAIN_ERROR_TAGS", startsWith: "/** `Object.getOwnPropertyNames(Object.prototype)`", to: "OBJECT_PROTO_MEMBERS" },
];

/* Section comments in the class body that head code moving into a part:
 * the comment (found by its start; it must lead `before`, the member
 * right after it) moves, verbatim, to the top of `part`'s object, and
 * `replacement` (one comment) takes its place in the class. */
const SECTION_COMMENTS = [
  {
    startsWith: "/* ── increment 21 stage B: JS coercion arithmetic over jsOp/dyn payloads",
    before: "digitValFunc",
    part: "coerce/radix-int",
    replacement:
      "/* ── increment 21 stage B: the caches of the string-to-number coercion\n" +
      "   * helpers, whose methods are the assembler/coerce/ parts (radix-int,\n" +
      "   * radix-scan, decimal-scan, to-number). */",
  },
];

/* Tests that read backend/wasm's sources (one directory level until now):
 * each exact text is replaced, so the scan covers assembler/ too. */
const SOURCE_SCANS = [
  [
    "packages/compiler/test/wasm-dyn-array-access.test.ts",
    `const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));`,
    `const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));`,
  ],
  [
    "packages/compiler/test/wasm-string-cast-boundary.test.ts",
    `  for (const f of readdirSync(wasmDir)) {`,
    `  for (const f of readdirSync(wasmDir, { recursive: true, encoding: "utf8" })) {`,
  ],
  [
    "packages/compiler/test/wasm-host-fs-p5.test.ts",
    `    // KNOWN-PASS: the real file.
    expect(importFuncSitesOutsideBlock(src)).toEqual([]);
`,
    `    // KNOWN-PASS: the real file.
    expect(importFuncSitesOutsideBlock(src)).toEqual([]);
    // The Assembler's other files (backend/wasm/assembler/**: its parts and
    // the module-level code split out of emitter.ts) are outside the block
    // by construction, so none of them may call importFunc at all.
    const { readdirSync } = await import("node:fs");
    const assemblerDir = new URL("../src/backend/wasm/assembler/", import.meta.url);
    const assemblerFiles = readdirSync(assemblerDir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
    expect(assemblerFiles.length).toBeGreaterThan(0);
    const assemblerSites = assemblerFiles.flatMap((f) =>
      readFileSync(new URL(f, assemblerDir), "utf8")
        .split("\\n")
        .flatMap((line, i) => (line.includes(".importFunc(") ? [\`\${f}:\${i + 1}\`] : [])),
    );
    expect(assemblerSites).toEqual([]);
`,
  ],
];

const INSTALL_PART_TS = `/* Partial classes: a class too large for one file keeps its fields, its
 * constructor and some methods in its own body, and the rest of its methods
 * live in part files. A part file exports an object of methods, written
 * exactly as they would be in the class body:
 *
 *   export const somePart = {
 *     helper(): number {
 *       return this.other();
 *     },
 *   } satisfies ThisType<Assembler> & PartMethods;
 *
 * (\`ThisType\` types \`this\` in the methods as the class instance), and
 * augments the class's interface with those methods so that callers see
 * them as members (interface merging):
 *
 *   declare module "../../emitter.js" {
 *     interface Assembler {
 *       helper: (typeof somePart)["helper"];
 *     }
 *   }
 *
 * The class's module calls installPart(Class, somePart) once per part,
 * right after the class declaration, so that every method is on the
 * prototype before any instance exists. */

/** What a part object may hold: methods, and nothing else. */
export type PartMethods = Record<string, (...args: never[]) => unknown>;

/** Installs \`part\`'s methods on \`cls.prototype\`, each defined as a class
 * method is (writable, configurable, not enumerable). Throws, installing
 * nothing, if a name is already on the prototype or its chain (a method or
 * accessor of the class body, a method of a part installed earlier, or a
 * name inherited from Object.prototype such as \`constructor\`), or if a
 * property of the part is not a plain method: a part can never silently
 * shadow or replace a member. */
export function installPart(cls: { readonly name: string; readonly prototype: object }, part: PartMethods): void {
  const proto: object = cls.prototype;
  const methods: [string | symbol, PropertyDescriptor][] = [];
  for (const key of Reflect.ownKeys(part)) {
    const desc = Object.getOwnPropertyDescriptor(part, key);
    if (desc === undefined || typeof desc.value !== "function" || desc.get !== undefined || desc.set !== undefined) {
      throw new Error(\`installPart: \${cls.name}: \${String(key)} is not a plain method\`);
    }
    if (key in proto) throw new Error(\`installPart: \${cls.name}.\${String(key)} is already defined; a part may not shadow it\`);
    methods.push([key, desc]);
  }
  for (const [key, desc] of methods) {
    Object.defineProperty(proto, key, { value: desc.value, writable: true, enumerable: false, configurable: true });
  }
}
`;

/* installPart's own tests, and the check that every Assembler part is
 * installed (packages/compiler/test/wasm-install-part.test.ts). */
const INSTALL_PART_TEST = `/* installPart (backend/wasm/assembler/install-part.ts): a part's methods
 * land on the prototype exactly as class methods do, and a part can never
 * shadow a member. Plus the Assembler's own parts, as emitter.ts installs
 * them. */
import { describe, expect, test } from "vitest";
import { installPart, type PartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
${Object.entries(PARTS)
  .map(([part, { exportName }]) => `import { ${exportName} } from "../src/backend/wasm/assembler/${part}.js";`)
  .join("\n")}

class Probe {
  base(): number {
    return 1;
  }
  get size(): number {
    return 2;
  }
}

describe("installPart", () => {
  test("defines each method as the class body defines one (writable, configurable, not enumerable), with this the instance", () => {
    class C extends Probe {}
    const part = {
      plusOne(): number {
        return this.base() + 1;
      },
    } satisfies ThisType<C> & PartMethods;
    installPart(C, part);
    const added = Object.getOwnPropertyDescriptor(C.prototype, "plusOne");
    const own = Object.getOwnPropertyDescriptor(Probe.prototype, "base");
    expect(added?.value).toBe(part.plusOne);
    expect({ ...added, value: null }).toEqual({ ...own, value: null });
    expect((new C() as C & typeof part).plusOne()).toBe(2);
    expect(Object.keys(C.prototype)).toEqual([]);
  });

  test("refuses a name the class body defines, a method or an accessor, and installs nothing", () => {
    class C extends Probe {
      own(): number {
        return 3;
      }
    }
    const fresh = (): number => 0;
    expect(() => installPart(C, { fresh, own: () => 4 })).toThrow(/C\\.own is already defined/);
    expect(() => installPart(C, { base: () => 4 })).toThrow(/C\\.base is already defined/);
    expect(() => installPart(C, { size: () => 4 })).toThrow(/C\\.size is already defined/);
    expect(Object.hasOwn(C.prototype, "fresh")).toBe(false);
    expect(new C().own()).toBe(3);
  });

  test("refuses a name an earlier part installed, and a name inherited from Object.prototype", () => {
    class C {}
    installPart(C, { once: () => 1 });
    expect(() => installPart(C, { once: () => 2 })).toThrow(/C\\.once is already defined/);
    expect(() => installPart(C, { constructor: () => 2 })).toThrow(/C\\.constructor is already defined/);
    expect(() => installPart(C, { toString: () => "x" })).toThrow(/C\\.toString is already defined/);
  });

  test("refuses a property that is not a plain method", () => {
    class C {}
    const getter = Object.defineProperty({}, "g", { get: () => () => 1, enumerable: true }) as PartMethods;
    expect(() => installPart(C, getter)).toThrow(/g is not a plain method/);
    expect(() => installPart(C, { n: 1 } as unknown as PartMethods)).toThrow(/n is not a plain method/);
    expect(Object.getOwnPropertyNames(C.prototype)).toEqual(["constructor"]);
  });
});

describe("the Assembler's parts", () => {
  const parts: [string, object][] = [
${Object.values(PARTS)
  .map(({ exportName }) => `    ["${exportName}", ${exportName}],`)
  .join("\n")}
  ];

  test("every method of every part is on Assembler.prototype, as installed, not enumerable", () => {
    for (const [name, part] of parts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Assembler.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });
});
`;

/* The AGENTS.md paragraph that names the pattern, after the split
 * paragraph of "Source file size". */
const AGENTS_ANCHOR = "`driver/compile.ts` change; use `--base \"$(git merge-base HEAD origin/develop)\"`.\n";
const AGENTS_TEXT = `
A class too large for one file is split into parts: the wasm emitter's
\`Assembler\` (\`backend/wasm/emitter.ts\`) keeps its fields, constructor and
remaining methods, and part files under \`backend/wasm/assembler/\` each export
an object of methods that \`installPart\` (\`assembler/install-part.ts\`, whose
header shows the pattern) puts on the prototype. Members are public (a part
is outside the class body); the class is not exported from the package.
`;

function main() {
  const installFile = join(OUT, "install-part.ts");
  const text = readFileSync(SRC, "utf8");
  if (existsSync(installFile) && text.includes("installPart(Assembler, ")) {
    console.log("e1: already applied (assembler/install-part.ts exists, emitter.ts installs parts); nothing to do");
    return;
  }
  if (existsSync(OUT)) throw new Error(`e1: ${OUT} exists but emitter.ts installs no parts; start from a fresh checkout`);

  const sf = ts.createSourceFile(SRC, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const program = ts.createProgram({
    rootNames: [SRC],
    options: { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest },
    host: oneFileHost(sf),
  });
  const checker = program.getTypeChecker();
  const psf = program.getSourceFile(SRC);
  const { imports, importDecls, decls, cls } = collect(psf);
  const byName = new Map(decls.map((d) => [d.name, d]));
  const declOfNode = new Map(decls.map((d) => [d.node, d]));

  // Assign every top-level declaration to a module (or KEEP).
  const moduleOf = new Map();
  for (const [mod, { decls: names }] of Object.entries(MODULES)) {
    for (const n of names) {
      if (moduleOf.has(n)) throw new Error(`e1: ${n} assigned twice`);
      moduleOf.set(n, mod);
    }
  }
  for (const n of KEEP) {
    if (moduleOf.has(n)) throw new Error(`e1: ${n} is both kept and assigned`);
    moduleOf.set(n, null);
  }
  for (const n of moduleOf.keys()) if (!byName.has(n)) throw new Error(`e1: ${n} is not a top-level declaration`);
  for (const d of decls) if (!moduleOf.has(d.name)) throw new Error(`e1: ${d.name} is not assigned to a module`);
  for (const d of decls) {
    if (moduleOf.get(d.name) && ts.isVariableStatement(d.node) && !(d.node.declarationList.flags & ts.NodeFlags.Const)) {
      throw new Error(`e1: ${d.name} is not a const; a moved binding must not be assignable from emitter.ts`);
    }
  }

  // The part methods.
  const memberNames = new Map(); // name → count, over every class member
  for (const m of cls.members) {
    const n = memberName(m);
    if (n !== null) memberNames.set(n, (memberNames.get(n) ?? 0) + 1);
  }
  const partOf = new Map(); // method name → part
  const methodNode = new Map();
  for (const [part, { methods }] of Object.entries(PARTS)) {
    for (const n of methods) {
      if (partOf.has(n)) throw new Error(`e1: method ${n} assigned twice`);
      partOf.set(n, part);
      const nodes = cls.members.filter((m) => memberName(m) === n);
      if (nodes.length === 0) throw new Error(`e1: Assembler has no member ${n}`);
      if (nodes.length > 1) throw new Error(`e1: Assembler.${n} is declared ${nodes.length} times (an overload or a field of the same name)`);
      checkMovableMethod(nodes[0], n, psf);
      methodNode.set(n, nodes[0]);
    }
  }

  // Spans: verbatim text (own leading comments + node + trailing comment)
  // and the range removed from emitter.ts.
  const span = (node, first) => {
    const full = node.getFullStart();
    const start = node.getStart(psf);
    const lead = text.slice(full, start);
    const nl = lead.indexOf("\n");
    if (nl < 0 && !first) throw new Error(`e1: ${text.slice(start, start + 40)}… starts on the line of the previous code`);
    const cut = nl < 0 ? full : full + nl;
    let end = node.end;
    for (const r of ts.getTrailingCommentRanges(text, node.end) ?? []) {
      if (r.kind === ts.SyntaxKind.MultiLineCommentTrivia && text.slice(r.pos, r.end).includes("\n")) {
        throw new Error(`e1: a multi-line comment trails ${text.slice(start, start + 40)}…`);
      }
      end = r.end;
    }
    const ownLead = (nl < 0 ? lead : lead.slice(nl + 1)).replace(/^([ \t]*\n)+/, "");
    return { cut, end, lead: ownLead, body: text.slice(start, end) };
  };
  for (const d of decls) d.span = span(d.node, d.node === psf.statements[0]);
  for (const [n, node] of methodNode) methodNode.set(n, { node, span: span(node, false) });

  // Detached doc comments move to the declaration they document.
  for (const { from, startsWith, to } of DETACHED_DOCS) {
    const f = byName.get(from);
    const t = byName.get(to);
    if (!f || !t) throw new Error(`e1: DETACHED_DOCS names an unknown declaration: ${from} → ${to}`);
    const at = f.span.lead.indexOf(startsWith);
    if (at < 0) throw new Error(`e1: ${from}'s leading comments have no ${JSON.stringify(startsWith)}`);
    if (at !== 0 && f.span.lead[at - 1] !== "\n") throw new Error(`e1: ${JSON.stringify(startsWith)} does not start a line`);
    const close = f.span.lead.indexOf("*/", at);
    const after = close + 2;
    if (f.span.lead[after] !== "\n") throw new Error(`e1: text follows the detached comment ${JSON.stringify(startsWith)}`);
    const comment = f.span.lead.slice(at, after);
    f.span.lead = f.span.lead.slice(0, at) + f.span.lead.slice(after + 1);
    t.span.lead = comment + "\n" + t.span.lead;
  }

  // Section comments heading moved code go with it.
  const sectionEdits = []; // [start, end, replacement] in emitter.ts
  const sectionOf = new Map(); // part → comment text
  for (const { startsWith, before, part, replacement } of SECTION_COMMENTS) {
    const members = cls.members.filter((m) => memberName(m) === before);
    if (members.length !== 1) throw new Error(`e1: SECTION_COMMENTS: Assembler has ${members.length} members named ${before}`);
    const m = members[0];
    const at = text.indexOf(startsWith, m.getFullStart());
    if (at < 0 || at >= m.getStart(psf)) throw new Error(`e1: SECTION_COMMENTS: ${JSON.stringify(startsWith)} does not lead ${before}`);
    const end = text.indexOf("*/", at) + 2;
    if (end < 2 || end > m.getStart(psf)) throw new Error(`e1: SECTION_COMMENTS: ${JSON.stringify(startsWith)} is not closed before ${before}`);
    if (!PARTS[part]) throw new Error(`e1: SECTION_COMMENTS names an unknown part ${part}`);
    sectionEdits.push([at, end, replacement]);
    sectionOf.set(part, text.slice(at, end));
  }

  // References.
  const importDeclOf = new Map(); // import specifier node → local name
  for (const [name, i] of imports) importDeclOf.set(i.node, name);
  const topOf = (node) => {
    let n = node;
    while (n && n.parent !== psf) n = n.parent;
    return n;
  };
  const refsOf = (root, self, skip) => {
    const out = { imports: new Set(), locals: new Set() };
    const visit = (n) => {
      if (skip && skip.has(n)) return;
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
  for (const d of decls) {
    if (moduleOf.get(d.name)) Object.assign(d, refsOf(d.node, d));
  }
  for (const [, rec] of methodNode) Object.assign(rec, refsOf(rec.node, null));
  // What stays in emitter.ts: the kept statements, minus the moved methods.
  const movedMembers = new Set([...methodNode.values()].map((r) => r.node));
  const kept = { imports: new Set(), locals: new Set() };
  for (const s of psf.statements) {
    if (ts.isImportDeclaration(s)) continue;
    const d = declOfNode.get(s);
    if (d && moduleOf.get(d.name)) continue;
    const r = refsOf(s, null, movedMembers);
    for (const x of r.imports) kept.imports.add(x);
    for (const x of r.locals) kept.locals.add(x);
  }

  // Moved code must not reach back into emitter.ts.
  const users = []; // [label, module (or "part:<p>" / "emitter"), refs]
  for (const d of decls) if (moduleOf.get(d.name)) users.push([d.name, moduleOf.get(d.name), d]);
  for (const [n, rec] of methodNode) users.push([`Assembler.${n}`, `part:${partOf.get(n)}`, rec]);
  for (const [label, , r] of users) {
    for (const l of r.locals) {
      if (moduleOf.get(l) === null) throw new Error(`e1: ${label} references ${l}, which stays in emitter.ts (an import cycle)`);
    }
  }
  // A part method's name must be free on Assembler (a field included).
  for (const n of partOf.keys()) {
    if (memberNames.get(n) !== 1) throw new Error(`e1: ${n} names ${memberNames.get(n)} Assembler members`);
  }

  // Exports and the module graph.
  const needsExport = new Set();
  const modGraph = new Map(Object.keys(MODULES).map((m) => [m, new Set()]));
  for (const [, mod, r] of users) {
    for (const l of r.locals) {
      if (moduleOf.get(l) !== mod) needsExport.add(l);
      if (!mod.startsWith("part:") && moduleOf.get(l) !== mod && isValueDecl(byName.get(l))) modGraph.get(mod).add(moduleOf.get(l));
    }
  }
  for (const l of kept.locals) if (moduleOf.get(l)) needsExport.add(l);
  assertAcyclic(modGraph);

  const written = [];
  // The modules.
  for (const [mod, { header }] of Object.entries(MODULES)) {
    const members = decls.filter((d) => moduleOf.get(d.name) === mod);
    const dir = join(OUT, dirname(mod));
    const lines = [`/* ${header} */`];
    lines.push(...importLines(members, imports, importDecls, dir, mod, moduleOf, byName));
    const bodies = members.map((d) => d.span.lead + (needsExport.has(d.name) && !d.exported ? "export " : "") + d.span.body);
    written.push(writeOut(join(OUT, `${mod}.ts`), lines.join("\n") + "\n\n" + bodies.join("\n\n") + "\n"));
  }
  // The parts.
  for (const [part, { header, exportName, methods }] of Object.entries(PARTS)) {
    const recs = methods.map((n) => methodNode.get(n));
    const dir = join(OUT, dirname(part));
    const lines = [`/* ${header}\n *\n * Installed on Assembler.prototype by installPart (emitter.ts). */`];
    lines.push(...importLines(recs, imports, importDecls, dir, `part:${part}`, moduleOf, byName));
    lines.push(`import type { Assembler } from "${spec(dir, SRC)}";`);
    lines.push(`import type { PartMethods } from "${spec(dir, installFile)}";`);
    const bodies = recs.map((r) => r.span.lead + stripAccessibility(r.node, r.span.body, psf) + ",");
    const iface = methods.map((n) => `    ${n}: (typeof ${exportName})["${n}"];`);
    const out =
      lines.join("\n") +
      `\n\nexport const ${exportName} = {\n` +
      (sectionOf.has(part) ? `  ${sectionOf.get(part)}\n\n` : "") +
      bodies.join("\n\n") +
      `\n} satisfies ThisType<Assembler> & PartMethods;\n\n` +
      `declare module "${spec(dir, SRC)}" {\n  interface Assembler {\n${iface.join("\n")}\n  }\n}\n`;
    written.push(writeOut(join(OUT, `${part}.ts`), out));
  }
  written.push(writeOut(installFile, INSTALL_PART_TS));
  written.push(writeOut(INSTALL_PART_TEST_FILE, INSTALL_PART_TEST));

  rewriteEmitter(text, psf, { decls, cls, moduleOf, byName, kept, methodNode, installFile, sectionEdits });
  repointImporters(byName, moduleOf);
  for (const [file, from, to] of SOURCE_SCANS) replaceOnce(file, from, to);
  replaceOnce("AGENTS.md", AGENTS_ANCHOR, AGENTS_ANCHOR + AGENTS_TEXT);
  for (const [file, n] of written) console.log(`${String(n).padStart(5)}  ${relative(process.cwd(), file)}`);
  console.log(`${String(lineCount(readFileSync(SRC, "utf8"))).padStart(5)}  ${SRC}`);
}

function writeOut(file, out) {
  const n = lineCount(out);
  if (n > MAX_LINES) throw new Error(`e1: ${file} would be ${n} lines, over ${MAX_LINES}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, out);
  return [file, n];
}

/* Lines as eslint's max-lines counts them. */
function lineCount(text) {
  const lines = text.split(/\r\n|[\r\n\u2028\u2029]/u);
  return lines.length > 1 && lines.at(-1) === "" ? lines.length - 1 : lines.length;
}

/* A module specifier for `target` (a .ts path) as seen from `dir`. */
function spec(dir, target) {
  let r = relative(dir, target).replace(/\.ts$/, ".js");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
}

/* An original import specifier (relative to backend/wasm), as seen from `dir`. */
function repath(dir, source) {
  if (!source.startsWith(".")) return source;
  return spec(dir, join(WASM, source).replace(/\.js$/, ".ts"));
}

/* The import lines of a new file: the original imports its code uses
 * (grouped by source, in the original's order, each keeping its `type`
 * and its `as`), then the moved declarations it uses from other modules. */
function importLines(users, imports, importDecls, dir, self, moduleOf, byName) {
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
      if (names.length !== 1) throw new Error(`e1: namespace import ${source} mixed with named`);
      lines.push(`import ${ns[1].typeOnly ? "type " : ""}* as ${ns[0]} from "${repath(dir, source)}";`);
      continue;
    }
    const allType = names.every(([, i]) => i.typeOnly);
    const els = names.map(([n, i]) => `${!allType && i.typeOnly ? "type " : ""}${i.imported !== n ? `${i.imported} as ` : ""}${n}`);
    lines.push(importLine(allType, els, repath(dir, source)));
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
    lines.push(importLine(allType, els, spec(dir, join(OUT, `${m}.ts`))));
  }
  return lines;
}

function importLine(typeOnly, els, from) {
  const one = `import ${typeOnly ? "type " : ""}{ ${els.join(", ")} } from "${from}";`;
  if (one.length <= 120) return one;
  return `import ${typeOnly ? "type " : ""}{\n${els.map((e) => `  ${e},\n`).join("")}} from "${from}";`;
}

/* A declaration that exists at run time (so importing it evaluates its module). */
function isValueDecl(d) {
  return !ts.isTypeAliasDeclaration(d.node) && !ts.isInterfaceDeclaration(d.node);
}

function assertAcyclic(graph) {
  const state = new Map();
  const visit = (m, path) => {
    if (state.get(m) === "done") return;
    if (state.get(m) === "active") throw new Error(`e1: the new modules would import each other in a cycle: ${[...path, m].join(" → ")}`);
    state.set(m, "active");
    for (const n of graph.get(m) ?? []) visit(n, [...path, m]);
    state.set(m, "done");
  };
  for (const m of graph.keys()) visit(m, []);
}

function memberName(m) {
  if (ts.isConstructorDeclaration(m) || ts.isClassStaticBlockDeclaration(m) || ts.isIndexSignatureDeclaration(m) || !m.name) return null;
  if (ts.isComputedPropertyName(m.name)) return null;
  return m.name.text;
}

/* Refuses a method whose meaning would change outside a class body. */
function checkMovableMethod(m, name, sf) {
  const why = (r) => {
    throw new Error(`e1: Assembler.${name} cannot move into a part: ${r}`);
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
    if (!p.type) why(`its parameter ${p.name.getText(sf)} has no type annotation`);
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

function isPropertyNameish(n) {
  const p = n.parent;
  return (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n);
}

/* A moved method's text without `private`/`public`/`protected`. */
function stripAccessibility(m, body, sf) {
  const start = m.getStart(sf);
  let out = body;
  const mods = (m.modifiers ?? []).filter((x) => x.kind === ts.SyntaxKind.PrivateKeyword).sort((a, b) => b.getStart(sf) - a.getStart(sf));
  for (const mod of mods) {
    const a = mod.getStart(sf) - start;
    const ws = /^[ \t]+/.exec(out.slice(a + "private".length));
    if (!ws) throw new Error("e1: no space after a private modifier");
    out = out.slice(0, a) + out.slice(a + "private".length + ws[0].length);
  }
  return out;
}

function rewriteEmitter(text, sf, { decls, cls, moduleOf, byName, kept, methodNode, installFile, sectionEdits }) {
  const edits = [...sectionEdits]; // [start, end, replacement]
  // Moved top-level declarations.
  for (const d of decls) if (moduleOf.get(d.name)) edits.push([d.span.cut, d.span.end, ""]);
  // Moved methods.
  const moved = new Set();
  for (const { node, span } of methodNode.values()) {
    edits.push([span.cut, span.end, ""]);
    moved.add(node);
  }
  // `private` on the remaining members and the constructor's parameter properties.
  const dropPrivate = (mod) => {
    const after = /^[ \t]+/.exec(text.slice(mod.end));
    if (!after) throw new Error("e1: no space after a private modifier");
    edits.push([mod.getStart(sf), mod.end + after[0].length, ""]);
  };
  let privates = 0;
  for (const m of cls.members) {
    if (moved.has(m)) continue;
    for (const mod of m.modifiers ?? []) if (mod.kind === ts.SyntaxKind.PrivateKeyword) (dropPrivate(mod), privates++);
    if (ts.isConstructorDeclaration(m)) {
      for (const p of m.parameters) for (const mod of p.modifiers ?? []) if (mod.kind === ts.SyntaxKind.PrivateKeyword) (dropPrivate(mod), privates++);
    }
    if ((m.modifiers ?? []).some((x) => x.kind === ts.SyntaxKind.ProtectedKeyword)) throw new Error(`e1: ${memberName(m)} is protected`);
  }
  // Export the class.
  const classKw = cls.getStart(sf);
  if (!text.startsWith("class Assembler {", classKw)) throw new Error("e1: unexpected Assembler declaration");
  edits.push([classKw, classKw, "export "]);
  // Imports: drop what only moved code used; add the new modules and the parts.
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s)) continue;
    const clause = s.importClause;
    const nb = clause.namedBindings;
    if (ts.isNamespaceImport(nb)) {
      if (!kept.imports.has(nb.name.text)) edits.push(lineRange(text, s));
      continue;
    }
    const keep = nb.elements.filter((el) => kept.imports.has(el.name.text));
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
  const lastImport = [...sf.statements].filter(ts.isImportDeclaration).at(-1);
  const newImports = [];
  const byModule = new Map();
  for (const l of [...kept.locals].sort((a, b) => byName.get(a).node.pos - byName.get(b).node.pos)) {
    const m = moduleOf.get(l);
    if (!m) continue;
    if (!byModule.has(m)) byModule.set(m, []);
    byModule.get(m).push(l);
  }
  for (const m of [...byModule.keys()].sort()) {
    const names = byModule.get(m).flatMap((l) => byName.get(l).names.map((n) => [n, !isValueDecl(byName.get(l))]));
    const allType = names.every(([, t]) => t);
    newImports.push(importLine(allType, names.map(([n, t]) => (!allType && t ? `type ${n}` : n)), spec(WASM, join(OUT, `${m}.ts`))));
  }
  newImports.push(`import { installPart } from "${spec(WASM, installFile)}";`);
  for (const [part, { exportName }] of Object.entries(PARTS)) newImports.push(`import { ${exportName} } from "${spec(WASM, join(OUT, `${part}.ts`))}";`);
  edits.push([lastImport.end, lastImport.end, "\n" + newImports.join("\n")]);
  // Install the parts right after the class.
  const installs = Object.values(PARTS).map(({ exportName }) => `installPart(Assembler, ${exportName});`);
  edits.push([cls.end, cls.end, `\n\n/* Assembler's methods that live in part files (assembler/install-part.ts). */\n${installs.join("\n")}`]);

  edits.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i][1] > edits[i - 1][0]) throw new Error(`e1: overlapping edits at ${edits[i][0]}..${edits[i][1]} and ${edits[i - 1][0]}..${edits[i - 1][1]}`);
  }
  let out = text;
  for (const [a, b, rep] of edits) out = out.slice(0, a) + rep + out.slice(b);
  writeFileSync(SRC, out);
  console.log(`e1: removed ${privates} private modifiers from Assembler`);
}

/* A whole statement with its line (from the line's start through its newline). */
function lineRange(text, s) {
  const a = text.lastIndexOf("\n", s.getStart()) + 1;
  const b = text.indexOf("\n", s.end) + 1;
  return [a, b, ""];
}

/* Importers of emitter.js that name a moved declaration get it from its module. */
function repointImporters(byName, moduleOf) {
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
            if (moduleOf.get(nm)) throw new Error(`e1: ${file} imports ${nm} dynamically from emitter.js; not handled`);
          }
        }
      }
      ts.forEachChild(n, visit);
    });
    if (edits.length === 0) continue;
    let out = text;
    for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + rep + out.slice(b);
    writeFileSync(file, out);
    console.log(`e1: repointed imports in ${file}`);
  }
}

function* walk(dir) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === "dist" || ent.name === "corpus") continue;
    const p = join(dir, ent.name);
    if (ent.isDirectory()) yield* walk(p);
    else if (/\.(ts|mts|cts)$/.test(ent.name) && !ent.name.endsWith(".d.ts")) yield p;
  }
}

function replaceOnce(file, from, to) {
  const text = readFileSync(file, "utf8");
  const i = text.indexOf(from);
  if (i < 0 || text.indexOf(from, i + 1) >= 0) throw new Error(`e1: ${file}: expected exactly one ${JSON.stringify(from.slice(0, 80))}`);
  writeFileSync(file, text.slice(0, i) + to + text.slice(i + from.length));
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

/* The original imports (local name → { source, imported, typeOnly, kind,
 * node }), the import sources in order, the top-level declarations, and
 * the Assembler class. */
function collect(sf) {
  const imports = new Map();
  const importDecls = [];
  const decls = [];
  let cls = null;
  for (const s of sf.statements) {
    if (ts.isImportDeclaration(s)) {
      const source = s.moduleSpecifier.text;
      if (!importDecls.includes(source)) importDecls.push(source);
      const clause = s.importClause;
      if (!clause || clause.name || !clause.namedBindings) throw new Error(`e1: unexpected import shape: ${s.getText(sf)}`);
      const nb = clause.namedBindings;
      if (ts.isNamespaceImport(nb)) {
        imports.set(nb.name.text, { source, imported: nb.name.text, typeOnly: clause.isTypeOnly, kind: "ns", node: nb });
      } else {
        for (const el of nb.elements) {
          if (imports.has(el.name.text)) throw new Error(`e1: ${el.name.text} imported twice`);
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
      if (!s.moduleSpecifier) throw new Error("e1: a local export list is not handled");
      continue; // a re-export (`export { X } from "./y.js"`) stays
    }
    let names;
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) names = [s.name.text];
    else if (ts.isVariableStatement(s)) names = s.declarationList.declarations.map((d) => d.name.text);
    else throw new Error(`e1: unexpected top-level ${ts.SyntaxKind[s.kind]}`);
    const exported = (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    decls.push({ name: names.join(","), names, node: s, exported });
    if (ts.isClassDeclaration(s) && s.name.text === "Assembler") cls = s;
  }
  if (!cls) throw new Error("e1: no Assembler class");
  return { imports, importDecls, decls, cls };
}

/* The declaration IS the top-level binding (the declaration itself, or one
 * of the variable statement's declarators), not something nested in it. */
function isTopLevelBinding(decl, top) {
  if (decl === top) return true;
  return ts.isVariableDeclaration(decl) && decl.parent.parent === top;
}

main();

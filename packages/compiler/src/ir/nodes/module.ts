/* The module and its top-level definitions: IrModule, wasm-library
 * classes, FFI imports, library-mode exports, trap overlays, sections and
 * identity, union definitions, functions, parameters, globals and locals. */
import type { IrClassDef, IrRecordShape } from "./classes.js";
import type { IrStmt } from "./stmts.js";
import { bytesElemSize, type IrBytesElem, type IrType, F64, VOID, STRING, BYTES_U8, BOOL, BIGINT_T, type SrcLoc } from "./types.js";

/* ── module ────────────────────────────────────────────────────────────── */

export interface IrModule {
  /** Bumped on any breaking IR change; serialize.ts refuses mismatches. */
  irVersion: 3;
  sourceFile: string;
  functions: IrFunction[];
  /** Class shapes. Constructors and methods are ordinary module functions
   * named `%Class.constructor` / `%Class.method` whose first param is
   * `this`. Dispatch is static by default; single inheritance (`base`)
   * routes the calls that can actually reach an override through per-class
   * vtables (`virtualCall`) — everything else stays a direct `call`. */
  classes?: IrClassDef[];
  /** Module-level variables (file-scope `const`/`let` of every source
   * file). Stable storage for the whole program: cross-module live
   * bindings, and functions can reference them directly (no capture —
   * globals are never boxed). Initialized by assignments inside the
   * per-file `%init.<i>` functions; ids live in a distinct "%g." namespace so
   * they can never collide with function-local ids. */
  globals?: IrGlobal[];
  /** The embedded npm runtime graph (--dynamic builds with npm imports):
   * every reached module's SOURCE, keyed by resolved path, plus the
   * (importer, specifier) → target edges the island's module loader and
   * require shim resolve against. Emitted as static strings — binaries
   * never read node_modules at runtime. Edge targets are module keys or
   * "node:*" builtins (island-shimmed). */
  embedded?: {
    /** `esm` (CommonJS modules only) is the synthesized ESM facade the
     * island loader evaluates when an ES module imports the CJS file:
     * default plus the named exports LEXED from the source at build time
     * (cjs-lexer/lex.ts — the compiler's port of Node's vendored CJS lexer). */
    modules: { key: string; source: string; format: "esm" | "cjs" | "json"; esm?: string }[];
    /** `kind` picks Node's "exports" condition set per CALL FORM: one
     * (from, specifier) can name a dual package's ESM entry behind an
     * "import" edge AND its CJS entry behind a "require" edge; "any"
     * serves both lookups (relative files, builtins). */
    edges: { from: string; specifier: string; to: string; kind: "any" | "import" | "require" }[];
  };
  /** Record shapes, in first-seen (`r0`, `r1`, ...) order. Fields are in
   * CANONICAL order (sorted by name) — the shape's identity; a `recordLit`'s
   * fields stay in source order (evaluation order) independently. The
   * frontend guarantees structural dedup: no two entries share a canonical
   * field list. Backends emit one struct per shape, exactly like classes. */
  records?: IrRecordShape[];
  /** Tagged unions, in first-seen (`u0`, `u1`, ...) order. `arms` are in
   * CANONICAL order (sorted by typeKey) — the union's identity; the arm's
   * INDEX in this list is its runtime tag. The frontend guarantees
   * structural dedup and that arms are pairwise-distinct IR types, none of
   * them void/func/union (the unit kinds undefinedT/nullT ARE valid arms —
   * union membership is the only place they exist). */
  unions?: IrUnionDef[];
  /** Name of the synthetic function holding top-level statements. */
  entry: string;
  /** GH #191: the error-mirror helpers (class-views.ts buildErrorViews),
   * roots of reachability: the backend's error encoding calls them. */
  errViews?: { kind: string; get: string; set: string; keys: string };
  /** Outbound native FFI declarations used by `ffiCall` expressions.
   * These are link-time C ABI imports, not runtime dynamic-library handles:
   * executable builds resolve their symbols from the manifest's archive
   * and system-library inputs. Absent when the build has no FFI manifest. */
  ffiImports?: IrFfiImport[];
  /** LIBRARY mode: the profile's resolved export map plus the
   * mode-provided symbol names, landed ON the IR so both backends emit the
   * external-linkage wrappers and entries from the same facts — the two
   * emissions stay conformance-identical by construction. Absent on every
   * executable build (the backends emit main() exactly as always). */
  lib?: IrLibSection;
  /** Library mode on the WasmGC lane (docs/design/wasm-library-mode.md):
   * the module's boundary. Absent on every executable build. */
  wasmLib?: IrWasmLib;
  /** Unit U: typed slots carry `undefined` (slotUndef / isUndef may
   * appear, and the backend answers a read past an array's end, a pop of
   * an empty array and a missing record key with the slot's undefined
   * instead of trapping). Set for the WasmGC lanes only. */
  undefSlots?: true;
  /** GH #171 (SEMANTICS.md S122): lowered with every narrowing the emitter
   * checks (class-unions.ts checksNarrowing) kept, never dropped by a fold
   * (LowererMode.classUnionChecks). Set on a program that
   * holds a class-union construct, the only kind whose class unions the
   * emitter checks. */
  classUnionChecks?: true;
  /** Unit U1a: the program took the one dynamic world (a TypeScript program
   * on the WasmGC lanes — `any`/`unknown`/`object` are one island value);
   * absent when it kept the checked-dynamic world (a program with a
   * JavaScript source, every other lane). Mostly informational (tests and
   * tools observe which world a build took); the wasm backend reads it for
   * one choice, the miss of a dynamic `x.constructor` read (GH #135). */
  sharedDynamic?: true;
  /** docs/design/vue-object-model.md (B): the program has TypeScript
   * dynamic constructors, so the backend builds the object model (a
   * prototype read, an expando, an inspect header) even where no
   * object-model op is reachable. */
  objModel?: true;
}

/** Library mode on the WasmGC lane: the module's boundary, resolved from
 * the optional format-2 profile (library/wasm-profile.ts) or the defaults.
 * Classes are the profile's WIT vocabulary. */
export type IrWasmLibClass =
  | "bool" | "s8" | "u8" | "s16" | "u16" | "s32" | "u32" | "s64" | "u64" | "f32" | "f64"
  | "string" | "list<u8>" | "list<s32>" | "list<u32>" | "list<f32>" | "list<f64>";

export interface IrWasmLib {
  /** The exported TS functions: wasm export `name` wraps IR function
   * `fnName` (an entry-module `export function`). */
  exports: { name: string; fnName: string; params: IrWasmLibClass[]; result: IrWasmLibClass | null; constant?: number | string | boolean }[];
  /** Every host import the program may call, in a stable order; the backend
   * imports exactly the ones reachable code calls. */
  imports: { module: string; name: string; params: IrWasmLibClass[]; result: IrWasmLibClass | null; role: "random" | null }[];
  /** The failure sink: an import taking (string) or (u32, string); it
   * receives `prefix` + the failure text. */
  report: { module: string; name: string; prefix: string } | null;
  /** The synthesized inbound-buffer export (pointer classes; P2). */
  alloc: string | null;
  /** SEMANTICS.md S142. */
  maxDepth: number;
  /** SEMANTICS.md S153: the execution budget is compiled in (the profile's
   * `budget`; off by default, and then the module is byte-identical to a
   * build without the feature). */
  budget: boolean;
  /** A profile-less build exports an empty `_initialize` (the WASI
   * reactor name) that only runs module evaluation. */
  initialize: boolean;
}

/** tsinter:memory (docs/design/wasm-library-mode.md §3.2): the functions
 * of its `mem` object and their IR signatures (hostCall module
 * "tsinter:memory"). */
export const WASMLIB_MEMORY_FNS: ReadonlyMap<string, { params: IrType[]; result: IrType }> = new Map([
  ["scratch", { params: [F64], result: F64 }],
  ["alloc", { params: [F64], result: F64 }],
  ["free", { params: [F64], result: VOID }],
  ["u8", { params: [F64], result: F64 }],
  ["i32", { params: [F64], result: F64 }],
  ["u32", { params: [F64], result: F64 }],
  ["f32", { params: [F64], result: F64 }],
  ["f64", { params: [F64], result: F64 }],
  ["setU8", { params: [F64, F64], result: VOID }],
  ["setI32", { params: [F64, F64], result: VOID }],
  ["setU32", { params: [F64, F64], result: VOID }],
  ["setF32", { params: [F64, F64], result: VOID }],
  ["setF64", { params: [F64, F64], result: VOID }],
  ["utf8", { params: [F64, F64], result: STRING }],
  ["copyU8", { params: [F64, F64], result: BYTES_U8 }],
  ["copyI32", { params: [F64, F64], result: { kind: "bytes", elem: "i32" } }],
  ["copyU32", { params: [F64, F64], result: { kind: "bytes", elem: "u32" } }],
  ["copyF32", { params: [F64, F64], result: { kind: "bytes", elem: "f32" } }],
  ["copyF64", { params: [F64, F64], result: { kind: "bytes", elem: "f64" } }],
]);

/** The library list class of each typed-array element kind. */
const WASMLIB_LIST_CLASS: Readonly<Record<IrBytesElem, IrWasmLibClass>> = {
  u8: "list<u8>",
  i32: "list<s32>",
  u32: "list<u32>",
  f32: "list<f32>",
  f64: "list<f64>",
};

/** The library list class a typed array of element kind `elem` crosses as. */
export function wasmLibListClass(elem: IrBytesElem): IrWasmLibClass {
  return WASMLIB_LIST_CLASS[elem];
}

/** The IR type a library class's TS value has. */
export function wasmLibClassType(cls: IrWasmLibClass): IrType {
  switch (cls) {
    case "bool":
      return BOOL;
    case "s64":
    case "u64":
      return BIGINT_T;
    case "string":
      return STRING;
    case "list<u8>":
      return BYTES_U8;
    case "list<s32>":
      return { kind: "bytes", elem: "i32" };
    case "list<u32>":
      return { kind: "bytes", elem: "u32" };
    case "list<f32>":
      return { kind: "bytes", elem: "f32" };
    case "list<f64>":
      return { kind: "bytes", elem: "f64" };
    default:
      return F64;
  }
}

/** A list class's element size in bytes (its staging alignment); null for
 * a class that is no list. */
export function wasmLibListElemSize(cls: IrWasmLibClass): number | null {
  const t = wasmLibClassType(cls);
  return t.kind === "bytes" ? bytesElemSize(t.elem) : null;
}

/** One outbound native FFI declaration, copied from the validated format-1
 * manifest onto the IR so both backends emit the same C ABI. `string` and
 * `bytes` parameters each expand to `(const uint8_t *, size_t)`; their
 * storage is borrowed only until the native call returns. Integer inputs
 * use JavaScript's ToUint32/ToInt32 coercions before narrowing. */
export interface IrFfiImport {
  /** The signature-only ambient TypeScript binding name. */
  name: string;
  /** The external C symbol. */
  symbol: string;
  params: ("f64" | "bool" | "u8" | "u32" | "i32" | "string" | "bytes")[];
  returns: "f64" | "bool" | "u8" | "u32" | "i32" | "void";
}

/** One export-map entry, resolved: the external ccc symbol, the IR
 * function it wraps, and the marshalling class of each parameter and the
 * return (already validated against the function's IR types — SC4003 ran
 * before this landed on the module). */
export interface IrLibExport {
  symbol: string;
  /** IR function name (entry-file top-level, so unqualified). */
  fnName: string;
  /** i64/u64 (ask 4): int64_t/uint64_t at the C edge — inbound values
   * range-check in the wrapper (`inboundIntTrap`), internal call sites
   * and returns are compile-time proven before this lands on the IR. */
  params: ("f64" | "bool" | "string" | "bytes" | "u8" | "u32" | "i32" | "i64" | "u64")[];
  returns: "f64" | "bool" | "string" | "bytes" | "void" | "i64" | "u64";
  /** The exact sink-message bytes this wrapper passes to the inbound-bytes
   * marshalling helper's trap — present exactly when a parameter is
   * bytes-classed. Already the assembled structured trap-teaching form
   * (library/trap-teaching.ts): 0x01, teaching text, 0x1F, SC4012, 0x1F,
   * this export's C symbol, and the profile's remediation behind one more
   * 0x1F when supplied. Assembled ONCE at export resolution so both
   * backends emit identical bytes by construction. */
  inboundBytesTrap?: string;
  /** The sibling message for the inbound INTEGER host-contract trap
   * (ask 4): present exactly when a parameter is i64/u64-classed, passed
   * to the scr_library_i64_in/u64_in helpers, which trap when the inbound
   * value cannot ride f64 exactly (|v| past 2^53−1). Same assembled
   * structured form and the same SC4012 code — one host-contract story. */
  inboundIntTrap?: string;
}

/** One runtime-trap overlay row: the profile's teaching (replaces the
 * baseline human line as field 0) and/or remediation (the optional fourth
 * field) for one runtime detected-trap code. At least one of the two is
 * present, or the row is not emitted. Text is profile-validated free of
 * the encoding's reserved bytes (SC4001). */
export interface IrLibTrapOverlay {
  code: string;
  teaching?: string;
  remediation?: string;
}

export interface IrLibSection {
  /** The profile's identity string (artifact header comments only). */
  profileName: string;
  /** Symbol-space hygiene: every external definition below carries it. */
  prefix: string;
  initSymbol: string;
  sinkRegisterSymbol: string;
  /** The mode-provided collect entry (cycle collector + arena reset), or
   * null when the profile declares none. */
  collectSymbol: string | null;
  /** The declared result-arena reset entry; null selects the auto-reset
   * posture (every entry prologue resets the arena). */
  resultResetSymbol: string | null;
  exports: IrLibExport[];
  /** Profile-declared teaching/remediation overlays for the runtime
   * detected-trap code family (SC4013–SC4019, diagnostics registry): both
   * backends emit these as the program TU's overlay table
   * (scr_library_trap_overlays — flat code/teaching/remediation triples)
   * that the library trap funnel consults when it assembles a detected
   * trap's structured sink message. Only declared codes appear, in the
   * registry family's order, so the two emissions' data is identical by
   * construction. */
  trapOverlays: IrLibTrapOverlay[];
  /** The ask-2 identity getters (present exactly when the profile
   * declares a sidecar): pure data returns emitted with NO entry
   * prologue — exempt from the poisoned guard and every runtime touch
   * (ratified), so a host can read them before init and after a trap. */
  identity?: IrLibIdentity;
}

/** The profile-declared identity getters' facts, landed on the IR so both
 * backends emit the same constants the sidecar records (V12's identity
 * coherence is one-value-two-writes by construction). */
export interface IrLibIdentity {
  buildIdSymbol: string;
  abiVersionSymbol: string;
  /** The build_id u64 as exactly 16 lowercase hex digits (the sidecar's
   * encoding; backends parse it back to emit the integer constant). */
  buildId: string;
  abiVersion: number;
}

export interface IrUnionDef {
  /** Frontend-assigned union id (`u0`, `u1`, ...). */
  id: string;
  /** ≥2 pairwise-distinct arm types in canonical (typeKey-sorted) order;
   * an arm's index here is its runtime tag. Never void/func/union; the
   * unit kinds (undefinedT/nullT) are payload-less arms. */
  arms: IrType[];
}

export interface IrFunction {
  /** Original TS name (mangling is a backend concern). Lifted lambdas get
   * synthetic '%'-prefixed names ('%' can't appear in a TS identifier). */
  name: string;
  params: IrParam[];
  returnType: IrType;
  /** All locals including params, pre-collected and scope-flat: ids are
   * unique per function ("x.0", "x.1" for shadowing). The frontend resolves
   * lexical scoping; backends and future SSA both want exactly this. */
  locals: IrLocal[];
  /** Present on lifted functions that capture enclosing bindings: the boxed
   * variables received through the closure environment, in caps[] order.
   * Each is also listed in `locals` (with boxed: true); it is NOT a param. */
  captures?: IrParam[];
  /** Async: the body runs on a fiber; `returnType` is the INNER type T (a
   * `return v` fulfills with v) while call sites receive Promise<T>. */
  async?: true;
  /** Async module initializers only: a module-global Promise<T> slot where
   * the spawn wrapper caches its first evaluation promise. Every later
   * static/dynamic import receives that same promise, including while the
   * first evaluation is suspended. */
  asyncCacheGlobal?: string;
  /** Async cyclic module initializers only: the SCC's shared Promise<T>
   * slot. Eager recursive spawning writes member promises from the inside
   * out, so the member that actually initiated evaluation writes last and
   * becomes the runtime cycle root. Dynamic imports wait on this shared
   * completion verdict instead of a build-time-selected member. */
  asyncCycleCacheGlobal?: string;
  /** Generator (`function*`): the body runs on a fiber created SUSPENDED
   * (nothing runs until the first `.next()`); `returnType` is the
   * generator's TReturn (VOID when it carries no value — `return;`
   * completes with the undefined arm) while call sites receive the
   * generator type `{ yieldT, retT: returnType, nextT }` from an emitted
   * spawn wrapper that only allocates. `yieldT` is what `yield e` sends
   * out, `nextT` what `.next(v)` sends in (the yield expression's result
   * type). Mutually exclusive with `async` (async generators are fenced). */
  generator?: { yieldT: IrType; nextT: IrType };
  body: IrStmt[];
  loc: SrcLoc;
}

export interface IrParam {
  localId: string;
  name: string;
  type: IrType;
}

export interface IrGlobal {
  /** "%g.<qualifier>.<name>" — distinct namespace from local ids. */
  id: string;
  name: string;
  type: IrType;
  mutable: boolean;
}

export interface IrLocal {
  id: string;
  name: string;
  type: IrType;
  mutable: boolean;
  /** Captured by a nested function: the variable lives in a refcounted box
   * (a shared binding — mutations are visible through every capture). All
   * access, including in the declaring function, goes through the box. */
  boxed?: true;
  /** A forward-captured const (a function declared BEFORE the const it
   * captures): the box is allocated TDZ-empty at scope entry (a `varDecl`
   * with `init: null`) so earlier closures can capture it, and the source
   * declaration initializes it via `assign`. Every read tests the box —
   * empty throws JS's catchable ReferenceError ("Cannot access 'name'
   * before initialization"), exactly Node's temporal dead zone. Always
   * paired with `boxed`; restricted to pointer-backed types (the NULL slot
   * IS the TDZ sentinel). Capture entries inherit the flag. */
  tdz?: true;
}

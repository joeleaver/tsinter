/* IR types: source locations, the IrType union, the shared type
 * constants (F64, STRING, VOID, the FN_PROTO_* prototypes, …) and the type
 * constructors (arrayOf, bytesOf, mapOf, setOf, funcOf). */

/** Byte-offset span in the original source file. */
export interface SrcLoc {
  file: string;
  start: number;
  end: number;
}

/* ── types ─────────────────────────────────────────────────────────────── */

/** The typed-array element kinds with a runtime representation: exactly
 * the constructors real code reaches (Uint8Array/Buffer, Uint32Array,
 * Int32Array — the Atomics.wait sleep idiom's array — Float32Array, and
 * Float64Array, census item 11). The other TypedArray flavors stay
 * frontend-fenced. */
export type IrBytesElem = "u8" | "u32" | "i32" | "f32" | "f64";

/** What Node gives the program where a bytes value is made. "Uint8Array"
 * stands for a plain typed array of any element kind; "internal" is a value
 * no program sees (a decoder's input, a search pattern, bytes on their way
 * to the host). */
export type IrBytesKind = "Buffer" | "Uint8Array" | "DataView" | "internal";
export const BYTES_KINDS: readonly IrBytesKind[] = ["Buffer", "Uint8Array", "DataView", "internal"];

/** The kind of an operation's result: "receiver" is the class of the value
 * the operation is on, known only at run time. */
export type IrBytesResultKind = IrBytesKind | "receiver";

/** Each element kind's constructor name and element size in bytes: the
 * one table every site that names or sizes a kind reads. */
const BYTES_ELEM_INFO: Readonly<Record<IrBytesElem, { ctor: string; size: 1 | 4 | 8 }>> = {
  u8: { ctor: "Uint8Array", size: 1 },
  u32: { ctor: "Uint32Array", size: 4 },
  i32: { ctor: "Int32Array", size: 4 },
  f32: { ctor: "Float32Array", size: 4 },
  f64: { ctor: "Float64Array", size: 8 },
};

/** Every element kind, in IR order. */
export const BYTES_ELEMS: readonly IrBytesElem[] = ["u8", "u32", "i32", "f32", "f64"];

/** The kind's element size in bytes (its BYTES_PER_ELEMENT). */
export function bytesElemSize(elem: IrBytesElem): 1 | 4 | 8 {
  return BYTES_ELEM_INFO[elem].size;
}

/** The kind's standard-library constructor name ("Float64Array"). */
export function bytesElemCtorName(elem: IrBytesElem): string {
  return BYTES_ELEM_INFO[elem].ctor;
}

/** The kind a standard-library typed-array constructor name builds, or
 * undefined for any other name (Int8Array, DataView, ...). */
export function bytesElemOfCtorName(name: string): IrBytesElem | undefined {
  return BYTES_ELEMS.find((e) => BYTES_ELEM_INFO[e].ctor === name);
}

export type IrType =
  | { kind: "f64" }
  | { kind: "string" } // heap, refcounted, UTF-8
  | { kind: "bool" }
  | { kind: "array"; elem: IrType } // heap, refcounted, monomorphic elements
  /** ES `Map<K, V>` — heap, refcounted, insertion-ordered hash map with ONE
   * runtime representation (ScrMap) and type-directed key/value handling,
   * exactly the array pattern (never per-instantiation structs). Keys are
   * f64 or string (SameValueZero); values are f64, string, bool, record,
   * object, union, or array — anything isRefCounted or scalar EXCEPT
   * func/promise/dyn/jsval/map (frontend-fenced, validator-checked). */
  | { kind: "map"; key: IrType; value: IrType; weak?: true }
  /** ES `Set<T>` — heap, refcounted, insertion-ordered. Map's sibling with
   * the value slot removed: ONE runtime representation (the backend lowers
   * sets onto the map runtime with a constant unit value), elements are
   * exactly Map's KEY types — f64 or string, SameValueZero. Same container
   * fences as map (no union arms, no array elements, no map values, no sets
   * of sets, not JSON-safe) and never cycle-capable: elements are scalars
   * or strings, which cannot point back. */
  | { kind: "set"; elem: IrType; weak?: true }
  /** A regular expression. Its pattern, flags and compiled program are
   * immutable; its `lastIndex` is the one piece of MUTABLE state (board
   * #301): every lane carries it on the value (the wasm lane's
   * %w.re.Regex has a mutable f64 field; the native ScrRegex a
   * `last_index`), and every regex method follows the spec's rules for it
   * (see IrRegexIntrinsicMethod). Representation is otherwise a per-backend
   * concern this type does not pin (the native lanes refcount a heap
   * ScrRegex; the wasm lane's struct is GC-managed).
   *
   * A regex value originates from EITHER a LITERAL or `new RegExp(...)`
   * (regex.new). Both evaluate to a FRESH object every time, as in JS —
   * observable through lastIndex: backends may intern a literal's compiled
   * program (one immortal per (pattern, flags) pair per module), but each
   * EVALUATION copies it into a new value with lastIndex 0. (The native
   * emitters hand a literal that is itself the direct operand of a regex
   * method its immortal static, which stands for that fresh object: the
   * runtime starts it at lastIndex 0 on entry, and nothing can observe it
   * afterwards.)
   *
   * Deliberately narrower than string: no array elements, no map
   * keys/values, no union arms (a regex arm would have no narrowing
   * test), not JSON-safe. */
  | { kind: "regex" }
  /** A typed array / Node Buffer (Uint8Array, Uint32Array, Int32Array,
   * Float32Array, Float64Array;
   * Buffer IS a Uint8Array subclass and shares the u8 kind) — heap,
   * refcounted, MUTABLE, fixed-length, with ONE runtime representation
   * (ScrBytes) that OWNS-OR-VIEWS its storage: `subarray()` and Buffer's
   * `slice()`/`subarray()` are real VIEWS aliasing the receiver's storage
   * (mutations visible both ways, matching Node exactly — NOT a copy;
   * an earlier draft of this comment claimed otherwise and was stale —
   * measured against Node directly, increment 18); only the plain
   * TypedArray's `slice()` copies. `.byteOffset`/DataView ride the same
   * view machinery — DataView maps to this SAME bytes<u8> kind
   * (frontend/types.ts:1420-1426: "the ONE view kind... The checker keeps
   * the DataView and typed-array member surfaces apart; at the IR level
   * both are bytes<u8>", direct confirmation this comment's old "no views
   * exist" claim was stale, not just an inference from the lowering).
   * `.buffer` stays frontend-fenced (peeled away syntactically at `new
   * DataView(x.buffer, ...)`/`Buffer.from(x.buffer, ...)` call sites —
   * ArrayBuffer/SharedArrayBuffer bare values are name-fenced by the
   * frontend, lowerer.ts:2548-2549 + lowering/surfaces/fence-hints.ts + surfaces/provenance.ts +
   * lowering/exprs/expr-ident.ts, so no free-standing ArrayBuffer value ever
   * reaches a backend and none needs a representation OR a refusal).
   * Element reads widen to f64; writes coerce JS-exactly (ToUint8/
   * ToUint32 modular truncation, double→float rounding). OOB element
   * access traps like arrays. Allowed as array elements and union arms
   * (tag-based narrowing, like url); fenced out of map keys/values, set
   * elements, and JSON. Holds only raw bytes — never part of a cycle, no
   * trace. */
  | { kind: "bytes"; elem: IrBytesElem }
  /** An ArrayBuffer (docs/design/arraybuffer.md, SEMANTICS.md S035): the
   * WHOLE byte storage typed arrays view — on the WasmGC lanes the same
   * $bytes struct with off 0 and len = the storage's byte length. Views
   * built over it share the storage; identity is the storage's. WasmGC
   * lanes only (the C lanes refuse by name). Allowed as a union arm
   * (tag-based narrowing); fenced out of map keys/values, set elements and
   * JSON until those hooks land. */
  | { kind: "arraybuffer" }
  /** A WHATWG URL instance: heap, refcounted, IMMUTABLE — the
   * parsed components are frozen at construction, so getters are pure
   * reads (the mutating lib setters are fenced). Constructed by `new URL`
   * and url.pathToFileURL libCalls. Holds only strings — never part of a
   * cycle, no trace. Allowed as a union arm (narrowing is tag-based, like
   * object arms); fenced out of array elements, map keys/values, and JSON
   * like regex. */
  | { kind: "url" }
  /** A URLSearchParams instance: heap, refcounted, MUTABLE —
   * an ordered list of decoded (name, value) string pairs. Standalone
   * (`new URLSearchParams(...)`) or the LIVE view of a URL's query
   * (`u.searchParams` — cached on the URL, mutations re-serialize into
   * the URL's query so href reflects immediately). Holds only strings
   * plus at most the owning-URL edge (the URL never points back
   * owningly) — never part of a cycle, no trace. Same container rules
   * as url: union arms fine, arrays/maps/JSON fenced. */
  | { kind: "searchParams" }
  /** An ES symbol value (the C runtime linked it only when the IR used
   * the symbol surface): heap, refcounted, IMMUTABLE — a runtime-unique
   * IDENTITY whose pointer is the identity (`===` is a pointer compare;
   * equal descriptions are still distinct symbols, JS exactly). Holds at
   * most two strings (description + Symbol.for registry key) — never part
   * of a cycle, no trace. Constructed by `Symbol(desc?)` and
   * `Symbol.for(key)`; typeof answers "symbol"; truthiness is constant
   * true (every symbol is truthy). Allowed as union arms (tag-based
   * narrowing — `typeof u === "symbol"` is the test, like url), array
   * elements (SCR_ELEM_REF identity semantics, the child precedent), and
   * Set elements (identity hashing, SCR_MAP_KEY_REF — the netServer
   * precedent); fenced out of map keys/values and JSON (JSON.stringify
   * drops symbols in Node — silent divergence banned, reject instead).
   * Property KEYS stay frontend-fenced: static record/class shapes have
   * no symbol-keyed storage. */
  | { kind: "symbol" }
  /** An ES BigInt primitive: an arbitrary-precision integer. IMMUTABLE,
   * with value semantics: `===` and SameValueZero compare by VALUE (never
   * identity), typeof answers "bigint", truthiness is "not 0n". The wasm
   * lanes represent it as one GC struct (backend/wasm/bigint.ts): an i64
   * fast path for every value in [-2^63, 2^63), and a sign plus u32-limb
   * magnitude for the rest. Allowed in locals, globals, params, returns,
   * fields, captures, array elements, union arms, Map keys/values and Set
   * elements; JSON.stringify throws Node's TypeError on it. The legacy
   * C/LLVM lanes refuse it by name. */
  | { kind: "bigint" }
  /** An fs.Stats instance (statSync / fs.promises.stat): heap, refcounted,
   * IMMUTABLE — a snapshot of stat(2) results. Holds no references —
   * never part of a cycle, no trace. Same container rules as url: union
   * arms fine, arrays/maps/JSON fenced. */
  | { kind: "stats" }
  /** A child_process.spawnSync result: heap, refcounted,
   * IMMUTABLE — the reaped child's status plus its captured utf8 stdout/
   * stderr. Holds only strings — never part of a cycle, no trace. Same
   * container rules as stats. */
  | { kind: "spawnRes" }
  /** A child_process.spawn handle: heap, refcounted, the
   * ONE mutable builtin value kind — the event loop reaps the child and
   * fires its registered listeners (polled at quiescence).
   * Holds closures until the terminal event fires, then drops them (the
   * registry releases every listener at reap, so a listener capturing its
   * own child never cycles past reap — and every child IS reaped before
   * loop exit, Node's keep-alive semantics). Lean allocation, no trace:
   * the pre-reap closure edges are guaranteed dropped. Same container
   * rules as stats: union arms fine, arrays/maps/JSON fenced. */
  | { kind: "child" }
  /** A node:net server handle (the C runtime linked it only when the IR used
   * the net surface). Heap, refcounted, MUTABLE like child: the event
   * loop's net hook accepts connections and fires its listeners.
   * Listeners are held only until the handle settles ('close' fired, or
   * the exit-time cleanup) — the child ownership story, so lean
   * allocation, no trace header. Same container rules as child: union
   * arms fine, arrays/maps/JSON fenced. */
  | { kind: "netServer" }
  /** A node:net socket handle (accepted connection or net.connect
   * client) — the same runtime story as netServer. */
  | { kind: "netSocket" }
  | { kind: "http2Session" }
  | { kind: "http2Stream" }
  /** A node:dgram socket handle (the C runtime linked it only when the
   * IR used the dgram/dns surface). Heap, refcounted, MUTABLE like
   * netSocket: the loop's dgram hook delivers datagrams and fires its
   * listeners. Listeners are held only until the handle settles ('close'
   * fired, or the exit-time cleanup) — the netSocket ownership story, so
   * lean allocation, no trace header. Same container rules: union arms
   * fine, arrays/maps/JSON fenced. */
  | { kind: "dgramSocket" }
  /** A node:test TestContext handle (the C runtime linked it only when
   * the IR used the node:test surface). Heap, refcounted, no cycles (the
   * runner tree owns the children; the parent edge is a borrowed
   * back-pointer): a lean handle like dgramSocket. Test bodies receive
   * it as their parameter; t.test/t.skip/t.todo/t.diagnostic lower to
   * test.* libCalls on it. */
  | { kind: "testCtx" }
  /** A node:http server request (the parsed head + the body
   * event lists; listeners drop when the body completes, the same
   * settle-releases-listeners story). http.Server itself is a netServer. */
  | { kind: "httpReq" }
  /** A node:http server response (the header list + framing state; holds
   * the socket, never listeners — lean, no trace). */
  | { kind: "httpRes" }
  /** A node:http CLIENT request handle (http.request/http.get — the
   * outbound head + body framing state over a net client socket, with the
   * response/error/timeout/close listener lists; listeners drop at
   * settlement like every other handle). The RESPONSE it delivers is an
   * httpReq — IncomingMessage is one type in Node too. */
  | { kind: "httpClientReq" }
  /** A piped child-output stream (child.stdout / child.stderr — spawn
   * with stdio ["ignore", "pipe", "pipe"]). Heap, refcounted,
   * MUTABLE like child: the loop's reap pass services the pipe and fires
   * 'data'/'end' listeners, which drop at EOF (the settle-releases-
   * listeners story), so lean allocation, no trace header. Same container
   * rules as child: union arms fine (the checker's `Readable | null`), 
   * arrays/maps/JSON fenced. */
  | { kind: "childStream" }
  /** A process output stream as a FIRST-CLASS value (process.stdout /
   * process.stderr flowing into a `NodeJS.WritableStream` slot — the
   * prefixStream idiom). Representation is the raw FD as a double (1 or
   * 2): a SCALAR kind like f64 — no heap, no refcount, boxes ride
   * SCR_BOX_F64. Truthiness is object-true (Node's streams are objects).
   * The lowered surface is write(string); everything else fences. */
  | { kind: "procStream" }
  /** An fs.FSWatcher handle (the C runtime linked it only when the IR used
   * fs.watch). Heap, refcounted, MUTABLE like child: the event loop's
   * watch hook drains the unit's kqueue (EVFILT_VNODE) and fires its
   * listeners. Listeners are held only until close() (or the exit-time
   * cleanup) — the child ownership story, so lean allocation, no trace
   * header. Same container rules as child: union arms fine (the
   * `FSWatcher | null` polling-fallback local), arrays/maps/JSON fenced. */
  | { kind: "fsWatcher" }
  /** An fs/promises FileHandle (fs/promises open): a GC struct holding the
   * descriptor, -1 once closed (Node's own fd getter answers -1 then).
   * WasmGC lanes only; the legacy C/LLVM lanes refuse it by name. Union
   * arms fine; arrays/maps/JSON fenced like the other handles. */
  | { kind: "fileHandle" }
  /** A tls.SecureContext handle: heap, refcounted, IMMUTABLE —
   * a parsed cert/key pair (tls.createSecureContext({ cert, key })) that
   * an SNI callback answers per-servername. Holds no references — never
   * part of a cycle, no trace. Union arms fine (the `ctx?: SecureContext`
   * callback parameter is the `SecureContext | undefined` union); allowed
   * as a Map VALUE (the per-hostname context cache) like child; fenced out
   * of array elements and JSON like the other opaque handles. */
  | { kind: "secureCtx" }
  /** Heap, refcounted closure. `rest` marks a VARIADIC JS function (a
   * `...args` rest parameter, or a zero-param function body reading
   * `arguments` — test/common's mustCall wrapper): the lifted function
   * takes one extra trailing `ScrDyn *` param — a dyn ARRAY carrying the
   * call's arguments from index params.length on — which the dyn call
   * thunk builds per call. `params` stays the DECLARED (non-rest) list
   * (fn.length semantics). Rest-marked values are only ever CALLED
   * through the dyn boundary (boxed thunks); direct static calls box
   * first (lowering/calls/call-value.ts).
   *
   * `restAbi` names a SPELLED rest: the rest container is the LAST
   * declared parameter, and every call packs the surplus arguments into
   * it (no hidden slot). "jsval": the island's engine array (unit A1).
   * "array": a typed rest parameter (`...xs: T[]`, or a tuple) — the last
   * parameter is that array or tuple record, which a call through the
   * value packs exactly as a direct call does (completeArgs), and the dyn
   * call thunk packs from the surplus of a dynamic call (GH #725). The
   * predicates spellsRest / hidesRest (type-rules.ts) tell the forms
   * apart. */
  | { kind: "func"; params: IrType[]; ret: IrType; rest?: true; restAbi?: "jsval" | "array" }
  | { kind: "object"; className: string } // heap, refcounted class instance
  /** The class STATIC side as a value — `typeof C`, the type of the class
   * name itself and of `new (…) => T` constructor-typed slots. Runtime
   * representation is the per-class IMMORTAL class object (ScrClassObj:
   * preorder interval, construct thunk, .name string) emitted once per
   * classRef-referenced class — so identity `===` is one pointer compare
   * and retains/releases are no-ops on the immortal (the regex-literal
   * discipline; isRefCounted says true for container/RC uniformity).
   * Values of `classval:C` are C's class object or a STRICT DESCENDANT's —
   * the object kind's nominal, upcast-only story — and every legal flow
   * preserves the constructor ABI (upcast requires the descendant's
   * completed ctor signature to equal C's), which is what makes `newValue`
   * completion against C's one signature sound. Allowed in locals,
   * globals, params, returns, class/record fields, capture boxes, array
   * elements, Map VALUES, and union arms; fenced out of Map keys, Set
   * elements, JSON, dyn/jsval conversion, and ToString. */
  | { kind: "classval"; className: string }
  /** Structural record shape (object literal / interface / type alias over
   * data properties). `shapeId` indexes IrModule.records; the frontend
   * interns shapes structurally, so equal shapeId ⇔ equal shape and
   * typeEquals may compare ids alone. Heap, refcounted, monomorphic. */
  | { kind: "record"; shapeId: string }
  /** Tagged union (`A | B`). `unionId` indexes IrModule.unions; the frontend
   * interns unions structurally (canonical identity = the sorted arm list),
   * so equal unionId ⇔ equal arm set and typeEquals may compare ids alone.
   * Values are heap, refcounted, IMMUTABLE tagged boxes: a runtime tag (the
   * arm's index in the canonical order) plus one payload slot. */
  | { kind: "union"; unionId: string }
  /** A dynamic value — the type of `unknown` (JSON.parse results and
   * unknown-typed locals/params/returns). Runtime representation is a
   * refcounted JSON dyn tree (ScrDyn). Deliberately NARROW: a dyn value can
   * be stored in locals/globals, passed as a param/call arg, returned,
   * validated with a checked cast (`dynCheck`), CALLED (`dynCall` — the
   * dyn's function kind, boxed closures with per-call argument checks),
   * captured by closures (an untraced obj-box: cycles through dyn are
   * never collected, SEMANTICS.md), thrown (it rides the exception cell's
   * REF arm by reference), and held in RECORD FIELDS — `{ v: unknown }`,
   * `[string, unknown]` entry tuples, and the index-signature value type,
   * all three validator-admitted. A dyn CLASS field is validator-admitted
   * too, but no frontend produces one today: `unknown`-typed class fields
   * are fenced with SC1090, so that half is a validator allowance rather
   * than a shipping capability. The two exclusions have DIFFERENT
   * enforcers: a dyn UNION ARM is rejected by validate.ts, while a dyn
   * ARRAY ELEMENT simply never arises — the frontend collapses `unknown[]`
   * to a bare dyn and no validator fence exists. Every other operation
   * (property access, arithmetic, truthiness, `===`, console.log, ...) is
   * frontend-rejected with a "validate with 'as <type>' first" hint — or,
   * in JavaScript sources, met with per-site checked lowerings
   * (SEMANTICS.md 115-117). */
  | { kind: "dyn" }
  /** An island value handle — the type of `any` under --dynamic. Runtime
   * representation is a refcounted cell (ScrJsval) owning one embedded-
   * engine value. Same deliberate NARROWNESS as dyn (locals/globals/
   * params/args/returns only — never record/class fields, array elements,
   * or union arms), but the OPPOSITE operational stance: where every
   * operation on dyn is frontend-rejected, operations on jsval compile to
   * engine calls (jsOp) with JS-exact semantics, and exits back to static
   * types are validated (jsExit). Exists only when the frontend runs with
   * the dynamic option; static builds never see this kind.
   *
   * CAPTURE BOXES ARE NOT excluded (correcting this comment's earlier
   * claim): the frontend carries jsval captures deliberately
   * (lowerer.ts:6602–6656 — "jsval captures are fine: the box is an
   * obj-box carrying the island handle's own retain/release,
   * untraced like every jsval container position"). A captured `any`
   * local's capture entry keeps `type: origin.type` verbatim, i.e. a
   * real jsval-typed capture slot, not a fenced shape. */
  | { kind: "jsval" }
  /** A catch binding — the type of `catch (e)`'s local, and NOTHING else
   * (never params, returns, fields, arms, elements, globals, captures).
   * Runtime representation is a refcounted snapshot box (ScrCaught) holding
   * the taken exception: a kind tag plus the payload. Even NARROWER than
   * dyn: the only expressions a caught value may appear in are `caughtTest`
   * (kind/instanceof tests), `caughtNarrow` (checker-trusted extraction
   * under a proven test), and the `rethrow` statement — the frontend
   * rejects every other use with the narrowing hint. */
  | { kind: "caught" }
  | { kind: "promise"; inner: IrType } // heap, refcounted, settled-once
  /** A sync generator object (`function*`'s result — the C runtime's ScrGen):
   * heap, refcounted, MUTABLE — a paused fiber plus the typed value
   * channels. `yieldT` is what `yield e` sends OUT (never yields → the
   * frontend picks the channel off the declared/inferred Generator type;
   * a generator that never yields still carries the type's slot), `retT`
   * what `return v` completes with (VOID when the type carries no return
   * value — the done result's value is then the undefined arm), `nextT`
   * what `.next(v)` sends IN (the yield expression's result type). Lean
   * allocation, NO cycle header: a suspended fiber's stack is untraceable
   * by construction, so a generator captured into a cycle its own locals
   * hold is a documented leak (the abandoned-fiber audit note covers
   * generators still suspended at exit). Fenced out of union arms (no
   * narrowing test — the map/set rule), map keys/values, set elements,
   * array elements, and JSON. */
  | { kind: "generator"; yieldT: IrType; retT: IrType; nextT: IrType }
  /** The `undefined` unit type — a payload-less arm kind. Representable
   * ONLY as a union arm (`string | undefined`) or as the type of a
   * `unitLit` on its way into a `unionWrap`; it can never stand alone in
   * locals, globals, record/class fields, array elements, params, or
   * returns (the frontend maps standalone `undefined` to void in return
   * position and rejects it in value position — see mapType). A union
   * instance holding a unit arm carries the tag and NO payload; backends
   * may intern ONE immortal instance per (union, tag). */
  | { kind: "undefinedT" }
  /** The `null` unit type — same fences and representation as undefinedT.
   * Unlike undefinedT it is JSON-representable: JSON `null` matches a
   * nullT arm in dynCheck, and a null-armed union stringifies as `null`. */
  | { kind: "nullT" }
  | { kind: "void" } // return position only
  /** What a `() => void` function's call gave, kept as a value (SEMANTICS.md
   * S083; frontend/lowering/thenables/void-mode.ts). A FRONTEND-ONLY kind:
   * in a program whose void mode is on, a variable or parameter of
   * TypeScript type `void` and a used void call's value have it, so a
   * consumer the frontend has not taught about it refuses the program
   * (thenables/void-verify.ts) instead of reading it as undefined. Its
   * layout is the kept type (undefined, or a record of the value and of
   * what a promise adopts of it, thenables/void-kept.ts keptType): the
   * frontend erases every voidResult to that union before the module
   * leaves it (thenables/void-erase.ts), so no backend and no validator
   * ever sees one. */
  | { kind: "voidResult" };

/** The ref kinds whose values are JS OBJECTS for truthiness: always true
 * ([] and {} included) — toBool accepts them (the operand still evaluates;
 * the test is constant), and per-union truthiness helpers answer their
 * arms with `true`. */
export const REF_TRUTHY_KINDS: ReadonlySet<string> = new Set([
  // symbol is not a JS object, but every symbol is truthy — the same
  // constant-true answer.
  "symbol",
  "array", "map", "set", "regex", "url", "searchParams", "stats", "spawnRes", "child",
  "netServer", "netSocket", "http2Session", "http2Stream", "dgramSocket", "testCtx", "httpReq", "httpRes", "httpClientReq",
  "secureCtx", "fsWatcher", "fileHandle", "childStream", "procStream", "bytes", "func", "object", "record", "promise",
  // An ArrayBuffer is a JS object, empty or not (a union's ArrayBuffer arm
  // already answers true).
  "arraybuffer",
  // A generator object is a JS object: always truthy.
  "generator",
  // A class object is a JS object (constructors are functions): always truthy.
  "classval",
]);

export const F64: IrType = { kind: "f64" };

export const BYTES_U8: IrType = { kind: "bytes", elem: "u8" };

export const ARRAYBUFFER_T: IrType = { kind: "arraybuffer" };

export const STRING: IrType = { kind: "string" };

export const BOOL: IrType = { kind: "bool" };

export const REGEX: IrType = { kind: "regex" };

export const URL_T: IrType = { kind: "url" };

export const SEARCH_PARAMS_T: IrType = { kind: "searchParams" };

export const SYMBOL_T: IrType = { kind: "symbol" };

export const BIGINT_T: IrType = { kind: "bigint" };

export const STATS_T: IrType = { kind: "stats" };

export const SPAWNRES_T: IrType = { kind: "spawnRes" };

export const CHILD_T: IrType = { kind: "child" };

export const NETSERVER_T: IrType = { kind: "netServer" };

export const NETSOCKET_T: IrType = { kind: "netSocket" };

export const HTTP2SESSION_T: IrType = { kind: "http2Session" };

export const HTTP2STREAM_T: IrType = { kind: "http2Stream" };

export const DGRAMSOCK_T: IrType = { kind: "dgramSocket" };

export const TESTCTX_T: IrType = { kind: "testCtx" };

export const HTTPREQ_T: IrType = { kind: "httpReq" };

export const HTTPRES_T: IrType = { kind: "httpRes" };

export const HTTPCLIENTREQ_T: IrType = { kind: "httpClientReq" };

export const SECURECTX_T: IrType = { kind: "secureCtx" };

export const FSWATCHER_T: IrType = { kind: "fsWatcher" };

export const FILEHANDLE_T: IrType = { kind: "fileHandle" };

export const CHILDSTREAM_T: IrType = { kind: "childStream" };

export const PROCSTREAM_T: IrType = { kind: "procStream" };

export const VOID: IrType = { kind: "void" };
/** The frontend-only voidResult kind (see IrType). */
export const VOID_RESULT: IrType = { kind: "voidResult" };

export const DYN: IrType = { kind: "dyn" };

export const JSVAL: IrType = { kind: "jsval" };

export const CAUGHT: IrType = { kind: "caught" };

export const UNDEFINED_T: IrType = { kind: "undefinedT" };

export const NULL_T: IrType = { kind: "nullT" };

/** True for the payload-less unit kinds (`undefined`/`null`). Unit values
 * exist only inside unions: a unit-armed union instance is tag-only, so
 * wrapping allocates no payload, narrowing to a unit arm produces no value
 * (the frontend never emits it), and releasing has nothing to release. */
/** GH #156: `dynFrom.fnProto`'s kind bits, beside its 1 / 2 prototype
 * answer (the low two bits): an async function, a generator. */
export const FN_PROTO_ASYNC = 4;

export const FN_PROTO_GENERATOR = 8;

/** FN_PROTO bit: the box's FN_SRC is TypeScript text (a cloning module's
 * DataCloneError quote), not what Node's `String(f)` echoes, so a string
 * conversion stops by name (SEMANTICS.md S019). */
export const FN_PROTO_SRC_TS = 16;

/** FN_PROTO bit: the box is a call-time fence stub (a JavaScript function
 * value with no compiled form) whose definition the lowering could not
 * see: its `name`, `length` and inspect form stop by name, as a call does,
 * never a stand-in 0, "" or anonymous (docs/design/function-type.md). */
export const FN_PROTO_STUB = 32;

export function isUnitType(t: IrType): boolean {
  return t.kind === "undefinedT" || t.kind === "nullT";
}

export function arrayOf(elem: IrType): IrType {
  return { kind: "array", elem };
}

export function bytesOf(elem: IrBytesElem): IrType {
  return { kind: "bytes", elem };
}

export function mapOf(key: IrType, value: IrType): IrType {
  return { kind: "map", key, value };
}

export function setOf(elem: IrType): IrType {
  return { kind: "set", elem };
}

export function funcOf(params: IrType[], ret: IrType): IrType {
  return { kind: "func", params, ret };
}

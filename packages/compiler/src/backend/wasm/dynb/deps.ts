/* What dyn.ts's DynBuilder needs from the module it builds into: DynDeps
 * (the emitter's types, helpers and the optional surfaces a module
 * builds) and the BigInt, HANDLE and builtin-table surfaces it carries. */
import type { BytesBuilder } from "../typedarrays.js";
import type { VecInfo } from "../arrays.js";
import { Code } from "../code.js";
import type { BytesStructType } from "../codeb/bytes-struct.js";
import type { TypedCtorDeps } from "../dyn-typed-ctor.js";
import type { BoxU8Options } from "../bytes-mark.js";
import type { BytesDyn } from "./bytes-dyn.js";
import type { ArraySort } from "../sort.js";
import type { ValType } from "../module.js";

/** The BigInt helpers the BIGINT kind's arms call (bigint.ts). */
export interface DynBigDeps {
  bigType: () => number;
  truthy: () => number;
  eq: () => number;
  toStr10: () => number;
  /** (big, f64 radix) -> string, RangeError pending outside 2..36. */
  toStrRadix: () => number;
  hash: () => number;
}

/** INC-29 U1: the runtime HANDLE kind's own surface — present only in a
 * module that can box a node:net Socket or Server (net modules); every
 * other module keeps the trapping arms, byte for byte. DYN_NUM carries the
 * handle's tag (1 Socket, 2 Server) and DYN_REF the handle itself. */
export interface DynHandleDeps {
  /** `(d, key) -> dyn` — a property read (null with an error pending). */
  keyGet: () => number;
  /** The dispatch function for `d.method(...args)` — `(d, args, what) ->
   * dyn` — or null when the handle surface has no implementation of it. */
  invoke: (method: string) => number | null;
  /** INC-29 U2 (http modules only): `(d, key, value)` — a property write
   * (the error pending when it throws). Absent: the write is fenced. */
  keySet?: () => number;
  /** INC-29 U2 (http modules only): the handle's class names beyond
   * Socket (1) and Server (2), by tag. */
  classNames?: readonly (readonly [number, string])[];
  /** #227: what the fences call a handle ("fetch value" in a fetch
   * module); absent, "net handle". */
  noun?: string;
  /** #227: the handles carry Symbol.toStringTag (Response, Headers, ...):
   * String() answers "[object <class name>]" by tag (classNames), where a
   * net handle inherits Object.prototype.toString's "[object Object]". */
  toStringTags?: boolean;
}

/** GH #183/#185: maps.ts's helpers over the two tables an untyped
 * container stores (keys and values dynamic). `map*` take the map<dyn,
 * dyn> struct, `set*` the set<dyn> struct. get answers (found i32, value);
 * size / iterCount answer f64; iterLive answers i32; set takes (m, k, v) and
 * a set's add is its set with value 0. */
export interface BuiltinTableDeps {
  mapT(): number;
  setT(): number;
  mapFn(op: "new" | "size" | "get" | "set" | "has" | "delete" | "clear" | "iterCount" | "iterLive" | "iterKey" | "iterValue" | "iterEnter" | "iterExit"): number;
  setFn(op: "new" | "set" | "has" | "delete" | "size"): number;
}

/** What the methods of a dynamic byte array call (dyn-bytes-invoke.ts). */
export interface BytesMethodDeps {
  /** The typed bodies. */
  readonly bytes: BytesBuilder;
  /** %w.dyn.toNumber: ToNumber, user conversions included; a throw is left
   * pending. */
  toNumber: () => number;
  /** %w.insp.dynS: `(d, f64 depth) → str`, util.format's %s of a value it
   * inspects. */
  inspectS: () => number;
}

export interface DynDeps {
  /** The argument list on the stack, made from the one in the local `from`
   * for the same call, says what that one says of what JavaScript passes
   * (promise/void-resolve.ts); `to` is a local for it. Only where the module
   * has a function that asks. */
  handsOnArgs?: (c: Code, from: number, to: number) => void;
  /** Object keys (docs/design/object-keys.md): `$dynObj` carries the
   * identity-hash slot (OBJ_IDH). */
  idSlot?: boolean;
  /** Number slots can hold undefined (SEMANTICS.md S119): boxNum tests
   * for it. */
  undefSlots?: boolean;
  /** The owner boxes built-in constructors as dynamic values
   * (ctorPlaceholderHelper) and builds the bodies that depend on which
   * boxes the module ended up with last, by finishCtorFns
   * (dynb/builtin-ctor-keys.ts). Without it the module has no such box,
   * so those bodies are built at once, for none. */
  builtinCtorBoxes?: boolean;
  /** A module that uses BigInt: the BIGINT kind's arms (bigint.ts's
   * helpers), so every other module is byte-identical. */
  big?: DynBigDeps;
  /** INC-29 U1: see DynHandleDeps. */
  handle?: DynHandleDeps;
  /** The methods of a dyn BYTES value (dyn-bytes-invoke.ts), in a module
   * where one can exist (dynb/bytes-dyn.ts); every other keeps its bytes. */
  readonly bytesMethods?: BytesMethodDeps | undefined;
  /** Do byte arrays carry their class in this module (codeb/bytes-marks.ts)?
   * Absent: no. */
  bytesMarksLive?: () => boolean;
  /** BytesMarks.boxU8 (bytes-mark.ts). */
  boxU8: (c: Code, pushBytes: (c: Code) => void, how?: BoxU8Options) => void;
  /** The tier's string valtype — `(ref null (array (mut i16)))`. */
  strRef: () => ValType;
  /** The string ARRAY type index (payload casts and `array.len`). */
  strType: () => number;
  /** %w.strEq — raw-unit UTF-16 content equality, which IS JS `===` on
   * strings (S002's storage makes them the same question). */
  strEq: () => number;
  /** %w.concat — the runtime message builder. */
  concat: () => number;
  /** %w.f64ToStr — the path renderer's index digits. */
  f64ToStr: () => number;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** Fill the exception cell with a fresh TypeError whose message is
   * built AT RUNTIME by `pushMessage`. The CALLER unwinds (check_fail is
   * an ordinary void helper; dynCheck is may-throw-seeded, so the pending
   * checks around it come free). */
  throwTypeError: (c: Code, pushMessage: (c: Code) => void) => void;
  /** The ARR payload's vector (arrays.ts). Injected rather than built
   * here because vector types are the EMITTER's to intern — `vecKeyFor`
   * already answers the distinct key "dyn" for a dyn element, so the dyn
   * array and a (hypothetical) static `dyn[]` are one type by
   * construction rather than by coincidence. */
  arrVec: () => VecInfo;
  /** %w.vec.push1:dyn — the unchecked append the builders use. */
  arrPush: () => number;
  /** %w.vec.newLen:dyn — a fresh vector of n ABSENT slots; every caller
   * here passes 0 and fills by push, which is `scr_dyn_new_arr`. */
  arrNewLen: () => number;
  /** V8's sorts (sort.ts). */
  arraySort: () => ArraySort;
  /** %w.str.cpAt — the string iterator's step (a paired high surrogate
   * brings its low half along). The ITERATION surfaces walk code POINTS,
   * unlike the keyed read's code units. */
  strCpAt: () => number;
  /** The builtin error struct (`class:err`): `{ vt, name, message, %code,
   * encoding }` (GH #146: errBox).
   * The `%error` encoding reads name/message/%code out of it, and a user
   * `extends Error` class SUBTYPES it, so one parameter type takes every
   * error this tier can build. */
  errT: () => number;
  /** Field indices into `errT` — the emitter owns the layout, so it names
   * the slots rather than letting this file assume them. */
  errName: () => number;
  errMessage: () => number;
  errCode: () => number;
  /** GH #146: errT's mutable eqref slot holding the error's `%error`
   * encoding once it has crossed (null until then) — fromError's O(1)
   * identity. */
  errBox: () => number;
  /** Fill the exception cell with a fresh error of `className` (its `name`
   * is the JS-visible spelling), message built at runtime. The plain-Error
   * twin of `throwTypeError`: the invoke surface's "not supported yet"
   * fences are `Error`, not `TypeError`, exactly as C throws them. */
  throwError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void) => void;
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  /** SEMANTICS.md S138. Pushes i32: is the error `pushErr` leaves an
   * instance of one of the program's own Error subclasses with OWN data the
   * encoding drops (fields, parameter properties, `this.x = …`)? Such an
   * instance stops when it crosses into a dynamic value. Absent: no class. */
  errStopTest?: (c: Code, pushErr: (c: Code) => void) => void;
  /** S138: `(err, key) -> i32`, does the error's user class chain declare a
   * prototype method or accessor named `key`? A dynamic read, call or `in`
   * of such a name stops. Absent: no class declares one. */
  errProtoDeclares?: () => number;
  /** GH #238: `(err) -> i32`, the error's exact builtin kind (0 Error,
   * 1 TypeError, 2 RangeError, 3 SyntaxError), or -1 for any other class
   * (a user subclass, DOMException). Absent: no error class. */
  errExactKind?: () => number;
  /** `(err) -> str`, the name of the class an error was built from, null
   * where this tier cannot say (a static `name`, a DOMException). Absent: no
   * error class. */
  errClassName?: () => number;
  /** S138: pushes i32, is the error an instance of a user Error subclass
   * that sets an own `name`? JSON, key listings and Object.assign of its
   * encoding stop (Node lists the own name; the encoding hides it). */
  errNameTest?: (c: Code, pushErr: (c: Code) => void) => void;
  /** GH #193: pushes i32, is the error `pushErr` leaves a DOMException
   * (its `code` entry is the derived legacy number, a prototype getter in
   * Node, never listed)? Absent: the module mints none. */
  errIsDomex?: (c: Code, pushErr: (c: Code) => void) => void;
  /** GH #191: calls one of the frontend's error-mirror helpers over a user
   * Error subclass's instance (class-views.ts buildErrorViews): `kind
   * (err, key) -> f64`, `get(err, key) -> dyn`, `set(err, key, v) -> f64`,
   * `keys(err) -> dyn`. `pushArgs` leaves the arguments. Absent: the
   * program has no such class. */
  errView?: (c: Code, op: "kind" | "get" | "set" | "keys", pushArgs: (c: Code) => void) => void;
  /** Symbols as dynamic values and property keys (symbols.ts): the `$sym`
   * struct type, its toString (`Symbol(desc)`), its description field,
   * keyStr / fromKey (the reserved property key and back). Absent: the
   * module holds no symbol. */
  sym?: { symType: () => number; toStr: () => number; descField: () => number; keyStr: () => number; fromKey: () => number; isGenuineKey: () => number };
  /** Unit U (SEMANTICS.md S119 (b)): the module's "a hole was made" i32
   * global, when the module was lowered with undefSlots — an array that
   * crossed in from typed storage holds the element's `undefined` where
   * Node may keep a hole, so a presence read of such an element stops by
   * name once the program has made one (dyn-array.ts typedGapGuard). Only
   * typed writers raise it. */
  holesMade?: () => number;
  /** In a function (value, name, …): cuts the name in local 1 where the
   * value in local 0 is a view of process.env's record, or a snapshot
   * boxViewSnap made of one (GH #1002). */
  envViewName: (c: Code) => void;
  /** Boxes `pushSnap`, the entry table of the record view in local 0. */
  boxViewSnap: (c: Code, pushSnap: (c: Code) => void) => void;
  /** The exception cell's kind global — 0 when nothing is pending. The
   * invoke helpers test it after a sub-helper that may have thrown, which
   * is C's `if (scr_exc_pending()) return NULL`. */
  excKind: () => number;
  /** %w.strCmpU16 — the ECMAScript code-UNIT ordering. The default
   * `sort` comparator's, and the reason S005's flag exists. */
  strCmpU16: () => number;
  /** %w.str.slice — (s, f64 start, f64 end) → str, relative boundaries. */
  strSlice: () => number;
  /** %w.str.indexOf — (s, needle, f64 from) → f64. */
  strIndexOf: () => number;
  /** %w.str.matchAt — (s, needle, i32 at) → i32. `lastIndexOf`'s backward
   * scan is a loop over it (the tier has no lastIndexOf of its own). */
  strMatchAt: () => number;
  /** %w.json.quoteStr — (s) → str, `JSON.stringify(s)` for a plain
   * string: jsonb/buffer.ts's own escaper (`jbPutStr`), injected rather than
   * reimplemented here. `specificType`'s embedded-quote string fallback
   * (board #26) is the only caller. */
  jsonQuoteStr: () => number;
  /** %w.toPrecision(x, p) — jsonb/precision.ts's own formatter (INC-25 P4, CP1 §7,
   * D4-ii): dyn-path-only, `p` already known non-undefined by the
   * caller here (both the invoke ladder's own NUM_METHODS arm and the
   * placeholder-call site check that first, per R11's own note). */
  toPrecision: () => number;
  /** %w.toFixed(x, f) — jsonb/fixed.ts's own formatter, THE SAME ONE the
   * static `num.toFixed` key calls (INC-25 P4, CP1 ack R12, the MERGE):
   * this file's OWN `toFixed()` port (below, the `intDigits+f<=14`
   * fenced one) is RETIRED by this — every caller here now goes through
   * the shared, unfenced helper, so the fence fires nowhere. */
  toFixed: () => number;
  /** %w.toRadix(x, radix) — DoubleToRadixStringView (D4-iii, INC-25 P4);
   * see assembler/scalar/number-to-string.ts's toRadixHelper for the transcription's own notes.
   * PRECONDITION enforced by the caller: x finite nonzero, radix in
   * [2,36]. */
  toRadix: () => number;
  /** The tier's ONE bytes<u8> valtype (typedarrays.ts) — the SAME struct
   * every elem kind shares, needed here as the DK.BYTES payload's element
   * type. Non-u8 elems never reach this file (the emitter's dynFrom/
   * dynMatch/dynCheck refuse them by name before calling in). */
  bytesRefU8: () => ValType;
  /** The bytes<u8> STRUCT type index (refCast on extraction). */
  bytesTypeU8: () => BytesStructType;
  /** %w.bytes.equals — (bytes<u8>, bytes<u8>) → i32, length + content.
   * Increment 23 P2a's `deepEqDyn`'s own BYTES arm (typed/array-methods.ts's
   * existing helper, injected rather than re-derived — the exact same
   * question `assert.bytesDeepEq`'s content check already answers). */
  bytesEquals: () => number;
  /** %w.bytes.length:u8 — (bytes<u8>) → f64 element count (== byte count
   * for u8). Reused here rather than re-deriving a BLEN field read, since
   * typedarrays.ts already owns that struct's layout privately. */
  bytesLen: () => number;
  /** %w.bytes.get:u8 — (bytes<u8>, f64 index) → f64 byte value. OOB
   * TRAPS (S003) — every caller here bounds-checks first (canonIdx +
   * bytesLen), matching the ARR/STR arms' own discipline. */
  bytesGet: () => number;
  /** %w.bytes.set:u8 — (bytes<u8>, f64 index, f64 value) → (); OOB TRAPS
   * — every caller here bounds-checks first, same discipline as
   * `bytesGet`. Coerces the value JS-exactly (stage A: modular ToUint8),
   * matching a typed-array element assignment's own coercion. */
  bytesSet: () => number;
  /** %w.bytes.toStr:utf8 — (bytes<u8>) → str; Buffer's default
   * `toString()`/`String(buf)` decode (stage B, already Node-exact WHATWG
   * replacement behavior). Only the ISBUFFER arm of `toStr` calls this —
   * a plain Uint8Array's default stringification joins ELEMENT VALUES
   * with commas instead (measured: `String(new Uint8Array([1,2,3]))` is
   * `"1,2,3"`, not a UTF-8 decode). */
  bytesToStrUtf8: () => number;
  /** %w.jsToNumber — the full ECMA-262 ToNumber over a dyn value (NUM
   * passes through, STR runs StringToNumber, everything else its own
   * documented rule). Injected rather than re-derived here (increment
   * 21 review round 1, SB3/SB4): this tier had "no general dyn
   * ToNumber" (this file's own earlier note, `idxArg`'s precedent) only
   * because nothing NEEDED one yet — a `toFixed`/`toString` ARGUMENT
   * (`(5).toFixed("2")`) is exactly ToNumber's contract, the same
   * conversion the emitter's coercion ops already build. */
  jsToNumber: () => number;
  /** %w.assert.sameValueF64 — Object.is over f64 (increment 23 P1's own
   * helper). `sameValueDyn`'s NUM arm routes here rather than through
   * `strictEq`'s `f64.eq` (0.3: NaN!==NaN and +0===-0 are both wrong for
   * SameValue). */
  sameValueF64: () => number;
  /** %w.assert.deqEnter / deqLeave — increment 23 P1's own cycle memo
   * (Node's REAL two-rule handleCycles, SEMANTICS.md S056), reused
   * UNCHANGED for `deepEqDyn`'s ARR/OBJ arms (design-p2.txt B.4: "the
   * dyn walk wants the IDENTICAL coinductive step" — no second memo).
   * `$dyn` struct refs are `eq` subtypes (this file's own EQ_HEAP
   * header note), so they cross this boundary with no cast needed. */
  deqEnter: () => number;
  deqLeave: () => number;
  /** INC-27 U5: the DOMException members of the `%error` encoding —
   * present ONLY in a module that can mint a DOMException (the emitter's
   * static prescan), so fromError's body is unchanged everywhere else.
   * Called inside fromError after the `code` slot's member, with the
   * error in local `errLocal` and the object being built in local
   * `objLocal`; it adds `code` as the derived legacy NUMBER (board #187)
   * and `cause` when one is present, exactly C's scr_dyn_from_error arm. */
  fromErrorExtra?: (c: Code, errLocal: number, objLocal: number) => void;
  /** INC-27 U5: the named run-time refusal a NULL-PROTOTYPE object
   * (`Object.create(null)`) meets at ToString — present ONLY in a module
   * that can build one (the emitter's static prescan), so toStr's body is
   * unchanged everywhere else. It fills the exception cell and reports it
   * as uncaught (the conversion sites are not may-throw, so the refusal
   * cannot be catchable); it never returns. */
  nullProtoToStr?: (c: Code) => void;
  /** Board #218: present ONLY in a module that builds an opaque container
   * stand-in (an untyped `new Map()` / `new WeakMap()` / `new WeakSet()`,
   * proto codes 2-4) — the emitter's static prescan — so every OBJ_PROTO
   * reader is byte-identical everywhere else. */
  builtinObjs?: true;
  /** GH #183/#185: the typed tables an untyped Map / WeakMap / WeakSet
   * stores its entries in (`$dynObjBuiltin`'s table): the map<dyn, dyn>
   * and set<dyn> structs and their helpers (maps.ts), by operation.
   * Present wherever builtinObjs is. */
  builtinTables?: BuiltinTableDeps;
  /** Unit H (SEMANTICS.md S115): present ONLY in a module that shares a
   * typed composite with dynamic code as a live VIEW (jsView — the
   * emitter's static prescan), so every reader is byte-identical
   * everywhere else. */
  views?: true;
  /** SEMANTICS.md S156: present ONLY where some view carries an
   * integrity accessor (jsView `integ`, frontend integrity-views.ts), so
   * om.isIntegrity and om.delete grow their view arms nowhere else
   * (om.integrity's stays on `views`: its no-accessor branch is the named
   * stop for a dynamic freeze of an out-of-tier view). */
  viewInteg?: true;
  /** SEMANTICS.md S161: present ONLY where some record view carries
   * inherited enumerable keys (jsView `inherited`, frontend
   * proto-literal/views.ts), so the view struct grows its VIEW_F5 slot and
   * `in` and for-in their view arms nowhere else. */
  viewInh?: true;
  /** GH #655: present ONLY where a reachable class answers the iterator
   * probe (ITER_PROBE), so the walks of a dynamic value drive an
   * instance's own iterator (iter-cursor.ts) nowhere else. */
  iterCursors?: true;
  /** Unit A2: present ONLY in a module that defines an island GETTER
   * (jsOp defineGetter — the emitter's static prescan), so every OBJ
   * reader is byte-identical everywhere else. `refuse` is the named
   * run-time refusal an accessor meets at a reader that cannot call it
   * (it fills the exception cell, reports it as uncaught, and never
   * returns — the nullProtoToStr shape). */
  accessors?: { refuse: (c: Code) => void };
  /** Array-extending interfaces (frontend array-extras/): present only
   * where some core carries an extras table. `of` is `(eqref) → (ref null
   * $dyn)`, the table of the static value a view's token names (null:
   * none); `ensure` the same, but a value of a core that carries one and
   * has none yet gets an empty one first (at the core's integrity level);
   * dynb/view-extras.ts reads them; `count` is `(eqref) → i32`, how many
   * named members the value has. */
  extras?: { of: () => number; ensure: () => number; count: () => number };
  /** Unit A2: present ONLY in a module that builds an island object with
   * a prototype LINK (`Object.create(proto)` pattern-served on the
   * island), so OBJ readers walk a chain only there. `refuse` is the
   * named uncaught refusal a linked object meets at a reader that would
   * need its prototype (deep equality). */
  protoLink?: { refuse: (c: Code) => void };
  /** Units U3 + U4 (objmodel.ts): the ES5 object model. Implies protoLink
   * and accessors. */
  objModel?: true;
  /** GH #382: present ONLY in a module that can freeze, seal or
   * preventExtensions a dynamic value (`om.integrity` reachable): the
   * `$bytes` field index of a typed array's integrity level (typedarrays.ts
   * withIntegrityLevel; read and raised by dyn-typed-integrity.ts). */
  bytesLevel?: number;
  /** Unit A2: present ONLY in a module that builds an island tag call's
   * strings array (jsOp tplStrings), whose `raw` member keyGet, hasOwn
   * and `in` answer. */
  tpl?: true;
  /** Can a typed array, Uint8Array or Buffer be a dynamic value here? */
  bytesDyn: BytesDyn;
  /** GH #904: present ONLY in a module that can replace the prototype of a
   * dynamic byte array (`om.setPrototypeOf` reachable): the `$bytes` field
   * index of the replaced prototype (typedarrays.ts withProto; written by
   * bytes-proto.ts, read by it and bytes-has.ts). */
  bytesProto?: number;
  /** With `views`: `(d) -> str`, V8's text for a class instance's view, null
   * where the view's label tells it; no function (null) where it does for
   * every class of the module (assembler/dyn/view-text.ts). */
  classViewText?: () => number | null;
  /** With `bytesProto`: the Object constructor held as a value, which a
   * replaced prototype's chain answers for `constructor`. */
  objectCtor?: () => number;
  /** With `bytesProto`: `(d) -> dyn`, the constructor inherited from an
   * error or a view (assembler/objmodel/constructor-read.ts). */
  instanceCtor?: () => number;
  /** Unit F1: present ONLY in a module that builds an island RegExp value
   * (the island's `new RegExp(source, flags)` over compile-time strings):
   * `reType` is the static tier's compiled-regex struct (source, flags,
   * bytecode, captureCount, groupNames — regex-value.ts), `test` the
   * emitter's `(eqref re, str s) -> i32` matcher (one exec at index 0). */
  regex?: { reType: () => number; test: () => number };
  /** Unit I: present ONLY in a module where a WHATWG URL crosses into a
   * dynamic value (jsMarshal / dynFrom of a URL, or of a union with a URL
   * arm): `urlType` is urlw/plumbing.ts's URL struct, `getters` the
   * `(url) -> str` component readers it exposes, by property name. */
  url?: { urlType: () => number; getters: ReadonlyArray<readonly [string, () => number]>; refuse: (c: Code) => void };
  /** Unit I: present ONLY in a module where a non-u8 typed array (a
   * Uint32Array, Int32Array, Float32Array or Float64Array) crosses into a dynamic value:
   * `get(elem)` is typed/element.ts's `(bytes, f64 index) -> f64` element
   * read and `refuse` the named uncaught refusal of a reader that cannot
   * be catchable. */
  typed?: {
    get: (elem: "u32" | "i32" | "f32" | "f64") => number;
    /** typed/element.ts's `(bytes, f64 index, f64 value) -> ()` element write
     * (item 10: a dynamic-side index write). */
    set: (elem: "u32" | "i32" | "f32" | "f64") => number;
    refuse: (c: Code, what: string) => void;
  };
  /** Unit I: present ONLY in a module that reads `constructor` off a value
   * that may be a typed array or a Buffer held in a dynamic value, or
   * (item 10) reads a typed-array constructor as a value or builds a typed
   * array from a dynamic value: the typed/element.ts element operations the
   * constructor box's `new` builds with (dyn-typed-ctor.ts). */
  bytesCtor?: TypedCtorDeps;
  /** INC-27 U5: Object.assign's member PUT onto a DOMException — present
   * ONLY in a module that can mint a DOMException (the emitter's static
   * prescan), so assign's body is unchanged everywhere else. `isDomex`
   * pushes i32: is the dyn box in local `dynLocal` the view of a
   * DOMException (it may use `errLocal`, an errT-typed local, as
   * scratch); `refuseKey` refuses by name — the same uncaught report as a
   * direct member write — when the string in local `keyLocal` is one of
   * the getter-only members (name, message, code), and does nothing
   * otherwise. */
  domexPut?: {
    isDomex: (c: Code, dynLocal: number, errLocal: number) => void;
    refuseKey: (c: Code, keyLocal: number) => void;
  };
}

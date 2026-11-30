/* The checked-dynamic value (`unknown`) over WasmGC: ONE struct with an
 * explicit KIND TAG, plus the interned helpers that dispatch on it. The
 * increment's design doc, distilled — read this before changing layout.
 *
 * THE STRUCT. `mapType(dyn)` is `(ref null $dyn)`, and `$dyn` is
 * `{ kind: i32, num: f64, ref: (ref null eq) }` with every field
 * IMMUTABLE: a dyn value is construction-complete, so the box can be
 * interned, shared, and compared without a single write after
 * `struct.new`. That is the exception cell's shape (a tag plus one
 * numeric and one reference slot), which the increment-10 work already
 * proved carries every payload this tier has. The C runtime's ScrDyn is
 * the same idea with a refcount head the GC makes unnecessary.
 *
 * The reference slot is `eq`, not `any`, and that is the one deliberate
 * departure from the cell's spelling: `scr_dyn_strict_eq` compares
 * PROMISE payloads (and, later, every composite payload) by pointer, and
 * `ref.eq` only accepts eq-comparable operands. Every payload this
 * representation can ever hold — the string array, a promise struct, a
 * future entry-table struct — is a GC object and therefore eq; the only
 * things `any` admits that `eq` does not are host externrefs, which no
 * payload is. So `eq` costs nothing and buys identity comparison without
 * a cast at every site that needs it.
 *
 * THE KIND IDS ARE A CROSS-LANE CONTRACT. They are ScrDynKind's numeric
 * values (scr_runtime.h), the same table `backend/llvm/dyn.ts` hardcodes
 * as `DK` and the C runtime switches on. NEVER renumber them: a value
 * built by one lane's rules and read by another's must agree, and the
 * numbers are the agreement.
 *
 * PAYLOAD CONVENTIONS. NUM keeps its double in `num`. BOOL keeps 0 or 1
 * there too (so strict equality and truthiness read one slot for both
 * scalar kinds, exactly as the C union does). STR puts the tier's string
 * — the raw `(array (mut i16))` of UTF-16 code units, S002 — directly in
 * `ref`. NULL and UNDEF carry no payload at all.
 *
 * COMPOSITE PAYLOADS RIDE `ref` AS TYPED STRUCTS, and FLAGS RIDE
 * PAYLOADS — never extra kind ids. C's ScrDyn carries `null_proto` and
 * `buffer` as bits beside the kind; here OBJ's payload struct carries the
 * null-prototype flag and BYTES' will carry the Buffer flag, because a
 * new kind id would break the cross-lane numbering above and would make
 * every kind compare in the tier wrong by one arm.
 *
 * ARR's payload is the tier's ORDINARY VECTOR (arrays.ts) over a
 * `(ref null $dyn)` element — not a private array type. Any two vectors
 * over the same element are one wasm type because the module builder
 * interns struct/array types BY SHAPE (module.ts), so nothing here can
 * drift from what a static vector of dyn boxes would be — and the
 * growth, push and slice helpers come free. (A static `dyn[]` never
 * actually exists: the frontend collapses `unknown[]` to a bare dyn.)
 *
 * OBJ's payload is a flat entry table walked by LINEAR SCAN, which is
 * what the C runtime does: `scr_dyn_obj_get` is a memcmp walk, and the
 * dyn path has no hashmap and no shape cache. Porting one would be a
 * different data structure answering a different question about
 * iteration order, and iteration order here is OBSERVABLE (Object.keys,
 * for-in, JSON). `scr_dyn_obj_put`'s rule comes with it: a repeated key
 * replaces the VALUE in place and the surviving entry keeps its ORIGINAL
 * key — later duplicates win, insertion order is the first insertion's.
 *
 * THE TYPE-DIRECTED WALKERS LIVE AT THE EMITTER, not here. Converting a
 * record into an OBJ or validating an ARR back into a typed vector needs
 * record structs, vector types and union tags — emitter knowledge. This
 * file owns the representation and the primitives over it; emitter.ts's
 * `dynFromHelper` / `dynCheckHelper` / `dynMatchHelper` own the type
 * direction, interned per typeKey exactly as the C emitter interns
 * sc_td_N / sc_dc_N / sc_dm_N.
 *
 * INTERNED CONSTANTS. `undefined` is THE immortal undefined — one
 * module-level constant global, the direct analog of the C runtime's
 * `scr_dyn_undefined()` singleton (rc == SIZE_MAX, allocated never).
 * `null`, `true` and `false` intern beside it for the same reason it is
 * free to do so: `scr_dyn_strict_eq` answers for scalar kinds BY VALUE,
 * so sharing one box among every `true` is unobservable. `struct.new` is
 * a constant expression in WasmGC (the interned union unit-arm trick,
 * proven in increment 7), so all four are const-initialized globals with
 * no runtime construction anywhere.
 *
 * DYNCHECK'S FAILURE PATH. `scr_dyn_check_fail` renders
 * "expected <want> at <path>, got <kind>" and throws a catchable
 * TypeError. `want` is a compile-time string (the C emitter's `dynDesc`,
 * ported at the emitter); the PATH is a runtime linked list, because a
 * nested walker has to name where in the tree it failed. C stack-
 * allocates those nodes and LLVM used entry allocas; the GC heap is our
 * answer — `$dynPath` is a self-referential struct and the nodes are
 * ordinary garbage. A null path renders as the root `$`, which is what
 * every scalar call site passes.
 *
 * WHAT IS NOT HERE. HANDLE values are unconstructible on this tier (they
 * enter only through libCalls the wasm backend refuses), so the arms
 * that would read their payload are `unreachable` rather than guesses.
 * BYTES arrives with the typed-array work; until then its arms say so.
 *
 * JSVAL — the payload TAG (DK.JSVAL), not the IR type — stays
 * unconstructible here too, but by DESIGN rather than by gap (increment
 * 21's static island). There is no embedded engine on wasm and never
 * will be, so no dyn box is ever built with kind DK.JSVAL, and the arms
 * above that would read one stay `unreachable` PERMANENTLY — this is
 * not a future producer's TODO the way HANDLE/BYTES are. A `jsval`-
 * TYPED IR value, though, is a REAL, ordinary dyn payload from birth:
 * `mapType(jsval)` answers this SAME `(ref null $dyn)` mapType(dyn)
 * does, `dynFromJsval` is identity, and every any-world value a program
 * builds already carries the NUM/BOOL/STR/NULL/UNDEF/OBJ/ARR/FUNC tag
 * any other dyn value would — never a wrapper kind. Dyn operations on a
 * jsval-origin value therefore hit the ordinary arms above, not a
 * DK.JSVAL one, which is exactly what Node does too (Node has no
 * provenance distinction between "came from the engine" and "was always
 * data" at all — jsval ≡ dyn is Node-exactness by construction, not an
 * approximation of the native lane's engine-handle representation).
 *
 * THE ERROR ENCODING is an OBJ carrying the reserved "%error" key beside
 * name/message (and code where stamped), and `fromError` below is its
 * ONLY builder — both producers (`caughtToDyn` and the error-rooted
 * `dynFrom`) go through it, which is what makes one error crossing twice
 * one JS value. Its members are ordinary own entries, so they ENUMERATE
 * where Node's are hidden: SEMANTICS.md S021. `toStr`'s OBJ arm renders
 * it as Error.prototype.toString rather than "[object Object]", and that
 * arm was filled BEFORE the first producer landed — the sequencing rule
 * below, which is what keeps a wrong answer from ever being reachable.
 *
 * FUNC boxes DO exist now, and the sequencing rule they arrived under is
 * worth keeping — it is the one every stage since has followed, the
 * error encoding included: every arm a new payload makes reachable is
 * filled BEFORE the first producer lands, because an unfilled arm is
 * only loud while nothing can reach it. The FUNC surface is `strictEq` (closure
 * identity), `keyGet` and `hasOwn` (`name`/`length` — present exactly
 * where Node has them, ANSWERING S020's approximations), `toStr` (the
 * native-code form, S019), `typeof`, `truthy` and `objWalk` (which
 * answers the empty key list, Node's own answer for a function) — plus
 * `callFn` and the emitter's per-signature thunks, which are the payload
 * itself doing its job. `keySet` deliberately KEEPS the throw its
 * primitive receivers get: a FUNC payload has no property table to write
 * into (the own-property table C hangs off the closure has no producer
 * here — see `$dynFn` below), so S016 registers the write. */
import type { VecInfo } from "./arrays.js";
import { Code } from "./code.js";
import { noteDynType } from "./ic-stats.js";
import { ERRV_PROBE, FN_PROTO_GENERATOR, FN_PROTO_SRC_TS, FN_PROTO_STUB } from "../../ir/nodes.js";
import { ObjModel } from "./objmodel.js";
import { TplFrozen } from "./tpl-frozen.js";
import { ErrOwnKeys } from "./err-own.js";
import { Shapes } from "./shapes.js";
import { ProtoIc } from "./proto-ic.js";
import { emitNumberCompareDefault, type ArraySort, type SortInstance } from "./sort.js";
import { emitFlatCast } from "./strings.js";
import { RE_F_DYN_BOX, RE_F_LAST_INDEX } from "./regex-value.js";
import { F64, I32, ModuleBuilder, type FieldType, type ValType } from "./module.js";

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

/** ScrDynKind's numeric values (scr_runtime.h), shared verbatim with
 * `backend/llvm/dyn.ts`'s `DK` and the C runtime. A CROSS-LANE CONTRACT —
 * see the header: never renumber, never insert. */
export const DK = {
  NULL: 0,
  BOOL: 1,
  NUM: 2,
  STR: 3,
  ARR: 4,
  OBJ: 5,
  UNDEF: 6,
  BYTES: 7,
  FUNC: 8,
  HANDLE: 9,
  PROMISE: 10,
  JSVAL: 11,
  /** A BigInt (bigint.ts's `$big` in `ref`). WasmGC lanes only, past the
   * C runtime's table (which has no bigint): appended, never inserted. */
  BIGINT: 12,
  /** A symbol (symbols.ts's `$sym` in `ref`). WasmGC lanes only: appended,
   * never inserted. Its property-key form is a reserved string key
   * (symbols.ts keyStr). */
  SYMBOL: 13,
} as const;

/** GH #134: the named run-time refusal the TOTAL ToString helper (toStr)
 * meets at an object or function with a `toString` member, own or
 * inherited: converting through it runs user code, which only the
 * catchable toStrUser does. */
export const OWN_TOSTRING_REFUSAL =
  "converting an object with its own toString member to a string at this site is not supported yet";

/** `$dyn`'s field indices. */
export const DYN_KIND = 0;
export const DYN_NUM = 1;
export const DYN_REF = 2;

/** `$dynPath`'s field indices: the parent link, the object key (null on
 * an ARRAY step), and the array index (meaningful only when key is null).
 * C's ScrDynPath exactly. */
export const PATH_PARENT = 0;
export const PATH_KEY = 1;
export const PATH_INDEX = 2;

/** `$dynEntry`'s field indices — one OBJ member. The KEY is immutable
 * (a replaced member keeps its original key string, C's rule) and the
 * VALUE is mutable, which is exactly what `scr_dyn_obj_put`'s in-place
 * replacement needs. */
export const ENTRY_KEY = 0;
export const ENTRY_VALUE = 1;

/** `$dynFn`'s field indices — the FUNC payload, C's `ScrDynFn` laid out
 * for a tier with no `strcmp`. CLOS is the boxed closure struct as `eq`
 * (its wasm type is per-SIGNATURE, so the box cannot name it; the thunk
 * casts it back, which is sound exactly because the thunk is emitted per
 * signature and reached only through a matching SIG). THUNK is the
 * emitted call glue. SIG is the INTERNED typeKey id — C compares the
 * signature by `strcmp` on a string literal and LLVM interns; an i32
 * compare is the same question asked once at compile time. NAME and
 * ARITY answer `f.name` and `f.length` — APPROXIMATELY: both are what
 * the lowering could see at the BOX SITE (the binding's spelling, the
 * declared parameter count), not what the engine derives from the
 * function's definition, and SEMANTICS.md S020 registers where the two
 * come apart.
 *
 * C additionally hangs an own-property TABLE off the CLOSURE (not the
 * box), lazily allocated by `Object.defineProperties`. That is the
 * `dyn.defineProps` libCall, which this backend refuses, so nothing can
 * populate one here and the slot is absent rather than always-null. */
export const FN_CLOS = 0;
export const FN_THUNK = 1;
export const FN_SIG = 2;
export const FN_NAME = 3;
export const FN_ARITY = 4;
/** A function's source text, where the box was built from a known one in a
 * module that clones (GH #86 review); null otherwise. */
export const FN_SRC = 5;
/** Whether the function owns `prototype`: 1 yes, 2 no, 0 not known (the
 * low two bits); GH #156's kind bits above them: 4 async, 8 generator. */
export const FN_PROTO = 6;

/** `$dynView`'s field indices (unit H, SEMANTICS.md S115): the static
 * value as the identity token, the interned type-key id, the type's
 * label, and the accessor FUNC boxes (array/tuple: len, get, set, trunc;
 * record: keys, get, set). */
export const VIEW_TOKEN = 0;
export const VIEW_SIG = 1;
export const VIEW_LABEL = 2;
export const VIEW_F0 = 3;
export const VIEW_F1 = 4;
export const VIEW_F2 = 5;
export const VIEW_F3 = 6;

/** `$dynObj`'s field indices. `proto` is the prototype code C carries as
 * its nullProto flag beside the kind — it rides the PAYLOAD here (the
 * header's rule: flags never become kind ids): Object.prototype (0),
 * `Object.create(null)` (1), or the class an opaque container stand-in
 * answers as (2-4, the IR's `dynObjLit.builtin`, board #218). Codes 2-4
 * exist only in a module that builds one (DynDeps.builtinObjs), so every
 * other module reads the field as the 0/1 flag it always was. */
export const OBJ_LEN = 0;
export const OBJ_ENTRIES = 1;
export const OBJ_PROTO = 2;
/** Object keys: the identity-hash slot, in a module with identity-keyed
 * containers (DynDeps.idSlot). */
export const OBJ_IDH = 3;

/** Units U3 + U4: the members a function inherits from Function.prototype
 * and Object.prototype (Node 24), none modeled as a readable value. */
const FN_PROTO_MEMBERS = [
  "apply", "bind", "call", "toString", "constructor", "arguments", "caller",
  "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "valueOf",
  "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
];

export const OBJ_PROTO_PLAIN = 0;
export const OBJ_PROTO_NULL = 1;
export const OBJ_PROTO_MAP = 2;
export const OBJ_PROTO_WEAKMAP = 3;
export const OBJ_PROTO_WEAKSET = 4;

/** The class names of the opaque container stand-ins, by proto code. */
export const BUILTIN_OBJ_PROTO: Readonly<Record<"Map" | "WeakMap" | "WeakSet", number>> = {
  Map: OBJ_PROTO_MAP,
  WeakMap: OBJ_PROTO_WEAKMAP,
  WeakSet: OBJ_PROTO_WEAKSET,
};
const BUILTIN_OBJ_NAMES: readonly [number, string][] = [
  [OBJ_PROTO_MAP, "Map"],
  [OBJ_PROTO_WEAKMAP, "WeakMap"],
  [OBJ_PROTO_WEAKSET, "WeakSet"],
];


/** `eq`'s s33 encoding — the payload slot's heap type. Every GC object is
 * a subtype, and unlike `any` it admits `ref.eq` (see the header). */
const EQ_HEAP = -0x13;

/** arrays.ts's vector field indices, repeated here because the ARR
 * payload reads them directly (its loops carry their own bounds, so the
 * checked vec helpers would be dead work). */
const VEC_LEN = 0;
const VEC_BUF = 1;

/** `$dynBytes`'s field indices. `isBuffer` is the flag C carries beside
 * the kind (the header's rule: flags never become kind ids) — mirrors
 * `$dynObj`'s `nullProto` exactly. Increment 18 stage C: the flag's
 * value at the ONE generic crossing site is currently always `false`
 * (SEMANTICS.md S037 — the IR has no surviving Buffer-vs-Uint8Array
 * marker by the time a value reaches `dynFrom`, matching a pre-existing
 * gap on the C/LLVM lanes' own generic crossing site), but every
 * CONSUMER here reads the flag for real, so a future provenance fix is a
 * one-line change at the construction site, not a second pass through
 * every arm. */
export const BYTES_PAYLOAD_REF = 0;
export const BYTES_PAYLOAD_IS_BUFFER = 1;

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

export interface DynDeps {
  /** Object keys (docs/design/object-keys.md): `$dynObj` carries the
   * identity-hash slot (OBJ_IDH). */
  idSlot?: boolean;
  /** A module that uses BigInt: the BIGINT kind's arms (bigint.ts's
   * helpers), so every other module is byte-identical. */
  big?: DynBigDeps;
  /** INC-29 U1: see DynHandleDeps. */
  handle?: DynHandleDeps;
  /** INC-29 U1: Buffer / Uint8Array `slice` and `at` on a dyn BYTES value
   * (the invoke ladder's BYTES arm for those two names) — built only where
   * this is supplied (net modules: 2640's own dyn Buffer reads), so every
   * other module keeps the trapping arm, byte for byte. `bufType` is the
   * bytes storage array type. */
  bytesMethods?: { bufType: () => number };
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
   * Node may keep a hole, so `in`/Object.hasOwn over such an index fences
   * once the program has made one. */
  holesMade?: () => number;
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
   * string: json.ts's own escaper (`jbPutStr`), injected rather than
   * reimplemented here. `specificType`'s embedded-quote string fallback
   * (board #26) is the only caller. */
  jsonQuoteStr: () => number;
  /** %w.toPrecision(x, p) — json.ts's own formatter (INC-25 P4, CP1 §7,
   * D4-ii): dyn-path-only, `p` already known non-undefined by the
   * caller here (both the invoke ladder's own NUM_METHODS arm and the
   * placeholder-call site check that first, per R11's own note). */
  toPrecision: () => number;
  /** %w.toFixed(x, f) — json.ts's own formatter, THE SAME ONE the
   * static `num.toFixed` key calls (INC-25 P4, CP1 ack R12, the MERGE):
   * this file's OWN `toFixed()` port (below, the `intDigits+f<=14`
   * fenced one) is RETIRED by this — every caller here now goes through
   * the shared, unfenced helper, so the fence fires nowhere. */
  toFixed: () => number;
  /** %w.toRadix(x, radix) — DoubleToRadixStringView (D4-iii, INC-25 P4);
   * see emitter.ts's toRadixHelper for the transcription's own notes.
   * PRECONDITION enforced by the caller: x finite nonzero, radix in
   * [2,36]. */
  toRadix: () => number;
  /** The tier's ONE bytes<u8> valtype (typedarrays.ts) — the SAME struct
   * every elem kind shares, needed here as the DK.BYTES payload's element
   * type. Non-u8 elems never reach this file (the emitter's dynFrom/
   * dynMatch/dynCheck refuse them by name before calling in). */
  bytesRefU8: () => ValType;
  /** The bytes<u8> STRUCT type index (refCast on extraction). */
  bytesTypeU8: () => number;
  /** %w.bytes.equals — (bytes<u8>, bytes<u8>) → i32, length + content.
   * Increment 23 P2a's `deepEqDyn`'s own BYTES arm (typedarrays.ts's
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
  /** Unit A2: present ONLY in a module that defines an island GETTER
   * (jsOp defineGetter — the emitter's static prescan), so every OBJ
   * reader is byte-identical everywhere else. `refuse` is the named
   * run-time refusal an accessor meets at a reader that cannot call it
   * (it fills the exception cell, reports it as uncaught, and never
   * returns — the nullProtoToStr shape). */
  accessors?: { refuse: (c: Code) => void };
  /** Unit A2: present ONLY in a module that builds an island object with
   * a prototype LINK (`Object.create(proto)` pattern-served on the
   * island), so OBJ readers walk a chain only there. `refuse` is the
   * named uncaught refusal a linked object meets at a reader that would
   * need its prototype (deep equality). */
  protoLink?: { refuse: (c: Code) => void };
  /** Units U3 + U4 (objmodel.ts): the ES5 object model. Implies protoLink
   * and accessors. */
  objModel?: true;
  /** Unit A2: present ONLY in a module that builds an island tag call's
   * strings array (jsOp tplStrings), whose `raw` member keyGet, hasOwn
   * and `in` answer. */
  tpl?: true;
  /** Unit F1: present ONLY in a module that builds an island RegExp value
   * (the island's `new RegExp(source, flags)` over compile-time strings):
   * `reType` is the static tier's compiled-regex struct (source, flags,
   * bytecode, captureCount, groupNames — regex-value.ts), `test` the
   * emitter's `(eqref re, str s) -> i32` matcher (one exec at index 0). */
  regex?: { reType: () => number; test: () => number };
  /** Unit I: present ONLY in a module where a WHATWG URL crosses into a
   * dynamic value (jsMarshal / dynFrom of a URL, or of a union with a URL
   * arm): `urlType` is url-whatwg.ts's URL struct, `getters` the
   * `(url) -> str` component readers it exposes, by property name. */
  url?: { urlType: () => number; getters: ReadonlyArray<readonly [string, () => number]>; refuse: (c: Code) => void };
  /** Unit I: present ONLY in a module where a non-u8 typed array (a
   * Uint32Array, Int32Array or Float32Array) crosses into a dynamic value:
   * `get(elem)` is typedarrays.ts's `(bytes, f64 index) -> f64` element
   * read, `ctorThunk` the thunk a typed-array `constructor` FUNC carries
   * (it refuses by name), and `refuse` the named uncaught refusal of a
   * reader that cannot be catchable. */
  typed?: { get: (elem: "u32" | "i32" | "f32") => number; refuse: (c: Code, what: string) => void };
  /** Unit I: present ONLY in a module that reads `constructor` off a value
   * that may be a typed array or a Buffer held in a dynamic value. */
  bytesCtor?: { thunk: () => number };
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

export class DynBuilder {
  private dynType: number | null = null;
  private pathType: number | null = null;
  private entryType: number | null = null;
  private objType: number | null = null;
  private objEntriesType: number | null = null;
  private bytesPayloadType: number | null = null;
  private fnType: number | null = null;
  private thunkSigType: number | null = null;
  private readonly consts = new Map<string, number>();
  private readonly fns = new Map<string, number>();
  /** The ambient-`this` stack (thisPush/thisPop/thisGet below): a
   * nullable buffer global plus a separate length global, exactly
   * json.ts's `seen`/`seenLen` circular-check stack shape. */
  private thisStackBufG: number | null = null;
  private thisStackLenG: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly deps: DynDeps,
  ) {}

  private omInst: ObjModel | null = null;

  /** Units U3 + U4: the object model, where live. */
  get objModelLive(): boolean {
    return this.deps.objModel !== undefined;
  }

  get om(): ObjModel {
    this.omInst ??= new ObjModel(this);
    return this.omInst;
  }

  private tplInst: TplFrozen | null = null;

  /** S080: the frozen strings arrays' write surface, where live. */
  get tpl(): TplFrozen {
    this.tplInst ??= new TplFrozen(this);
    return this.tplInst;
  }

  private errOwnInst: ErrOwnKeys | null = null;

  /** GH #193: which of an error's name/message/code a program made own
   * and enumerable (err-own.ts). */
  get errOwn(): ErrOwnKeys {
    this.errOwnInst ??= new ErrOwnKeys(this);
    return this.errOwnInst;
  }

  /** The builder internals objmodel.ts emits with. */
  omKit() {
    return {
      mb: this.mb,
      deps: this.deps,
      cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number => this.cached(name, params, results, build),
      arm: (c: Code, kindLocal: number, kinds: number[], body: () => void): void => this.arm(c, kindLocal, kinds, body),
      fnPropsT: (): number => this.fnPropsT(),
      fnPropsRef: (): ValType => ({ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }),
      fnPropsFind: (): number => this.fnPropsFind(),
      fnPropsEnsure: (): number => this.fnPropsEnsure(),
    };
  }

  /** %w.dyn.toPropertyKey(v) → the property key string (a string as
   * itself, anything else through the catchable ToString), or null with
   * the error pending. */
  toPropertyKey(): number {
    return this.cached("toPropertyKey", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.else_();
      c.localGet(0);
      c.call(this.toStrUser());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** `$dyn` — { kind, num, ref }, all const. Keyed by MEANING rather
   * than interned by shape: identity here is a representation decision,
   * not a coincidence of field types, and a later `ref.cast` must be able
   * to name this type alone. */
  dynT(): number {
    this.dynType ??= this.mb.openStructType("dyn", [
      { storage: I32, mutable: false },
      { storage: F64, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
    ]);
    noteDynType(this.dynType);
    return this.dynType;
  }

  dynRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.dynT() };
  }

  /** `$dynPath` — the heap path node C stack-allocates. Self-referential,
   * so it is its own singleton recursive group. */
  pathT(): number {
    if (this.pathType !== null) return this.pathType;
    // selfStructType's contract: nothing inside `make` may intern a type,
    // so both operands resolve first.
    const strRef = this.deps.strRef();
    this.pathType = this.mb.selfStructType("dyn:path", (self) => [
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
      { storage: strRef, mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.pathType;
  }

  pathRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.pathT() };
  }

  /** Build a `$dynPath` node the caller's operands describe: an OBJECT
   * step (`key` non-null, index ignored) or an ARRAY step (`key` null).
   * C stack-allocates these one per frame; ours are ordinary garbage. */
  pushPathKey(c: Code, pushParent: (c: Code) => void, pushKey: (c: Code) => void): void {
    pushParent(c);
    pushKey(c);
    c.i32Const(0);
    c.structNew(this.pathT());
  }

  pushPathIndex(c: Code, pushParent: (c: Code) => void, pushIndex: (c: Code) => void): void {
    pushParent(c);
    c.refNull(this.deps.strType());
    pushIndex(c);
    c.structNew(this.pathT());
  }

  /* ── the ARR payload ────────────────────────────────────────────────── */

  arrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deps.arrVec().struct };
  }

  /** Wrap a dyn VECTOR the caller pushes into an ARR box. */
  boxArr(c: Code, pushVec: (c: Code) => void): void {
    c.i32Const(DK.ARR);
    c.f64Const(0);
    pushVec(c);
    c.structNew(this.dynT());
  }

  /** From a `$dyn` the caller pushes, its ARR payload vector. The kind is
   * the caller's to establish first (C reads `d->v.arr` the same way). */
  arrPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    if (this.viewsLive) {
      // Unit H: a view's payload is a snapshot of its static value.
      c.call(this.arrOf());
      return;
    }
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.deps.arrVec().struct);
  }

  /** The payload vector's length, as an i32. */
  arrLen(c: Code, pushVec: (c: Code) => void): void {
    pushVec(c);
    c.structGet(this.deps.arrVec().struct, VEC_LEN);
  }

  /** Element `i` — the UNCHECKED read, C's `d->v.arr.items[i]`. Walker
   * loops carry the bound themselves, so the vec helper's index check
   * would be dead work (and its trap the wrong answer). */
  arrAt(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void): void {
    const v = this.deps.arrVec();
    pushVec(c);
    c.structGet(v.struct, VEC_BUF);
    pushIndex(c);
    c.arrayGet(v.bufType);
  }

  /** Element `i` = a value — the UNCHECKED write, C's
   * `d->v.arr.items[i] = ...`. The vector is pushed FRESH by the caller
   * (a preceding pad loop may have grown and REPLACED the buffer, so the
   * buffer read has to happen after it, not before). */
  arrSet(c: Code, pushVec: (c: Code) => void, pushIndex: (c: Code) => void, pushValue: (c: Code) => void): void {
    const v = this.deps.arrVec();
    pushVec(c);
    c.structGet(v.struct, VEC_BUF);
    pushIndex(c);
    pushValue(c);
    c.arraySet(v.bufType);
  }

  /** A fresh empty dyn VECTOR — `scr_dyn_new_arr`'s payload. */
  pushNewArr(c: Code): void {
    c.f64Const(0);
    c.call(this.deps.arrNewLen());
  }

  /* ── the OBJ payload ────────────────────────────────────────────────── */

  /** One OBJ member: `{ key, value }` — the key immutable, the value not
   * (obj_put replaces in place). */
  entryT(): number {
    this.entryType ??= this.mb.openStructType("dyn:entry", [
      { storage: this.deps.strRef(), mutable: false },
      { storage: this.dynRef(), mutable: true },
    ]);
    return this.entryType;
  }

  entryRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.entryT() };
  }

  /** The OBJ payload: a flat entry table with a LINEAR SCAN, which is
   * exactly what the C runtime does (`scr_dyn_obj_get` is a memcmp walk —
   * the dyn path has no hashmap and no shape cache, and porting one here
   * would be a different data structure answering different questions
   * about iteration order). */
  objT(): number {
    if (this.objType !== null) return this.objType;
    this.objType = this.mb.openStructType("dyn:obj", this.objBaseFields());
    return this.objType;
  }

  /** `$dynObj`'s fields, which every payload subtype repeats first: len,
   * entries, the prototype code, the identity-hash slot where the module
   * has one (OBJ_IDH), U8b's shape (objShapeField, shapes.ts) and, where
   * prototype links exist, U8d's prototype root (objProotField,
   * proto-ic.ts). */
  private objBaseFields(): FieldType[] {
    return [
      { storage: I32, mutable: true },
      { storage: { kind: "ref", nullable: true, typeIndex: this.entriesArrayTypeRaw() }, mutable: true },
      { storage: I32, mutable: false },
      ...(this.deps.idSlot === true ? [{ storage: I32, mutable: true } as FieldType] : []),
      { storage: this.shapes.shapeRef(), mutable: true },
      ...(this.protoLinkLive ? [{ storage: this.shapes.shapeRef(), mutable: true } as FieldType] : []),
    ];
  }

  /** The entries array type, minted before `$dynObj` itself (its fields
   * name it). */
  private entriesArrayTypeRaw(): number {
    this.objEntriesType ??= this.mb.arrayType(this.entryRef(), true);
    return this.objEntriesType;
  }

  /** The number of `$dynObj` fields; a subtype's own fields follow them. */
  private objBaseCount(): number {
    return this.objShapeField() + (this.protoLinkLive ? 2 : 1);
  }

  /** U8b: the `shape` field of every OBJ payload (shapes.ts). */
  objShapeField(): number {
    return this.deps.idSlot === true ? 4 : 3;
  }

  /** U8d: the `proot` field of every OBJ payload where prototype links
   * exist: null until the object becomes a prototype, then the root shape
   * of the objects it is the prototype of (proto-ic.ts). */
  objProotField(): number {
    if (!this.protoLinkLive) throw new Error("objProotField: no prototype links in this module");
    return this.objShapeField() + 1;
  }

  /** Pushes a fresh payload's `$dynObj` fields: no entries, prototype code
   * `proto`, identity hash 0, the shape `pushShape` pushes, and (where
   * links exist) no prototype root yet. */
  private pushObjBaseWith(c: Code, proto: number, pushShape: (c: Code) => void): void {
    c.i32Const(0);
    c.refNull(this.entriesArrayType());
    c.i32Const(proto);
    if (this.deps.idSlot === true) c.i32Const(0); // OBJ_IDH
    pushShape(c);
    if (this.protoLinkLive) c.refNull(this.shapes.shapeT());
  }

  /** pushObjBaseWith with the shape of a fresh unlinked payload: its
   * prototype code's root when `shaped` (a plain object), else null
   * (dictionary mode: the exotic payloads). */
  private pushObjBase(c: Code, proto: number, shaped: boolean): void {
    this.pushObjBaseWith(c, proto, (x) => this.shapes.pushInitial(x, shaped, proto));
  }

  private shapesInst: Shapes | null = null;

  /** U8b: the shapes of dynamic objects (shapes.ts). */
  get shapes(): Shapes {
    this.shapesInst ??= new Shapes(this);
    return this.shapesInst;
  }

  private protoIcInst: ProtoIc | null = null;

  /** U8d: the prototype epoch and chain walk of the prototype caches
   * (proto-ic.ts). */
  get protoIc(): ProtoIc {
    this.protoIcInst ??= new ProtoIc(this);
    return this.protoIcInst;
  }

  /** The builder internals shapes.ts and ic-read.ts emit with. */
  shapesKit() {
    return {
      mb: this.mb,
      deps: this.deps,
      cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number => this.cached(name, params, results, build),
    };
  }

  /** The field index of a URL / RegExp OBJ payload's own slot (after the
   * `$dynObj` fields). */
  objPayloadSlot(): number {
    return this.objBaseCount();
  }

  objRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.objT() };
  }

  /** The OBJ payload's entries-array type index — public because the
   * width-CAPTURE walkers (emitter.ts's dynCheck/dynMatch/dynFrom record
   * arms) iterate a source object's RAW entries directly (storage/
   * insertion order, not objWalk's own-key-order transform), the same way
   * emitter.ts already pokes UnionBuilder's base struct fields directly. */
  entriesArrayType(): number {
    this.objT();
    return this.entriesArrayTypeRaw();
  }

  /** A fresh empty OBJ payload (C's `scr_dyn_new_obj` /
   * `scr_dyn_new_obj_null_proto`): len 0, no buffer yet — obj_put
   * allocates the first one, matching C's `cap ? cap * 2 : 4`. */
  pushNewObj(c: Code, proto: boolean | number, shaped = true): void {
    const code = typeof proto === "number" ? proto : proto ? OBJ_PROTO_NULL : OBJ_PROTO_PLAIN;
    // U8b: a plain object starts at the root shape; a container stand-in
    // (codes 2-4) never takes one (keyGet answers it through its arms).
    this.pushObjBase(c, code, shaped && code <= OBJ_PROTO_NULL);
    if (this.objModelLive) {
      // Units U3 + U4: every object can take attributes and a prototype.
      c.refNull(this.dynT());
      this.pushOmTail(c);
      c.structNew(this.objLinkedT());
      return;
    }
    c.structNew(this.objT());
  }

  /** Whether this module can build an opaque container stand-in (proto
   * codes 2-4): every reader of OBJ_PROTO tests codes exactly only then. */
  get builtinObjsLive(): boolean {
    return this.deps.builtinObjs === true;
  }

  /** With the OBJ payload's proto code on the stack, leaves i32: is it a
   * null-prototype object. A plain flag test where codes 2-4 cannot
   * exist, so those modules' bytes are unchanged. */
  protoIsNull(c: Code): void {
    if (!this.builtinObjsLive) return;
    c.i32Const(OBJ_PROTO_NULL);
    c.i32Eq();
  }

  /** With an OBJ payload's proto code in local `code`, pushes the class
   * name text `render(name)` gives for each stand-in class and `other`
   * for every other code — a chain of ifs over the three codes. */
  pushByBuiltinProto(c: Code, code: number, render: (name: string) => string, other: (c: Code) => void): void {
    for (const [tag, name] of BUILTIN_OBJ_NAMES) {
      c.localGet(code);
      c.i32Const(tag);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, render(name));
      c.else_();
    }
    other(c);
    for (let i = 0; i < BUILTIN_OBJ_NAMES.length; i++) c.end();
  }

  /** %w.dyn.builtinOf(d) → i32: the proto code of an OBJ value, 0 for
   * every other kind. Built only where builtinObjs is live. */
  builtinOf(): number {
    return this.cached("builtinOf", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      this.objPayload(c, (x) => x.localGet(0));
      c.structGet(this.objT(), OBJ_PROTO);
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.iterSrc(d) → d, or, when d is an untyped Map, a fresh array
   * of its [key, value] entries in insertion order (GH #183/#185; board
   * #218's stand-in iterated nothing). The WeakMap and WeakSet stay OBJ,
   * which is not iterable, as in Node. */
  private iterSrc(): number {
    return this.cached("iterSrc", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(this.dynRef());
      if (this.builtinTablesLive) {
        c.localGet(0);
        c.call(this.builtinMapEntries());
      } else {
        this.pushNewArr(c);
        c.localSet(1);
        this.boxArr(c, (x) => x.localGet(1));
      }
      c.else_();
      c.localGet(0);
      c.end();
      this.mb.setBody(idx, [this.arrRef()], c.bytes());
    });
  }

  private readonly builtinMethodFns = new Map<string, number>();
  /** promiseMethodFn's interned boxes, by method name (keyGetRaw compares
   * a FUNC receiver against them). */
  private readonly promiseMethodGlobals = new Map<string, number>();

  private static readonly BUILTIN_ARITY: Readonly<Record<string, number>> = {
    get: 1, set: 2, has: 1, delete: 1, add: 1, clear: 0, forEach: 1, keys: 0, values: 0, entries: 0,
  };

  /** %w.dyn.bmethod:<Class>.<name>() → the interned FUNC box an untyped
   * container's method reads as (`const s = m.set`, `m[name]`): Node's
   * name, length and native-code text, one box per class and name (so
   * `m.get === n.get`), whose thunk calls the method on its `this` — a
   * receiver of another class stops by name. */
  builtinMethodFn(cls: number, method: string): number {
    const clsName = BUILTIN_OBJ_NAMES.find(([tag]) => tag === cls)![1];
    const key = `${clsName}.${method}`;
    const hit = this.builtinMethodFns.get(key);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.bmethod:${key}`);
    this.builtinMethodFns.set(key, idx);
    const thunk = this.mb.declareFunc(this.thunkSig(), `%w.dyn.bthunk:${key}`);
    this.mb.declareFuncRef(thunk);
    {
      const c = new Code();
      const R = 2;
      c.call(this.thisGet());
      c.localTee(R);
      c.call(this.builtinOf());
      c.i32Const(cls);
      c.i32Eq();
      c.ifVoid();
      c.localGet(R);
      c.localGet(1);
      this.deps.lit(c, `${clsName}.prototype.${method}`);
      c.call(this.invoke(method));
      c.return_();
      c.end();
      this.deps.fence(c, (x) => this.deps.lit(x, `${clsName}.prototype.${method} called on a receiver that is not an untyped ${clsName}`));
      c.refNull(this.dynT());
      this.mb.setBody(thunk, [this.dynRef()], c.bytes());
    }
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, `${clsName}.prototype.${method}`),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, method),
      DynBuilder.BUILTIN_ARITY[method] ?? 0,
      (x) => this.deps.lit(x, `function ${method}() { [native code] }`),
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** %w.dyn.rmethod:test() → the interned FUNC box an island RegExp's
   * `test` reads as (`re.test` before a call through the value — a
   * JavaScript source's member call reads the member, then calls it with
   * `this` the receiver): RegExp.prototype.test's name, length and
   * native-code text, one box (`a.test === b.test`), whose thunk runs the
   * method on its `this`; a receiver that is no island RegExp stops by
   * name. */
  regexMethodFn(method: "test"): number {
    const key = `RegExp.${method}`;
    const hit = this.builtinMethodFns.get(key);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.rmethod:${method}`);
    this.builtinMethodFns.set(key, idx);
    const thunk = this.mb.declareFunc(this.thunkSig(), `%w.dyn.rthunk:${method}`);
    this.mb.declareFuncRef(thunk);
    {
      const c = new Code();
      const R = 2;
      c.call(this.thisGet());
      c.localTee(R);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      this.objPayload(c, (x) => x.localGet(R));
      c.refTest(this.objRegexT());
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(R);
      c.localGet(1);
      this.deps.lit(c, `RegExp.prototype.${method}`);
      c.call(this.invoke(method));
      c.return_();
      c.end();
      this.deps.fence(c, (x) => this.deps.lit(x, `RegExp.prototype.${method} called on a receiver that is not a RegExp shared into dynamic code`));
      c.refNull(this.dynT());
      this.mb.setBody(thunk, [this.dynRef()], c.bytes());
    }
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, `RegExp.prototype.${method}`),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, method),
      1,
      (x) => this.deps.lit(x, `function ${method}() { [native code] }`),
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** %w.dyn.pmethod:<name>() → the interned FUNC box a dynamic PROMISE's
   * `then` / `catch` / `finally` reads as (SEMANTICS.md S015's promise
   * amendment): one box per name, as Promise.prototype's are (`p.then ===
   * q.then`), truthy, `typeof` "function", with Node's name, length and
   * native-code text. Calling it as a value stops by name (method calls
   * dispatch directly and never come here). commander's thenable test reads it:
   * `promise?.then && typeof promise.then === 'function'`. */
  promiseMethodFn(method: "then" | "catch" | "finally"): number {
    const key = `Promise.${method}`;
    const hit = this.builtinMethodFns.get(key);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.pmethod:${method}`);
    this.builtinMethodFns.set(key, idx);
    this.promiseMethodGlobals.set(method, g);
    const thunk = this.mb.declareFunc(this.thunkSig(), `%w.dyn.pthunk:${method}`);
    this.mb.declareFuncRef(thunk);
    {
      // A call through the value (`p.then.call(p, f)`, a detached `t(f)`)
      // stops by name: the promise reaction is the emitter's, gated per
      // module before this body could be requested. Method calls
      // (`p.then(f)`) never reach here — they dispatch directly.
      const c = new Code();
      this.deps.fence(c, (x) => this.deps.lit(x, `calling Promise.prototype.${method} read as a value from a dynamic promise (call it as a method: p.${method}(...))`));
      c.refNull(this.dynT());
      this.mb.setBody(thunk, [], c.bytes());
    }
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, `Promise.prototype.${method}`),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, method),
      method === "then" ? 2 : 1,
      (x) => this.deps.lit(x, `function ${method}() { [native code] }`),
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** %w.dyn.builtinMember(d, key) → the method function an untyped
   * container's class has under `key` (an own property of that name
   * shadows it), or null. */
  builtinMember(): number {
    return this.cached("builtinMember", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const P = 2;
      c.localGet(0);
      c.call(this.builtinOf());
      c.localTee(P);
      c.i32Const(OBJ_PROTO_MAP);
      c.i32LtU();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      // An own property shadows the prototype's.
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(1);
      c.call(this.objGet());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      for (const [method, classes] of DynBuilder.BUILTIN_METHODS) {
        if (method.startsWith("%")) continue;
        c.localGet(1);
        this.deps.lit(c, method);
        c.call(this.deps.strEq());
        c.ifVoid();
        for (const cls of classes) {
          c.localGet(P);
          c.i32Const(cls);
          c.i32Eq();
          c.ifVoid();
          c.call(this.builtinMethodFn(cls, method));
          c.return_();
          c.end();
        }
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** The names `in` finds on an untyped container's prototype chain (its
   * class's own prototype; Object.prototype's keep their S015 answers),
   * per class. */
  static readonly BUILTIN_PROTO_NAMES_BY_CLASS: ReadonlyMap<number, readonly string[]> = new Map([
    [OBJ_PROTO_MAP, ["size", "get", "set", "has", "delete", "clear", "forEach", "keys", "values", "entries", "constructor"]],
    [OBJ_PROTO_WEAKMAP, ["get", "set", "has", "delete", "constructor"]],
    [OBJ_PROTO_WEAKSET, ["add", "has", "delete", "constructor"]],
  ]);

  static readonly BUILTIN_PROTO_NAMES: ReadonlySet<string> = new Set(
    [...DynBuilder.BUILTIN_PROTO_NAMES_BY_CLASS.values()].flat(),
  );

  /** %w.dyn.builtinProtoHas(d, key) → i32: is `key` a member of the
   * untyped container `d`'s class prototype (0 for anything else)? */
  builtinProtoHas(): number {
    return this.cached("builtinProtoHas", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const P = 2;
      c.localGet(0);
      c.call(this.builtinOf());
      c.localSet(P);
      for (const [cls, names] of DynBuilder.BUILTIN_PROTO_NAMES_BY_CLASS) {
        c.localGet(P);
        c.i32Const(cls);
        c.i32Eq();
        c.ifVoid();
        for (const name of names) {
          c.localGet(1);
          this.deps.lit(c, name);
          c.call(this.deps.strEq());
          c.ifVoid();
          c.i32Const(1);
          c.return_();
          c.end();
        }
        c.end();
      }
      c.i32Const(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  private holeG: number | null = null;

  /** %w.dyn.iterHoleBox() → the interned box a live Map walk answers for
   * a deleted entry's slot (the for-of loop skips it; no program value is
   * ever it). */
  iterHoleBox(): number {
    return this.cached("iterHoleBox", [], [this.dynRef()], (idx) => {
      this.holeG ??= this.mb.addGlobal(this.dynRef(), true, (w) => {
        w.u8(0xd0);
        w.sleb(this.dynT());
      });
      const c = new Code();
      c.globalGet(this.holeG);
      c.refIsNull();
      c.ifVoid();
      this.boxObj(c, (x) => this.pushNewObj(x, false));
      c.globalSet(this.holeG);
      c.end();
      c.globalGet(this.holeG);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.forOfLen(pack) → f64: the for-of walk's bound, re-read every
   * step — an ARR's length, or an untyped Map's entry span (deleted
   * slots included: the walk skips them). */
  forOfLen(): number {
    return this.cached("forOfLen", [this.dynRef()], [F64], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinMapOf(c, 0);
      c.call(this.deps.builtinTables!.mapFn("iterCount"));
      c.else_();
      this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
      c.f64ConvertI32U();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.forOfAt(pack, i) → the walk's element `i`: an ARR's element
   * (undefined past the end), or an untyped Map's live entry as a fresh
   * [key, value] pair, the hole box for a deleted slot. */
  forOfAt(): number {
    return this.cached("forOfAt", [this.dynRef(), F64], [this.dynRef()], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      const P = 2;
      const A = 3;
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(this.dynRef());
      this.builtinMapOf(c, 0);
      c.localGet(1);
      c.call(t.mapFn("iterLive"));
      c.ifResult(this.dynRef());
      this.pushNewArr(c);
      c.localSet(P);
      c.localGet(P);
      this.builtinMapOf(c, 0);
      c.localGet(1);
      c.call(t.mapFn("iterKey"));
      c.call(this.arrPush());
      c.localGet(P);
      this.builtinMapOf(c, 0);
      c.localGet(1);
      c.call(t.mapFn("iterValue"));
      c.call(this.arrPush());
      this.boxArr(c, (x) => x.localGet(P));
      c.else_();
      c.call(this.iterHoleBox());
      c.end();
      c.else_();
      this.arrPayload(c, (x) => x.localGet(0));
      c.localSet(A);
      c.localGet(1);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(1);
      this.arrLen(c, (x) => x.localGet(A));
      c.f64ConvertI32U();
      c.f64Lt();
      c.i32And();
      c.ifResult(this.dynRef());
      this.arrAt(c, (x) => x.localGet(A), (x) => {
        x.localGet(1);
        x.i32TruncF64S();
      });
      c.else_();
      c.globalGet(this.undefinedGlobal());
      c.end();
      c.end();
      this.mb.setBody(idx, [this.arrRef(), this.arrRef()], c.bytes());
    });
  }

  /** %w.dyn.forOfDone(pack): the walk is over — an untyped Map's table
   * may compact again. */
  forOfDone(): number {
    return this.cached("forOfDone", [this.dynRef()], [], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifVoid();
      this.builtinMapOf(c, 0);
      c.call(this.deps.builtinTables!.mapFn("iterExit"));
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.builtinMapSize(d) → f64: an untyped Map's entry count (0 for
   * anything else). */
  builtinMapSize(): number {
    return this.cached("builtinMapSize", [this.dynRef()], [F64], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.i32Const(OBJ_PROTO_MAP);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinMapOf(c, 0);
      c.localTee(1);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(1);
      c.call(t.mapFn("size"));
      c.end();
      c.else_();
      c.f64Const(0);
      c.end();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: t.mapT() }], c.bytes());
    });
  }

  /** %w.dyn.builtinMapDeepEq(a, b) → i32: do two untyped Maps hold deeply
   * equal entries (Node's mapEquiv): the same size, and for each entry of
   * `a` an entry of `b` under the same key (SameValueZero) whose value is
   * deeply equal. An object key `b` lacks by identity, which Node would
   * match by deep equality against `b`'s other object keys, stops by
   * name. */
  builtinMapDeepEq(): number {
    return this.cached("builtinMapDeepEq", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      const TB = 2;
      const V = 3;
      const I = 4;
      const N = 5;
      const P = 6;
      const K = 7;
      const BV = 8;
      c.localGet(0);
      c.call(this.builtinMapSize());
      c.localGet(1);
      c.call(this.builtinMapSize());
      c.f64Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.builtinMapOf(c, 1);
      c.localSet(TB);
      c.localGet(0);
      c.call(this.builtinMapEntries());
      c.localSet(K);
      this.arrPayload(c, (x) => x.localGet(K));
      c.localSet(V);
      this.arrLen(c, (x) => x.localGet(V));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(V), (x) => x.localGet(I));
      c.localSet(K);
      this.arrPayload(c, (x) => x.localGet(K));
      c.localSet(P);
      this.arrAt(c, (x) => x.localGet(P), (x) => x.i32Const(0));
      c.localSet(K);
      c.localGet(TB);
      c.localGet(K);
      c.call(t.mapFn("get"));
      c.localSet(BV);
      c.ifVoid();
      this.arrAt(c, (x) => x.localGet(P), (x) => x.i32Const(1));
      c.localGet(BV);
      c.call(this.deepEqDyn());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.else_();
      // Missing under that key: a primitive key decides (unequal); an
      // object key would need Node's deep key matching.
      c.localGet(K);
      c.structGet(this.dynT(), DYN_KIND);
      c.localTee(N);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.localGet(N);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.i32Or();
      c.localGet(N);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "deep equality of Maps whose object keys are not the same objects"));
      c.end();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: t.mapT() }, this.arrRef(), I32, I32, this.arrRef(), this.dynRef(), this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.builtinWeakSize(d) → f64: a WeakMap's or WeakSet's entry
   * count (0 for anything else) — what a showHidden inspection would
   * preview. */
  builtinWeakSize(): number {
    return this.cached("builtinWeakSize", [this.dynRef()], [F64], (idx) => {
      const t = this.deps.builtinTables!;
      const c = new Code();
      c.localGet(0);
      c.call(this.builtinOf());
      c.localTee(1);
      c.i32Const(OBJ_PROTO_WEAKMAP);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinMapOf(c, 0);
      c.localTee(2);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(2);
      c.call(t.mapFn("size"));
      c.end();
      c.else_();
      c.localGet(1);
      c.i32Const(OBJ_PROTO_WEAKSET);
      c.i32Eq();
      c.ifResult(F64);
      this.builtinSetOf(c, 0);
      c.localTee(3);
      c.refIsNull();
      c.ifResult(F64);
      c.f64Const(0);
      c.else_();
      c.localGet(3);
      c.call(t.setFn("size"));
      c.end();
      c.else_();
      c.f64Const(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, { kind: "ref", nullable: true, typeIndex: t.mapT() }, { kind: "ref", nullable: true, typeIndex: t.setT() }], c.bytes());
    });
  }

  /** %w.dyn.builtinMapEntries(d) → a fresh ARR box of [key, value] ARR
   * pairs: the untyped Map `d`'s live entries in insertion order (the
   * snapshot a for-of, a spread or Array.from reads). */
  builtinMapEntries(): number {
    return this.builtinMapWalk("builtinMapEntries", "entries");
  }

  /** The same walk answering the keys, or the values. */
  builtinMapWalk(name: string, what: "entries" | "keys" | "values"): number {
    return this.cached(name, [this.dynRef()], [this.dynRef()], (idx) => {
      const t = this.deps.builtinTables!;
      const mapRef: ValType = { kind: "ref", nullable: true, typeIndex: t.mapT() };
      const c = new Code();
      const M = 1;
      const OUT = 2;
      const I = 3;
      const N = 4;
      const P = 5;
      this.builtinMapOf(c, 0);
      c.localSet(M);
      this.pushNewArr(c);
      c.localSet(OUT);
      c.localGet(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.call(t.mapFn("iterCount"));
      c.localSet(N);
      c.f64Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.f64Ge();
      c.brIf(1);
      c.localGet(M);
      c.localGet(I);
      c.call(t.mapFn("iterLive"));
      c.ifVoid();
      if (what === "entries") {
        this.pushNewArr(c);
        c.localSet(P);
        c.localGet(P);
        c.localGet(M);
        c.localGet(I);
        c.call(t.mapFn("iterKey"));
        c.call(this.arrPush());
        c.localGet(P);
        c.localGet(M);
        c.localGet(I);
        c.call(t.mapFn("iterValue"));
        c.call(this.arrPush());
        c.localGet(OUT);
        this.boxArr(c, (x) => x.localGet(P));
        c.call(this.arrPush());
      } else {
        c.localGet(OUT);
        c.localGet(M);
        c.localGet(I);
        c.call(t.mapFn(what === "keys" ? "iterKey" : "iterValue"));
        c.call(this.arrPush());
      }
      c.end();
      c.localGet(I);
      c.f64Const(1);
      c.f64Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [mapRef, this.arrRef(), F64, F64, this.arrRef()], c.bytes());
    });
  }

  /** The iteration helpers' prologue: replace the source in `local` by
   * iterSrc's answer. Nothing where builtinObjs is not live. */
  private emitIterSrc(c: Code, local: number): void {
    if (!this.builtinObjsLive) return;
    c.localGet(local);
    c.call(this.iterSrc());
    c.localSet(local);
  }

  /** Wrap an OBJ payload the caller pushes into an OBJ box. */
  boxObj(c: Code, pushObj: (c: Code) => void): void {
    c.i32Const(DK.OBJ);
    c.f64Const(0);
    pushObj(c);
    c.structNew(this.dynT());
  }

  /** From a `$dyn` the caller pushes, its OBJ payload. */
  objPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    if (this.viewsLive) {
      // Unit H: a view's payload is a snapshot of its static value.
      c.call(this.objOf());
      return;
    }
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.objT());
  }

  /* ── unit A2: island accessors, prototype links, template strings ─────
   *
   * Three island-literal surfaces the native island gets from its engine,
   * each built only in a module that can produce it (DynDeps.accessors /
   * protoLink / tpl, the emitter's static prescan), so every other module
   * is byte-identical.
   *
   * ACCESSOR CELL. A getter-defined member (`{ get k() {...} }` on the
   * island, jsOp defineGetter) is an ordinary OBJ entry whose VALUE is a
   * `$dyn` tagged DK.JSVAL carrying the getter's FUNC box in its ref slot.
   * DK.JSVAL is otherwise unconstructible on this tier and every dispatch
   * on it is `unreachable`, so a cell that reached a reader not taught
   * about it would trap rather than answer as a value. The readers that
   * ARE taught: keyGet (and through it every property read) and invoke's
   * member lookup CALL the getter with `this` = the receiver; objWalk's
   * values/entries modes call it too (Object.values/entries, JSON);
   * objWalk mode 3 hands the cell back raw for the inspect renderer, which
   * prints Node's `[Getter]`; hasOwn and `in` see the key, as in Node.
   * keySet and assign refuse to write over one by name (Node's answer
   * depends on the strictness of the code writing it); every other
   * member reader (`objGet` — option records, the error encoding, typed
   * conversions) and deep equality refuse by name through
   * `accessors.refuse`. A literal's own later key (objPut — an object
   * literal or spread defines, CreateDataProperty) simply replaces the
   * cell, exactly as Node's literal redefinition does.
   *
   * PROTOTYPE LINK. `Object.create(proto)` on the island builds a
   * `$dynObjLinked` — `$dynObj` plus an immutable `proto` field holding the
   * prototype's OBJ box (so delegation is LIVE: a key added to the
   * prototype later shows through). Reads (keyGet), method lookup
   * (invoke), `in` and keySet's accessor check walk the chain; hasOwn,
   * objWalk, JSON, inspect and assign are own-only, which is Node's own
   * answer for each. The proto code stays PLAIN: the chain always ends at
   * Object.prototype (a null-prototype or non-object prototype is refused
   * where the object is created).
   *
   * TEMPLATE STRINGS. An island tag call's strings array is a `$dynTpl` —
   * a `$dyn` subtype carrying an ARR box of the raw spellings beside the
   * ordinary ARR payload of the cooked ones; keyGet, hasOwn and `in`
   * answer its `raw` member. */

  get accessorsLive(): boolean {
    return this.deps.accessors !== undefined;
  }

  get protoLinkLive(): boolean {
    return this.deps.protoLink !== undefined;
  }

  get tplLive(): boolean {
    return this.deps.tpl === true;
  }

  get regexLive(): boolean {
    return this.deps.regex !== undefined;
  }

  get urlLive(): boolean {
    return this.deps.url !== undefined;
  }

  private objUrlType: number | null = null;

  /** Unit I: `$dynObjUrl <: $dynObj` — a URL held in a dynamic value: an
   * empty OBJ payload (a URL has no own enumerable keys, so keys, JSON's
   * walk and spread answer as Node's do) carrying the URL struct. */
  objUrlT(): number {
    if (this.objUrlType !== null) return this.objUrlType;
    const objT = this.objT();
    const held = this.deps.url!.urlType();
    this.objUrlType = this.mb.subStructType(
      "dyn:objUrl",
      [
        // A subtype repeats its supertype's fields first.
        ...this.objBaseFields(),
        // Typed by what it holds: each payload subtype is its own singleton
        // recursion group, so two subtypes of one shape would canonicalize
        // to ONE type and a ref.test could not tell a URL from a RegExp.
        { storage: { kind: "ref", nullable: true, typeIndex: held }, mutable: false },
      ],
      objT,
    );
    return this.objUrlType;
  }

  /** Box the URL struct ref the caller pushes as a dynamic URL. */
  boxUrl(c: Code, pushUrl: (c: Code) => void): void {
    this.boxObj(c, (x) => {
      this.pushObjBase(x, OBJ_PROTO_PLAIN, false);
      pushUrl(x);
      x.structNew(this.objUrlT());
    });
  }

  /** The URL struct of a dynamic-URL OBJ payload the caller pushes. */
  private urlOf(c: Code): void {
    c.refCast(this.objUrlT());
    c.structGet(this.objUrlT(), this.objPayloadSlot());
    c.refCast(this.deps.url!.urlType());
  }

  /** The URL members a read answers (the modeled getters) or fences by
   * name (the components url-whatwg.ts does not expose, and the methods
   * read as values). */
  private static readonly URL_FENCED = ["hash", "port", "origin", "username", "password", "searchParams", "toString", "toJSON", "constructor"];

  /** %w.dyn.urlKey(o, key) -> dyn, or null when `key` is no URL member. */
  urlKey(): number {
    return this.cached("urlKey", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      for (const [name, fn] of this.deps.url!.getters) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.boxStr(c, (x) => {
          x.localGet(0);
          this.urlOf(x);
          x.call(fn());
        });
        c.return_();
        c.end();
      }
      for (const name of DynBuilder.URL_FENCED) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `reading '${name}' of a URL held in a dynamic value is not supported yet`));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  get typedLive(): boolean {
    return this.deps.typed !== undefined;
  }

  private typedType: number | null = null;

  /** Unit I: a non-u8 typed array held in a dynamic value is a `$dyn`
   * tagged DK.JSVAL whose ref is a `$dynTyped` payload { bytes, elem } —
   * the same trap-kind discipline as A2's accessor cell: every reader not
   * taught about it hits its unreachable JSVAL arm (a trap, never a
   * silent empty-object answer). The taught readers are keyGet (length,
   * index reads, BYTES_PER_ELEMENT, byteLength, constructor), typeof,
   * truthiness and strict equality; the readers that would walk or
   * convert it (keys, JSON, spread, Object.assign, `in`/hasOwn, writes,
   * method calls, String(), inspect, deep equality, iteration) refuse by
   * name. Elem codes: 1 u32, 2 i32, 3 f32. */
  typedT(): number {
    this.typedType ??= this.mb.openStructType("dyn:typed", [
      { storage: this.deps.bytesRefU8(), mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.typedType;
  }

  static readonly TYPED_ELEMS: readonly (readonly ["u32" | "i32" | "f32", number, string])[] = [
    ["u32", 1, "Uint32Array"],
    ["i32", 2, "Int32Array"],
    ["f32", 3, "Float32Array"],
  ];

  /** Box a non-u8 typed array (its `$bytes` ref pushed by the caller). */
  boxTyped(c: Code, pushBytes: (c: Code) => void, elem: "u32" | "i32" | "f32"): void {
    const code = DynBuilder.TYPED_ELEMS.find(([e]) => e === elem)![1];
    c.i32Const(DK.JSVAL);
    c.f64Const(0);
    pushBytes(c);
    c.i32Const(code);
    c.structNew(this.typedT());
    c.structNew(this.dynT());
  }

  /** With a `$dyn` in local `d` and its kind in local `k`, leaves i32: is
   * it a dynamic typed array (only where they can exist). */
  isTyped(c: Code, d: number, k: number): void {
    c.localGet(k);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(d);
    c.structGet(this.dynT(), DYN_REF);
    c.refTest(this.typedT());
    c.else_();
    c.i32Const(0);
    c.end();
  }

  /** Where typed arrays are live: if the value in local `d` (kind in `k`)
   * is one, emit `body` and return from the enclosing function. */
  typedArm(c: Code, d: number, k: number, body: () => void): void {
    if (!this.typedLive) return;
    this.isTyped(c, d, k);
    c.ifVoid();
    body();
    c.return_();
    c.end();
  }

  /** The names `in` finds on a typed array besides its indices: every
   * %TypedArray%.prototype and Uint32Array.prototype own name (Node v24's
   * lists, read off the prototypes). Object.prototype's names stay false,
   * S015's stance for every dynamic object. */
  static readonly TYPED_IN_NAMES: ReadonlySet<string> = new Set([
    "constructor", "buffer", "byteLength", "byteOffset", "length", "entries", "keys", "values", "at",
    "copyWithin", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex", "forEach",
    "includes", "indexOf", "join", "lastIndexOf", "map", "reverse", "reduce", "reduceRight", "set", "slice",
    "some", "sort", "subarray", "toReversed", "toSorted", "with", "toLocaleString", "toString", "BYTES_PER_ELEMENT",
  ]);

  /** Pushes f64: the element count of the dynamic typed array in local `d`. */
  typedLength(c: Code, d: number): void {
    c.localGet(d);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.typedT());
    c.structGet(this.typedT(), 0);
    c.call(this.deps.bytesLen());
  }

  /** A catchable named refusal of `what` on a dynamic typed array, then
   * `pushNull` (the enclosing function's error answer). */
  typedFence(c: Code, what: string, pushNull: (c: Code) => void): void {
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `${what} a typed array held in a dynamic value is not supported yet`));
    pushNull(c);
  }

  /** %w.dyn.typedKey(d, key) -> dyn: length, canonical index reads,
   * BYTES_PER_ELEMENT, byteLength, constructor; a TypedArray.prototype
   * method read as a value refuses by name; any other key is undefined
   * (a typed array has no other own properties). */
  typedKey(): number {
    return this.cached("typedKey", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const typedT = this.typedT();
      const c = new Code();
      const B = 2;
      const E = 3;
      const IX = 4;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(typedT);
      c.structGet(typedT, 0);
      c.localSet(B);
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(typedT);
      c.structGet(typedT, 1);
      c.localSet(E);
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      this.boxNum(c, (x) => {
        x.localGet(B);
        x.call(this.deps.bytesLen());
      });
      c.return_();
      c.end();
      for (const [name, val] of [["BYTES_PER_ELEMENT", 4], ["byteLength", -1]] as const) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.boxNum(c, (x) => {
          if (val > 0) {
            x.f64Const(val);
          } else {
            x.localGet(B);
            x.call(this.deps.bytesLen());
            x.f64Const(4);
            x.f64Mul();
          }
        });
        c.return_();
        c.end();
      }
      if (this.deps.bytesCtor !== undefined) {
        c.localGet(1);
        this.deps.lit(c, "constructor");
        c.call(this.deps.strEq());
        c.ifVoid();
        for (const [, code, name] of DynBuilder.TYPED_ELEMS) {
          c.localGet(E);
          c.i32Const(code);
          c.i32Eq();
          c.ifVoid();
          c.call(this.bytesCtorFn(name, 3));
          c.return_();
          c.end();
        }
        c.unreachable();
        c.end();
      }
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(IX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(IX);
      c.f64ConvertI32U();
      c.localGet(B);
      c.call(this.deps.bytesLen());
      c.f64Lt();
      c.ifVoid();
      for (const [elem, code] of DynBuilder.TYPED_ELEMS) {
        c.localGet(E);
        c.i32Const(code);
        c.i32Eq();
        c.ifVoid();
        this.boxNum(c, (x) => {
          x.localGet(B);
          x.localGet(IX);
          x.f64ConvertI32U();
          x.call(this.deps.typed!.get(elem));
        });
        c.return_();
        c.end();
      }
      c.end();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      for (const name of DynBuilder.TYPED_PROTO_FNS) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `'TypedArray.prototype.${name}' on a typed array held in a dynamic value is not supported yet`));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.globalGet(this.undefinedGlobal());
      this.mb.setBody(idx, [this.deps.bytesRefU8(), I32, I32], c.bytes());
    });
  }

  private static readonly TYPED_PROTO_FNS = [
    "at", "copyWithin", "entries", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex",
    "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "reduce", "reduceRight", "reverse",
    "set", "slice", "some", "sort", "subarray", "toLocaleString", "toReversed", "toSorted", "toString", "values",
    "with", "buffer", "byteOffset", "hasOwnProperty", "valueOf", "propertyIsEnumerable", "isPrototypeOf",
  ];

  private readonly bytesCtorFns = new Map<string, number>();

  /** %w.dyn.ctor:<Name>() -> dyn — the interned FUNC box a typed array's
   * (or a Buffer's) `constructor` reads as: Node's name and length, the
   * native-code ToString (S019), and a thunk that refuses by name — calling
   * or constructing through it is not modeled. One box per name, so two
   * reads compare `===`. */
  bytesCtorFn(name: string, arity: number): number {
    const hit = this.bytesCtorFns.get(name);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0); // ref.null $dyn
      w.sleb(this.dynT());
    });
    const idx = this.mb.declareFunc(this.mb.funcType([], [this.dynRef()]), `%w.dyn.ctor:${name}`);
    this.bytesCtorFns.set(name, idx);
    const thunk = this.deps.bytesCtor!.thunk();
    this.mb.declareFuncRef(thunk);
    const c = new Code();
    c.globalGet(g);
    c.refIsNull();
    c.ifVoid();
    this.boxFn(
      c,
      (x) => this.deps.lit(x, name),
      (x) => x.refFunc(thunk),
      -1,
      (x) => this.deps.lit(x, name),
      arity,
    );
    c.globalSet(g);
    c.end();
    c.globalGet(g);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** %w.dyn.urlHref(o) -> str — the URL's href (its ToString). */
  urlHref(): number {
    return this.cached("urlHref", [this.objRef()], [this.deps.strRef()], (idx) => {
      const href = this.deps.url!.getters.find(([n]) => n === "href")![1];
      const c = new Code();
      c.localGet(0);
      this.urlOf(c);
      c.call(href());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  private objRegexType: number | null = null;

  /** Unit F1: `$dynObjRegex <: $dynObj` — an island RegExp: an ordinary
   * (empty) OBJ payload, so own-key surfaces answer as for any object
   * (`Object.keys`, JSON's `{}`), carrying the compiled static regex. */
  objRegexT(): number {
    if (this.objRegexType !== null) return this.objRegexType;
    const objT = this.objT();
    const held = this.deps.regex!.reType();
    this.objRegexType = this.mb.subStructType(
      "dyn:objRegex",
      [
        // A subtype repeats its supertype's fields first.
        ...this.objBaseFields(),
        // Typed by what it holds: each payload subtype is its own singleton
        // recursion group, so two subtypes of one shape would canonicalize
        // to ONE type and a ref.test could not tell a URL from a RegExp.
        { storage: { kind: "ref", nullable: true, typeIndex: held }, mutable: false },
      ],
      objT,
    );
    return this.objRegexType;
  }

  /** Box the static regex ref the caller pushes as an island RegExp: the
   * value's own box (regexBox), so a regex shared into dynamic code is
   * one dynamic value however often it crosses. */
  boxRegex(c: Code, pushRe: (c: Code) => void): void {
    pushRe(c);
    c.call(this.regexBox());
  }

  /** %w.dyn.regexBox(re) -> dyn: the box cached on the regex value
   * (regex-value.ts dynBox), built at its first crossing. The box holds
   * the SAME regex — identity and lastIndex are the typed value's. */
  regexBox(): number {
    const reT = this.deps.regex!.reType();
    return this.cached("regexBox", [{ kind: "ref", nullable: true, typeIndex: reT }], [this.dynRef()], (idx) => {
      const c = new Code();
      const B = 1;
      // A RegExp-typed slot's undefined (S119) crosses as undefined.
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(reT, RE_F_DYN_BOX);
      c.localTee(B);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(B);
      c.refCast(this.dynT());
      c.return_();
      c.end();
      this.boxObj(c, (x) => {
        this.pushObjBase(x, OBJ_PROTO_PLAIN, false);
        x.localGet(0);
        x.structNew(this.objRegexT());
      });
      c.localSet(B);
      c.localGet(0);
      c.localGet(B);
      c.structSet(reT, RE_F_DYN_BOX);
      c.localGet(B);
      c.refCast(this.dynT());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  }

  /** Where island RegExps can exist: if the `$dyn` in local `d` (kind in
   * local `k`) is one, refuse the member write by name, push the enclosing
   * function's error answer and return. An island RegExp holds no own
   * members, so its readers stay exact. */
  regexWriteFence(c: Code, d: number, k: number, pushNull: (c: Code) => void): void {
    this.urlWriteFence(c, d, k, pushNull);
    if (!this.regexLive) return;
    c.localGet(k);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.objPayload(c, (x) => x.localGet(d));
    c.refTest(this.objRegexT());
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "assigning a member of an island RegExp is not supported yet"));
    pushNull(c);
    c.return_();
    c.end();
  }

  /** Unit I: the same fence for a URL held in a dynamic value — its
   * getters answer before the own table, so an own member (`u.href = …`
   * would land as one) would be shadowed silently. */
  urlWriteFence(c: Code, d: number, k: number, pushNull: (c: Code) => void): void {
    if (!this.urlLive) return;
    c.localGet(k);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.objPayload(c, (x) => x.localGet(d));
    c.refTest(this.objUrlT());
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "assigning a member of a URL held in a dynamic value is not supported yet"));
    pushNull(c);
    c.return_();
    c.end();
  }

  /** With an OBJ payload in local `o`, leaves i32: is it an island RegExp. */
  isRegexPayload(c: Code, o: number): void {
    c.localGet(o);
    c.refTest(this.objRegexT());
  }

  /** %w.dyn.regexOrNull(d) -> re: the compiled regex an island RegExp
   * holds, or null for any other dynamic value. */
  regexOrNull(): number {
    const reT = this.deps.regex!.reType();
    return this.cached("regexOrNull", [this.dynRef()], [{ kind: "ref", nullable: true, typeIndex: reT }], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      c.localTee(1);
      c.refTest(this.objRegexT());
      c.ifVoid();
      this.regexOf(c, 1);
      c.return_();
      c.end();
      c.end();
      c.refNull(reT);
      this.mb.setBody(idx, [this.objRef()], c.bytes());
    });
  }

  /** The static regex struct of an island RegExp payload in local `o`. */
  regexOf(c: Code, o: number): void {
    const rx = this.deps.regex!;
    c.localGet(o);
    c.refCast(this.objRegexT());
    c.structGet(this.objRegexT(), this.objPayloadSlot());
    c.refCast(rx.reType());
  }

  /** The RegExp.prototype members (functions and accessors) that a read
   * either answers (the accessors below) or fences by name. */
  private static readonly REGEX_ACCESSORS = new Map<string, string | null>([
    ["source", null], ["flags", null], ["global", "g"], ["ignoreCase", "i"], ["multiline", "m"],
    ["dotAll", "s"], ["unicode", "u"], ["sticky", "y"], ["hasIndices", "d"], ["unicodeSets", "v"],
  ]);
  private static readonly REGEX_PROTO_FNS = ["exec", "test", "toString", "compile"];

  /** %w.dyn.regexKey(o, key) -> dyn, or null when `key` is no RegExp
   * member (the caller then reads the own table): the accessors answer
   * from the compiled regex, `lastIndex` from the value's own live field
   * (the typed value's: a shared RegExp is one object), the prototype
   * functions fence by name. */
  regexKey(): number {
    return this.cached("regexKey", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const rx = this.deps.regex!;
      const reT = rx.reType();
      const c = new Code();
      for (const [name, ch] of DynBuilder.REGEX_ACCESSORS) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        if (ch === null) {
          this.boxStr(c, (x) => {
            this.regexOf(x, 0);
            x.structGet(reT, name === "source" ? 0 : 1);
          });
        } else {
          this.boxBool(c, (x) => {
            this.regexOf(x, 0);
            x.structGet(reT, 1);
            this.deps.lit(x, ch);
            x.f64Const(0);
            x.call(this.deps.strIndexOf());
            x.f64Const(0);
            x.f64Ge();
          });
        }
        c.return_();
        c.end();
      }
      c.localGet(1);
      this.deps.lit(c, "lastIndex");
      c.call(this.deps.strEq());
      c.ifVoid();
      this.boxNum(c, (x) => {
        this.regexOf(x, 0);
        x.structGet(reT, RE_F_LAST_INDEX);
      });
      c.return_();
      c.end();
      // `test` reads as its function value (regexMethodFn), so a
      // JavaScript source's `re.test(s)` — a read, then a call with `this`
      // the receiver — runs it.
      c.localGet(1);
      this.deps.lit(c, "test");
      c.call(this.deps.strEq());
      c.ifVoid();
      c.call(this.regexMethodFn("test"));
      c.return_();
      c.end();
      for (const name of DynBuilder.REGEX_PROTO_FNS) {
        if (name === "test") continue;
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `'RegExp.prototype.${name}' read as a value on an island value is not supported yet`));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.regexStr(o) -> str — `/source/flags`, RegExp.prototype.toString. */
  regexStr(): number {
    return this.cached("regexStr", [this.objRef()], [this.deps.strRef()], (idx) => {
      const reT = this.deps.regex!.reType();
      const c = new Code();
      this.deps.lit(c, "/");
      this.regexOf(c, 0);
      c.structGet(reT, 0);
      c.call(this.deps.concat());
      this.deps.lit(c, "/");
      c.call(this.deps.concat());
      this.regexOf(c, 0);
      c.structGet(reT, 1);
      c.call(this.deps.concat());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  private objLinkedType: number | null = null;
  private tplType: number | null = null;

  /** `$dynObjLinked <: $dynObj` — the OBJ payload with a prototype link. */
  objLinkedT(): number {
    if (this.objLinkedType !== null) return this.objLinkedType;
    const objT = this.objT();
    const entries = this.entriesArrayType();
    this.objLinkedType = this.mb.subStructType(
      "dyn:objLinked",
      [
        ...this.objBaseFields(),
        { storage: this.dynRef(), mutable: this.objModelLive },
        ...(this.objModelLive
          ? [
              { storage: { kind: "ref" as const, nullable: true, typeIndex: entries }, mutable: true },
              { storage: I32, mutable: true },
              { storage: I32, mutable: true },
            ]
          : []),
      ],
      objT,
      // non-final: an untyped Map/WeakMap/WeakSet payload (objBuiltinT)
      // extends the linked payload where the object model is live
      false,
    );
    return this.objLinkedType;
  }

  /** The linked payload's prototype field (after the `$dynObj` fields);
   * the object-model fields follow it. */
  olProto(): number {
    return this.objBaseCount();
  }

  /** A fresh empty linked OBJ payload whose prototype box (an OBJ box)
   * the caller pushes; `shaped` false for an exotic payload (an error
   * prototype). A shaped one starts at its prototype's root (U8d,
   * shapes.ts protoRoot), which also marks the prototype as one; so
   * `pushProto` runs twice when `shaped` and must be a plain read. */
  pushNewLinkedObj(c: Code, pushProto: (c: Code) => void, shaped = true): void {
    this.pushObjBaseWith(c, OBJ_PROTO_PLAIN, (x) => {
      if (!shaped) {
        x.refNull(this.shapes.shapeT());
        return;
      }
      pushProto(x);
      x.call(this.shapes.protoRootOf());
    });
    pushProto(c);
    this.pushOmTail(c);
    c.structNew(this.objLinkedT());
  }

  /** The object-model fields of a fresh linked payload (no hidden keys,
   * extensible). */
  private pushOmTail(c: Code): void {
    if (!this.objModelLive) return;
    c.refNull(this.entriesArrayType());
    c.i32Const(0);
    c.i32Const(0);
  }

  /* ── GH #183/#185: untyped Map / WeakMap / WeakSet ───────────────────
   *
   * An untyped JavaScript `new Map()` / `new WeakMap()` / `new WeakSet()`
   * is the board #218 container object (an OBJ payload whose proto code
   * names the class; its own entries are the program's own properties)
   * carrying the typed table that holds its entries: `$dynObjBuiltin`, a
   * subtype of the module's OBJ payload (the linked one where the object
   * model is live) with one more field, the table (a map<dyn, dyn> for a
   * Map or WeakMap, a set<dyn> for a WeakSet). Its methods dispatch on it
   * (invoke), `size` reads it (keyGet), and the readers that show a Map's
   * entries — iteration, inspection, structuredClone — walk it. */

  private objBuiltinType: number | null = null;

  get builtinTablesLive(): boolean {
    return this.deps.builtinTables !== undefined;
  }

  objBuiltinT(): number {
    if (this.objBuiltinType !== null) return this.objBuiltinType;
    const entries = this.entriesArrayType();
    const linked = this.objModelLive;
    const base = linked ? this.objLinkedT() : this.objT();
    this.objBuiltinType = this.mb.subStructType(
      "dyn:objBuiltin",
      [
        ...this.objBaseFields(),
        ...(linked
          ? [
              { storage: this.dynRef(), mutable: true } as FieldType,
              { storage: { kind: "ref" as const, nullable: true, typeIndex: entries }, mutable: true } as FieldType,
              { storage: I32, mutable: true } as FieldType,
              { storage: I32, mutable: true } as FieldType,
            ]
          : []),
        { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      ],
      base,
    );
    return this.objBuiltinType;
  }

  /** The table field of `$dynObjBuiltin`. */
  private builtinTableField(): number {
    return this.objBaseCount() + (this.objModelLive ? 4 : 0);
  }

  /** A fresh container OBJ payload with proto code `proto` over the table
   * the caller pushes. */
  pushNewBuiltinObj(c: Code, proto: number, pushTable: (c: Code) => void): void {
    this.pushObjBase(c, proto, false);
    if (this.objModelLive) {
      c.refNull(this.dynT());
      this.pushOmTail(c);
    }
    pushTable(c);
    c.structNew(this.objBuiltinT());
  }

  /** From the `$dyn` box in local `d`, the map<dyn, dyn> table of an
   * untyped Map or WeakMap, or null (not one). */
  builtinMapOf(c: Code, d: number): void {
    c.localGet(d);
    c.call(this.builtinTableFn());
    c.refCastNull(this.deps.builtinTables!.mapT());
  }

  /** ... the set<dyn> table of an untyped WeakSet, or null. */
  builtinSetOf(c: Code, d: number): void {
    c.localGet(d);
    c.call(this.builtinTableFn());
    c.refCastNull(this.deps.builtinTables!.setT());
  }

  /** The proto code of the container in local `d` (0 when `d` is no
   * untyped container). */
  builtinProtoOf(c: Code, d: number): void {
    c.localGet(d);
    c.call(this.builtinOf());
  }

  /** %w.dyn.builtinTable(d) → eqref: the container's table, or null. */
  private builtinTableFn(): number {
    return this.cached("builtinTable", [this.dynRef()], [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult({ kind: "ref", nullable: true, typeIndex: EQ_HEAP });
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refTest(this.objBuiltinT());
      c.ifResult({ kind: "ref", nullable: true, typeIndex: EQ_HEAP });
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.objBuiltinT());
      c.structGet(this.objBuiltinT(), this.builtinTableField());
      c.else_();
      c.refNull(EQ_HEAP);
      c.end();
      c.else_();
      c.refNull(EQ_HEAP);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** `$dynTpl <: $dyn` — an ARR box with its `raw` companion. */
  tplT(): number {
    if (this.tplType !== null) return this.tplType;
    const dynT = this.dynT();
    this.tplType = this.mb.subStructType(
      "dyn:tpl",
      [
        { storage: I32, mutable: false },
        { storage: F64, mutable: false },
        { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
        { storage: this.dynRef(), mutable: false },
      ],
      dynT,
    );
    return this.tplType;
  }

  /** The accessor cell for the getter FUNC box the caller pushes. */
  pushAccessorCell(c: Code, pushGetter: (c: Code) => void): void {
    c.i32Const(DK.JSVAL);
    c.f64Const(0);
    pushGetter(c);
    c.structNew(this.dynT());
  }

  /** %w.dyn.protoOf(obj) → the prototype box of a linked OBJ payload, or
   * null for an unlinked one. */
  protoOf(): number {
    return this.cached("protoOf", [this.objRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.refTest(this.objLinkedT());
      c.ifResult(this.dynRef());
      c.localGet(0);
      c.refCast(this.objLinkedT());
      c.structGet(this.objLinkedT(), this.olProto());
      c.else_();
      c.refNull(this.dynT());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.callGetter(recv, cell) → the getter's answer with `this` =
   * recv, or null with its exception pending. */
  callGetter(): number {
    return this.cached("callGetter", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const R = 2;
      if (this.objModelLive) {
        // Units U3 + U4: a setter-only accessor reads undefined.
        c.localGet(1);
        c.structGet(this.dynT(), DYN_REF);
        c.refCast(this.dynT());
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
      }
      c.localGet(0);
      c.call(this.thisPush());
      c.localGet(1);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.dynT());
      this.pushNewArr(c);
      this.deps.lit(c, "getter");
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.objGetRaw(obj, key) — objGet's own-member scan with an
   * accessor cell answered AS the cell (objGet itself refuses one in a
   * module that can build it). The same function as objGet elsewhere. */
  objGetRaw(): number {
    if (!this.accessorsLive) return this.objGet();
    return this.cached("objGetRaw", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => this.emitObjGetBody(idx));
  }

  /** The member lookup keyGet, invoke, keySet and `in` share: own entry,
   * then (where links exist) each prototype's, answering the raw member
   * (an accessor cell stays a cell) or null. */
  memberLookup(): number {
    if (!this.protoLinkLive) return this.objGetRaw();
    return this.cached("chainGet", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const V = 2;
      const P = 3;
      c.block();
      c.loop();
      c.localGet(0);
      c.localGet(1);
      c.call(this.objGetRaw());
      c.localTee(V);
      c.refIsNull();
      c.i32Eqz();
      c.brIf(1);
      if (this.objModelLive) {
        // Units U3 + U4: the chain ends at a null or Object.prototype link.
        this.boxObj(c, (x) => x.localGet(0));
        c.call(this.om.protoBox());
      } else {
        c.localGet(0);
        c.call(this.protoOf());
      }
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(P));
      c.localSet(0);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [this.dynRef(), this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.objCreate(proto) → the island's `Object.create(proto)`, or
   * null with an error pending:
   *   - null: a fresh null-prototype object (the existing OBJ flag);
   *   - a plain object (or a linked one): a fresh LINKED object;
   *   - a primitive or undefined: V8's TypeError, "Object prototype may
   *     only be an Object or null: " and the value's ToString (measured:
   *     `undefined`, `42`, `abc`, `true`, `0` for -0, the empty string);
   *   - any other prototype — a null-prototype object or a built-in
   *     container stand-in (the chain would not end at Object.prototype),
   *     an array, a function, bytes, a promise, a handle — a named Error:
   *     reads through it are not modeled. */
  objCreate(): number {
    return this.cached("objCreate", [this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const MSG = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "Object.create over");
      this.symFence(c, K, "Object.create over");
      this.arm(c, K, [DK.NULL], () => this.boxObj(c, (x) => this.pushNewObj(x, true)));
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.structGet(this.objT(), OBJ_PROTO);
        c.i32Const(OBJ_PROTO_PLAIN);
        c.i32Ne();
        if (this.regexLive) {
          // Unit F1: an island RegExp is a built-in stand-in too (its
          // accessors would read a non-RegExp receiver).
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.i32Or();
        }
        if (this.urlLive) {
          // Unit I: so is a URL (its getters would read a non-URL receiver).
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objUrlT());
          c.i32Or();
        }
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "Object.create over a null-prototype or built-in object on the island is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.boxObj(c, (x) => this.pushNewLinkedObj(x, (y) => y.localGet(0)));
      });
      this.arm(c, K, [DK.UNDEF, DK.BOOL, DK.NUM, DK.STR], () => {
        this.deps.lit(c, "Object prototype may only be an Object or null: ");
        c.localGet(0);
        c.call(this.toStr());
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
        c.refNull(dynT);
      });
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "Object.create over an array, function, bytes, promise or handle prototype on the island is not supported yet"));
      c.refNull(dynT);
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  }

  /** The named uncaught refusal of an accessor at a reader that cannot run
   * it (never returns). Only where accessors are live. */
  refuseAccessor(c: Code): void {
    const acc = this.deps.accessors;
    if (acc === undefined) throw new Error("wasm dyn builder: refuseAccessor without live accessors");
    acc.refuse(c);
  }

  /** With a raw entry VALUE on the stack: where accessors are live, the
   * named uncaught refusal when it is an accessor cell (a reader that
   * cannot run a getter — the typed conversion walkers, option records,
   * the assert renderer), else the value itself. Nothing elsewhere. */
  guardCell(c: Code): void {
    if (!this.accessorsLive) return;
    c.call(
      this.cached("cellGuard", [this.dynRef()], [this.dynRef()], (idx) => {
        const x = new Code();
        x.localGet(0);
        this.isAccessorCell(x);
        x.ifVoid();
        this.refuseAccessor(x);
        x.unreachable();
        x.end();
        x.localGet(0);
        this.mb.setBody(idx, [], x.bytes());
      }),
    );
  }

  /** With a member value on the stack, leaves i32: is it an accessor cell.
   * Only meaningful where accessors are live. */
  isAccessorCell(c: Code): void {
    if (this.typedLive) {
      // Unit I: a dynamic typed array is also JSVAL-tagged; a cell is the
      // one whose ref is a (FUNC) `$dyn` box.
      c.call(
        this.cached("isCell", [this.dynRef()], [I32], (idx) => {
          const x = new Code();
          x.localGet(0);
          x.structGet(this.dynT(), DYN_KIND);
          x.i32Const(DK.JSVAL);
          x.i32Eq();
          x.ifResult(I32);
          x.localGet(0);
          x.structGet(this.dynT(), DYN_REF);
          x.refTest(this.dynT());
          x.else_();
          x.i32Const(0);
          x.end();
          this.mb.setBody(idx, [], x.bytes());
        }),
      );
      return;
    }
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.JSVAL);
    c.i32Eq();
  }

  /** With a raw member (non-null) in local `m` and the receiver in local
   * `recv`: replace an accessor cell in `m` by the getter's answer,
   * returning `nullAnswer` (pushed by the caller's callback) from the
   * enclosing function when the getter throws. Nothing where accessors
   * are not live. */
  resolveCellInto(c: Code, recv: number, m: number, returnPending: (c: Code) => void): void {
    if (!this.accessorsLive) return;
    c.localGet(m);
    this.isAccessorCell(c);
    c.ifVoid();
    c.localGet(recv);
    c.localGet(m);
    c.call(this.callGetter());
    c.localTee(m);
    c.refIsNull();
    c.ifVoid();
    returnPending(c);
    c.return_();
    c.end();
    c.end();
  }

  /* ── the BYTES payload (increment 18 stage C) ──────────────────────────
   * `$dynBytes` — { bytes: bytes<u8> ref, isBuffer: i32 } — mirrors
   * `$dynObj`'s shape exactly (a payload struct wrapping the real value
   * plus a flag). Unlike every OTHER composite payload, this one ALIASES:
   * `bytes` holds the SAME `$bytes` struct reference the source value
   * already had, never a copy (SEMANTICS.md S014's registered bytes
   * exception — acyclic-by-construction, so the cycle-safety argument
   * that keeps every OTHER composite copying does not apply here). ───── */

  /** `$dynBytes`'s struct type — const fields (construction-complete like
   * `$dyn` itself; nothing here ever needs a write after `struct.new`,
   * since the flag is fixed at crossing time and the aliased ref never
   * changes identity). */
  bytesPayloadT(): number {
    this.bytesPayloadType ??= this.mb.openStructType("dyn:bytes", [
      { storage: this.deps.bytesRefU8(), mutable: false },
      { storage: I32, mutable: false },
    ]);
    return this.bytesPayloadType;
  }

  bytesPayloadRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.bytesPayloadT() };
  }

  /** A fresh BYTES payload wrapping the ALIASED `$bytes` ref the caller
   * pushes — PUSH ORDER: (bytesRef, isBuffer already pushed by caller as
   * i32). No copy anywhere in this file; the copy-vs-alias decision was
   * already made by the caller choosing what to push. */
  pushNewBytesPayload(c: Code, pushBytes: (c: Code) => void, pushIsBuffer: (c: Code) => void): void {
    pushBytes(c);
    pushIsBuffer(c);
    c.structNew(this.bytesPayloadT());
  }

  /** Wrap a BYTES payload the caller pushes into a DK.BYTES box. */
  boxBytes(c: Code, pushPayload: (c: Code) => void): void {
    c.i32Const(DK.BYTES);
    c.f64Const(0);
    pushPayload(c);
    c.structNew(this.dynT());
  }

  /** From a `$dyn` the caller pushes, its BYTES payload struct (the
   * `{bytes, isBuffer}` wrapper — NOT the `$bytes` ref itself; callers
   * needing the raw bytes value chain through `bytesPayloadBytes` too). */
  bytesPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.bytesPayloadT());
  }

  /** From a `$dyn` the caller pushes, the ALIASED `$bytes` ref directly —
   * the extraction-direction helper (`dynMatch`/`dynCheck`'s bytes<u8>
   * arm): both directions of the boundary alias, so this returns the
   * SAME reference `dynFrom` originally boxed, not a fresh struct. */
  bytesPayloadBytes(c: Code, pushDyn: (c: Code) => void): void {
    this.bytesPayload(c, pushDyn);
    c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_REF);
  }

  /** The `$bytes` ref's element count as i32 — `deps.bytesLen` returns
   * f64 (typedarrays.ts's own convention), truncated back down for the
   * i32 index-bound comparisons every caller here needs. Public: json.ts's
   * dyn-root stringify walk needs the same bound. */
  bytesLenI32(c: Code, pushBytes: (c: Code) => void): void {
    pushBytes(c);
    c.call(this.deps.bytesLen());
    c.i32TruncF64S();
  }

  /** %w.vec.push1:dyn — the ARR builders' append. */
  arrPush(): number {
    return this.deps.arrPush();
  }

  /** %w.dyn.objGet(obj, key) → the member, or NULL when absent — the
   * linear scan of `scr_dyn_obj_get`. A null answer is what the record
   * walkers test for (C's `if (!m)`), and kindName renders it
   * "undefined", so a missing member reports exactly like a present
   * undefined one. In a module that can build an island accessor (unit
   * A2), a member that is an accessor cell refuses by name here — this is
   * the reader the option records, the error encoding and the typed
   * conversions share, none of which can run a getter; the readers that
   * can go through `objGetRaw`. */
  objGet(): number {
    return this.cached("objGet", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const acc = this.deps.accessors;
      if (acc !== undefined) {
        const c = new Code();
        const V = 2;
        c.localGet(0);
        c.localGet(1);
        c.call(this.objGetRaw());
        c.localTee(V);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(V);
        this.isAccessorCell(c);
        c.ifVoid();
        acc.refuse(c);
        c.unreachable();
        c.end();
        c.end();
        c.localGet(V);
        this.mb.setBody(idx, [this.dynRef()], c.bytes());
        return;
      }
      this.emitObjGetBody(idx);
    });
  }

  private emitObjGetBody(idx: number): void {
    if (this.objModelLive) {
      // Units U3 + U4: an own key lives in either table.
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.om.ownEntry());
      c.localTee(2);
      c.refIsNull();
      c.ifResult(this.dynRef());
      c.refNull(this.dynT());
      c.else_();
      c.localGet(2);
      c.structGet(this.entryT(), ENTRY_VALUE);
      c.end();
      this.mb.setBody(idx, [this.entryRef()], c.bytes());
      return;
    }
    {
      const objT = this.objT();
      const entries = this.entriesArrayType();
      const entryT = this.entryT();
      const c = new Code();
      const I = 2;
      const N = 3;
      const E = 4;
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(1);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.refNull(this.dynT());
      this.mb.setBody(idx, [I32, I32, this.entryRef()], c.bytes());
    }
  }

  /** %w.dyn.objPut(obj, key, value) — `scr_dyn_obj_put` ported, LATER
   * DUPLICATES WIN: an existing key has its VALUE replaced in place and
   * the surviving entry keeps its ORIGINAL key string (C frees the new
   * key buffer and leaves `e->key` alone; we simply never store the new
   * one). Otherwise the entry appends, growing `cap ? cap * 2 : 4`. */
  objPut(): number {
    if (this.objModelLive) {
      return this.cached("objPut", [this.objRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
        // Units U3 + U4: an existing key (either table) keeps its entry.
        const c = new Code();
        c.localGet(0);
        c.localGet(1);
        c.call(this.om.ownEntry());
        c.localTee(3);
        c.refIsNull();
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.localGet(2);
        c.call(this.objAppend());
        c.else_();
        this.shapes.emitReplace(c, 0, 2);
        c.localGet(3);
        c.localGet(2);
        c.structSet(this.entryT(), ENTRY_VALUE);
        c.end();
        this.mb.setBody(idx, [this.entryRef()], c.bytes());
      });
    }
    return this.objPutBody("objPut", true);
  }

  /** %w.dyn.objAppend(obj, key, value) — objPut's append alone (the key is
   * known absent). */
  objAppend(): number {
    return this.objPutBody("objAppend", false);
  }

  private objPutBody(name: string, scan: boolean): number {
    return this.cached(name, [this.objRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const objT = this.objT();
      const entries = this.entriesArrayType();
      const entryT = this.entryT();
      const c = new Code();
      const I = 3;
      const N = 4;
      const E = 5;
      const NB = 6;
      const SH = 7;
      // the store's reserved-key check (storeKeyGuard)
      this.storeKeyGuard(c, (x) => x.localGet(1));
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      if (scan) {
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(1);
      c.call(this.deps.strEq());
      c.ifVoid();
      // Replace the VALUE; the entry keeps the key it was created with.
      this.shapes.emitReplace(c, 0, 2);
      c.localGet(E);
      c.localGet(2);
      c.structSet(entryT, ENTRY_VALUE);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      }
      // U8b: the shape walks to the key's child (or drops to dictionary
      // mode), and a shaped append stores the child's canonical key.
      this.shapes.emitAppend(c, 0, 1, 2, SH);
      this.emitEntryPush(c, 0, N, 1, 2, NB);
      this.mb.setBody(
        idx,
        [I32, I32, this.entryRef(), { kind: "ref", nullable: true, typeIndex: entries }, this.shapes.shapeRef()],
        c.bytes(),
      );
    });
  }

  /** The append of objPutBody, for a key known absent and the shape
   * already walked: with the payload in local `obj`, its length in local
   * `n`, the key in local `key` and the value in local `value`, grows the
   * table when it is full (C's `cap ? cap * 2 : 4`) and stores the entry
   * at `n`. `nb` is a scratch local of the nullable entries array. Shared
   * with the U8c append cache (ic-write.ts), so both grow alike. */
  emitEntryPush(c: Code, obj: number, n: number, key: number, value: number, nb: number): void {
    const objT = this.objT();
    const entries = this.entriesArrayType();
    const entryT = this.entryT();
    // Append. Capacity is the buffer's length; C starts at 4 and
    // doubles, and a null buffer is the "no capacity yet" state.
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(1); // no buffer yet — C's `cap == 0`
    c.else_();
    c.localGet(n);
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.arrayLen();
    c.i32GeU();
    c.end();
    c.ifVoid();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(4);
    c.else_();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.arrayLen();
    c.i32Const(2);
    c.i32Mul();
    c.end();
    c.arrayNewDefault(entries);
    c.localSet(nb);
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(nb);
    c.i32Const(0);
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.i32Const(0);
    c.localGet(n);
    c.arrayCopy(entries, entries);
    c.end();
    c.localGet(obj);
    c.localGet(nb);
    c.structSet(objT, OBJ_ENTRIES);
    c.end();
    c.localGet(obj);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(n);
    c.localGet(key);
    c.localGet(value);
    c.structNew(entryT);
    c.arraySet(entries);
    c.localGet(obj);
    c.localGet(n);
    c.i32Const(1);
    c.i32Add();
    c.structSet(objT, OBJ_LEN);
    // U8d: a new key on a prototype moves the prototype epoch.
    this.protoIc.emitBump(c, (x) => x.localGet(obj));
  }

  /* ── the FUNC payload ───────────────────────────────────────────────── */

  /** The uniform call-glue signature every emitted thunk has: the boxed
   * closure (as `eq`, cast back inside), the argument vector, answering an
   * owned dyn. C's `ScrDynThunk` with the (args, argc) pair collapsed into
   * the vector that already carries its own length. A mismatch leaves the
   * catchable path-annotated TypeError pending and answers null, exactly
   * C's contract. */
  thunkSig(): number {
    this.thunkSigType ??= this.mb.funcType(
      [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, this.arrRef()],
      [this.dynRef()],
    );
    return this.thunkSigType;
  }

  /** `$dynFn` — the FUNC payload. Keyed by MEANING like `$dyn` itself:
   * a later `ref.cast` has to be able to name this struct alone. */
  fnT(): number {
    this.fnType ??= this.mb.openStructType("dyn:fn", this.fnFields());
    return this.fnType;
  }

  /** `$dynFn`'s fields (FN_CLOS .. FN_PROTO), which its subtypes repeat
   * first (U8e ic-call.ts `$dynFnDirect<N>`). */
  fnFields(): FieldType[] {
    return [
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: this.thunkSig() }, mutable: false },
      { storage: I32, mutable: false },
      { storage: this.deps.strRef(), mutable: false },
      { storage: I32, mutable: false },
      { storage: this.deps.strRef(), mutable: false },
      { storage: I32, mutable: false },
    ];
  }

  fnRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.fnT() };
  }

  /** Wrap a `$dynFn` payload the caller pushes into a FUNC box. */
  boxFunc(c: Code, pushFn: (c: Code) => void): void {
    c.i32Const(DK.FUNC);
    c.f64Const(0);
    pushFn(c);
    c.structNew(this.dynT());
  }

  /** From a `$dyn` the caller pushes, its FUNC payload. */
  fnPayload(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.fnT());
  }

  /** In a keyGet over the FUNC box in local 0: a call-time fence stub
   * with no visible definition (FN_PROTO_STUB) stops by name rather than
   * answer its stand-in `what`. */
  stubFence(c: Code, what: string, pushFn: (c: Code) => void = (x) => x.localGet(0)): void {
    this.fnPayload(c, pushFn);
    c.structGet(this.fnT(), FN_PROTO);
    c.i32Const(FN_PROTO_STUB);
    c.i32And();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, `a function that cannot run in this build (a call through it stops by name) whose definition this build cannot see: its ${what} is not supported yet`));
    c.unreachable();
    c.end();
  }

  /** Build the whole FUNC box from its five operands —
   * `scr_dyn_new_func`. The CLOSURE the caller pushes must be the boxed
   * value's OWN closure (the interned per-function global, or the
   * capturing env's `struct.new`), never the calling ABI's dead
   * `ref.null` argument: FN_CLOS is `eq`, `ref.eq(null, null)` is TRUE,
   * and two functions boxed with a null closure would answer `f === g`
   * true. C is immune because a ScrClosure is always a real pointer; here
   * the discipline is the caller's. `pushName` pushes NULL for an
   * anonymous value — never the empty string, which keyGet's `name` arm
   * substitutes at READ time (C's `d->v.fn.name ? : ""`). `direct`
   * (U8e, ic-call.ts) makes the box a `$dynFnDirect<N>` carrying that
   * direct thunk. */
  boxFn(
    c: Code,
    pushClos: (c: Code) => void,
    pushThunk: (c: Code) => void,
    sig: number,
    pushName: (c: Code) => void,
    arity: number | ((c: Code) => void),
    pushSrc?: (c: Code) => void,
    pushProto?: (c: Code) => void,
    direct?: { type: number; push: (c: Code) => void },
  ): void {
    this.boxFunc(c, (x) => {
      pushClos(x);
      pushThunk(x);
      x.i32Const(sig);
      pushName(x);
      if (typeof arity === "number") x.i32Const(arity);
      else arity(x);
      if (pushSrc !== undefined) pushSrc(x);
      else x.refNull(this.deps.strType());
      if (pushProto !== undefined) pushProto(x);
      else x.i32Const(0);
      // U8e: a box with a direct entry is the `$dynFnDirect<N>` subtype,
      // its direct thunk after the `$dynFn` fields (ic-call.ts).
      if (direct !== undefined) {
        direct.push(x);
        x.structNew(direct.type);
      } else {
        x.structNew(this.fnT());
      }
    });
  }

  /** %w.dyn.call(d, args, what) → the call's result — `scr_dyn_call`
   * ported. A non-FUNC callee throws Node's catchable
   * "<what> is not a function" (SEMANTICS.md S018: `what` is the source
   * spelling the lowering threaded through, which V8 re-renders from its
   * own AST for a few shapes); a FUNC callee dispatches through its boxed
   * thunk, which owns the per-argument validation because it is the piece
   * compiled per SIGNATURE. Args ride the vector the caller built; a null
   * answer means the thunk left an exception pending, exactly C's
   * contract.
   *
   * PLACEHOLDER RESCUE (increment 21 stage B review watch item): a FUNC
   * value CAN be a `nativeMethodPlaceholderHelper` placeholder — one of
   * the six Number.prototype names extracted via destructuring
   * (`const { toFixed } = 5;`), which is a real FUNC box with a NULL
   * thunk (its whole reason to be a placeholder rather than a real
   * closure). Calling it via the ORIGINAL `callRef` path unconditionally
   * would `call_ref` a null reference — a bare wasm trap where Node
   * either produces real output (`.call`/`.apply` with a Number `this`,
   * 2084's own corpus need) or throws a real, catchable, EXACT-message
   * TypeError (a bare/mismatched-receiver call — oracle-measured,
   * scratchpad/oracle2/watch-item.mjs + placeholder-six.mjs: uniformly
   * "Number.prototype.<name> requires that 'this' be a Number" for all
   * six names). getProp's OWN dispatch helper already fences every OTHER
   * prototype's members at the READ, before a placeholder could ever be
   * minted (F1/F2's own doc) — so a null-thunk FUNC reaching here is
   * ALWAYS one of exactly these six names; the dispatch below does not
   * need to handle any other prototype. */
  callFn(): number {
    return this.cached(
      "call",
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const fnT = this.fnT();
        const dynRef = this.dynRef();
        const strRef = this.deps.strRef();
        const thunkRef: ValType = { kind: "ref", nullable: true, typeIndex: this.thunkSig() };
        const c = new Code();
        const MSG = 3;
        const THUNK = 4;
        const NAME = 5;
        const RECV = 6;
        const ARG0 = 7;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Ne();
        c.ifVoid();
        c.localGet(2);
        this.deps.lit(c, " is not a function");
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(fnT, FN_THUNK);
        c.localTee(THUNK);
        c.refIsNull();
        c.ifResult(dynRef);
        {
          // A constructor read off a dynamic value (SIG -2, the emitter's
          // ctorGetHelper — an error's class, Number, String, Boolean,
          // Array): a name-carrying stand-in, not callable here.
          // SIG -3: the same stand-in for a class Node defines in JavaScript.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_SIG);
          c.i32Const(-2);
          c.i32Eq();
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_SIG);
          c.i32Const(-3);
          c.i32Eq();
          c.i32Or();
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "calling a constructor read from a dynamic value (`x.constructor`) is not supported yet on the wasm lane"));
          c.refNull(dynT);
          c.return_();
          c.end();
          // A placeholder (nativeMethodPlaceholderHelper's null-thunk
          // FUNC): FN_NAME carries the extracted Number.prototype name
          // directly (a plain strRef field, set to the same value as
          // FN_CLOS for exactly this reason). getProp's own dispatch
          // fences every OTHER prototype's members before a placeholder
          // could ever be minted, so this is always one of the six.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_NAME);
          c.localSet(NAME);
          c.call(this.thisGet());
          c.localSet(RECV);
          // arg 0 (the ONLY argument any modeled name here reads),
          // undefined past the end.
          c.localGet(1);
          c.structGet(this.deps.arrVec().struct, VEC_LEN);
          c.i32Eqz();
          c.ifResult(dynRef);
          c.globalGet(this.undefinedGlobal());
          c.else_();
          this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
          c.end();
          c.localSet(ARG0);
          c.localGet(RECV);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.NUM);
          c.i32Eq();
          c.ifResult(dynRef);
          {
            c.localGet(NAME);
            this.deps.lit(c, "toFixed");
            c.call(this.deps.strEq());
            c.ifResult(dynRef);
            this.boxStr(c, (x) => {
              x.localGet(RECV);
              x.structGet(dynT, DYN_NUM);
              x.localGet(ARG0);
              // Full ToNumber (review round 1, SB4) — the SAME coercion
              // the invoke() ladder's own toFixed call site now applies,
              // for the SAME reason: a non-NUM argument (a string digits
              // count, `undefined` past the end) is a real shape, not
              // just an unmeasured one.
              x.call(this.deps.jsToNumber());
              x.call(this.deps.toFixed());
            });
            c.else_();
            {
              c.localGet(NAME);
              this.deps.lit(c, "toString");
              c.call(this.deps.strEq());
              c.ifResult(dynRef);
              this.boxStr(c, (x) => {
                x.localGet(RECV);
                x.structGet(dynT, DYN_NUM);
                x.call(this.deps.f64ToStr());
              });
              c.else_();
              {
                c.localGet(NAME);
                this.deps.lit(c, "valueOf");
                c.call(this.deps.strEq());
                c.ifResult(dynRef);
                c.localGet(RECV);
                c.else_();
                {
                  // toPrecision (INC-25 P4, CP1 ack R11): ROUTED, closing
                  // what WAS S043 (c)'s own example (`toPrecision.call(5,
                  // 3)`) before this pass narrowed that bullet's clause to
                  // {toLocaleString, toExponential} — toPrecision no
                  // longer belongs there. ARG0 undefined -> f64ToStr(x)
                  // (`toPrecision.call(5)`
                  // = "5"), the SAME rule the invoke ladder's own
                  // undefined-p check applies; else ToNumber(ARG0) then
                  // the shared helper.
                  c.localGet(NAME);
                  this.deps.lit(c, "toPrecision");
                  c.call(this.deps.strEq());
                  c.ifResult(dynRef);
                  this.boxStr(c, (x) => {
                    x.localGet(ARG0);
                    x.structGet(dynT, DYN_KIND);
                    x.i32Const(DK.UNDEF);
                    x.i32Eq();
                    x.ifResult(strRef);
                    x.localGet(RECV);
                    x.structGet(dynT, DYN_NUM);
                    x.call(this.deps.f64ToStr());
                    x.else_();
                    x.localGet(RECV);
                    x.structGet(dynT, DYN_NUM);
                    x.localGet(ARG0);
                    x.call(this.deps.jsToNumber());
                    x.call(this.deps.toPrecision());
                    x.end();
                  });
                  c.else_();
                  // Unmodeled NAME (toLocaleString/toExponential — R11:
                  // BOTH toExponential spellings stay fenced this pass,
                  // "not built this pass", not "the path always passes
                  // digits" — the zero-arg spelling IS the digit-free
                  // form P4 builds for the static key and COULD be
                  // routed; not done because no corpus program reaches
                  // either spelling here), but `this` genuinely IS a
                  // Number here (review round 1, SB10 — sbF1b): Node
                  // does NOT throw for `Number.prototype.toPrecision.
                  // call(5)` — that case is handled above now — so the
                  // "requires that 'this' be a Number" text would be a
                  // FALSE CLAIM about a receiver that is exactly right
                  // for whatever remains unmodeled. An honest "not
                  // supported yet" instead — this file's own S023-style
                  // wording, matching `throwUnsupported`'s pattern in
                  // the `invoke` ladder above.
                  this.pushUnmodeledNumberMethodFence(c, NAME, MSG);
                  c.end();
                }
                c.end();
              }
              c.end();
            }
            c.end();
          }
          c.else_();
          // `this` is NOT a Number (the bare/mismatched-receiver call) —
          // Node's own exact, uniform text for all six placeholder names.
          this.pushPlaceholderFence(c, NAME, MSG);
          c.end();
        }
        c.else_();
        {
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(fnT, FN_CLOS);
          c.localGet(1);
          c.localGet(THUNK);
          c.callRef(this.thunkSig());
        }
        c.end();
        this.mb.setBody(idx, [strRef, thunkRef, strRef, dynRef, dynRef], c.bytes());
      },
    );
  }

  /** The runtime fence for a placeholder called with a non-Number `this`
   * (the bare/mismatched-receiver call) — Node's own uniform, CORRECT
   * message: oracle-measured, ALL SIX names share the identical
   * "Number.prototype.<name> requires that 'this' be a Number" shape
   * (scratchpad/oracle2/placeholder-six.mjs) — built from the RUNTIME
   * name rather than six per-name compile-time strings. `msgLocal` is
   * the CALLER's own scratch local (this function has no locals of its
   * own — it only emits into whichever body is currently being built).
   * Review round 1, SB10: this text is ONLY correct for a genuinely
   * wrong receiver — see `pushUnmodeledNumberMethodFence` for the
   * SIBLING case (right receiver, unimplemented name) this used to
   * conflate with it. */
  private pushPlaceholderFence(c: Code, nameLocal: number, msgLocal: number): void {
    this.deps.lit(c, "Number.prototype.");
    c.localGet(nameLocal);
    c.call(this.deps.concat());
    this.deps.lit(c, " requires that 'this' be a Number");
    c.call(this.deps.concat());
    c.localSet(msgLocal);
    this.deps.throwTypeError(c, (x) => x.localGet(msgLocal));
    c.refNull(this.dynT());
  }

  /** The "not supported yet" fence for an UNMODELED placeholder name
   * (toLocaleString/toExponential/toPrecision — no measured need) called
   * with a `this` that genuinely IS a Number (review round 1, SB10,
   * sbF1b) — oracle-measured: `Number.prototype.toPrecision.call(5)`
   * does NOT throw in Node (it answers "5"), so `pushPlaceholderFence`'s
   * "requires that 'this' be a Number" text was a FALSE CLAIM about a
   * receiver this tier simply has no implementation for yet. This is
   * this file's own S023-style wording (the `invoke` ladder's
   * `throwUnsupported`, same shape, a plain catchable Error rather than
   * a TypeError so a `catch (e) { e instanceof TypeError }` handler does
   * not mistake a missing feature for the real thing). */
  private pushUnmodeledNumberMethodFence(c: Code, nameLocal: number, msgLocal: number): void {
    this.deps.lit(c, "'Number.prototype.");
    c.localGet(nameLocal);
    c.call(this.deps.concat());
    this.deps.lit(c, "' on a dynamic value is not supported yet");
    c.call(this.deps.concat());
    c.localSet(msgLocal);
    this.deps.fence(c, (x) => x.localGet(msgLocal));
    c.refNull(this.dynT());
  }

  /* ── the ambient receiver (dyn.this) ─────────────────────────────────
   * scr_json.c:1005-1064's push/pop/get stack, ported: a strictly nested
   * stack of dyn values over the SAME buffer shape json.ts's `seen`
   * circular-check stack uses (nullable buffer global, doubling growth
   * from 8, a separate length global) — one array shorter, since the
   * stored value already IS the payload (no wrapper struct/entry type
   * needed the way a "seen" frame's identity+edge bookkeeping does).
   *
   * PUSH SITES (measured against scr_dyn_invoke.c, matched exactly
   * below): the OBJ arm's own-member call (`invoke()`'s DK.OBJ arm,
   * scr_dyn_invoke.c:358-363 — `scr_dyn_this_push_dyn(recv)`) and FUNC's
   * apply/call (scr_dyn_invoke.c:370-397 — the explicit thisArg,
   * `args[0]` or undefined). C's third FUNC-kind push site — an own
   * property on the FUNC box itself (scr_dyn_invoke.c:406-417, the
   * defineProperties-expando case) — has no wasm arm to bracket: this
   * backend's `invoke()` has no FUNC-own-property fallback at all
   * (unrelated pre-existing gap, falls to the generic not-a-function
   * tail), so there is nothing to wire there.
   *
   * Every push/pop pair below sits around exactly one `callFn()` call,
   * unconditionally popped after it returns — C's shape too: the
   * pending-flag exception protocol (never a wasm try/catch unwind)
   * means `scr_dyn_this_pop()` already runs on the throw path in C
   * because there IS no separate unwind edge, only the one fall-through
   * after the call returns. The wasm port is bracket-for-bracket the
   * same: `callFn()` returns (possibly null, exception pending) exactly
   * like `scr_dyn_call` does, and the pop below runs on that single
   * fall-through path regardless.
   *
   * SUSPENSION HAZARD, FENCED (not ported — statemachine.ts's
   * `checkEligible()`, `libCall:dyn.this:suspending`): a dyn FUNC boxed
   * from an async source function can suspend INSIDE `callFn()`'s
   * `callRef` at its first await and return a pending Promise
   * synchronously (statemachine.ts's wrapper/resume split — calling a
   * resumable function runs only state 0, then returns) — the pop below
   * then runs immediately, before the async body logically finishes.
   * Resumption (promises.ts's `drain()`) calls the stored continuation
   * directly, never through `invoke()`/`callFn()`, so a `dyn.this` read
   * AFTER that first await would see whatever is on the stack when the
   * microtask pump happens to run it, not the receiver this call bound
   * — a silent wrong answer no exact-value pin on the synchronous case
   * would catch. C's fiber-based lane has no such gap: a fiber
   * suspend/resume switches the OS stack under the call rather than
   * returning through it, so the C push/pop bracket really does span
   * the whole async body, awaits included — there is nothing to port
   * for that lane. Because every `this` read refused outright before
   * this file existed, ANY suspendable body reaching a `dyn.this` read
   * is a NEWLY OPENED window, so statemachine.ts's `checkEligible()`
   * refuses the WHOLE body the moment one appears anywhere in it
   * (before/after a suspension point undistinguished — conservative
   * over clever), before any lowering transforms it. See that file for
   * the fence itself; the bracket below stays exactly the C-matching
   * shape for every body that clears it. */

  private thisStackBufType(): number {
    // Exactly arrVec()'s "dyn" element array, reused rather than
    // re-declared: types intern BY SHAPE (module.ts), so a second
    // declaration of `(array (mut (ref null $dyn)))` would collide with
    // this one anyway — asking for it by name is just honest about that.
    return this.deps.arrVec().bufType;
  }

  private thisStackBuf(): number {
    this.thisStackBufG ??= this.mb.addGlobal(
      { kind: "ref", nullable: true, typeIndex: this.thisStackBufType() },
      true,
      (w) => {
        w.u8(0xd0); // ref.null
        w.sleb(this.thisStackBufType());
      },
    );
    return this.thisStackBufG;
  }

  private thisStackLen(): number {
    this.thisStackLenG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41); // i32.const
      w.sleb(0);
    });
    return this.thisStackLenG;
  }

  /** %w.dyn.thisPush(v) — `scr_dyn_this_push_dyn` ported: append v,
   * growing the backing buffer by doubling from 8 on overflow (json.ts's
   * `jbEnter` growth, one array shorter). */
  thisPush(): number {
    return this.cached("thisPush", [this.dynRef()], [], (idx) => {
      const bufT = this.thisStackBufType();
      const c = new Code();
      const V = 0;
      const N = 1;
      const NB = 2;
      c.globalGet(this.thisStackLen());
      c.localSet(N);
      c.globalGet(this.thisStackBuf());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(8);
      c.arrayNewDefault(bufT);
      c.globalSet(this.thisStackBuf());
      c.end();
      c.globalGet(this.thisStackBuf());
      c.arrayLen();
      c.localGet(N);
      c.i32LeU();
      c.ifVoid();
      c.globalGet(this.thisStackBuf());
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(bufT);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.globalGet(this.thisStackBuf());
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(bufT, bufT);
      c.localGet(NB);
      c.globalSet(this.thisStackBuf());
      c.end();
      c.globalGet(this.thisStackBuf());
      c.localGet(N);
      c.localGet(V);
      c.arraySet(bufT);
      c.localGet(N);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.thisStackLen());
      this.mb.setBody(idx, [I32, { kind: "ref", nullable: true, typeIndex: bufT }], c.bytes());
    });
  }

  /** %w.dyn.thisPop() — `scr_dyn_this_pop` ported. The vacated slot is
   * left in place (frames are reused across pushes, exactly the
   * "seen" stack's rule) — nothing to release: WasmGC owns the entry,
   * unlike C's manual retain/release pair around the same bracket. */
  thisPop(): number {
    return this.cached("thisPop", [], [], (idx) => {
      const c = new Code();
      c.globalGet(this.thisStackLen());
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(this.thisStackLen());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.thisGet() — `scr_dyn_this_get` ported: the top-of-stack dyn
   * value, or the interned undefined singleton on an empty stack (the
   * strict-mode plain-call constant lower-exprs.ts's `dyn.this` comment
   * names). */
  thisGet(): number {
    return this.cached("thisGet", [], [this.dynRef()], (idx) => {
      const bufT = this.thisStackBufType();
      const c = new Code();
      c.globalGet(this.thisStackLen());
      c.i32Eqz();
      c.ifResult(this.dynRef());
      c.globalGet(this.undefinedGlobal());
      c.else_();
      c.globalGet(this.thisStackBuf());
      c.refAsNonNull();
      c.globalGet(this.thisStackLen());
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(bufT);
      c.refAsNonNull();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /* ── the interned constants ─────────────────────────────────────────── */

  /** THE immortal `undefined` — one const-initialized global, the C
   * runtime's `scr_dyn_undefined()` singleton. */
  undefinedGlobal(): number {
    return this.constGlobal(DK.UNDEF, 0);
  }

  nullGlobal(): number {
    return this.constGlobal(DK.NULL, 0);
  }

  /** `true`/`false` — scalar identity is by VALUE (scr_dyn_strict_eq), so
   * one shared box per value is unobservable. */
  boolGlobal(value: boolean): number {
    return this.constGlobal(DK.BOOL, value ? 1 : 0);
  }

  private constGlobal(kind: number, num: number): number {
    const key = `${kind}:${num}`;
    const existing = this.consts.get(key);
    if (existing !== undefined) return existing;
    const dynT = this.dynT();
    const index = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: dynT }, false, (w) => {
      w.u8(0x41); // i32.const kind
      w.sleb(kind);
      w.u8(0x44); // f64.const num
      w.f64(num);
      w.u8(0xd0); // ref.null eq
      w.sleb(EQ_HEAP);
      w.u8(0xfb); // struct.new $dyn
      w.uleb(0x00);
      w.uleb(dynT);
    });
    this.consts.set(key, index);
    return index;
  }

  /* ── construction (the scalar arms of the C emitter's to-dyn walkers) ── */

  /** Box an f64 the caller pushes: `scr_dyn_new_num`. */
  boxNum(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.NUM);
    pushValue(c);
    c.refNull(EQ_HEAP);
    c.structNew(this.dynT());
  }

  /** Box an i32 boolean the caller pushes: `scr_dyn_new_bool`. The flag
   * widens into `num` — see the header's payload conventions. */
  boxBool(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.BOOL);
    pushValue(c);
    c.f64ConvertI32U();
    c.refNull(EQ_HEAP);
    c.structNew(this.dynT());
  }

  /** Box a string the caller pushes: `scr_dyn_new_str`. The tier's string
   * IS the payload — no copy, no wrapper (they are immutable). */
  boxStr(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.STR);
    c.f64Const(0);
    pushValue(c);
    c.structNew(this.dynT());
  }

  /** Declare-then-build, interned by NAME: the index is published before
   * the body runs, so a helper may call itself (pathRender recurses) and
   * may pull in the others without re-entering here. */
  /** Was helper `name` built (requested at least once)? */
  built(name: string): boolean {
    return this.fns.has(name);
  }

  /** A function's `name` as a property read sees it (Get(F, "name"): a
   * redefined own `name` first, then the box's), "" for a non-string —
   * where Node's own code reads `fn.name` (an error's "Received function
   * <name>"). */
  fnNameProp(): number {
    return this.cached("fnNameProp", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const P = 1;
      // A builder without the module's fence (a unit-test harness that
      // builds this helper alone) has no property reads to consult: the
      // box's own name.
      if (this.deps.fence === undefined) {
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_NAME);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_NAME);
        c.end();
        this.mb.setBody(idx, [], c.bytes());
        return;
      }
      c.localGet(0);
      this.deps.lit(c, "name");
      c.i32Const(0);
      c.call(this.keyGet());
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "");
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.ifVoid();
      this.deps.lit(c, "");
      c.return_();
      c.end();
      c.localGet(P);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  }

  private cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.dyn.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /** Emits `if (kind == k) { arm(); return }` — the shape every helper
   * below is a list of, and C's switch arms one for one. */
  private arm(c: Code, kindLocal: number, kinds: number[], arm: () => void): void {
    kinds.forEach((k, i) => {
      c.localGet(kindLocal);
      c.i32Const(k);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    arm();
    c.return_();
    c.end();
  }

  /* ── unit H: VIEWS (SEMANTICS.md S115) ──────────────────────────────────
   *
   * A typed array, tuple or record entering an `any` slot is shared, not
   * copied: a LIVE VIEW over the static value. Its box is an ordinary ARR
   * (arrays, tuples) or OBJ (records) whose ref slot is a `$dynView`
   * payload instead of the kind's vector / entry table: the static value
   * itself as the identity TOKEN, the interned type-key SIG (jsUnview's
   * check), the type's LABEL for the messages, and the compiled accessor
   * closures the frontend built per static type (island-views.ts) — for
   * an array or tuple [len, get, set, trunc], for a record [keys, get,
   * set] — every lane runs the same accessors.
   *
   * Present ONLY in a module that builds a view (DynDeps.views, the
   * emitter's prescan), so every other module is byte-identical. Where
   * live, the READERS see a view through `arrPayload`/`objPayload`, which
   * answer a fresh SNAPSHOT of the static value's current state (nested
   * composites as their own views) — reading a snapshot taken at the read
   * is reading the value. The WRITERS are taught explicitly, because a
   * write into a snapshot would be lost: keyed reads and writes, index
   * writes and `length` go straight to the accessors (keyGet/keySet/
   * islandSetIdx); the mutating Array methods run over a snapshot and
   * write it back; Object.assign writes member by member; strict
   * equality compares the TOKENS (two views of one static value are one
   * JS value). Every other reader that casts the ref slot to a vector or
   * entry table directly traps on a view — loud, never a wrong answer. */

  get viewsLive(): boolean {
    return this.deps.views === true;
  }

  private viewType: number | null = null;
  private walkTokG: number | null = null;
  private walkVecG: number | null = null;

  /** The view a callback-walking Array method is walking (its token) and
   * the snapshot the walk reads: a write through that view while the
   * walk runs lands in the snapshot too, so the walk reads it where
   * Node's live walk would (null when no walk runs). */
  private walkTok(): number {
    this.walkTokG ??= this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: EQ_HEAP }, true, (w) => {
      w.u8(0xd0); // ref.null eq
      w.sleb(EQ_HEAP);
    });
    return this.walkTokG;
  }

  private walkVec(): number {
    this.walkVecG ??= this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    return this.walkVecG;
  }

  viewT(): number {
    this.viewType ??= this.mb.openStructType("dyn:view", [
      { storage: { kind: "ref", nullable: true, typeIndex: EQ_HEAP }, mutable: false },
      { storage: I32, mutable: false },
      { storage: this.deps.strRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
      { storage: this.dynRef(), mutable: false },
    ]);
    return this.viewType;
  }

  /** Box a view: the static value (`pushToken`), the type key's interned
   * id, the label, and the accessor FUNC boxes (three or four). */
  boxView(
    c: Code,
    record: boolean,
    pushToken: (c: Code) => void,
    sig: number,
    pushLabel: (c: Code) => void,
    pushFns: readonly ((c: Code) => void)[],
  ): void {
    c.i32Const(record ? DK.OBJ : DK.ARR);
    c.f64Const(0);
    pushToken(c);
    c.i32Const(sig);
    pushLabel(c);
    for (let i = 0; i < 4; i++) {
      const f = pushFns[i];
      if (f) f(c);
      else c.refNull(this.dynT());
    }
    c.structNew(this.viewT());
    c.structNew(this.dynT());
  }

  /** Leaves i32: is the `$dyn` the caller pushes a view. */
  isView(c: Code, pushDyn: (c: Code) => void): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refTest(this.viewT());
  }

  /** Printing a class-instance view (class-views.ts: a record view whose
   * fourth accessor slot is set) stops by name: Node prints the class
   * name and tracks cycles by the instance, which the snapshot printers
   * do not (SEMANTICS.md S115's class amendment). `after` leaves the
   * enclosing helper's result and returns. */
  classViewPrintFence(c: Code, d: number, after: (c: Code) => void): void {
    if (!this.viewsLive) return;
    this.isView(c, (x) => x.localGet(d));
    c.ifResult(I32);
    c.localGet(d);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.viewField(c, (x) => x.localGet(d), VIEW_F3);
    c.refIsNull();
    c.i32Eqz();
    c.else_();
    c.i32Const(0);
    c.end();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.deps.fence(c, (x) => {
      this.deps.lit(x, "printing a '");
      this.viewField(x, (y) => y.localGet(d), VIEW_LABEL);
      x.call(this.deps.concat());
      this.deps.lit(x, "' instance shared with dynamic code is not supported yet (SEMANTICS.md S115)");
      x.call(this.deps.concat());
    });
    after(c);
    c.end();
  }

  /** Leaves i32: is local `d` a class-instance view (class-views.ts) whose
   * prototype chain has the method or getter named by the string in
   * local `k` — `k in d` beyond the own fields. */
  classViewHasMember(c: Code, d: number, k: number): void {
    if (!this.viewsLive) {
      c.i32Const(0);
      return;
    }
    this.isView(c, (x) => x.localGet(d));
    c.ifResult(I32);
    c.localGet(d);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.viewField(c, (x) => x.localGet(d), VIEW_F3);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    this.viewField(c, (x) => x.localGet(d), VIEW_F3);
    this.boxStr(c, (x) => x.localGet(k));
    c.call(this.viewCall(1));
    c.call(this.truthy());
    c.end();
    c.else_();
    c.i32Const(0);
    c.end();
    c.else_();
    c.i32Const(0);
    c.end();
  }

  /** Field `f` of the view the caller pushes (VIEW_* indices). */
  viewField(c: Code, pushDyn: (c: Code) => void, f: number): void {
    pushDyn(c);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.viewT());
    c.structGet(this.viewT(), f);
  }

  /** %w.dyn.viewCall<n>(fn, args...) → the accessor's answer (null with
   * an exception pending). */
  private viewArgsG: (number | null)[] = [null, null, null];

  /** The reusable argument vector of arity `n` for the accessor calls —
   * no accessor re-enters another accessor call while its thunk reads
   * its arguments, so one vector per arity serves every call. */
  private viewArgs(n: number): number {
    const hit = this.viewArgsG[n];
    if (hit !== null && hit !== undefined) return hit;
    const g = this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    this.viewArgsG[n] = g;
    return g;
  }

  /** %w.dyn.viewCall<n>(fn, args...) → the accessor's answer (null with
   * an exception pending): straight through the FUNC box's thunk (the
   * accessors are compiled closures the view itself built — no callee
   * check is needed) with the reusable argument vector. */
  private viewCall(n: 0 | 1 | 2): number {
    const params = [this.dynRef(), ...Array.from({ length: n }, () => this.dynRef())];
    return this.cached(`viewCall${n}`, params, [this.dynRef()], (idx) => {
      const c = new Code();
      const V = n + 1;
      const g = this.viewArgs(n);
      c.globalGet(g);
      c.localTee(V);
      c.refIsNull();
      c.ifVoid();
      this.pushNewArr(c);
      c.localSet(V);
      for (let j = 0; j < n; j++) {
        c.localGet(V);
        c.globalGet(this.undefinedGlobal());
        c.call(this.deps.arrPush());
      }
      c.localGet(V);
      c.globalSet(g);
      c.end();
      for (let j = 0; j < n; j++) {
        this.arrSet(c, (x) => x.localGet(V), (x) => x.i32Const(j), (x) => x.localGet(1 + j));
      }
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.localGet(V);
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_THUNK);
      c.callRef(this.thunkSig());
      this.mb.setBody(idx, [this.arrRef()], c.bytes());
    });
  }

  /** %w.dyn.viewLen(d) → i32: an array or tuple view's current length. */
  viewLen(): number {
    return this.cached("viewLen", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const R = 1;
      this.viewField(c, (x) => x.localGet(0), VIEW_F0);
      c.call(this.viewCall(0));
      c.localTee(R);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(R);
      c.structGet(this.dynT(), DYN_NUM);
      c.i32TruncF64U();
      c.end();
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.viewGetI(d, i) → element i (undefined past the end). */
  viewGetI(): number {
    return this.cached("viewGetI", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F1);
      this.boxNum(c, (x) => {
        x.localGet(1);
        x.f64ConvertI32U();
      });
      c.call(this.viewCall(1));
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.viewSetI(d, i, v): element i = v (the declared-type check and
   * the hole / tuple-length refusals are the accessor's). */
  viewSetI(): number {
    return this.cached("viewSetI", [this.dynRef(), I32, this.dynRef()], [], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F2);
      this.boxNum(c, (x) => {
        x.localGet(1);
        x.f64ConvertI32U();
      });
      c.localGet(2);
      c.call(this.viewCall(2));
      c.drop();
      // The walk mirror (walkTok's doc): only after a write that landed.
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.walkVec());
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
      c.globalGet(this.walkTok());
      c.refEq();
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.walkVec());
      c.localSet(3);
      c.localGet(1);
      this.arrLen(c, (x) => x.localGet(3));
      c.i32LtU();
      c.ifVoid();
      this.arrSet(c, (x) => x.localGet(3), (x) => x.localGet(1), (x) => x.localGet(2));
      c.return_();
      c.end();
      c.localGet(1);
      this.arrLen(c, (x) => x.localGet(3));
      c.i32Eq();
      c.ifVoid();
      c.localGet(3);
      c.localGet(2);
      c.call(this.deps.arrPush());
      c.end();
      this.mb.setBody(idx, [this.arrRef()], c.bytes());
    });
  }

  /** %w.dyn.viewTrunc(d, n): length = n (growing refuses in the accessor). */
  viewTrunc(): number {
    return this.cached("viewTrunc", [this.dynRef(), I32], [], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F3);
      this.boxNum(c, (x) => {
        x.localGet(1);
        x.f64ConvertI32U();
      });
      c.call(this.viewCall(1));
      c.drop();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.viewKeys(d) → a fresh ARR of a record view's own keys. */
  viewKeys(): number {
    return this.cached("viewKeys", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F0);
      c.call(this.viewCall(0));
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.viewGetK(d, k) → a record view's member k (undefined when absent). */
  viewGetK(): number {
    return this.cached("viewGetK", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F1);
      this.boxStr(c, (x) => x.localGet(1));
      c.call(this.viewCall(1));
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.viewSetK(d, k, v): a record view's member k = v. */
  viewSetK(): number {
    return this.cached("viewSetK", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      this.viewField(c, (x) => x.localGet(0), VIEW_F2);
      this.boxStr(c, (x) => x.localGet(1));
      c.localGet(2);
      c.call(this.viewCall(2));
      c.drop();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.viewArrSnap(d) → a fresh dyn vector of an array view's
   * current elements. */
  viewArrSnap(): number {
    return this.cached("viewArrSnap", [this.dynRef()], [this.arrRef()], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      const V = 3;
      c.localGet(0);
      c.call(this.viewLen());
      c.localSet(N);
      this.pushNewArr(c);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(V);
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      c.call(this.deps.arrPush());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, this.arrRef()], c.bytes());
    });
  }

  /** %w.dyn.viewObjSnap(d) → a fresh entry table of a record view's
   * current own members, in its own-key order. */
  viewObjSnap(): number {
    return this.cached("viewObjSnap", [this.dynRef()], [this.objRef()], (idx) => {
      const c = new Code();
      const O = 1;
      const KS = 2;
      const N = 3;
      const I = 4;
      const KX = 5;
      this.pushNewObj(c, false);
      c.localSet(O);
      c.localGet(0);
      c.call(this.viewKeys());
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.deps.arrVec().struct);
      c.localTee(KS);
      c.structGet(this.deps.arrVec().struct, VEC_LEN);
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(KS), (x) => x.localGet(I));
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(KX);
      c.localGet(O);
      c.localGet(KX);
      c.localGet(0);
      c.localGet(KX);
      c.call(this.viewGetK());
      c.call(this.objPut());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(O);
      this.mb.setBody(idx, [this.objRef(), this.arrRef(), I32, I32, this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.arrOf(d) → the ARR payload vector, a view's snapshot. */
  private arrOf(): number {
    return this.cached("arrOf", [this.dynRef()], [this.arrRef()], (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.ifResult(this.arrRef());
      c.localGet(0);
      c.call(this.viewArrSnap());
      c.else_();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.deps.arrVec().struct);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.objOf(d) → the OBJ payload, a view's snapshot. */
  private objOf(): number {
    return this.cached("objOf", [this.dynRef()], [this.objRef()], (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.ifResult(this.objRef());
      c.localGet(0);
      c.call(this.viewObjSnap());
      c.else_();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(this.objT());
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.viewKeyGet(d, k) → `view[k]`: indices and `length` (arrays)
   * and own members (records) straight from the accessors; any other
   * key reads the snapshot (prototype members answer as for any array or
   * object). */
  private viewKeyGet(): number {
    return this.cached("viewKeyGet", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const I = 2;
      const R = 3;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.call(this.viewGetK());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(R);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.ifVoid();
      c.localGet(R);
      c.return_();
      c.end();
      this.boxObj(c, (x) => {
        x.localGet(0);
        x.call(this.viewObjSnap());
      });
      c.localGet(1);
      c.i32Const(0);
      c.call(this.keyGetRaw());
      c.return_();
      c.end();
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      this.boxNum(c, (x) => {
        x.localGet(0);
        x.call(this.viewLen());
        x.f64ConvertI32U();
      });
      c.return_();
      c.end();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(I);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32LtU();
      c.ifResult(this.dynRef());
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      c.else_();
      c.globalGet(this.undefinedGlobal());
      c.end();
      c.return_();
      c.end();
      this.boxArr(c, (x) => {
        x.localGet(0);
        x.call(this.viewArrSnap());
      });
      c.localGet(1);
      c.i32Const(0);
      c.call(this.keyGetRaw());
      this.mb.setBody(idx, [I32, this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.viewKeySet(d, k, v): `view[k] = v`. Records: the accessor
   * (the declared-type check, the fixed-shape refusal). Arrays: an index
   * through the accessor, `length` truncating (growing refuses there), any
   * other key the fixed-shape TypeError. */
  private viewKeySet(): number {
    return this.cached("viewKeySet", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const dynT = this.dynT();
      const concat = this.deps.concat();
      const c = new Code();
      const I = 3;
      const F = 4;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.viewSetK());
      c.return_();
      c.end();
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      c.localGet(2);
      c.call(this.deps.jsToNumber());
      c.localTee(F);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(F);
      c.f64Const(4294967295);
      c.f64Le();
      c.i32And();
      c.localGet(F);
      c.f64Trunc();
      c.localGet(F);
      c.f64Eq();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Invalid array length"));
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(F);
      c.i32TruncF64U();
      c.call(this.viewTrunc());
      c.return_();
      c.end();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(I);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(0);
      c.localGet(I);
      c.localGet(2);
      c.call(this.viewSetI());
      c.return_();
      c.end();
      this.deps.fence(c, (x) => {
        this.deps.lit(x, "Cannot add property '");
        x.localGet(1);
        x.call(concat);
        this.deps.lit(x, "': ");
        x.call(concat);
        this.viewField(x, (y) => y.localGet(0), VIEW_LABEL);
        x.call(concat);
        this.deps.lit(x, " shared from typed code has a fixed shape (SEMANTICS.md S115)");
        x.call(concat);
      });
      this.mb.setBody(idx, [I32, F64], c.bytes());
    });
  }

  /** %w.dyn.viewWriteBack(d, vec): store a snapshot an Array method
   * mutated back through the accessors, in index order (so growth is
   * append by append), then truncate to its length. */
  private viewWriteBack(): number {
    return this.cached("viewWriteBack", [this.dynRef(), this.arrRef()], [], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => x.localGet(1));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
      c.call(this.viewSetI());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(N);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32LtU();
      c.ifVoid();
      c.localGet(0);
      c.localGet(N);
      c.call(this.viewTrunc());
      c.end();
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  }

  /** %w.dyn.viewSame(d, vec) → i32: does the view still hold exactly the
   * snapshot's elements (strict equality, views by token). */
  private viewSame(): number {
    return this.cached("viewSame", [this.dynRef(), this.arrRef()], [I32], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => x.localGet(1));
      c.localTee(N);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
      c.call(this.strictEq());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  }

  /** A canonical array-index spelling ("0", "17"): an element, not a
   * method name (GH #133). */
  static isIndexName(name: string): boolean {
    return /^(0|[1-9][0-9]*)$/.test(name);
  }

  static readonly VIEW_MUTATORS: ReadonlySet<string> = new Set([
    "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin",
  ]);
  static readonly VIEW_WALKERS: ReadonlySet<string> = new Set([
    "forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
    "reduce", "reduceRight", "flatMap",
  ]);

  /** The view-aware front of a dispatch helper: `isView(param 0)` runs
   * `onView` (which returns), anything else forwards every parameter to
   * `raw` unchanged. */
  private viewFront(
    name: string,
    params: ValType[],
    results: ValType[],
    locals: ValType[],
    raw: () => number,
    onView: (c: Code) => void,
  ): number {
    return this.cached(name, params, results, (idx) => {
      const c = new Code();
      this.isView(c, (x) => x.localGet(0));
      c.ifVoid();
      onView(c);
      c.return_();
      c.end();
      params.forEach((_, i) => c.localGet(i));
      c.call(raw());
      this.mb.setBody(idx, locals, c.bytes());
    });
  }

  static readonly VIEW_LIVE_WALKERS: ReadonlySet<string> = new Set([
    "forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
  ]);

  /** %w.dyn.viewWalk:<m>(d, args, what) — a callback-walking Array method
   * over an array VIEW, walked LIVE as Node walks it: the length is read
   * once, each step reads the element through the accessor at that
   * moment (so a write from the callback — through the view or straight
   * to the typed array — is seen exactly where Node sees it), the
   * forward methods skip indices the array no longer has (HasProperty),
   * find/findLast read them as undefined (Get), and the callback's third
   * argument is the view itself. */
  private viewWalk(method: string): number {
    return this.cached(`viewWalk:${method}`, [this.dynRef(), this.arrRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const CB = 3;
      const N = 4;
      const I = 5;
      const X = 6;
      const R = 7;
      const OUT = 8;
      const rev = method === "findLast" || method === "findLastIndex";
      const getSemantics = method === "find" || method === "findIndex" || rev;
      c.localGet(1);
      c.call(this.cbGate());
      c.i32Eqz();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
      c.localSet(CB);
      c.localGet(0);
      c.call(this.viewLen());
      c.localSet(N);
      if (method === "map" || method === "filter") {
        this.pushNewArr(c);
        c.localSet(OUT);
      }
      if (rev) {
        c.localGet(N);
        c.localSet(I);
      } else {
        c.i32Const(0);
        c.localSet(I);
      }
      c.block();
      c.loop();
      if (rev) {
        c.localGet(I);
        c.i32Eqz();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
      } else {
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
      }
      // The element now: present → the accessor; gone → skipped (forward
      // HasProperty methods) or undefined (Get methods).
      c.localGet(I);
      c.localGet(0);
      c.call(this.viewLen());
      c.i32LtU();
      c.ifResult(I32);
      c.localGet(0);
      c.localGet(I);
      c.call(this.viewGetI());
      c.localSet(X);
      c.i32Const(1);
      c.else_();
      c.globalGet(this.undefinedGlobal());
      c.localSet(X);
      c.i32Const(getSemantics ? 1 : 0);
      c.end();
      c.ifVoid();
      c.localGet(CB);
      c.localGet(X);
      c.localGet(I);
      c.localGet(0);
      c.call(this.callCb());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      const truthyR = (): void => {
        c.localGet(R);
        c.call(this.truthy());
      };
      switch (method) {
        case "map":
          c.localGet(OUT);
          c.localGet(R);
          c.call(this.deps.arrPush());
          break;
        case "filter":
          truthyR();
          c.ifVoid();
          c.localGet(OUT);
          c.localGet(X);
          c.call(this.deps.arrPush());
          c.end();
          break;
        case "some":
          truthyR();
          c.ifVoid();
          c.globalGet(this.boolGlobal(true));
          c.return_();
          c.end();
          break;
        case "every":
          truthyR();
          c.i32Eqz();
          c.ifVoid();
          c.globalGet(this.boolGlobal(false));
          c.return_();
          c.end();
          break;
        case "find":
        case "findLast":
          truthyR();
          c.ifVoid();
          c.localGet(X);
          c.return_();
          c.end();
          break;
        case "findIndex":
        case "findLastIndex":
          truthyR();
          c.ifVoid();
          this.boxNum(c, (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          break;
        default:
          break;
      }
      c.end();
      if (!rev) {
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      }
      c.br(0);
      c.end();
      c.end();
      switch (method) {
        case "map":
        case "filter":
          this.boxArr(c, (x) => x.localGet(OUT));
          break;
        case "some":
          c.globalGet(this.boolGlobal(false));
          break;
        case "every":
          c.globalGet(this.boolGlobal(true));
          break;
        case "findIndex":
        case "findLastIndex":
          this.boxNum(c, (x) => x.f64Const(-1));
          break;
        default:
          c.globalGet(this.undefinedGlobal());
      }
      this.mb.setBody(idx, [this.dynRef(), I32, I32, this.dynRef(), this.dynRef(), this.arrRef()], c.bytes());
    });
  }

  /** %w.dyn.viewPush(d, args) — `push` on an array view: each argument
   * appended through the accessor (its element check), in order, in
   * place — linear, no snapshot. Answers the new length. */
  private viewPush(): number {
    return this.cached("viewPush", [this.dynRef(), this.arrRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const N = 2;
      const I = 3;
      this.arrLen(c, (x) => x.localGet(1));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(0);
      c.call(this.viewLen());
      this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
      c.call(this.viewSetI());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.boxNum(c, (x) => {
        x.localGet(0);
        x.call(this.viewLen());
        x.f64ConvertI32U();
      });
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  }

  /** %w.dyn.viewPop(d) — `pop` on an array view, in place. */
  private viewPop(): number {
    return this.cached("viewPop", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const N = 1;
      const X = 2;
      c.localGet(0);
      c.call(this.viewLen());
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.call(this.viewGetI());
      c.localSet(X);
      c.localGet(0);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.call(this.viewTrunc());
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      c.localGet(X);
      this.mb.setBody(idx, [I32, this.dynRef()], c.bytes());
    });
  }

  /* ── the view-aware fronts (unit H) — only where views are live ───── */

  keyGet(): number {
    if (!this.viewsLive) return this.keyGetRaw();
    return this.viewFront("keyGetV", [this.dynRef(), this.deps.strRef(), I32], [this.dynRef()], [], () => this.keyGetRaw(), (c) => {
      c.localGet(0);
      c.localGet(1);
      c.call(this.viewKeyGet());
    });
  }

  keySet(): number {
    if (!this.viewsLive) return this.keySetRaw();
    return this.viewFront("keySetV", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], [], () => this.keySetRaw(), (c) => {
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.viewKeySet());
    });
  }

  islandSetIdx(): number {
    if (!this.viewsLive) return this.islandSetIdxRaw();
    return this.viewFront(
      "islandSetIdxV",
      [this.dynRef(), this.deps.strRef(), this.dynRef()],
      [],
      [],
      () => this.islandSetIdxRaw(),
      (c) => {
        c.localGet(0);
        c.localGet(1);
        c.localGet(2);
        c.call(this.viewKeySet());
      },
    );
  }

  /** Strict equality where views are live: two views are one JS value
   * exactly when they show one static value (the TOKEN); a view never
   * equals anything else. */
  strictEq(): number {
    if (!this.viewsLive) return this.strictEqRaw();
    return this.cached("strictEqV", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const token = (i: number): void => {
        c.localGet(i);
        c.structGet(this.dynT(), DYN_REF);
        c.refCast(this.viewT());
        c.structGet(this.viewT(), VIEW_TOKEN);
      };
      this.isView(c, (x) => x.localGet(0));
      this.isView(c, (x) => x.localGet(1));
      c.i32Or();
      c.ifVoid();
      this.isView(c, (x) => x.localGet(0));
      this.isView(c, (x) => x.localGet(1));
      c.i32And();
      c.ifResult(I32);
      token(0);
      token(1);
      c.refEq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.strictEqRaw());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** The object rest copy onto a fresh plain target (assignRaw's
   * `except` form — the target is never a view). */
  assignExcept(): number {
    return this.assignRaw(true);
  }

  /** Object.assign onto a view: member by member through keySet (the
   * accessors' checks), the source's own enumerable entries in order. */
  assign(): number {
    if (!this.viewsLive) return this.assignRaw();
    const PAIRS = 2;
    const N = 3;
    const I = 4;
    const P = 5;
    return this.viewFront(
      "assignV",
      [this.dynRef(), this.dynRef()],
      [this.dynRef()],
      [this.arrRef(), I32, I32, this.dynRef()],
      () => this.assignRaw(),
      (c) => {
        const dynT = this.dynT();
        c.localGet(1);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(1);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(0);
        c.return_();
        c.end();
        c.localGet(1);
        c.i32Const(this.symLive ? 10 : 2); // entries, symbol keys too (CopyDataProperties)
        c.call(this.objWalkUser());
        c.localTee(P);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        this.arrPayload(c, (x) => x.localGet(P));
        c.localTee(PAIRS);
        c.structGet(this.deps.arrVec().struct, VEC_LEN);
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.arrAt(c, (x) => x.localGet(PAIRS), (x) => x.localGet(I));
        c.localSet(P);
        c.localGet(0);
        this.arrAt(c, (x) => this.arrPayload(x, (y) => y.localGet(P)), (x) => x.i32Const(0));
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        this.arrAt(c, (x) => this.arrPayload(x, (y) => y.localGet(P)), (x) => x.i32Const(1));
        c.call(this.keySet());
        c.globalGet(this.deps.excKind());
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(0);
      },
    );
  }

  defineProps(): number {
    if (!this.viewsLive) return this.definePropsRaw();
    return this.viewFront("definePropsV", [this.dynRef(), this.dynRef()], [this.dynRef()], [], () => this.definePropsRaw(), (c) => {
      this.deps.fence(c, (x) => {
        this.deps.lit(x, "Cannot define properties on ");
        this.viewField(x, (y) => y.localGet(0), VIEW_LABEL);
        x.call(this.deps.concat());
        this.deps.lit(x, " shared from typed code: only plain member writes reach typed storage (SEMANTICS.md S115)");
        x.call(this.deps.concat());
      });
      c.refNull(this.dynT());
    });
  }

  /** A method call on a view: over a SNAPSHOT, the receiver's own result
   * answered as the view. A mutating Array method writes the snapshot
   * back through the accessors; a callback-walking one checks the view
   * still holds the snapshot afterwards (a callback that wrote the array
   * while the method walked it refuses by name — the walk saw the
   * snapshot, Node's sees each write). */
  /** The methods an untyped Map, WeakMap or WeakSet answers from its
   * table (GH #183/#185), per class. */
  static readonly BUILTIN_METHODS: ReadonlyMap<string, readonly number[]> = new Map([
    ["get", [OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP]],
    ["set", [OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP]],
    ["has", [OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP, OBJ_PROTO_WEAKSET]],
    ["delete", [OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP, OBJ_PROTO_WEAKSET]],
    ["add", [OBJ_PROTO_WEAKSET]],
    ["clear", [OBJ_PROTO_MAP]],
    ["forEach", [OBJ_PROTO_MAP]],
    ["keys", [OBJ_PROTO_MAP]],
    ["values", [OBJ_PROTO_MAP]],
    ["entries", [OBJ_PROTO_MAP]],
    // The lowering's iterated-only forms: the snapshot arrays.
    ["%keys", [OBJ_PROTO_MAP]],
    ["%values", [OBJ_PROTO_MAP]],
    ["%entries", [OBJ_PROTO_MAP]],
  ]);

  /** %w.dyn.invoke:<method>(recv, args, calleeName): the receiver-kind
   * dispatch. An untyped Map / WeakMap / WeakSet answers its own methods
   * from its table first (GH #183/#185); everything else is invokeInner's. */
  invoke(method: string): number {
    const classes = DynBuilder.BUILTIN_METHODS.get(method);
    if (!this.builtinTablesLive || classes === undefined) return this.invokeInner(method);
    return this.cached(`invokeB:${method}`, [this.dynRef(), this.arrRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const t = this.deps.builtinTables!;
      const mapRef: ValType = { kind: "ref", nullable: true, typeIndex: t.mapT() };
      const setRef: ValType = { kind: "ref", nullable: true, typeIndex: t.setT() };
      const c = new Code();
      const P = 3; // proto code
      const M = 4;
      const S = 5;
      const ARGC = 6;
      const I = 7;
      const N = 8;
      const CB = 9;
      const ARGS = 10;
      const R = 11;
      const MSG = 12;
      const argAt = (i: number): void => {
        c.i32Const(i);
        c.localGet(ARGC);
        c.i32LtU();
        c.ifResult(this.dynRef());
        this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(i));
        c.else_();
        c.globalGet(this.undefinedGlobal());
        c.end();
      };
      /** Pushes i32: is argument 0 a primitive (no valid weak key)? */
      const arg0Primitive = (): void => {
        argAt(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.localTee(I);
        c.i32Const(DK.NULL);
        c.i32Eq();
        for (const k of [DK.BOOL, DK.NUM, DK.STR, DK.UNDEF, DK.BIGINT]) {
          c.localGet(I);
          c.i32Const(k);
          c.i32Eq();
          c.i32Or();
        }
      };
      this.builtinProtoOf(c, 0);
      c.localSet(P);
      // Which classes answer this method.
      c.i32Const(0);
      for (const k of classes) {
        c.localGet(P);
        c.i32Const(k);
        c.i32Eq();
        c.i32Or();
      }
      c.ifVoid();
      // ...and only a container that carries its table (every one this
      // module builds does).
      c.localGet(0);
      c.call(this.builtinTableFn());
      c.refIsNull();
      c.i32Eqz();
      // An own property of the method's name shadows the prototype's (the
      // own-member call below answers it).
      if (!method.startsWith("%")) {
        this.objPayload(c, (x) => x.localGet(0));
        this.deps.lit(c, method);
        c.call(this.objGet());
        c.refIsNull();
        c.i32And();
      }
      c.ifVoid();
      this.arrLen(c, (x) => x.localGet(1));
      c.localSet(ARGC);
      // The table, cast by the class (a WeakSet holds a set<dyn>, the
      // others a map<dyn, dyn>).
      c.localGet(P);
      c.i32Const(OBJ_PROTO_WEAKSET);
      c.i32Eq();
      c.ifVoid();
      if (classes.includes(OBJ_PROTO_WEAKSET)) {
        this.builtinSetOf(c, 0);
        c.localSet(S);
      }
      c.else_();
      if (classes.includes(OBJ_PROTO_MAP) || classes.includes(OBJ_PROTO_WEAKMAP)) {
        this.builtinMapOf(c, 0);
        c.localSet(M);
      }
      c.end();
      const isWeakSet = (): void => {
        c.localGet(P);
        c.i32Const(OBJ_PROTO_WEAKSET);
        c.i32Eq();
      };
      const weakKeyGate = (text: string, ans: "undefined" | "false" | "throw"): void => {
        // A WeakMap/WeakSet key must be an object: set/add throw Node's
        // TypeError, get/has/delete answer undefined/false.
        c.localGet(P);
        c.i32Const(OBJ_PROTO_MAP);
        c.i32Ne();
        arg0Primitive();
        c.i32And();
        c.ifVoid();
        if (ans === "throw") {
          this.deps.lit(c, text);
          c.localSet(MSG);
          this.deps.throwTypeError(c, (x) => x.localGet(MSG));
          c.refNull(this.dynT());
        } else if (ans === "false") {
          this.boxBool(c, (x) => x.i32Const(0));
        } else {
          c.globalGet(this.undefinedGlobal());
        }
        c.return_();
        c.end();
      };
      switch (method) {
        case "get":
          weakKeyGate("", "undefined");
          c.localGet(M);
          argAt(0);
          c.call(t.mapFn("get"));
          c.localSet(R);
          c.ifResult(this.dynRef());
          c.localGet(R);
          c.else_();
          c.globalGet(this.undefinedGlobal());
          c.end();
          c.return_();
          break;
        case "set":
          weakKeyGate("Invalid value used as weak map key", "throw");
          c.localGet(M);
          argAt(0);
          argAt(1);
          c.call(t.mapFn("set"));
          c.localGet(0);
          c.return_();
          break;
        case "add":
          weakKeyGate("Invalid value used in weak set", "throw");
          c.localGet(S);
          argAt(0);
          c.f64Const(0);
          c.call(t.setFn("set"));
          c.localGet(0);
          c.return_();
          break;
        case "has":
        case "delete": {
          weakKeyGate("", "false");
          isWeakSet();
          c.ifResult(I32);
          c.localGet(S);
          argAt(0);
          c.call(t.setFn(method === "has" ? "has" : "delete"));
          c.else_();
          c.localGet(M);
          argAt(0);
          c.call(t.mapFn(method === "has" ? "has" : "delete"));
          c.end();
          c.localSet(I);
          this.boxBool(c, (x) => x.localGet(I));
          c.return_();
          break;
        }
        case "clear":
          c.localGet(M);
          c.call(t.mapFn("clear"));
          c.globalGet(this.undefinedGlobal());
          c.return_();
          break;
        case "forEach": {
          // forEach(cb): cb(value, key, map) for each live entry, in
          // insertion order, entries the callback adds visited too (the
          // count is re-read each step, as Node's iteration does).
          c.localGet(1);
          c.call(this.cbGate());
          c.i32Eqz();
          c.ifVoid();
          c.refNull(this.dynT());
          c.return_();
          c.end();
          this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
          c.localSet(CB);
          // The walk holds the table still (no compaction while it runs,
          // Node's ordered list with tombstones: entries a callback adds,
          // after a clear() too, are visited; a key deleted and re-added
          // is visited again).
          c.localGet(M);
          c.call(t.mapFn("iterEnter"));
          c.f64Const(0);
          c.localSet(N);
          c.block();
          c.loop();
          c.localGet(N);
          c.localGet(M);
          c.call(t.mapFn("iterCount"));
          c.f64Ge();
          c.brIf(1);
          c.localGet(M);
          c.localGet(N);
          c.call(t.mapFn("iterLive"));
          c.ifVoid();
          this.pushNewArr(c);
          c.localSet(ARGS);
          c.localGet(ARGS);
          c.localGet(M);
          c.localGet(N);
          c.call(t.mapFn("iterValue"));
          c.call(this.arrPush());
          c.localGet(ARGS);
          c.localGet(M);
          c.localGet(N);
          c.call(t.mapFn("iterKey"));
          c.call(this.arrPush());
          c.localGet(ARGS);
          c.localGet(0);
          c.call(this.arrPush());
          // `this` is forEach's thisArg (undefined when absent).
          argAt(1);
          c.call(this.thisPush());
          c.localGet(CB);
          c.localGet(ARGS);
          this.deps.lit(c, "callback");
          c.call(this.callFn());
          c.localSet(R);
          c.call(this.thisPop());
          c.localGet(R);
          c.refIsNull();
          c.ifVoid();
          c.localGet(M);
          c.call(t.mapFn("iterExit"));
          c.refNull(this.dynT());
          c.return_();
          c.end();
          c.end();
          c.localGet(N);
          c.f64Const(1);
          c.f64Add();
          c.localSet(N);
          c.br(0);
          c.end();
          c.end();
          c.localGet(M);
          c.call(t.mapFn("iterExit"));
          c.globalGet(this.undefinedGlobal());
          c.return_();
          break;
        }
        case "%keys":
        case "%values":
        case "%entries":
          c.localGet(0);
          c.call(method === "%entries" ? this.builtinMapEntries() : this.builtinMapWalk(`builtinMap${method.slice(1)}`, method === "%keys" ? "keys" : "values"));
          c.return_();
          break;
        default:
          // keys / values / entries answer Map iterators, which a dynamic
          // value cannot carry yet: a named fence, never an array that
          // would print and step differently.
          this.deps.fence(c, (x) => this.deps.lit(x, `Map.prototype.${method}() on an untyped Map (an iterator through a dynamic value)`));
          c.refNull(this.dynT());
          c.return_();
      }
      c.end();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.invokeInner(method.replace(/^%/, "")));
      this.mb.setBody(idx, [I32, mapRef, setRef, I32, I32, F64, this.dynRef(), this.arrRef(), this.dynRef(), this.deps.strRef()], c.bytes());
    });
  }

  private invokeInner(method: string): number {
    // An index name reads through the view-aware keyed read (GH #133).
    if (!this.viewsLive || DynBuilder.isIndexName(method)) return this.invokeRaw(method);
    const S = 3;
    const R = 4;
    const V = 5;
    const OT = 6;
    const OV = 7;
    const walker = DynBuilder.VIEW_WALKERS.has(method);
    return this.viewFront(
      `invokeV:${method}`,
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      [this.dynRef(), this.dynRef(), this.arrRef(), ...(walker ? [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP } as ValType, this.arrRef()] : [])],
      () => this.invokeRaw(method),
      (c) => {
        const dynT = this.dynT();
        const finish = (): void => {
          c.localGet(R);
          c.localGet(S);
          c.refEq();
          c.ifResult(this.dynRef());
          c.localGet(0);
          c.else_();
          c.localGet(R);
          c.end();
        };
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifVoid();
        // A member the view answers as a function (a class view's method,
        // a function-typed field) is called as itself, as Node calls the
        // member it finds; anything else runs on the snapshot.
        c.localGet(0);
        this.deps.lit(c, method);
        c.call(this.viewGetK());
        c.localTee(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        c.localGet(R);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifVoid();
        c.localGet(0);
        c.call(this.thisPush());
        c.localGet(R);
        c.localGet(1);
        c.localGet(2);
        c.call(this.callFn());
        c.localSet(R);
        c.call(this.thisPop());
        c.localGet(R);
        c.return_();
        c.end();
        this.boxObj(c, (x) => {
          x.localGet(0);
          x.call(this.viewObjSnap());
        });
        c.localSet(S);
        c.localGet(S);
        c.localGet(1);
        c.localGet(2);
        c.call(this.invokeRaw(method));
        c.localSet(R);
        finish();
        c.return_();
        c.end();
        // In place on the typed storage: push/pop append and remove through
        // the accessors (linear), the callback walkers walk live.
        if (DynBuilder.VIEW_LIVE_WALKERS.has(method)) {
          c.localGet(0);
          c.localGet(1);
          c.localGet(2);
          c.call(this.viewWalk(method));
          c.return_();
        }
        if (method === "push") {
          c.localGet(0);
          c.localGet(1);
          c.call(this.viewPush());
          c.return_();
        }
        if (method === "pop") {
          c.localGet(0);
          c.call(this.viewPop());
          c.return_();
        }
        c.localGet(0);
        c.call(this.viewArrSnap());
        c.localSet(V);
        this.boxArr(c, (x) => x.localGet(V));
        c.localSet(S);
        if (walker) {
          c.globalGet(this.walkTok());
          c.localSet(OT);
          c.globalGet(this.walkVec());
          c.localSet(OV);
          this.viewField(c, (x) => x.localGet(0), VIEW_TOKEN);
          c.globalSet(this.walkTok());
          c.localGet(V);
          c.globalSet(this.walkVec());
        }
        c.localGet(S);
        c.localGet(1);
        c.localGet(2);
        c.call(this.invokeRaw(method));
        c.localSet(R);
        if (walker) {
          c.localGet(OT);
          c.globalSet(this.walkTok());
          c.localGet(OV);
          c.globalSet(this.walkVec());
        }
        c.localGet(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(dynT);
        c.return_();
        c.end();
        if (DynBuilder.VIEW_MUTATORS.has(method)) {
          c.localGet(0);
          c.localGet(V);
          c.call(this.viewWriteBack());
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        } else if (DynBuilder.VIEW_WALKERS.has(method)) {
          c.localGet(0);
          c.localGet(V);
          c.call(this.viewSame());
          c.i32Eqz();
          c.ifVoid();
          this.deps.fence(c, (x) => {
            this.deps.lit(x, `a '${method}' callback changed `);
            this.viewField(x, (y) => y.localGet(0), VIEW_LABEL);
            x.call(this.deps.concat());
            this.deps.lit(x, " shared from typed code while the method walked it, which the wasm lane does not support yet (SEMANTICS.md S115)");
            x.call(this.deps.concat());
          });
          c.refNull(dynT);
          c.return_();
          c.end();
        }
        finish();
      },
    );
  }

  /* ── the dispatch helpers ───────────────────────────────────────────── */

  /** %w.dyn.strictEq(a, b) → i32 — JS `===` over two dyn values, exactly
   * `scr_dyn_strict_eq`: differing kinds never equal; the units equal by
   * kind alone; BOOL and NUM compare their shared `num` slot with `f64.eq`
   * (which hands us NaN !== NaN and +0 === -0 for free, both JS-exact);
   * strings compare CONTENT; PROMISE compares the PAYLOAD because a
   * promise crossing the boundary twice may be reboxed and is still one
   * JS value; and ARR/OBJ/BYTES — C's `default` arm and nothing else —
   * compare the BOXES, which is C's stance for the kinds it never reboxes.
   * FUNC compares the boxed CLOSURE, C's own payload-identity arm; the
   * two remaining payload-identity kinds (HANDLE, JSVAL) are
   * unconstructible here and trap rather than borrow that answer.
   *
   * Its caller is `dynScalarEq` with BOTH operands dyn, so `f === g` over
   * two boxed functions arrives here — which is exactly why FN_CLOS must
   * be sourced from the closure value itself. Two boxes built over a null
   * closure would answer `true` (ref.eq on two nulls is true), silently;
   * `boxFn` spells the discipline that prevents it. */
  private strictEqRaw(): number {
    return this.cached("strictEq", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.bigArm(c, K, () => { this.bigPayload(c, 0); this.bigPayload(c, 1); c.call(this.deps.big!.eq()); });
      this.symArm(c, K, () => { this.symPayload(c, 0); this.symPayload(c, 1); c.refEq(); });
      // Unit I: two dynamic typed arrays are the same value when they
      // alias the same bytes (each crossing boxes afresh, S014's bytes rule).
      this.typedArm(c, 0, K, () => {
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refTest(this.typedT());
        c.ifResult(I32);
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.typedT());
        c.structGet(this.typedT(), 0);
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.typedT());
        c.structGet(this.typedT(), 0);
        c.refEq();
        c.else_();
        c.i32Const(0);
        c.end();
      });
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => c.i32Const(1));
      this.arm(c, K, [DK.BOOL, DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.localGet(1);
        c.structGet(dynT, DYN_NUM);
        c.f64Eq();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.call(this.deps.strEq());
      });
      // FUNC: identity is the boxed CLOSURE, never the box — one closure
      // crossing the boundary twice is still ONE JS function value, and
      // the box is a boundary artifact. C's compare exactly
      // (scr_json.c:2292): the boxes, OR the closures they carry.
      this.arm(c, K, [DK.FUNC], () => {
        c.localGet(0);
        c.localGet(1);
        c.refEq();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        this.fnPayload(c, (x) => x.localGet(1));
        c.structGet(this.fnT(), FN_CLOS);
        c.refEq();
        c.i32Or();
      });
      this.arm(c, K, [DK.PROMISE], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refEq();
      });
      // BYTES compares the ALIASED `$bytes` PAYLOAD, never the `$dynBytes`
      // WRAPPER and never the `$dyn` BOX — deliberately NOT the ARR/OBJ/
      // BYTES box-identity default just below. Those two kinds always
      // COPY on crossing (S014), so a box comparison and a payload
      // comparison coincide for them (every crossing mints a fresh box
      // AND a fresh payload together). BYTES is S014's registered
      // exception: it ALIASES, so the SAME source value crossing `unknown`
      // via two independent `dynFrom` calls produces two DIFFERENT boxes
      // (and, since `pushNewBytesPayload` also runs per call, two
      // different `$dynBytes` wrappers) around the IDENTICAL `$bytes`
      // ref — Node's `u1 === u2` is true there (erased casts hand back
      // the same object), so this must compare past both wrapper layers
      // to the shared payload to agree (SEMANTICS.md's S014 bytes
      // amendment, unit-pinned: "crossing twice is === through unknown").
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayloadBytes(c, (x) => x.localGet(0));
        this.bytesPayloadBytes(c, (x) => x.localGet(1));
        c.refEq();
      });
      // HANDLE and JSVAL have their OWN arms in C and do NOT fall into the
      // default: a handle compares its payload (tag + pointer,
      // scr_json.c:2297) and an island value routes to the ENGINE's
      // strict equality (scr_json.c:2304). Neither is constructible on
      // this tier, so neither may borrow the box-identity answer below —
      // that would be a wrong answer rather than a loud one.
      if (this.deps.handle !== undefined) {
        // INC-29 U1: a handle is its payload (C's tag + pointer compare);
        // the process streams carry no pointer, so the tag decides them.
        this.arm(c, K, [DK.HANDLE], () => {
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          c.localGet(1);
          c.structGet(dynT, DYN_REF);
          c.refEq();
          c.localGet(0);
          c.structGet(dynT, DYN_NUM);
          c.localGet(1);
          c.structGet(dynT, DYN_NUM);
          c.f64Eq();
          c.i32And();
        });
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      }
      // ARR compares its VECTOR (unit P, review B2): an `any[]` value is
      // an island array's own vector, and crossing back into a dynamic
      // value boxes that vector afresh (dynFromHelper's array<jsval> arm),
      // so two boxes of one vector are one JS array — BYTES's reasoning.
      this.arm(c, K, [DK.ARR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refEq();
      });
      // OBJ — and ONLY that one now (BYTES and ARR have their own arms
      // above): C's `default: return a == b` (scr_json.c:2310). Node
      // identity is the dyn tree's object identity because an object is
      // never reboxed.
      c.localGet(0);
      c.localGet(1);
      c.refEq();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.svZero(a, b) → i32 — SameValueZero: `===` with exactly one
   * arm changed, NaN matching NaN. `Array.prototype.includes` is the only
   * caller, because it is the only method in this file the spec routes
   * here — `indexOf` and `lastIndexOf` keep strict equality, so
   * `[1,2,NaN].includes(NaN)` is true while `[1,2,NaN].indexOf(NaN)` is
   * -1. That split is JS's own, not an inconsistency of ours. The other
   * direction (+0 matching -0) needs no arm: `f64.eq` already answers it
   * inside `strictEq`, and SameValueZero wants the same answer. */
  svZero(): number {
    return this.cached("svZero", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.strictEq());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      // The one pair strict equality answers false for and this answers
      // true: both NUM, both NaN. NaN is the only double failing `n == n`.
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.f64Ne();
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.f64Ne();
      c.i32And();
      c.return_();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.isObject(d) → i32 — B.3's shared predicate (increment 23
   * P2a, design-p2.txt): Node's `actual != null && typeof actual ===
   * 'object'` over a dyn value. ARR/OBJ/BYTES/PROMISE/HANDLE → true
   * (Node's real typeof answers "object" for all five); NULL/UNDEF/
   * BOOL/NUM/STR/FUNC → false — FUNC excluded because typeof is
   * "function" (own re-measure, matching 1770's own line 22 shape).
   * Drives both the comma-disparity line rule (P2b) and
   * checkOperatorMorph below. */
  isObject(): number {
    return this.cached("isObject", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.typedArm(c, 0, K, () => c.i32Const(1)); // Unit I: typeof "object"
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.i32Or();
      c.localGet(K);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.localGet(K);
      c.i32Const(DK.PROMISE);
      c.i32Eq();
      c.i32Or();
      c.localGet(K);
      c.i32Const(DK.HANDLE);
      c.i32Eq();
      c.i32Or();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.checkOperatorMorph(a, b, deep) → i32 — B.5's header morph
   * (increment 23 P2a), assertion_error.js:92-105 ported: `deep` NEVER
   * morphs (Node's own gate is `operator === 'strictEqual'`, exactly
   * the non-deep strictEqual family — own re-measure: deep-fn keeps
   * the deep header regardless); otherwise morphs when BOTH operands
   * are dyn-objects (isObject) OR both are FUNC. Own re-measure:
   * fn-vs-fn morphs (the reference-equal header), fn-vs-obj does not
   * (the plain header), arr-vs-obj morphs the same as obj-vs-obj. */
  checkOperatorMorph(): number {
    return this.cached("checkOperatorMorph", [this.dynRef(), this.dynRef(), I32], [I32], (idx) => {
      const dynT = this.dynT();
      const isObj = this.isObject();
      const c = new Code();
      const DEEP = 2;
      c.localGet(DEEP);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(isObj);
      c.localGet(1);
      c.call(isObj);
      c.i32And();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32And();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.sameValueDyn(a, b) → i32 — 0.3/B.1 (increment 23 P2a):
   * SameValue over dyn values reuses strictEq for every kind EXCEPT
   * NUM, where strictEq's `f64.eq` gives NaN!==NaN and +0===-0, both
   * wrong for SameValue — routed instead to the injected sameValueF64
   * (increment 23 P1's own helper). Do NOT port C's re-implemented
   * switch (own re-measure, 0.3): its BYTES default arm compares the
   * BOX, wrong for this tier's aliasing semantics (S014) — reusing
   * strictEq inherits every already-measured, already-pinned decision
   * instead (bytes payload aliasing, the FUNC closure identity through
   * the universal unwrap, board #89, B.1a). */
  sameValueDyn(): number {
    return this.cached("sameValueDyn", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const sameF64 = this.deps.sameValueF64();
      const strictEqFn = this.strictEq();
      const c = new Code();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.call(sameF64);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(strictEqFn);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.deepEqDyn(a, b) → i32 — B.2's kind-wise deep walk
   * (increment 23 P2a), wired to P1's OWN deqEnter/deqLeave cycle memo
   * for the ARR and OBJ arms (B.4: "the dyn walk wants the IDENTICAL
   * coinductive step" — no second memo; injected via DynDeps). The
   * ref.eq fast path is Node's own `val1===val2` (innerDeepEqual's
   * first line), checked BEFORE the memo is ever consulted, exactly
   * like the static per-type deepEqHelper's own wrapper. JSVAL is
   * `unreachable` alongside HANDLE (0.1, dyn.ts:93-108 — no island
   * fence, no pending check, no placeholder: the ~40 C lines that
   * exist only to serve JSVAL are simply not ported).
   * B.4's CAVEAT, honored on every exit of the ARR/OBJ walk: deqEnter
   * is matched by deqLeave on EVERY path out, not just the final
   * success return — the length gate, the null-proto gate, the
   * key-absent gate, and each per-element/per-value mismatch all pop
   * before returning false; only a genuine WALK verdict (0) reaches
   * the recursive walk at all, matching the wrapper shape P1's own
   * deepEqHelper uses for the static composite types. */
  deepEqDyn(): number {
    return this.cached("deepEqDyn", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const fnT = this.fnT();
      const objT = this.objT();
      const bytesPayloadT = this.bytesPayloadT();
      const entryT = this.entryT();
      const entriesArrT = this.entriesArrayType();
      const arrRefT = this.arrRef();
      const objRefT = this.objRef();
      const entryRefT = this.entryRef();
      const sameF64 = this.deps.sameValueF64();
      const strEqFn = this.deps.strEq();
      const equalsBytes = this.deps.bytesEquals();
      const deqEnter = this.deps.deqEnter();
      const deqLeave = this.deps.deqLeave();
      const objGetFn = this.objGet();
      const c = new Code();
      const A = 0;
      const B = 1;
      const KA = 2;
      const KB = 3;
      const DQ = 4;
      const ARRA = 5;
      const ARRB = 6;
      const AI = 7;
      const AN = 8;
      const OBJA = 9;
      const OBJB = 10;
      const OI = 11;
      const ON = 12;
      const ENTRY = 13;
      const KEY = 14;
      const BV = 15;

      // Node's val1===val2, innerDeepEqual's own first line — BEFORE the
      // memo is ever consulted.
      c.localGet(A);
      c.localGet(B);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();

      c.localGet(A);
      c.structGet(dynT, DYN_KIND);
      c.localTee(KA);
      c.localGet(B);
      c.structGet(dynT, DYN_KIND);
      c.localTee(KB);
      const typedDeps = this.deps.typed;
      if (typedDeps !== undefined) {
        // Unit I: deep equality over a dynamic typed array is not modeled.
        this.isTyped(c, A, KA);
        this.isTyped(c, B, KB);
        c.i32Or();
        c.ifVoid();
        typedDeps.refuse(c, "deep equality over a typed array held in a dynamic value is not supported yet");
        c.unreachable();
        c.end();
      }
      const acc = this.deps.accessors;
      if (acc !== undefined) {
        // Unit A2: an accessor member reached as a value (the a-side walk
        // below hands entry values straight in): Node's comparison reads
        // it through the getter; this walk cannot, so it refuses by name.
        c.localGet(KA);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.localGet(KB);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        acc.refuse(c);
        c.unreachable();
        c.end();
      }
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();

      // UNDEF, NULL -> 1
      c.localGet(KA);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(KA);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();

      // BIGINT -> by value
      this.bigArm(c, KA, () => {
        this.bigPayload(c, A);
        this.bigPayload(c, B);
        c.call(this.deps.big!.eq());
      });
      // SYMBOL -> by identity
      this.symArm(c, KA, () => {
        this.symPayload(c, A);
        this.symPayload(c, B);
        c.refEq();
      });

      // BOOL -> the shared num slot, exact (0/1)
      c.localGet(KA);
      c.i32Const(DK.BOOL);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_NUM);
      c.localGet(B);
      c.structGet(dynT, DYN_NUM);
      c.f64Eq();
      c.return_();
      c.end();

      // NUM -> SameValue (Object.is: NaN==NaN, +0 != -0)
      c.localGet(KA);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_NUM);
      c.localGet(B);
      c.structGet(dynT, DYN_NUM);
      c.call(sameF64);
      c.return_();
      c.end();

      // STR -> content
      c.localGet(KA);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localGet(B);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.call(strEqFn);
      c.return_();
      c.end();

      // FUNC -> FN_CLOS ref.eq (B.1a: the box is a boundary artifact, never the identity)
      c.localGet(KA);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.fnPayload(c, (x) => x.localGet(A));
      c.structGet(fnT, FN_CLOS);
      this.fnPayload(c, (x) => x.localGet(B));
      c.structGet(fnT, FN_CLOS);
      c.refEq();
      c.return_();
      c.end();

      // PROMISE -> payload identity (B.6: Node-exact, not an approximation)
      c.localGet(KA);
      c.i32Const(DK.PROMISE);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.structGet(dynT, DYN_REF);
      c.localGet(B);
      c.structGet(dynT, DYN_REF);
      c.refEq();
      c.return_();
      c.end();

      // HANDLE, JSVAL -> unconstructible here; trap rather than borrow an answer (A.5/0.1)
      if (this.deps.handle !== undefined) {
        // INC-29 U1: one handle equals itself; any other comparison of
        // handles is fenced.
        c.localGet(KA);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        c.localGet(A);
        c.structGet(dynT, DYN_REF);
        c.localGet(B);
        c.structGet(dynT, DYN_REF);
        c.refEq();
        c.localGet(A);
        c.structGet(dynT, DYN_NUM);
        c.localGet(B);
        c.structGet(dynT, DYN_NUM);
        c.f64Eq();
        c.i32And();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        this.handleFence(c, "deep equality");
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(KA);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.ifVoid();
        c.unreachable();
        c.end();
      } else {
        c.localGet(KA);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.localGet(KA);
        c.i32Const(DK.JSVAL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.unreachable();
        c.end();
      }

      // BYTES -> the prototype gate (isBuffer), then content
      c.localGet(KA);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.ifVoid();
      this.bytesPayload(c, (x) => x.localGet(A));
      c.structGet(bytesPayloadT, BYTES_PAYLOAD_IS_BUFFER);
      this.bytesPayload(c, (x) => x.localGet(B));
      c.structGet(bytesPayloadT, BYTES_PAYLOAD_IS_BUFFER);
      c.i32Eq();
      c.ifVoid();
      this.bytesPayloadBytes(c, (x) => x.localGet(A));
      this.bytesPayloadBytes(c, (x) => x.localGet(B));
      c.call(equalsBytes);
      c.return_();
      c.end();
      c.i32Const(0);
      c.return_();
      c.end();

      // ARR -> the cycle memo, then length + per-index deepEqDyn
      c.localGet(KA);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.localGet(B);
      c.call(deqEnter);
      c.localSet(DQ);
      c.localGet(DQ);
      c.f64Const(1);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(DQ);
      c.f64Const(2);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(A));
      c.localSet(ARRA);
      this.arrPayload(c, (x) => x.localGet(B));
      c.localSet(ARRB);
      this.arrLen(c, (x) => x.localGet(ARRA));
      c.localSet(AN);
      this.arrLen(c, (x) => x.localGet(ARRB));
      c.localGet(AN);
      c.i32Ne();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(AI);
      c.block();
      c.loop();
      c.localGet(AI);
      c.localGet(AN);
      c.i32GeS();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(ARRA), (x) => x.localGet(AI));
      this.arrAt(c, (x) => x.localGet(ARRB), (x) => x.localGet(AI));
      c.call(this.deepEqDyn());
      c.i32Eqz();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(AI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(AI);
      c.br(0);
      c.end();
      c.end();
      c.call(deqLeave);
      c.i32Const(1);
      c.return_();
      c.end();

      // OBJ -> the cycle memo, the null-proto gate, key-count + a-into-b value walk
      c.localGet(KA);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      c.localGet(A);
      c.localGet(B);
      c.call(deqEnter);
      c.localSet(DQ);
      c.localGet(DQ);
      c.f64Const(1);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(DQ);
      c.f64Const(2);
      c.f64Eq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(A));
      c.localSet(OBJA);
      this.objPayload(c, (x) => x.localGet(B));
      c.localSet(OBJB);
      const urlDeps = this.deps.url;
      if (urlDeps !== undefined) {
        // Unit I: deep equality over a URL is not modeled.
        c.localGet(OBJA);
        c.refTest(this.objUrlT());
        c.localGet(OBJB);
        c.refTest(this.objUrlT());
        c.i32Or();
        c.ifVoid();
        urlDeps.refuse(c);
        c.unreachable();
        c.end();
      }
      if (this.regexLive) {
        // Unit F1: two island RegExps are equal when their source,
        // flags and lastIndex are (Node's areSimilarRegExps); a RegExp
        // and a plain object differ by prototype.
        const reT = this.deps.regex!.reType();
        const reOf = (o: number): void => {
          c.localGet(o);
          c.refCast(this.objRegexT());
          c.structGet(this.objRegexT(), this.objPayloadSlot());
          c.refCast(reT);
        };
        c.localGet(OBJA);
        c.refTest(this.objRegexT());
        c.localGet(OBJB);
        c.refTest(this.objRegexT());
        c.i32Ne();
        c.ifVoid();
        c.call(deqLeave);
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(OBJA);
        c.refTest(this.objRegexT());
        c.ifVoid();
        reOf(OBJA);
        c.structGet(reT, 0);
        reOf(OBJB);
        c.structGet(reT, 0);
        c.call(strEqFn);
        reOf(OBJA);
        c.structGet(reT, 1);
        reOf(OBJB);
        c.structGet(reT, 1);
        c.call(strEqFn);
        c.i32And();
        reOf(OBJA);
        c.structGet(reT, RE_F_LAST_INDEX);
        reOf(OBJB);
        c.structGet(reT, RE_F_LAST_INDEX);
        c.f64Eq();
        c.i32And();
        c.i32Eqz();
        c.ifVoid();
        c.call(deqLeave);
        c.i32Const(0);
        c.return_();
        c.end();
        c.end();
      }
      const link = this.deps.protoLink;
      if (link !== undefined) {
        // Unit A2: Node's strict comparison compares the PROTOTYPES of
        // two objects; a linked island object's is not Object.prototype,
        // and this walk does not compare chains, so it refuses by name.
        if (this.objModelLive) {
          // Units U3 + U4: every object is linked here; only two objects
          // whose prototype links differ refuse (one shared link, or none,
          // compares as before).
          const pOf = (local: number): void => {
            c.localGet(local);
            c.refTest(this.objLinkedT());
            c.ifResult(this.dynRef());
            c.localGet(local);
            c.refCast(this.objLinkedT());
            c.structGet(this.objLinkedT(), this.olProto());
            c.else_();
            c.refNull(this.dynT());
            c.end();
          };
          pOf(OBJA);
          pOf(OBJB);
          c.refEq();
          c.i32Eqz();
        } else {
          c.localGet(OBJA);
          c.refTest(this.objLinkedT());
          c.localGet(OBJB);
          c.refTest(this.objLinkedT());
          c.i32Or();
        }
        c.ifVoid();
        link.refuse(c);
        c.unreachable();
        c.end();
      }
      c.localGet(OBJA);
      c.structGet(objT, OBJ_PROTO);
      c.localGet(OBJB);
      c.structGet(objT, OBJ_PROTO);
      c.i32Ne();
      if (this.builtinObjsLive) {
        // A WeakMap or WeakSet equals only itself (Node compares weak
        // collections by reference; the ref.eq fast path above already
        // answered that case), board #218.
        c.localGet(OBJA);
        c.structGet(objT, OBJ_PROTO);
        c.i32Const(OBJ_PROTO_WEAKMAP);
        c.i32GeU();
        c.i32Or();
      }
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      if (this.builtinTablesLive) {
        // GH #183/#185: two untyped Maps compare their entries too.
        c.localGet(OBJA);
        c.structGet(objT, OBJ_PROTO);
        c.i32Const(OBJ_PROTO_MAP);
        c.i32Eq();
        c.ifVoid();
        c.localGet(A);
        c.localGet(B);
        c.call(this.builtinMapDeepEq());
        c.i32Eqz();
        c.ifVoid();
        c.call(deqLeave);
        c.i32Const(0);
        c.return_();
        c.end();
        c.end();
      }
      c.localGet(OBJA);
      c.structGet(objT, OBJ_LEN);
      c.localSet(ON);
      c.localGet(OBJB);
      c.structGet(objT, OBJ_LEN);
      c.localGet(ON);
      c.i32Ne();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(0);
      c.localSet(OI);
      c.block();
      c.loop();
      c.localGet(OI);
      c.localGet(ON);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OBJA);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(OI);
      c.arrayGet(entriesArrT);
      c.localTee(ENTRY);
      c.structGet(entryT, ENTRY_KEY);
      c.localSet(KEY);
      c.localGet(OBJB);
      c.localGet(KEY);
      c.call(objGetFn);
      c.localTee(BV);
      c.refIsNull();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(ENTRY);
      c.structGet(entryT, ENTRY_VALUE);
      c.localGet(BV);
      c.call(this.deepEqDyn());
      c.i32Eqz();
      c.ifVoid();
      c.call(deqLeave);
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(OI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(OI);
      c.br(0);
      c.end();
      c.end();
      c.call(deqLeave);
      c.i32Const(1);
      c.return_();
      c.end();

      // Exhaustive over DK's 12 kinds; every arm above returns or traps.
      c.unreachable();
      this.mb.setBody(
        idx,
        [I32, I32, F64, arrRefT, arrRefT, I32, I32, objRefT, objRefT, I32, I32, entryRefT, this.deps.strRef(), this.dynRef()],
        c.bytes(),
      );
    });
  }

  /** %w.dyn.truthy(d) → i32 — ToBoolean over a dyn value, `scr_dyn_truthy`
   * ported: bools by value, numbers falsy exactly for 0/-0/NaN, strings
   * falsy exactly when empty, every object-shaped kind true, the units
   * false. */
  truthy(): number {
    return this.cached("truthy", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const X = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.bigPayload(c, 0); c.call(this.deps.big!.truthy()); });
      this.symArm(c, K, () => c.i32Const(1));
      this.typedArm(c, 0, K, () => c.i32Const(1)); // Unit I
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
      });
      this.arm(c, K, [DK.NUM], () => {
        // (x == x) & (x != 0) — false for NaN, 0 and -0.
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.localTee(X);
        c.localGet(X);
        c.f64Eq();
        c.localGet(X);
        c.f64Const(0);
        c.f64Ne();
        c.i32And();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.arrayLen();
        c.i32Const(0);
        c.i32Ne();
      });
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => c.i32Const(0));
      // An island value's ToBoolean is the ENGINE's answer (the bigint 0n
      // edge); nothing constructs one on this tier.
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      c.i32Const(1); // OBJ, ARR, BYTES, FUNC, HANDLE, PROMISE
      this.mb.setBody(idx, [I32, F64], c.bytes());
    });
  }

  /** %w.dyn.typeof(d) → the JS `typeof` answer, `scr_dyn_typeof` ported.
   * `null` answers "object" — JS's oldest wart, preserved. The trailing
   * "undefined" is C's own default arm, which its exhaustive switch makes
   * dead; it is transcribed rather than dropped so the port reads against
   * the original. */
  typeOf(): number {
    return this.cached("typeof", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => this.deps.lit(c, "bigint"));
      this.symArm(c, K, () => this.deps.lit(c, "symbol"));
      this.typedArm(c, 0, K, () => this.deps.lit(c, "object")); // Unit I
      // C tests the island kind BEFORE the switch and early-returns into
      // the engine's own typeof (scr_json.c:1122) — so JSVAL has no answer
      // this tier can spell, and it must not fall through to the default's
      // "undefined". Unconstructible here, so it traps instead of guessing
      // (truthy's JSVAL arm, same stance, same reason).
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.BOOL], () => this.deps.lit(c, "boolean"));
      this.arm(c, K, [DK.NUM], () => this.deps.lit(c, "number"));
      this.arm(c, K, [DK.STR], () => this.deps.lit(c, "string"));
      this.arm(c, K, [DK.FUNC], () => this.deps.lit(c, "function"));
      this.arm(c, K, [DK.NULL, DK.OBJ, DK.ARR, DK.BYTES, DK.HANDLE, DK.PROMISE], () =>
        this.deps.lit(c, "object"),
      );
      this.deps.lit(c, "undefined");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.toStr(d) → `String(u)` over a dyn value — the C emitter's
   * `sc_ds` walker. Note how it differs from `typeof`'s table and from
   * the METHOD spelling `u.toString()`: numbers spell NaN and Infinity
   * out (JSON's `null` is a serializer-ism, not a ToString one), arrays
   * run Array.prototype.toString (join with "," where null and undefined
   * ELEMENTS render EMPTY and nested arrays flatten through the
   * recursion), and plain objects are "[object Object]".
   *
   * C accumulates into a byte buffer; this concatenates, which is
   * quadratic on a long array but is the only string-building primitive
   * the tier has (%w.concat is the one place string storage is written).
   * The union ToString helper made the same trade. */
  toStr(): number {
    return this.cached("toStr", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const OUT = 2;
      const I = 3;
      const N = 4;
      const A = 5;
      const E = 6;
      const O = 7;
      const BP = 8;
      const BR = 9;
      const concat = this.deps.concat();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); });
      this.symFence(c, K, "converting to a string");
      this.errProtoGuard(c, (x) => x.localGet(0), "converting to a string"); // GH #238 (review)
      this.typedArm(c, 0, K, () => {
        // Unit I: Array.prototype.join over the elements is not built; the
        // conversion sites are not catchable, so this refuses uncaught.
        this.deps.typed!.refuse(c, "converting a typed array held in a dynamic value to a string is not supported yet");
        c.unreachable();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
      });
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "null"));
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "true");
        c.else_();
        this.deps.lit(c, "false");
        c.end();
      });
      this.arm(c, K, [DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.f64ToStr());
      });
      this.arm(c, K, [DK.ARR], () => {
        this.deps.lit(c, "");
        c.localSet(OUT);
        // V8's join-stack cycle guard (GH #134 review): an array already
        // being converted renders "". Nothing below returns early (its
        // fences trap), so the one joinLeave at the end balances it.
        c.localGet(0);
        c.call(this.joinEnter());
        c.i32Eqz();
        c.ifVoid();
        c.localGet(OUT);
        c.return_();
        c.end();
        this.arrPayload(c, (x) => x.localGet(0));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(OUT);
        this.deps.lit(c, ",");
        c.call(concat);
        c.localSet(OUT);
        c.end();
        this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(I));
        c.localTee(E);
        c.structGet(dynT, DYN_KIND);
        // K is the OUTER dispatch's local, reused for the element kind.
        // Safe only because every arm above returns, so nothing after
        // this point reads the receiver's kind again — if an arm ever
        // falls through instead of returning, this needs its own local.
        c.localSet(K);
        // A null or undefined ELEMENT renders EMPTY — unlike the same
        // value at the top level, which spells itself out.
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(OUT);
        c.localGet(E);
        c.call(idx);
        c.call(concat);
        c.localSet(OUT);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.call(this.joinLeave());
        c.localGet(OUT);
      });
      this.arm(c, K, [DK.OBJ], () => {
        // The dyn tree's ERROR encoding — an object carrying the reserved
        // "%error" key — renders as Error.prototype.toString ("Name:
        // message"), not "[object Object]". Every other object takes the
        // default text.
        this.objPayload(c, (x) => x.localGet(0));
        c.localSet(O);
        // GH #134: an object with a `toString` member of its own (or on
        // its prototype chain) converts through it, which runs user code
        // and may throw: toStrUser's job. A site that converts through
        // this total helper instead refuses by name rather than answer
        // the inherited "[object Object]".
        c.localGet(O);
        this.deps.lit(c, "toString");
        c.call(this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, OWN_TOSTRING_REFUSAL));
        c.unreachable();
        c.end();
        c.localGet(O);
        this.deps.lit(c, "%error");
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(O);
        c.call(this.errStr());
        c.return_();
        c.end();
        if (this.regexLive) {
          // Unit F1: an island RegExp converts as RegExp.prototype.toString.
          this.isRegexPayload(c, O);
          c.ifVoid();
          c.localGet(O);
          c.call(this.regexStr());
          c.return_();
          c.end();
        }
        if (this.urlLive) {
          // Unit I: a URL converts to its href.
          c.localGet(O);
          c.refTest(this.objUrlT());
          c.ifVoid();
          c.localGet(O);
          c.call(this.urlHref());
          c.return_();
          c.end();
        }
        const npRefuse = this.deps.nullProtoToStr;
        if (npRefuse !== undefined) {
          // A null-prototype object has no toString / valueOf to convert
          // through: Node throws a TypeError here. The tier refuses by
          // name instead of answering "[object Object]".
          c.localGet(O);
          c.structGet(this.objT(), OBJ_PROTO);
          this.protoIsNull(c);
          c.ifVoid();
          npRefuse(c);
          c.unreachable();
          c.end();
        }
        if (this.builtinObjsLive) {
          // An opaque container stand-in answers Object.prototype.toString
          // with its class's @@toStringTag (board #218).
          c.localGet(O);
          c.structGet(this.objT(), OBJ_PROTO);
          c.localSet(I);
          this.pushByBuiltinProto(c, I, (name) => `[object ${name}]`, (x) => this.deps.lit(x, "[object Object]"));
        } else {
          this.deps.lit(c, "[object Object]");
        }
      });
      // Object.prototype.toString with the Promise @@toStringTag.
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "[object Promise]"));
      // The runtime handles inherit Object.prototype.toString.
      this.arm(c, K, [DK.HANDLE], () => {
        // (The process streams, tags 11 and 12, have no toStringTag.)
        const tags = this.deps.handle?.toStringTags === true ? (this.deps.handle.classNames ?? []).filter(([t]) => t < 11) : [];
        // #227: a fetch value's toStringTag, by tag.
        for (const [tag, name] of tags) {
          c.localGet(0);
          c.structGet(this.dynT(), DYN_NUM);
          c.f64Const(tag);
          c.f64Eq();
          c.ifResult(this.deps.strRef());
          this.deps.lit(c, `[object ${name}]`);
          c.else_();
        }
        this.deps.lit(c, "[object Object]");
        for (let i = 0; i < tags.length; i++) c.end();
      });
      // Function.prototype.toString, C's arm exactly: the SOURCE a JS
      // engine would echo is gone in a compiled program, so this renders
      // the native-code form engines print for their own non-JS
      // functions — "function <name>() { [native code] }", with the name
      // simply absent (and its space kept) when the value is anonymous.
      // SEMANTICS.md S019.
      this.arm(c, K, [DK.FUNC], () => {
        // GH #134: a function's own `toString` property (the OBJ arm's
        // refusal, for the same reason).
        c.localGet(0);
        this.deps.lit(c, "toString");
        c.call(this.fnOwnGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, OWN_TOSTRING_REFUSAL));
        c.unreachable();
        c.end();
        // GH #135: a class Node defines in JavaScript, read as a dynamic
        // value's constructor (SIG -3): Node echoes the class's source.
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(-3);
        c.i32Eq();
        // (units U3 + U4: a member-less class over a dynamic base, SIG -8,
        // is a class too — Node prints its source)
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(-8);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "converting a class read as a dynamic value's constructor to a string (Node prints its source) is not supported yet"));
        c.end();
        // A builtin's box (a negative signature: a constructor or method
        // the runtime provides, the Function and Error values, a bound
        // function): Node's native-code form, a bound function's nameless.
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.lit(c, "function ");
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SIG);
        c.i32Const(-5);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_NAME);
        c.localTee(OUT);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        c.localGet(OUT);
        c.end();
        c.end();
        c.call(concat);
        this.deps.lit(c, "() { [native code] }");
        c.call(concat);
        c.return_();
        c.end();
        // SEMANTICS.md S019 (amended): Node echoes the function's source
        // text. A box built from a known JavaScript definition carries it
        // (FN_SRC) and answers it; any other compiled function, a cloning
        // module's TypeScript text included (FN_PROTO_SRC_TS), stops by
        // name, never an invented or TypeScript text.
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SRC);
        c.refIsNull();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_PROTO);
        c.i32Const(FN_PROTO_SRC_TS);
        c.i32And();
        c.i32Or();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "converting a compiled function to a string (Node prints its source text, which this build does not keep for this function — SEMANTICS.md S019) is not supported yet"));
        c.unreachable();
        c.end();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_SRC);
        emitFlatCast(c, this.deps.strType());
      });
      // BYTES' text depends on the Buffer flag: a plain Uint8Array joins
      // ELEMENT VALUES with commas (Array.prototype.toString's own rule,
      // typed arrays inherit it — measured: `String(new Uint8Array([1,2,
      // 3]))` is "1,2,3"); a Buffer instead runs its own `toString()`
      // override, a UTF-8 decode (stage B's `toStrHelper("utf8")`,
      // already Node-exact WHATWG replacement behavior) — measured:
      // `String(Buffer.from([1,2,3]))` is three control characters, NOT
      // "1,2,3". The isBuffer flag is currently always false at the one
      // generic crossing site (SEMANTICS.md S037), so only the comma-join
      // half is reachable TODAY — the branch is built anyway so the day
      // the flag can be true, nothing here needs revisiting.
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayload(c, (x) => x.localGet(0));
        c.localTee(BP);
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(this.deps.strRef());
        c.localGet(BP);
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_REF);
        c.call(this.deps.bytesToStrUtf8());
        c.else_();
        this.deps.lit(c, "");
        c.localSet(OUT);
        c.localGet(BP);
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_REF);
        c.localSet(BR);
        this.bytesLenI32(c, (x) => x.localGet(BR));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(OUT);
        this.deps.lit(c, ",");
        c.call(concat);
        c.localSet(OUT);
        c.end();
        c.localGet(OUT);
        c.localGet(BR);
        c.localGet(I);
        c.f64ConvertI32U();
        c.call(this.deps.bytesGet());
        c.call(this.deps.f64ToStr());
        c.call(concat);
        c.localSet(OUT);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(OUT);
        c.end();
      });
      // HANDLE and JSVAL remain unconstructible on this tier.
      this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      c.unreachable();
      this.mb.setBody(
        idx,
        [
          I32,
          this.deps.strRef(),
          I32,
          I32,
          this.arrRef(),
          this.dynRef(),
          this.objRef(),
          this.bytesPayloadRef(),
          this.deps.bytesRefU8(),
        ],
        c.bytes(),
      );
    });
  }

  /** Local `m` = the member `name` OrdinaryToPrimitive consults on the
   * object or function in local `d`, or null when there is none to find
   * (the inherited Object.prototype / Function.prototype member then
   * answers): an object's own member, else its A2 prototype chain's, with
   * an accessor read through its getter (`this` = the object; a getter
   * throw returns `onPending`'s value from the enclosing function); a
   * function's own property. The emitter's emitPrimMemberGet, here so
   * toStrUser can share it. */
  primMemberInto(c: Code, d: number, m: number, name: string, onPending: (c: Code) => void): void {
    const dynT = this.dynT();
    c.localGet(d);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Eq();
    c.ifVoid();
    c.localGet(d);
    this.deps.lit(c, name);
    c.call(this.fnOwnGet());
    c.localSet(m);
    c.else_();
    if (this.viewsLive) {
      // A record view (unit H, class-views.ts): its own member through the
      // accessor — a class view answers its methods and getters there —
      // and none to find when it answers undefined.
      this.isView(c, (x) => x.localGet(d));
      c.ifVoid();
      c.localGet(d);
      this.deps.lit(c, name);
      c.call(this.viewGetK());
      c.localTee(m);
      c.refIsNull();
      c.ifVoid();
      onPending(c);
      c.return_();
      c.end();
      c.localGet(m);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      c.refNull(dynT);
      c.localSet(m);
      c.end();
      c.else_();
    }
    this.objPayload(c, (x) => x.localGet(d));
    this.deps.lit(c, name);
    c.call(this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet());
    c.localSet(m);
    c.localGet(m);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    this.resolveCellInto(c, d, m, onPending);
    c.end();
    if (this.viewsLive) c.end();
    c.end();
  }

  private joinStackG: number | null = null;

  /** The arrays whose ToString / join is running, innermost last — V8's
   * join stack (CycleProtectedArrayJoin): an array met again while its own
   * join runs renders "" instead of recursing (GH #134 review). */
  private joinStack(): number {
    this.joinStackG ??= this.mb.addGlobal(this.arrRef(), true, (w) => {
      w.u8(0xd0); // ref.null
      w.sleb(this.deps.arrVec().struct);
    });
    return this.joinStackG;
  }

  /** %w.dyn.joinEnter(arr) → i32: 0 when the array is already being
   * joined (the caller answers ""), else 1 with it pushed — the caller
   * then calls joinLeave on every way out. */
  joinEnter(): number {
    return this.cached("joinEnter", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const S = 1;
      const I = 2;
      const N = 3;
      const g = this.joinStack();
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      this.pushNewArr(c);
      c.globalSet(g);
      c.end();
      c.globalGet(g);
      c.localSet(S);
      this.arrLen(c, (x) => x.localGet(S));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(S), (x) => x.localGet(I));
      c.structGet(this.dynT(), DYN_REF);
      c.localGet(0);
      c.structGet(this.dynT(), DYN_REF);
      c.refEq();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(S);
      c.localGet(0);
      c.call(this.arrPush());
      c.i32Const(1);
      this.mb.setBody(idx, [this.arrRef(), I32, I32], c.bytes());
    });
  }

  /** %w.dyn.joinLeave() — pops joinEnter's push. */
  joinLeave(): number {
    return this.cached("joinLeave", [], [], (idx) => {
      const c = new Code();
      const v = this.deps.arrVec();
      const g = this.joinStack();
      c.globalGet(g);
      c.globalGet(g);
      c.structGet(v.struct, VEC_LEN);
      c.i32Const(1);
      c.i32Sub();
      c.structSet(v.struct, VEC_LEN);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.fmtSUser(d) → i32 (GH #134): does util.format's `%s` String()
   * this value rather than inspect it — an object whose `toString`, own
   * or inherited through an A2 link, is a function (Node's
   * hasBuiltInToString answers false: the member is not a built-in
   * prototype's). An accessor member refuses by name (Node runs the
   * getter to decide). Every other value answers 0. */
  fmtSUser(): number {
    return this.cached("fmtSUser", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const M = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "toString");
      c.call(this.protoLinkLive || this.accessorsLive ? this.memberLookup() : this.objGet());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      if (this.accessorsLive) {
        // Node's hasBuiltInToString reads the member — a getter runs,
        // and its answer decides. Not modelled: refuse by name.
        c.localGet(M);
        this.isAccessorCell(c);
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "util.format's %s over an object whose toString is a getter is not supported yet"));
        c.unreachable();
        c.end();
      }
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.toStrMember(recv, what, hasArg) → dyn (GH #134): the
   * member rung of the method call `recv.toString()` (the emitter's
   * dyn.toString). An object or function with a `toString` member to
   * find, own or inherited, calls it with `this` = recv and answers its
   * STRING result; a member that is not callable throws Node's "<what> is
   * not a function". Null with the exception pending on a throw. With no
   * member to find (or a receiver of another kind) the receiver itself
   * comes back, and the caller's kind dispatch answers — a STRING
   * receiver's own text is that answer. Two shapes refuse by name: an
   * explicit argument (the call site's encoding, which the member would
   * receive) and a member answering a non-string (the call's IR type is
   * string). */
  toStrMember(): number {
    return this.cached("toStrMember", [this.dynRef(), this.deps.strRef(), I32], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const vec = this.deps.arrVec();
      const c = new Code();
      const K = 3;
      const M = 4;
      const R = 5;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.localGet(K);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.primMemberInto(c, 0, M, "toString", (x) => x.refNull(dynT));
      c.localGet(M);
      c.refIsNull();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Ne();
      c.ifVoid();
      c.localGet(1);
      c.call(this.notFn());
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(2);
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "calling an object's own toString member with an argument is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.thisPush());
      c.localGet(M);
      c.i32Const(0);
      c.i32Const(0);
      c.arrayNewDefault(vec.bufType);
      c.structNew(vec.struct);
      this.deps.lit(c, "toString");
      c.call(this.callFn());
      c.localSet(R);
      c.call(this.thisPop());
      c.localGet(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(R);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Ne();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "an own toString member that answers a non-string value, called as a method, is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.dynRef(), this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.toStrUser(d) → ToString(d), or null with the exception
   * pending (GH #134). `String(u)`, `${u}`, a dynamic array's join and
   * the concatenation operators convert through this: an object or a
   * function runs OrdinaryToPrimitive with the STRING hint over its
   * members, own or inherited through an A2 prototype link — a callable
   * `toString` is called with the value as `this`, then `valueOf`; the
   * first primitive answer converts, a throw propagates, and neither
   * answering a primitive is Node's "Cannot convert object to primitive
   * value" TypeError. With no `toString` member to find, the inherited
   * Object.prototype / Function.prototype member answers, which is toStr.
   * An array is Array.prototype.toString — join(",") — over this same
   * conversion of each element (a null or undefined element renders
   * empty). Every other kind runs no user code and is toStr. */
  toStrUser(): number {
    return this.cached("toStrUser", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const concat = this.deps.concat();
      const vec = this.deps.arrVec();
      const c = new Code();
      const K = 1;
      const M = 2;
      const R = 3;
      const OUT = 4;
      const A = 5;
      const N = 6;
      const I = 7;
      const E = 8;
      const S = 9;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.typedArm(c, 0, K, () => {
        c.localGet(0);
        c.call(this.toStr());
      });
      /** Calls the FUNC member in M with the value as `this` and no
       * arguments: a throw returns null; a primitive answer returns its
       * text. An object answer falls through. */
      const callM = (name: string): void => {
        c.localGet(0);
        c.call(this.thisPush());
        c.localGet(M);
        c.i32Const(0);
        c.i32Const(0);
        c.arrayNewDefault(vec.bufType);
        c.structNew(vec.struct);
        this.deps.lit(c, name);
        c.call(this.callFn());
        c.localSet(R);
        c.call(this.thisPop());
        c.localGet(R);
        c.refIsNull();
        c.ifVoid();
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
        // NULL BOOL NUM STR UNDEF
        c.localGet(R);
        c.structGet(dynT, DYN_KIND);
        c.localTee(K);
        c.i32Const(DK.STR);
        c.i32LeU();
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(R);
        c.call(this.toStr());
        c.return_();
        c.end();
      };
      const mIsFunc = (): void => {
        c.localGet(M);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.FUNC);
        c.i32Eq();
      };
      const onPending = (x: Code): void => x.refNull(this.deps.strType());
      this.arm(c, K, [DK.OBJ, DK.FUNC], () => {
        this.primMemberInto(c, 0, M, "toString", onPending);
        c.localGet(M);
        c.refIsNull();
        c.ifVoid();
        // No toString to find: the inherited one, which runs no user
        // code — except on a null-prototype object, which inherits
        // nothing and goes on to valueOf.
        if (this.deps.nullProtoToStr !== undefined) {
          c.localGet(K);
          c.i32Const(DK.OBJ);
          c.i32Eq();
          c.ifResult(I32);
          this.objPayload(c, (x) => x.localGet(0));
          c.structGet(this.objT(), OBJ_PROTO);
          this.protoIsNull(c);
          c.else_();
          c.i32Const(0);
          c.end();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(0);
          c.call(this.toStr());
          c.return_();
          c.end();
        } else {
          c.localGet(0);
          c.call(this.toStr());
          c.return_();
        }
        c.else_();
        mIsFunc();
        c.ifVoid();
        callM("toString");
        c.end();
        c.end();
        this.primMemberInto(c, 0, M, "valueOf", onPending);
        c.localGet(M);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        mIsFunc();
        c.ifVoid();
        callM("valueOf");
        c.end();
        c.end();
        // The inherited valueOf answers the object itself.
        this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert object to primitive value"));
        c.refNull(this.deps.strType());
      });
      this.arm(c, K, [DK.ARR], () => {
        this.deps.lit(c, "");
        c.localSet(OUT);
        // V8's join-stack cycle guard: an array already being converted
        // renders "".
        c.localGet(0);
        c.call(this.joinEnter());
        c.i32Eqz();
        c.ifVoid();
        c.localGet(OUT);
        c.return_();
        c.end();
        this.arrPayload(c, (x) => x.localGet(0));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(0);
        c.i32Ne();
        c.ifVoid();
        c.localGet(OUT);
        this.deps.lit(c, ",");
        c.call(concat);
        c.localSet(OUT);
        c.end();
        this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(I));
        c.localTee(E);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(E);
        c.call(idx);
        c.localTee(S);
        c.refIsNull();
        c.ifVoid();
        c.call(this.joinLeave());
        c.refNull(this.deps.strType());
        c.return_();
        c.end();
        c.localGet(OUT);
        c.localGet(S);
        c.call(concat);
        c.localSet(OUT);
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.call(this.joinLeave());
        c.localGet(OUT);
      });
      c.localGet(0);
      c.call(this.toStr());
      this.mb.setBody(
        idx,
        [I32, this.dynRef(), this.dynRef(), this.deps.strRef(), this.arrRef(), I32, I32, this.dynRef(), this.deps.strRef()],
        c.bytes(),
      );
    });
  }

  /** %w.dyn.errStr(obj) → the ERROR encoding's text: Error.prototype
   * .toString (ES2025 20.5.3.4) over the `name`/`message` members the
   * `%error` marker sits beside — Node's `String(err)`, which carries no
   * stack either. `name` is "Error" when it holds undefined and its
   * ToString otherwise, `message` the empty string when it holds
   * undefined (GH #137: `e.name = 5` prints "5: m", `e.name = ""` the
   * message alone); the ": " joins only two non-empty sides. A member the
   * box does not own (a marker-carrying object, S025; a delete on a
   * dynamic object is refused by name) contributes "". */
  errStr(): number {
    return this.cached("errStr", [this.objRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const NS = 1;
      const MS = 2;
      const CM = 3;
      const CS = 4;
      const A = 5;
      c.localGet(0);
      c.call(this.errNamePart());
      c.localSet(NS);
      c.localGet(0);
      c.call(this.errMsgPart());
      c.localSet(MS);
      // A Node internal error renders through NodeError's own toString:
      // `Name [CODE]: message` — keyed, as errToStrHelper keys it, on the
      // error's STAMPED code slot ("ERR_…"), never on a `code` member a
      // program wrote (Error.prototype.toString ignores those).
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(CM);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CM);
      c.structGet(this.deps.errT(), this.deps.errCode());
      c.localTee(CS);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(CS);
      c.arrayLen();
      c.i32Const(4);
      c.i32GeU();
      c.ifVoid();
      [0x45, 0x52, 0x52, 0x5f].forEach((u, i) => {
        c.localGet(CS);
        c.i32Const(i);
        c.arrayGetU(this.deps.strType());
        c.i32Const(u);
        c.i32Eq();
        if (i > 0) c.i32And();
      });
      c.localSet(A);
      c.end();
      c.end();
      c.end();
      c.localGet(NS);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(MS);
      c.return_();
      c.end();
      c.localGet(MS);
      c.arrayLen();
      c.i32Eqz();
      c.localGet(A);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(NS);
      c.return_();
      c.end();
      c.localGet(A);
      c.ifVoid();
      c.localGet(NS);
      this.deps.lit(c, " [");
      c.call(this.deps.concat());
      c.localGet(CS);
      c.call(this.deps.concat());
      this.deps.lit(c, "]");
      c.call(this.deps.concat());
      c.localSet(NS);
      c.end();
      c.localGet(NS);
      this.deps.lit(c, ": ");
      c.call(this.deps.concat());
      c.localGet(MS);
      c.call(this.deps.concat());
      this.mb.setBody(idx, [this.deps.strRef(), this.deps.strRef(), { kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.deps.strRef(), I32], c.bytes());
    });
  }

  /** One member of the error encoding as Error.prototype.toString reads
   * it: undefined → `undef`, a string as is, anything else its ToString
   * (toStr: total, fencing a user toString); absent → `absent()`. */
  private errPart(key: string, undef: string, absent: (c: Code) => void): (idx: number) => void {
    return (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const M = 1;
      c.localGet(0);
      this.deps.lit(c, key);
      c.call(this.errLiveMember());
      c.localTee(M);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.return_();
      c.end();
      c.localGet(0);
      this.deps.lit(c, key);
      c.call(this.objGet());
      c.localTee(M);
      c.refIsNull();
      c.ifVoid();
      absent(c);
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(M);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.return_();
      c.end();
      c.localGet(M);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      this.deps.lit(c, undef);
      c.return_();
      c.end();
      c.localGet(M);
      c.call(this.toStr());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    };
  }

  /** %w.dyn.errNamePart(obj) → the `name` side of errStr (see there). */
  errNamePart(): number {
    return this.cached("errNamePart", [this.objRef()], [this.deps.strRef()], this.errPart("name", "Error", (c) => this.deps.lit(c, "")));
  }

  /** %w.dyn.errMsgPart(obj) → the `message` side of errStr (see there). */
  errMsgPart(): number {
    return this.cached("errMsgPart", [this.objRef()], [this.deps.strRef()], this.errPart("message", "", (c) => this.deps.lit(c, "")));
  }

  /** %w.dyn.objPutW(obj, key, v): objPut, then — when `obj` is an
   * error's encoding (errLinkOf, constant time) — errWriteThrough. Every
   * writer of an object's members from user code goes through here: a
   * keyed or dot write, Object.assign's copies. */
  objPutW(): number {
    return this.cached("objPutW", [this.objRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const L = 3;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(L);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(L);
      c.localGet(1);
      c.localGet(2);
      c.call(this.errWriteThrough());
      // GH #191: the instance's own member took it (its field, whose
      // entry the store mirrored, or its setter).
      c.ifVoid();
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.objPut());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  }

  private errExtraG: number | null = null;
  /** GH #137: set once any error's encoding is given a member beyond
   * `name` / `message` (an own `toString`, say). Until then String(e) of
   * a typed error answers from its slots without looking for its
   * encoding (errExtraWritten), which is what keeps that conversion
   * constant time. */
  errExtraGlobal(): number {
    this.errExtraG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.errExtraG;
  }

  /** %w.dyn.errWriteThrough(e, key, v): after `enc[key] = v` on the
   * encoding of error `e` (GH #137). The error and its encoding are one
   * JS value, so `name` / `message` holding a string write the error's
   * slot as well — every typed reader (`(e as Error).name`, its
   * `toString()`, the uncaught report) sees it, and every dynamic reader
   * of those two members reads the slot (keyGet, errNamePart, errMsgPart).
   * A non-string `name` or `message` cannot live in the slot and is a
   * named fence. Any other key marks errExtraGlobal. */
  errWriteThrough(): number {
    return this.cached("errWriteThrough", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.deps.strRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const errT = this.deps.errT();
      const c = new Code();
      for (const [key, slot] of [["name", this.deps.errName()], ["message", this.deps.errMessage()]] as const) {
        c.localGet(1);
        this.deps.lit(c, key);
        c.call(this.deps.strEq());
        c.ifVoid();
        c.localGet(2);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Ne();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `assigning a non-string '${key}' to an error held in a dynamic value is not supported yet`));
        c.i32Const(0);
        c.return_();
        c.end();
        if (key === "message") {
          // GH #193: whether the write makes an own enumerable message.
          c.localGet(0);
          c.call(this.errMessageWriting());
        }
        c.localGet(0);
        c.localGet(2);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.structSet(errT, slot);
        if (key === "name") {
          c.localGet(0);
          c.call(this.errNameOwned());
        }
        c.i32Const(0);
        c.return_();
        c.end();
      }
      const view = this.deps.errView;
      if (view !== undefined) {
        // GH #191: a user Error subclass's own field or accessor.
        view(c, "set", (x) => {
          x.localGet(0);
          x.localGet(1);
          x.localGet(2);
        });
        c.f64Const(0);
        c.f64Ne();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
      }
      c.i32Const(1);
      c.globalSet(this.errExtraGlobal());
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.errLiveMember(obj, key) → when `obj` is an error's encoding
   * and `key` is `name` or `message`, that slot of the error as a STR box
   * ("" for an empty slot); NULL otherwise (GH #137). */
  errLiveMember(): number {
    return this.cached("errLiveMember", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const errT = this.deps.errT();
      const c = new Code();
      const L = 2;
      const S = 3;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(L);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      for (const [key, slot] of [["name", this.deps.errName()], ["message", this.deps.errMessage()]] as const) {
        c.localGet(1);
        this.deps.lit(c, key);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.boxStr(c, (x) => {
          x.localGet(L);
          x.structGet(errT, slot);
          x.localTee(S);
          x.refIsNull();
          x.ifResult(this.deps.strRef());
          this.deps.lit(x, "");
          x.else_();
          x.localGet(S);
          x.end();
        });
        c.return_();
        c.end();
      }
      const view = this.deps.errView;
      if (view !== undefined) {
        // GH #191: a user Error subclass's own field, method or accessor,
        // read live off the instance (an expando: the entries, below).
        const KD = 4;
        view(c, "kind", (x) => {
          x.localGet(L);
          x.localGet(1);
        });
        c.localTee(KD);
        c.f64Const(0);
        c.f64Gt();
        c.localGet(KD);
        c.f64Const(5);
        c.f64Lt();
        c.i32And();
        c.ifVoid();
        view(c, "get", (x) => {
          x.localGet(L);
          x.localGet(1);
        });
        c.return_();
        c.end();
        // a method read as a value: Node hands out the prototype's own,
        // unbound function (identity, `this` from the call site); a call
        // through the read runs (errLiveMemberCall)
        c.localGet(KD);
        c.f64Const(5);
        c.f64Eq();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "reading a method of an Error subclass instance held in a dynamic value as a value (not calling it) is not supported yet (SEMANTICS.md S138)"));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: errT }, this.deps.strRef(), F64], c.bytes());
    });
  }

  /** %w.dyn.errLiveMemberCall(obj, key) → errLiveMember for a read that is
   * called at once (`e.m(...)`, JSON's toJSON): a mirrored error's method
   * answers, bound to the instance, the call's own receiver (GH #191). */
  errLiveMemberCall(): number {
    return this.cached("errLiveMemberCall", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const L = 2;
      if (this.deps.errView !== undefined) {
        c.localGet(0);
        this.deps.lit(c, ERRV_PROBE);
        c.call(this.errViewKind());
        c.f64Const(9);
        c.f64Eq();
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(this.errViewKind());
        c.f64Const(5);
        c.f64Eq();
        c.ifVoid();
        c.localGet(0);
        c.call(this.errLinkOf());
        c.localSet(L);
        this.deps.errView(c, "get", (x) => {
          x.localGet(L);
          x.localGet(1);
        });
        c.return_();
        c.end();
        c.end();
      }
      c.localGet(0);
      c.localGet(1);
      c.call(this.errLiveMember());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  }

  /** %w.dyn.errFieldSync(err, key): after a typed write of the field `key`
   * of an error whose encoding mirrors it (GH #191): the encoding's entry
   * takes the new value (and, for a property first assigned now, its
   * place). Nothing before the error first crosses. */
  errFieldSync(): number {
    return this.cached("errFieldSync", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const B = 2;
      const V = 3;
      const T = 4;
      c.localGet(0);
      c.structGet(this.deps.errT(), this.deps.errBox());
      this.errOwn.boxOrNull(c, T);
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.deps.errView!(c, "get", (x) => {
        x.localGet(0);
        x.localGet(1);
      });
      c.localSet(V);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(B));
      c.localGet(1);
      c.localGet(V);
      c.call(this.objPut());
      this.mb.setBody(idx, [this.dynRef(), this.dynRef(), { kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  }

  /** %w.dyn.errNameOwned(err): after a write of `name` from outside the
   * class (typed or dynamic): err-own.ts nameWritten (GH #191, GH #193). */
  errNameOwned(): number {
    return this.errOwn.nameWritten();
  }

  /** %w.dyn.errMessageWriting(err): before a write of `message` (typed or
   * dynamic): err-own.ts messageWriting (GH #193). */
  errMessageWriting(): number {
    return this.errOwn.messageWriting();
  }

  /** %w.dyn.errStackReset(err): `Error.captureStackTrace` over a typed
   * error — a `stack` a dynamic write gave its encoding reads as undefined
   * again (any error's unread stack, GH #135). Nothing before a crossing. */
  errStackReset(): number {
    return this.cached("errStackReset", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], [], (idx) => {
      const c = new Code();
      const B = 1;
      const T = 2;
      c.localGet(0);
      c.structGet(this.deps.errT(), this.deps.errBox());
      this.errOwn.boxOrNull(c, T);
      c.localTee(B);
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(B));
      this.deps.lit(c, "stack");
      c.call(this.objGet());
      c.refIsNull();
      c.ifVoid();
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(B));
      this.deps.lit(c, "stack");
      c.globalGet(this.undefinedGlobal());
      c.call(this.objPut());
      this.mb.setBody(idx, [this.dynRef(), { kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  }

  /** %w.dyn.errViewKind(obj, key) -> f64: GH #191's kind (class-views.ts)
   * of `key` on the error `obj` encodes; 0 for any other object or for an
   * error no mirrored class built. */
  errViewKind(): number {
    return this.cached("errViewKind", [this.objRef(), this.deps.strRef()], [F64], (idx) => {
      const c = new Code();
      const ERR = 2;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(ERR);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      this.deps.errView!(c, "kind", (x) => {
        x.localGet(ERR);
        x.localGet(1);
      });
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  }

  /** `delete` or defineProperty of `stack`, `name` or `message` on any
   * error's encoding stops by name: Node's own `stack` is non-enumerable
   * (listings hide it here), but deleting it or redefining it can make an
   * own enumerable `stack` the listings would then miss; `name` and
   * `message` live in the error's typed slots, which keep no absent or
   * redefined state, and their listing follows the writes (err-own.ts). */
  errStackGuard(c: Code, pushDyn: (c: Code) => void, pushKey: (c: Code) => void, what: string): void {
    for (const key of ["stack", "name", "message"]) this.errSlotKeyGuard(c, pushDyn, pushKey, what, key);
  }

  private errSlotKeyGuard(c: Code, pushDyn: (c: Code) => void, pushKey: (c: Code) => void, what: string, key: string): void {
    const why = key === "stack"
      ? "its listing keeps Node's non-enumerable stack hidden"
      : "the error keeps it in a typed slot, which has no absent or redefined state";
    pushDyn(c);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.objPayload(c, pushDyn);
    c.call(this.errLinkOf());
    c.refIsNull();
    c.i32Eqz();
    pushKey(c);
    this.deps.lit(c, key);
    c.call(this.deps.strEq());
    c.i32And();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `${what} '${key}' of an error held in a dynamic value is not supported yet (${why})`));
    c.end();
    c.end();
  }

  /** GH #191: an object-model change (`delete`, defineProperty, freeze,
   * setPrototypeOf) to a mirrored error's encoding stops by name — of one
   * of the instance's own members or `message` when `pushKey` is given, of
   * anything otherwise: its typed fields (and the struct's name and
   * message slots) keep no absent, non-writable or non-enumerable state. */
  errMirrorGuard(c: Code, pushDyn: (c: Code) => void, pushKey: ((c: Code) => void) | null, what: string): void {
    this.errProtoGuard(c, pushDyn, `${what} of`);
    if (this.deps.errView === undefined) return;
    pushDyn(c);
    c.structGet(this.dynT(), DYN_KIND);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifVoid();
    this.objPayload(c, pushDyn);
    this.deps.lit(c, ERRV_PROBE);
    c.call(this.errViewKind());
    c.f64Const(9);
    c.f64Eq();
    if (pushKey !== null) {
      this.objPayload(c, pushDyn);
      pushKey(c);
      c.call(this.errViewKind());
      c.f64Const(0);
      c.f64Ne();
      pushKey(c);
      this.deps.lit(c, "message");
      c.call(this.deps.strEq());
      c.i32Or();
      c.i32And();
    }
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, `${what} of an Error subclass instance held in a dynamic value is not supported yet: its typed fields keep no such state (SEMANTICS.md S138)`));
    c.end();
    c.end();
  }

  /** GH #191: does this module mirror any user Error subclass? */
  get errViewLive(): boolean {
    return this.deps.errView !== undefined;
  }

  /** %w.dyn.errListBox(d) → d, or for a mirrored error's encoding its
   * listing copy boxed (errListView): what JSON's member walk takes. */
  errListBox(): number {
    return this.cached("errListBox", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const P = 1;
      const V = 2;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      c.localTee(P);
      c.call(this.errListView());
      c.localTee(V);
      c.localGet(P);
      c.refEq();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.boxObj(c, (x) => x.localGet(V));
      this.mb.setBody(idx, [this.objRef(), this.objRef()], c.bytes());
    });
  }

  /** %w.dyn.errListView(obj) → obj, or for the encoding of an error whose
   * class mirrors it (GH #191) the listing copy (errUserView): what JSON
   * walks. */
  errListView(): number {
    return this.cached("errListView", [this.objRef()], [this.objRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      this.deps.lit(c, ERRV_PROBE);
      c.call(this.errViewKind());
      c.f64Const(9);
      c.f64Eq();
      c.ifResult(this.objRef());
      c.localGet(0);
      c.call(this.errUserView());
      c.else_();
      c.localGet(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.errBoxOf(e) → the error encoding already built for `e`, or
   * NULL — fromError's scan without the build (GH #137: String(e) over a
   * caught error reads the members a dynamic write changed). */
  errBoxOf(): number {
    return this.cached("errBoxOf", [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], [this.dynRef()], (idx) => {
      // GH #146: the error's own slot (fromError).
      // A pending sentinel (err-own.ts) is no encoding.
      const c = new Code();
      c.localGet(0);
      c.structGet(this.deps.errT(), this.deps.errBox());
      this.errOwn.boxOrNull(c, 1);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  }

  /** %w.dyn.isError(d) → i32 — `d instanceof Error` over a dyn value: the
   * reserved `%error` key's presence and nothing else, which is what
   * `dynTest` "error" asks (nodes.ts). Only `caughtToDyn` and the
   * error-rooted `dynFrom` mint the encoding, so the marker IS the
   * question. Subclass identity is a different question and a different
   * node (`dyn.errInstanceof`). */
  isError(): number {
    return this.cached("isError", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      // Nested rather than `i32.and`: the payload cast below is only
      // sound once the kind is known.
      c.ifResult(I32);
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "%error");
      c.call(this.objGet());
      c.refIsNull();
      c.i32Eqz();
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.canonIdx(k) → the array index `k` names, or -1 when it is not
   * a CANONICAL index spelling. JS only treats a string key as an index
   * when it round-trips: digits only, and no leading zero unless the whole
   * key is "0" — so `a["01"]` and `a["1.0"]` are ordinary (absent) named
   * properties, not element 1. The overflow guard makes a key longer than
   * any possible length answer "not an index" rather than wrapping, which
   * reaches the same undefined by a safe route.
   *
   * NOT REUSABLE FOR KEY ORDERING, and the difference is measurable. The
   * ordering rule (`Object.keys` putting integer-like keys first) accepts
   * the full array-index range [0, 2^32-2], while the guard here bails
   * around 2^31. Verified against Node: with keys {z, 4294967295,
   * 4294967294, 0} the answer is ["0","4294967294","z","4294967295"] —
   * 2^32-2 sorts as an index and 2^32-1 does not. That is harmless for
   * READS (no array on this tier has 2^31 elements, so both rules answer
   * undefined) and WRONG for ordering, which needs its own wider
   * predicate. */
  canonIdx(): number {
    return this.cached("canonIdx", [this.deps.strRef()], [I32], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      const V = 3;
      const U = 4;
      c.localGet(0);
      c.arrayLen();
      c.localTee(N);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      // A leading zero disqualifies everything except "0" itself.
      c.localGet(N);
      c.i32Const(1);
      c.i32GtU();
      c.ifVoid();
      c.localGet(0);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      c.end();
      c.i32Const(0);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Sub();
      c.localTee(U);
      c.i32Const(9);
      c.i32GtU();
      // (0x7fffffff - 9) / 10 — past this the next step would overflow.
      c.localGet(V);
      c.i32Const(214748363);
      c.i32GtU();
      c.i32Or();
      c.ifVoid();
      c.i32Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      c.i32Const(10);
      c.i32Mul();
      c.localGet(U);
      c.i32Add();
      c.localSet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    });
  }

  /** S080: a strict-mode write `d[k] = v` (locals 0 and 1 of a void
   * helper) into a tag call's FROZEN strings array or its frozen raw
   * throws Node's TypeError and returns (tpl-frozen.ts). */
  private tplWriteGuard(c: Code): void {
    if (this.tplLive) this.tpl.writeGuard(c);
  }

  /** Is `k` exactly "length"? */
  private pushIsLength(c: Code, pushKey: (c: Code) => void): void {
    pushKey(c);
    this.deps.lit(c, "length");
    c.call(this.deps.strEq());
  }

  /** %w.dyn.keyGet(d, k, opt) → `d[k]`, the type-independent keyed read
   * (`scr_dyn_key_get`). A missing member is THE undefined immortal, which
   * is JS's own-property answer — prototype members like `toString` read
   * undefined too. An undefined or null RECEIVER throws Node's catchable
   * TypeError naming the key, unless `opt` (a `?.` step) short-circuits to
   * undefined instead. */
  private keyGetRaw(): number {
    return this.cached(
      "keyGet",
      [this.dynRef(), this.deps.strRef(), I32],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const c = new Code();
        const K = 3;
        const IDX = 4;
        const M = 5;
        const MSG = 6;
        const FP = 7;
        const RESULT = 8;
        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        this.bigFence(c, K, "reading a member of");
        // A symbol's own surface: `description`; Symbol.prototype's other
        // members stop by name; any other key reads undefined (Node).
        this.symArm(c, K, () => {
          c.localGet(1);
          this.deps.lit(c, "description");
          c.call(this.deps.strEq());
          c.ifVoid();
          this.symPayload(c, 0);
          c.structGet(this.deps.sym!.symType(), this.deps.sym!.descField());
          c.localTee(MSG);
          c.refIsNull();
          c.ifResult(this.dynRef());
          c.globalGet(this.undefinedGlobal());
          c.else_();
          this.boxStr(c, (x) => x.localGet(MSG));
          c.end();
          c.return_();
          c.end();
          for (const m of ["toString", "valueOf", "constructor"]) {
            c.localGet(1);
            this.deps.lit(c, m);
            c.call(this.deps.strEq());
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, `reading '${m}' of a Symbol held in a dynamic value as a value is not supported yet`));
            c.unreachable();
            c.end();
          }
          c.globalGet(this.undefinedGlobal());
        });
        // Unit I: a dynamic typed array's own surface (dyn.ts typedKey).
        this.typedArm(c, 0, K, () => {
          c.localGet(0);
          c.localGet(1);
          c.call(this.typedKey());
        });
        // Nullish receiver: short-circuit, or Node's message.
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(2);
        c.ifVoid();
        c.globalGet(this.undefinedGlobal());
        c.return_();
        c.end();
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "Cannot read properties of undefined (reading '");
        c.else_();
        this.deps.lit(c, "Cannot read properties of null (reading '");
        c.end();
        c.localGet(1);
        c.call(this.deps.concat());
        this.deps.lit(c, "')");
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
        c.refNull(dynT);
        c.return_();
        c.end();
        // A promise's then/catch/finally read as a value (S015's promise
        // amendment): Promise.prototype's interned method boxes.
        c.localGet(K);
        c.i32Const(DK.PROMISE);
        c.i32Eq();
        c.ifVoid();
        for (const m of ["then", "catch", "finally"] as const) {
          c.localGet(1);
          this.deps.lit(c, m);
          c.call(this.deps.strEq());
          c.ifVoid();
          c.call(this.promiseMethodFn(m));
          c.return_();
          c.end();
        }
        c.end();
        // Function.prototype's call/apply/bind read off one of those boxes:
        // not modeled on them (S015's promise amendment) — stops by name.
        c.localGet(K);
        c.i32Const(DK.FUNC);
        c.i32Eq();
        c.ifVoid();
        for (const m of ["then", "catch", "finally"] as const) {
          const g = this.promiseMethodGlobals.get(m);
          if (g === undefined) continue;
          c.localGet(0);
          c.globalGet(g);
          c.refEq();
          c.ifVoid();
          for (const fk of ["call", "apply", "bind"] as const) {
            c.localGet(1);
            this.deps.lit(c, fk);
            c.call(this.deps.strEq());
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, `reading '${fk}' of Promise.prototype.${m} read as a value from a dynamic promise`));
            c.refNull(dynT);
            c.return_();
            c.end();
          }
          c.end();
        }
        c.end();
        // Objects answer their own members — and, unit A2, their
        // prototypes' where a link exists, with an accessor member read
        // through its getter (`this` = the receiver, wherever on the
        // chain the getter lives).
        this.arm(c, K, [DK.OBJ], () => {
          // GH #238: so do the error prototype objects.
          this.errProtoGuard(c, (x) => x.localGet(0), "reading a member of");
          if (this.objModelLive) {
            // Units U3 + U4: the Object.prototype stand-in models only its
            // identity; a member read through it stops by name.
            c.localGet(0);
            c.structGet(dynT, DYN_REF);
            c.call(this.om.objectProto());
            c.structGet(dynT, DYN_REF);
            c.refEq();
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, "reading a member of Object.prototype held as a dynamic value is not supported yet"));
            c.refNull(dynT);
            c.return_();
            c.end();
          }
          // GH #137: an encoding's marker reads as the plain `true` (its
          // link stays inside the encoding).
          c.localGet(1);
          c.arrayLen();
          c.i32Const(6);
          c.i32Eq();
          c.ifVoid();
          c.localGet(1);
          this.deps.lit(c, "%error");
          c.call(this.deps.strEq());
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(0));
          c.call(this.errLinkOf());
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.globalGet(this.boolGlobal(true));
          c.return_();
          c.end();
          c.end();
          c.end();
          // GH #137: an error's encoding reads `name` / `message` off the
          // error itself (errWriteThrough keeps the two in step): a typed
          // write lands there without touching the encoding. GH #191: a
          // mirrored error's every own member reads live too.
          if (this.deps.errView !== undefined) {
            c.i32Const(1);
          } else {
            c.localGet(1);
            c.arrayLen();
            c.i32Const(4);
            c.i32Eq();
            c.localGet(1);
            c.arrayLen();
            c.i32Const(7);
            c.i32Eq();
            c.i32Or();
          }
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errLiveMember());
          c.localTee(M);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(M);
          c.return_();
          c.end();
          c.end();
          if (this.regexLive) {
            // Unit F1: an island RegExp's own accessors and fenced
            // prototype functions come first.
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objRegexT());
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            c.localGet(1);
            c.call(this.regexKey());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.globalGet(this.deps.excKind());
            c.i32Or();
            c.ifVoid();
            c.localGet(M);
            c.return_();
            c.end();
            c.end();
          }
          if (this.builtinTablesLive) {
            // GH #183/#185: an untyped Map's `size` getter reads its table.
            c.localGet(0);
            c.call(this.builtinOf());
            c.i32Const(OBJ_PROTO_MAP);
            c.i32Eq();
            c.ifVoid();
            c.localGet(1);
            this.deps.lit(c, "size");
            c.call(this.deps.strEq());
            c.ifVoid();
            c.localGet(0);
            c.call(this.builtinTableFn());
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            this.boxNum(c, (x) => {
              x.localGet(0);
              x.call(this.builtinTableFn());
              x.refCastNull(this.deps.builtinTables!.mapT());
              x.call(this.deps.builtinTables!.mapFn("size"));
            });
            c.return_();
            c.end();
            c.end();
            c.end();
            // ...and its prototype methods read as their function values.
            c.localGet(0);
            c.localGet(1);
            c.call(this.builtinMember());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            c.localGet(M);
            c.return_();
            c.end();
          }
          if (this.urlLive) {
            // Unit I: a URL's modeled getters, and its fenced members.
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objUrlT());
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            c.localGet(1);
            c.call(this.urlKey());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.globalGet(this.deps.excKind());
            c.i32Or();
            c.ifVoid();
            c.localGet(M);
            c.return_();
            c.end();
            c.end();
          }
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.accessorsLive || this.protoLinkLive ? this.memberLookup() : this.objGet());
          c.localTee(M);
          c.refIsNull();
          c.ifResult(this.dynRef());
          // S138: a prototype member an Error subclass's encoding lacks.
          if (this.deps.errProtoDeclares !== undefined) {
            this.objPayload(c, (x) => x.localGet(0));
            c.localGet(1);
            c.call(this.errProtoFence());
          }
          c.globalGet(this.undefinedGlobal());
          c.else_();
          this.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
          c.localGet(M);
          c.end();
        });
        this.arm(c, K, [DK.ARR], () => {
          if (this.tplLive) {
            // Unit A2: a tag call's strings array answers `raw`.
            c.localGet(1);
            this.deps.lit(c, "raw");
            c.call(this.deps.strEq());
            c.ifVoid();
            c.localGet(0);
            c.refTest(this.tplT());
            c.ifVoid();
            c.localGet(0);
            c.refCast(this.tplT());
            c.structGet(this.tplT(), 3);
            c.return_();
            c.end();
            c.end();
          }
          this.pushIsLength(c, (x) => x.localGet(1));
          c.ifVoid();
          this.boxNum(c, (x) => {
            this.arrLen(x, (y) => this.arrPayload(y, (z) => z.localGet(0)));
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          c.localGet(1);
          c.call(this.canonIdx());
          c.localTee(IDX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IDX);
          this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
          c.i32LtU();
          c.ifVoid();
          this.arrAt(
            c,
            (x) => this.arrPayload(x, (y) => y.localGet(0)),
            (x) => x.localGet(IDX),
          );
          c.return_();
          c.end();
          c.end();
          c.globalGet(this.undefinedGlobal());
        });
        // BYTES: the ARR arm with the element source swapped. "length"
        // still READS correctly here (this is keyGet, not hasOwn/objWalk
        // — being own-key-absent doesn't make it unreadable, exactly
        // like `"abc".length` reading fine despite string length also
        // being non-own on primitives' boxed form). "byteLength" reads
        // the SAME count: this tier's bytes<u8> representation is
        // ALWAYS single-byte elements (canExitIslandToType admits only
        // `elem === "u8"`), so a typed array's `.length` and
        // `.byteLength` are the identical number by construction —
        // measured against Node (both non-own, Object.hasOwn/keys agree
        // unaffected; only the READ gains the second spelling, increment
        // 21 gate 4's own jsExit-composite work newly reaching this
        // shape through an unchecked-overload `Uint8Array`-declared
        // island result).
        this.arm(c, K, [DK.BYTES], () => {
          if (this.deps.bytesCtor !== undefined) {
            // Unit I: `constructor` reads Uint8Array's (or Buffer's)
            // interned constructor FUNC (dyn.ts bytesCtorFn).
            c.localGet(1);
            this.deps.lit(c, "constructor");
            c.call(this.deps.strEq());
            c.ifVoid();
            this.bytesPayload(c, (x) => x.localGet(0));
            c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
            c.ifResult(this.dynRef());
            c.call(this.bytesCtorFn("Buffer", 3));
            c.else_();
            c.call(this.bytesCtorFn("Uint8Array", 3));
            c.end();
            c.return_();
            c.end();
          }
          this.pushIsLength(c, (x) => x.localGet(1));
          c.localGet(1);
          this.deps.lit(c, "byteLength");
          c.call(this.deps.strEq());
          c.i32Or();
          c.ifVoid();
          this.boxNum(c, (x) => {
            this.bytesLenI32(x, (y) => this.bytesPayloadBytes(y, (z) => z.localGet(0)));
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          c.localGet(1);
          c.call(this.canonIdx());
          c.localTee(IDX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IDX);
          this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
          c.i32LtU();
          c.ifVoid();
          this.boxNum(c, (x) => {
            this.bytesPayloadBytes(x, (y) => y.localGet(0));
            x.localGet(IDX);
            x.f64ConvertI32U();
            x.call(this.deps.bytesGet());
          });
          c.return_();
          c.end();
          c.end();
          c.globalGet(this.undefinedGlobal());
        });
        this.arm(c, K, [DK.STR], () => {
          this.pushIsLength(c, (x) => x.localGet(1));
          c.ifVoid();
          this.boxNum(c, (x) => {
            x.localGet(0);
            x.structGet(dynT, DYN_REF);
            emitFlatCast(x, this.deps.strType());
            x.arrayLen();
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          c.localGet(1);
          c.call(this.canonIdx());
          c.localTee(IDX);
          c.i32Const(0);
          c.i32GeS();
          c.ifVoid();
          c.localGet(IDX);
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.deps.strType());
          c.arrayLen();
          c.i32LtU();
          c.ifVoid();
          // One code unit as its own string — JS's "abc"[1].
          this.boxStr(c, (x) => {
            x.i32Const(1);
            x.arrayNewDefault(this.deps.strType());
            x.localSet(MSG);
            x.localGet(MSG);
            x.i32Const(0);
            x.localGet(0);
            x.structGet(dynT, DYN_REF);
            emitFlatCast(x, this.deps.strType());
            x.localGet(IDX);
            x.arrayGetU(this.deps.strType());
            x.arraySet(this.deps.strType());
            x.localGet(MSG);
          });
          c.return_();
          c.end();
          c.end();
          c.globalGet(this.undefinedGlobal());
        });
        // A FUNC box answers its own-property table FIRST (P4: the
        // FN_CLOS-keyed side table above), then the two function-
        // instance members Node defines, `scr_dyn_fn_get` ported: `name`
        // (the empty string when the value is anonymous — C's
        // `d->v.fn.name ? : ""`) and `length` (the declared arity). BOTH
        // are compile-time approximations of Node's answers rather than
        // equal to them — SEMANTICS.md S020 has the cases. A `name`
        // entry IN THE TABLE wins over FN_NAME — the same precedence the
        // rendering side (inspect.ts) needs for a redefined name.
        // Everything else falls through to undefined, C's NULL answer
        // reaching the same place.
        this.arm(c, K, [DK.FUNC], () => {
          // A generator function's `prototype` is what its generator
          // objects inherit; they do not look up through it here, so a
          // read stops by name in every module (with or without the
          // object model).
          c.localGet(1);
          this.deps.lit(c, "prototype");
          c.call(this.deps.strEq());
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_PROTO);
          c.i32Const(FN_PROTO_GENERATOR);
          c.i32And();
          c.i32Const(0);
          c.i32Ne();
          c.i32And();
          c.ifVoid();
          if (this.deps.fence !== undefined) {
            this.deps.fence(c, (x) => this.deps.lit(x, "a generator function's 'prototype' (the prototype its generator objects inherit) is not supported yet"));
          }
          c.refNull(dynT);
          c.return_();
          c.end();
          if (this.objModelLive) {
            // Unit U4: an ordinary function's `prototype`, made on first use.
            c.localGet(1);
            this.deps.lit(c, "prototype");
            c.call(this.deps.strEq());
            c.ifVoid();
            c.localGet(0);
            c.call(this.om.fnPrototype());
            c.return_();
            c.end();
          }
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_CLOS);
          c.call(this.fnPropsFind());
          c.localTee(FP);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          // enumT first, then hidT — get-shaped surfaces ignore
          // enumerability (design §4's own measured split).
          this.objPayload(c, (x) => {
            x.localGet(FP);
            x.structGet(this.fnPropsT(), 1);
          });
          c.localGet(1);
          c.call(this.objModelLive ? this.objGetRaw() : this.objGet());
          c.localTee(RESULT);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          // Units U3 + U4: an accessor runs with the function as receiver.
          if (this.objModelLive) this.resolveCellInto(c, 0, RESULT, (x) => x.refNull(dynT));
          c.localGet(RESULT);
          c.return_();
          c.end();
          this.objPayload(c, (x) => {
            x.localGet(FP);
            x.structGet(this.fnPropsT(), 2);
          });
          c.localGet(1);
          c.call(this.objModelLive ? this.objGetRaw() : this.objGet());
          c.localTee(RESULT);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          // Units U3 + U4: an accessor runs with the function as receiver.
          if (this.objModelLive) this.resolveCellInto(c, 0, RESULT, (x) => x.refNull(dynT));
          c.localGet(RESULT);
          c.return_();
          c.end();
          c.end();
          c.localGet(1);
          this.deps.lit(c, "name");
          c.call(this.deps.strEq());
          c.ifVoid();
          this.stubFence(c, "name");
          this.boxStr(c, (x) => {
            this.fnPayload(x, (y) => y.localGet(0));
            x.structGet(this.fnT(), FN_NAME);
            x.localTee(MSG);
            x.refIsNull();
            x.ifResult(this.deps.strRef());
            this.deps.lit(x, "");
            x.else_();
            x.localGet(MSG);
            x.end();
          });
          c.return_();
          c.end();
          this.pushIsLength(c, (x) => x.localGet(1));
          c.ifVoid();
          this.stubFence(c, "length");
          // An arity of -1: a callback whose function the compiler could not
          // resolve (several, or none it can name) — its Node length is not
          // known, so the read stops by name.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_ARITY);
          c.i32Const(-1);
          c.i32Eq();
          c.ifVoid();
          this.deps.fence(c, (x) => this.deps.lit(x, "reading the length of a callback parameter whose function this build cannot resolve (an optional or defaulted parameter makes it differ per function) is not supported yet"));
          c.unreachable();
          c.end();
          this.boxNum(c, (x) => {
            this.fnPayload(x, (y) => y.localGet(0));
            x.structGet(this.fnT(), FN_ARITY);
            x.f64ConvertI32U();
          });
          c.return_();
          c.end();
          if (this.deps.bytesCtor !== undefined) {
            // Unit I: a typed-array / Buffer `constructor` box (FN_SIG -1,
            // dyn.bytesCtorFn) answers name and length above and its
            // BYTES_PER_ELEMENT here (1 for Uint8Array and Buffer, 4 for
            // the 32-bit kinds); every other static member (from, of,
            // prototype, isBuffer, …) refuses by name — the box carries
            // none of them, so undefined would be silently wrong.
            this.fnPayload(c, (x) => x.localGet(0));
            c.structGet(this.fnT(), FN_SIG);
            c.i32Const(-1);
            c.i32Eq();
            c.ifVoid();
            c.localGet(1);
            this.deps.lit(c, "BYTES_PER_ELEMENT");
            c.call(this.deps.strEq());
            c.ifVoid();
            this.boxNum(c, (x) => {
              this.fnPayload(x, (y) => y.localGet(0));
              x.structGet(this.fnT(), FN_NAME);
              this.deps.lit(x, "Uint8Array");
              x.call(this.deps.strEq());
              this.fnPayload(x, (y) => y.localGet(0));
              x.structGet(this.fnT(), FN_NAME);
              this.deps.lit(x, "Buffer");
              x.call(this.deps.strEq());
              x.i32Or();
              x.ifResult(F64);
              x.f64Const(1);
              x.else_();
              x.f64Const(4);
              x.end();
            });
            c.return_();
            c.end();
            this.deps.lit(c, "reading '");
            c.localGet(1);
            c.call(this.deps.concat());
            this.deps.lit(c, "' of a typed-array constructor read from a dynamic value is not supported yet");
            c.call(this.deps.concat());
            c.localSet(MSG);
            this.deps.fence(c, (x) => x.localGet(MSG));
            c.refNull(this.dynT());
            c.return_();
            c.end();
          }
          // GH #135: a constructor read from a dynamic value (SIG -2/-3,
          // the emitter's ctorGetHelper) carries name and length only;
          // its other members (prototype, statics) refuse by name.
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_SIG);
          c.i32Const(-2);
          c.i32Eq();
          this.fnPayload(c, (x) => x.localGet(0));
          c.structGet(this.fnT(), FN_SIG);
          c.i32Const(-3);
          c.i32Eq();
          c.i32Or();
          c.ifVoid();
          this.deps.lit(c, "reading '");
          c.localGet(1);
          c.call(this.deps.concat());
          this.deps.lit(c, "' of a constructor read from a dynamic value (`x.constructor`) is not supported yet");
          c.call(this.deps.concat());
          c.localSet(MSG);
          this.deps.fence(c, (x) => x.localGet(MSG));
          c.refNull(this.dynT());
          c.return_();
          c.end();
          if (this.objModelLive) {
            // Units U3 + U4: a key the function does not own is read from
            // Function.prototype (then Object.prototype) in Node; neither
            // is modeled as an object here, so their members stop by name
            // rather than reading undefined. (Calls of call/apply/bind
            // keep their own lowering.)
            FN_PROTO_MEMBERS.forEach((m, i) => {
              c.localGet(1);
              this.deps.lit(c, m);
              c.call(this.deps.strEq());
              if (i > 0) c.i32Or();
            });
            c.ifVoid();
            this.deps.lit(c, "reading '");
            c.localGet(1);
            c.call(this.deps.concat());
            this.deps.lit(c, "' of a function held as a dynamic value (a Function.prototype member) is not supported yet");
            c.call(this.deps.concat());
            c.localSet(MSG);
            this.deps.fence(c, (x) => x.localGet(MSG));
            c.refNull(this.dynT());
            c.return_();
            c.end();
          }
          c.globalGet(this.undefinedGlobal());
        });
        // BYTES has its OWN arm above now; HANDLE and JSVAL are still
        // unconstructible on this tier.
        const handle = this.deps.handle;
        if (handle !== undefined) {
          // INC-29 U1: the handle's own properties (net.ts).
          this.arm(c, K, [DK.HANDLE], () => {
            c.localGet(0);
            c.localGet(1);
            c.call(handle.keyGet());
          });
          this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
        } else {
          this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
        }
        // NUM and BOOL have no own properties: JS reads undefined.
        c.globalGet(this.undefinedGlobal());
        this.mb.setBody(
          idx,
          [
            I32 /* K=3 */,
            I32 /* IDX=4 */,
            this.dynRef() /* M=5 */,
            this.deps.strRef() /* MSG=6 */,
            { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=7 */,
            this.dynRef() /* RESULT=8 */,
          ],
          c.bytes(),
        );
      },
    );
  }

  /** A dynamic-value kind a helper does not model reaching it (a typed
   * array, a runtime handle, an accessor cell). These arms were trusted
   * unreachable while such kinds could not reach the helper; with one
   * dynamic world on the WasmGC lanes (dynamic-values design §4.1) they
   * can, so each ends the program at a named fence (S122) instead of a
   * bare trap — never a silent stop. */
  /** The BIGINT arm (`if (kind == BIGINT) { arm(); return }`), in a module
   * that uses BigInt only. */
  private bigArm(c: Code, kindLocal: number, arm: () => void): void {
    if (this.deps.big !== undefined) this.arm(c, kindLocal, [DK.BIGINT], arm);
  }

  /** The SYMBOL arm, in a module that holds a symbol. */
  private symArm(c: Code, kindLocal: number, arm: () => void): void {
    if (this.deps.sym !== undefined) this.arm(c, kindLocal, [DK.SYMBOL], arm);
  }

  /** Param/local `p`'s SYMBOL payload, as the `$sym` struct. */
  symPayload(c: Code, p: number): void {
    c.localGet(p);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.deps.sym!.symType());
  }

  /** An operation with no Symbol arm: loud, by name. */
  private symFence(c: Code, kindLocal: number, what: string): void {
    this.symArm(c, kindLocal, () => {
      this.deps.fence(c, (x) => this.deps.lit(x, `${what} a Symbol held in a dynamic value is not supported yet`));
      c.unreachable();
    });
  }

  /** Box a symbol the caller pushes (`$sym`). */
  boxSym(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.SYMBOL);
    c.f64Const(0);
    pushValue(c);
    c.structNew(this.dynT());
  }

  /** The symbol's `Symbol(desc)` text (symbols.ts toStringHelper). */
  symToStr(): number {
    return this.deps.sym!.toStr();
  }

  /** %w.dyn.symKeyText(key) → `Symbol(desc)` (inspect's key text) of the symbol a reserved key
   * names; a well-known symbol's key (no value to name) stops by name. */
  symKeyText(): number {
    return this.cached("symKeyText", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const S = 1;
      c.localGet(0);
      c.call(this.deps.sym!.fromKey());
      c.localTee(S);
      c.refIsNull();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "rendering a well-known symbol key (Symbol.hasInstance, Symbol.iterator, ...) of a dynamic value is not supported yet"));
      c.end();
      // Node 24 prints the key as `Symbol(desc)` (no brackets)
      c.localGet(S);
      c.call(this.deps.sym!.toStr());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.sym!.symType() }], c.bytes());
    });
  }

  /** Does this module hold symbols as dynamic values / keys? */
  get symLive(): boolean {
    return this.deps.sym !== undefined;
  }

  /** Param `p`'s BIGINT payload, as the `$big` struct. */
  private bigPayload(c: Code, p: number): void {
    c.localGet(p);
    c.structGet(this.dynT(), DYN_REF);
    c.refCast(this.deps.big!.bigType());
  }

  /** An operation with no BigInt arm yet: loud, by name. */
  private bigFence(c: Code, kindLocal: number, what: string): void {
    this.bigArm(c, kindLocal, () => {
      this.deps.fence(c, (x) => this.deps.lit(x, `${what} a BigInt held in a dynamic value is not supported yet`));
      c.unreachable();
    });
  }

  /** Box a BigInt the caller pushes (`$big`). */
  boxBig(c: Code, pushValue: (c: Code) => void): void {
    c.i32Const(DK.BIGINT);
    c.f64Const(0);
    pushValue(c);
    c.structNew(this.dynT());
  }

  private unmodeledKindFence(c: Code, kinds: number[]): void {
    const what = kinds.map((k) => (k === DK.BYTES ? "a typed array" : k === DK.HANDLE ? "a runtime handle" : k === DK.JSVAL ? "an accessor cell" : `kind ${k}`)).join(" or ");
    this.deps.fence(c, (x) => this.deps.lit(x, `this operation on ${what} held in a dynamic value is not supported yet`));
    // The arm's value slot: control never reaches past the fence (a
    // directly built module's stub fence included).
    c.unreachable();
  }

  /** %w.dyn.keySet(d, k, v) — `d[k] = v`, `scr_dyn_key_set` ported. OBJ
   * writes through objPut (later duplicates win, the surviving entry
   * keeps its original key); an ARR takes CANONICAL INDEX writes, holes
   * padding with undefined exactly like JS length growth. Every other
   * receiver THROWS Node's catchable TypeError — the nullish
   * "Cannot set properties of undefined (setting 'k')" and, for the rest,
   * strict mode's "Cannot create property 'k' on number '5'" (the
   * primitive kinds quote their own rendering after the kind word).
   *
   * SEMANTICS.md S016: a NON-INDEX key on a dyn array throws where Node
   * adds an expando (the ARR payload is a bare vector with no property
   * table beside it), and an index at or past 2^31 — where canonIdx bails
   * — throws where Node grows the array. C would instead push undefined
   * two billion times, so the throw is the same disagreement arriving in
   * finite time. Every OTHER receiver's refusal is Node's own text. */
  /** %w.dyn.islandSetIdx(recv, key, value) — an ISLAND write `o[k] = v`
   * (jsOp setIdx): keySet, except that an ARR receiver written at an index
   * PAST its length throws a named Error. The engine leaves holes there
   * (`length` grows, the skipped slots are absent: forEach, indexOf,
   * filter, join and inspect all see them), and this tier's dense vector
   * would pad with undefined instead (S016) — silently different; since
   * `any[]` became the island array (unit H) that write is refused here
   * rather than answered (SEMANTICS.md S110 (f)). The checked-dynamic
   * (`unknown`) write keeps S016's padding. */
  private islandSetIdxRaw(): number {
    return this.cached("islandSetIdx", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const I = 3;
      this.tplWriteGuard(c);
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(I);
      this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
      c.i32GtS();
      c.ifVoid();
      this.deps.fence(c, (x) => {
        this.deps.lit(x, "writing an island array at index ");
        x.localGet(1);
        x.call(this.deps.concat());
        this.deps.lit(x, " past its length (the holes Node leaves) is not supported yet on the wasm lane");
        x.call(this.deps.concat());
      });
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(this.keySet());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  private keySetRaw(): number {
    return this.cached("keySet", [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 3;
      const IDX = 4;
      const A = 5;
      const MSG = 6;
      const FP = 7;
      const LF = this.accessorsLive ? 9 : 8;
      const concat = this.deps.concat();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "assigning a member of");
      this.symFence(c, K, "assigning a member of");
      this.typedArm(c, 0, K, () => this.typedFence(c, "assigning a member of", () => {})); // Unit I
      this.urlWriteFence(c, 0, K, () => {}); // Unit I
      this.tplWriteGuard(c);
      const SETM = 8;
      this.errProtoGuard(c, (x) => x.localGet(0), "assigning a member of");
      this.arm(c, K, [DK.OBJ], () => {
        if (this.regexLive) {
          // Unit F1: an island RegExp holds no own members (its readers —
          // the method ladder, inspect, the accessors — answer from the
          // compiled regex first), so a member write refuses by name —
          // except a number stored into lastIndex, the value's own field
          // (a RegExp shared into dynamic code is the typed value).
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.ifVoid();
          c.localGet(1);
          this.deps.lit(c, "lastIndex");
          c.call(this.deps.strEq());
          c.localGet(2);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.NUM);
          c.i32Eq();
          c.i32And();
          c.ifVoid();
          this.objPayload(c, (x) => x.localGet(0));
          c.refCast(this.objRegexT());
          c.structGet(this.objRegexT(), this.objPayloadSlot());
          c.refCast(this.deps.regex!.reType());
          c.localGet(2);
          c.structGet(dynT, DYN_NUM);
          c.structSet(this.deps.regex!.reType(), RE_F_LAST_INDEX);
          c.return_();
          c.end();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "assigning a member of an island RegExp (other than a number into lastIndex) is not supported yet"));
          c.return_();
          c.end();
        }
        if (this.objModelLive) {
          // Units U3 + U4: [[Set]] — attributes, setters, the chain.
          c.localGet(0);
          c.localGet(1);
          c.localGet(2);
          c.call(this.om.set());
          c.return_();
        }
        if (this.accessorsLive) {
          // Unit A2: a write over a getter-only member — own or inherited
          // — throws in Node's strict code and is ignored in its sloppy
          // code; which one the writing code is cannot be told here, so
          // it refuses by name. (A plain inherited member is shadowed by
          // the own write below, as in Node.)
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.memberLookup());
          c.localTee(SETM);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(SETM);
          this.isAccessorCell(c);
          c.ifVoid();
          this.deps.fence(c, (x) => {
            this.deps.lit(x, "assigning to the getter-only property '");
            x.localGet(1);
            x.call(concat);
            this.deps.lit(x, "' of an island object is not supported yet");
            x.call(concat);
          });
          c.return_();
          c.end();
          c.end();
        }
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(1);
        c.localGet(2);
        // GH #137: through to the error when the object is its encoding.
        c.call(this.objPutW());
      });
      // An ARR takes index writes and FALLS THROUGH on any other key —
      // the one arm that is not a full dispatch, so `arm` cannot spell it.
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(IDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      this.arrPayload(c, (x) => x.localGet(0));
      c.localSet(A);
      // Pad to the index: C's `while (len <= idx) push(undefined)`. A gap
      // padded here is a hole in Node (S016) — mark the module's "a hole
      // was made" flag so `in`/Object.hasOwn over such an index fence
      // instead of answering true (GH #86 review).
      if (this.deps.holesMade !== undefined) {
        c.localGet(IDX);
        this.arrLen(c, (x) => x.localGet(A));
        c.i32GtU();
        c.ifVoid();
        c.i32Const(1);
        c.globalSet(this.deps.holesMade());
        c.end();
      }
      c.block();
      c.loop();
      this.arrLen(c, (x) => x.localGet(A));
      c.localGet(IDX);
      c.i32GtU();
      c.brIf(1);
      c.localGet(A);
      c.globalGet(this.undefinedGlobal());
      c.call(this.deps.arrPush());
      c.br(0);
      c.end();
      c.end();
      this.arrSet(
        c,
        (x) => x.localGet(A),
        (x) => x.localGet(IDX),
        (x) => x.localGet(2),
      );
      c.return_();
      c.end();
      // Unit H: `length` truncates (Node's own answer); growing it would
      // leave the holes the dense vector cannot hold, so it refuses by
      // name, like an index write past the end (S110 (f)).
      this.pushIsLength(c, (x) => x.localGet(1));
      c.ifVoid();
      c.localGet(2);
      c.call(this.deps.jsToNumber());
      c.localTee(LF);
      c.f64Const(0);
      c.f64Ge();
      c.localGet(LF);
      c.f64Const(4294967295);
      c.f64Le();
      c.i32And();
      c.localGet(LF);
      c.f64Trunc();
      c.localGet(LF);
      c.f64Eq();
      c.i32And();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Invalid array length"));
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(0));
      c.localSet(A);
      c.localGet(LF);
      this.arrLen(c, (x) => x.localGet(A));
      c.f64ConvertI32U();
      c.f64Gt();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "growing a dynamic array's length past its elements (the holes Node leaves) is not supported yet on the wasm lane"));
      c.return_();
      c.end();
      c.localGet(A);
      c.localGet(LF);
      c.i32TruncF64U();
      c.structSet(this.deps.arrVec().struct, VEC_LEN);
      c.return_();
      c.end();
      c.end();
      // BYTES takes index writes too, but UNLIKE ARR does not grow: a
      // canonical numeric index at or past the current length is a
      // SILENT NO-OP (measured: `u[10] = 5` on a length-3 Uint8Array
      // changes nothing, no throw, no growth — typed arrays are FIXED-
      // length, matching the spec's integer-indexed-exotic-object OOB
      // rule; JS arrays instead auto-grow, which is why ARR's arm above
      // pads with undefined and this one does not). A non-canonical key
      // (canonIdx < 0) falls through to the shared throw below, same as
      // ARR's own non-index fallthrough (S016's precedent: this tier's
      // bytes payload has no property table any more than the array
      // payload does, so a named expando write — which Node DOES allow
      // on a real typed array, measured: `u.foo = "x"` becomes a real
      // own property — cannot be represented here either).
      c.localGet(K);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.ifVoid();
      c.localGet(1);
      c.call(this.canonIdx());
      c.localTee(IDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(IDX);
      this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
      c.i32LtU();
      c.ifVoid();
      // The value must already be a NUM to coerce like a typed-array
      // element write — this tier has no general dyn ToNumber (idxArg's
      // own precedent, same file: "Node would ToNumber-coerce it and
      // this tier has no coercion"), so anything else is the SAME loud
      // runtime TypeError idxArg throws, not a silent wrong answer.
      c.localGet(2);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.ifVoid();
      this.bytesPayloadBytes(c, (x) => x.localGet(0));
      c.localGet(IDX);
      c.f64ConvertI32U();
      c.localGet(2);
      c.structGet(dynT, DYN_NUM);
      c.call(this.deps.bytesSet());
      c.else_();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "non-number values on a dynamic bytes write are not supported yet"));
      c.end();
      c.return_();
      c.end();
      // Numeric but out of range: silent no-op, matching Node exactly.
      c.return_();
      c.end();
      c.end();
      // HANDLE routes to the tag's installed setters and JSVAL writes the
      // REAL engine object; neither is constructible here, and neither may
      // borrow the throw below (that would be a wrong answer, not a loud
      // one).
      if (this.deps.handle !== undefined) {
        const setter = this.deps.handle.keySet;
        if (setter !== undefined) {
          // INC-29 U2: the handle's own setters.
          this.arm(c, K, [DK.HANDLE], () => {
            c.localGet(0);
            c.localGet(1);
            c.localGet(2);
            c.call(setter());
          });
        } else {
          this.arm(c, K, [DK.HANDLE], () => this.handleFence(c, "setting a property"));
        }
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      }
      // P4 / H-2: FUNC RETIRES S016's own write-throw — `f.x = 1` now
      // lands in the enum table (a PLAIN assignment is enumerable,
      // measured — the same table `Object.defineProperties({enumerable:
      // true})` writes to, so a later `defineProps` redefining the SAME
      // key sees and can overwrite this). ensure(), never find() — a
      // write is the ONE place this table is allowed to allocate lazily.
      this.arm(c, K, [DK.FUNC], () => {
        if (this.objModelLive) {
          c.localGet(1);
          this.deps.lit(c, "prototype");
          c.call(this.deps.strEq());
          c.ifVoid();
          c.localGet(0);
          c.call(this.om.fnPrototype());
          c.drop();
          c.end();
        }
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        c.call(this.fnPropsEnsure());
        c.localSet(FP);
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 1);
        });
        c.localGet(1);
        c.localGet(2);
        c.call(this.objPut());
      });
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.lit(c, "Cannot set properties of ");
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, "undefined");
      c.else_();
      this.deps.lit(c, "null");
      c.end();
      c.call(concat);
      this.deps.lit(c, " (setting '");
      c.call(concat);
      c.localGet(1);
      c.call(concat);
      this.deps.lit(c, "')");
      c.call(concat);
      c.localSet(MSG);
      c.else_();
      this.deps.lit(c, "Cannot create property '");
      c.localGet(1);
      c.call(concat);
      this.deps.lit(c, "' on ");
      c.call(concat);
      c.localGet(0);
      c.call(this.kindName());
      c.call(concat);
      c.localSet(MSG);
      // V8 quotes the primitive's OWN rendering after the kind word —
      // "on number '5'", "on string 'abc'", "on boolean 'true'". Every
      // other kind stops at the kind word.
      this.arm(c, K, [DK.NUM, DK.STR, DK.BOOL], () => {
        c.localGet(MSG);
        this.deps.lit(c, " '");
        c.call(concat);
        c.localGet(K);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.f64ToStr());
        c.else_();
        c.localGet(K);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.ifResult(this.deps.strRef());
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.else_();
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "true");
        c.else_();
        this.deps.lit(c, "false");
        c.end();
        c.end();
        c.end();
        c.call(concat);
        this.deps.lit(c, "'");
        c.call(concat);
        c.localSet(MSG);
        // GH #86 review (SEMANTICS.md S016): a string's own members — an
        // in-range index and `length` — are READ-ONLY in V8, which says
        // so: "Cannot assign to read only property '<k>' of string '<s>'".
        c.localGet(K);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.ifVoid();
        c.localGet(1);
        this.deps.lit(c, "length");
        c.call(this.deps.strEq());
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.localGet(IDX);
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.arrayLen();
        c.i32LtS();
        c.i32And();
        c.end();
        c.ifVoid();
        this.deps.lit(c, "Cannot assign to read only property '");
        c.localGet(1);
        c.call(concat);
        this.deps.lit(c, "' of string '");
        c.call(concat);
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.call(concat);
        this.deps.lit(c, "'");
        c.call(concat);
        c.localSet(MSG);
        c.end();
        c.end();
        // `arm` closes with a `return`; the throw has to happen inside.
        this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      });
      c.end();
      // undefined/null: Node's own TypeError. Any other receiver reaching
      // here (an array's non-index key, a bytes/promise value) is one Node
      // writes to and this tree cannot store — GH #86 review (SEMANTICS.md
      // S016, S122): it ends the program at the named fence.
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      c.else_();
      this.deps.fence(c, (x) => {
        x.localGet(MSG);
        this.deps.lit(x, " (the checked-dynamic tree has no member slot for it — SEMANTICS.md S016)");
        x.call(concat);
      });
      c.end();
      this.mb.setBody(
        idx,
        [
          I32 /* K=3 */,
          I32 /* IDX=4 */,
          this.arrRef() /* A=5 */,
          this.deps.strRef() /* MSG=6 */,
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=7 */,
          ...(this.accessorsLive ? [this.dynRef() /* SETM=8 */] : []),
          F64 /* LF */,
        ],
        c.bytes(),
      );
    });
  }

  /** %w.dyn.hasOwn(d, k) → i32 — `Object.hasOwn(d, k)`,
   * `scr_dyn_has_own` ported: OBJ answers own-member presence (a member
   * holding undefined still answers true — the tree stores PRESENCE),
   * ARR and STR answer "length" and canonical in-range indices, every
   * other kind answers false, and a NULLISH receiver throws ToObject's
   * catchable "Cannot convert undefined or null to object".
   *
   * THE STR AND FUNC ARMS ARE NOT IN THE C RUNTIME, deliberately.
   * `scr_dyn_has_own` has OBJ and ARR arms and stops, so it answers false
   * where Node answers true for `Object.hasOwn("abc", "length")` and for
   * `Object.hasOwn(f, "name")` — while `scr_dyn_key_get` DOES model
   * string length and index reads AND the two function-instance members,
   * which S015 names as the forms that work — answering false for them
   * would contradict the register's own stated boundary. That reads as an
   * omission rather than a stance, so this lane matches NODE (verified:
   * Node answers true for `name` and `length` on a function, false for
   * any other own key, and `"call" in f` stays false here because `call`
   * is a PROTOTYPE member, which is S015's divergence and not this
   * arm's). The C lane lacks both arms today; the convergence is
   * task-tracked, and matching Node REMOVES a divergence rather than
   * adding one, so there is nothing to register here. */
  hasOwn(): number {
    return this.cached("hasOwn", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const IDX = 3;
      const FP = 4;
      const R = 5;
      const E = 6;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "'in' or Object.hasOwn on");
      this.symFence(c, K, "'in' or Object.hasOwn on");
      this.typedArm(c, 0, K, () => this.typedFence(c, "'in' or Object.hasOwn on", (x) => x.i32Const(0))); // Unit I
      this.errProtoGuard(c, (x) => x.localGet(0), "'in', Object.hasOwn or hasOwnProperty on"); // GH #238 (review)
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => {
        this.pushToObjectFail(c);
        c.i32Const(0);
      });
      // INC-29 U1: a net handle's own and inherited members are not
      // modelled as a table, so `in` and Object.hasOwn on one are fenced
      // rather than answered false (SEMANTICS.md S087 (f)).
      if (this.handleLive()) {
        this.arm(c, K, [DK.HANDLE], () => {
          this.handleFence(c, "'in' or Object.hasOwn");
          c.i32Const(0);
        });
      }
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(1);
        c.call(this.objGetRaw());
        c.refIsNull();
        c.i32Eqz();
        if (this.regexLive) {
          // Unit F1: a RegExp's lastIndex is an own (non-enumerable) data
          // property.
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.localGet(1);
          this.deps.lit(c, "lastIndex");
          c.call(this.deps.strEq());
          c.i32And();
          c.i32Or();
        }
      });
      if (this.tplLive) {
        // Unit A2: a tag call's strings array owns `raw` (non-enumerable);
        // its raw array (S080: a `$dynTpl` box holding the undefined
        // immortal) does not.
        c.localGet(0);
        c.refTest(this.tplT());
        c.ifVoid();
        c.localGet(1);
        this.deps.lit(c, "raw");
        c.call(this.deps.strEq());
        c.ifVoid();
        c.localGet(0);
        c.refCast(this.tplT());
        c.structGet(this.tplT(), 3);
        c.globalGet(this.undefinedGlobal());
        c.refEq();
        c.i32Eqz();
        c.return_();
        c.end();
        c.end();
      }
      this.arm(c, K, [DK.ARR, DK.STR], () => {
        this.pushIsLength(c, (x) => x.localGet(1));
        c.ifResult(I32);
        c.i32Const(1);
        c.else_();
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.ifResult(I32);
        c.localGet(IDX);
        c.localGet(K);
        c.i32Const(DK.ARR);
        c.i32Eq();
        c.ifResult(I32);
        this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
        c.else_();
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.arrayLen();
        c.end();
        c.i32LtU();
        c.else_();
        c.i32Const(0);
        c.end();
        c.end();
        // GH #86 review: an in-range index of an ARRAY whose slot is a hole
        // answers false, as HasProperty does — a null slot is the tree's own
        // hole (flatInto's rule); an element's `undefined` that crossed in
        // from typed storage may be a hole Node keeps, which the tree
        // cannot tell from an explicit undefined once the program has made
        // a hole — that one fences (SEMANTICS.md S119 (b)).
        c.localTee(R);
        c.localGet(K);
        c.i32Const(DK.ARR);
        c.i32Eq();
        c.i32And();
        c.localGet(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.i32And();
        c.ifVoid();
        this.arrAt(c, (x) => this.arrPayload(x, (y) => y.localGet(0)), (x) => x.localGet(IDX));
        c.localTee(E);
        c.refIsNull();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(R);
        c.else_();
        if (this.deps.holesMade !== undefined) {
          c.localGet(E);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.UNDEF);
          c.i32Eq();
          c.globalGet(this.deps.holesMade());
          c.i32And();
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "'in' or Object.hasOwn over an array index that may be a hole (a write past an array's end leaves undefined where Node keeps a hole — SEMANTICS.md S119)"));
          c.end();
        }
        c.end();
        c.end();
        c.localGet(R);
      });
      // BYTES: canonical in-range indices ONLY — NOT "length", unlike the
      // ARR/STR arm just above. Measured directly: `Object.hasOwn([1,2],
      // "length")` and `Object.hasOwn("ab", "length")` are both true
      // (array/string length IS a real own property, non-enumerable but
      // present), while `Object.hasOwn(new Uint8Array(2), "length")` is
      // FALSE — `Object.getOwnPropertyNames(new Uint8Array(n))` lists only
      // the numeric indices; TypedArray's `length` is an INHERITED
      // prototype accessor, not an own slot. `keyGet`'s "length" handling
      // is unaffected (reading `u["length"]` still answers correctly —
      // this is only about OWN-ness, not readability).
      this.arm(c, K, [DK.BYTES], () => {
        c.localGet(1);
        c.call(this.canonIdx());
        c.localTee(IDX);
        c.i32Const(0);
        c.i32GeS();
        c.ifResult(I32);
        c.localGet(IDX);
        this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
        c.i32LtU();
        c.else_();
        c.i32Const(0);
        c.end();
      });
      // The two members a FUNC box owns — keyGet's arm, asked the other
      // way round — OR'd with the P4 table (BOTH enum and hidden: get-
      // shaped surfaces ignore enumerability). Every other key falls
      // through to false.
      this.arm(c, K, [DK.FUNC], () => {
        c.localGet(1);
        this.deps.lit(c, "name");
        c.call(this.deps.strEq());
        this.pushIsLength(c, (x) => x.localGet(1));
        c.i32Or();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        c.call(this.fnPropsFind());
        c.localTee(FP);
        c.refIsNull();
        c.i32Eqz();
        c.ifResult(I32);
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 1);
        });
        c.localGet(1);
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 2);
        });
        c.localGet(1);
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.i32Or();
        c.else_();
        c.i32Const(0);
        c.end();
        c.i32Or();
        // GH #86 review: Node's ordinary functions OWN `prototype` and
        // arrows and methods do not. A box built from a function of known
        // kind answers (FN_PROTO); one that crossed anonymously fences
        // rather than answer false for a constructor.
        c.localTee(R);
        c.i32Eqz();
        c.localGet(1);
        this.deps.lit(c, "prototype");
        c.call(this.deps.strEq());
        c.i32And();
        c.ifVoid();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_PROTO);
        c.i32Const(3); // GH #156: the kind bits above
        c.i32And();
        c.i32Const(1);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_PROTO);
        c.i32Const(3); // GH #156: the kind bits above
        c.i32And();
        c.i32Const(2);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'prototype' in or Object.hasOwn on a function held in a dynamic value (whether it is a constructor is not recorded) is not supported yet"));
        c.end();
        c.localGet(R);
      });
      // C routes an island receiver to the ENGINE's own Object.hasOwn;
      // unconstructible here, and `false` would be a silent wrong answer.
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      c.i32Const(0);
      this.mb.setBody(
        idx,
        [I32 /* K=2 */, I32 /* IDX=3 */, { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=4 */, I32 /* R=5 */, this.dynRef() /* E=6 */],
        c.bytes(),
      );
    });
  }

  /** A write in sloppy code (GH #86 review): a string, number or boolean
   * receiver ignores it, as JS does; everything else writes as `base`
   * (keySet or islandSetIdx) does — undefined and null still throw. */
  sloppySet(base: "keySet" | "islandSetIdx"): number {
    return this.cached(`sloppy:${base}`, [this.dynRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const K = 3;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "assigning a member of");
      this.symFence(c, K, "assigning a member of");
      this.arm(c, K, [DK.STR, DK.NUM, DK.BOOL], () => {});
      if (this.tplLive) {
        // S080: sloppy code's write into a frozen tag strings array is
        // ignored, as in Node.
        c.localGet(0);
        c.refTest(this.tplT());
        c.ifVoid();
        c.return_();
        c.end();
      }
      if (this.objModelLive) {
        // Units U3 + U4: the write's rejections are silent (om.set reads
        // and clears the flag on entry).
        c.i32Const(1);
        c.globalSet(this.om.sloppyGlobal());
      }
      c.localGet(0);
      c.localGet(1);
      c.localGet(2);
      c.call(base === "keySet" ? this.keySet() : this.islandSetIdx());
      if (this.objModelLive) {
        c.i32Const(0);
        c.globalSet(this.om.sloppyGlobal());
      }
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.isBinaryLike(d) → i32: a Uint8Array/Buffer, a typed array, or a
   * URL held in a dynamic value (dyn.argStr's wide parameters). */
  isBinaryLike(): number {
    return this.cached("isBinaryLike", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => c.i32Const(0));
      this.symArm(c, K, () => c.i32Const(0));
      this.typedArm(c, 0, K, () => c.i32Const(1));
      this.arm(c, K, [DK.BYTES], () => c.i32Const(1));
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      if (this.urlLive) {
        this.objPayload(c, (x) => x.localGet(0));
        c.refTest(this.objUrlT());
      } else {
        c.i32Const(0);
      }
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.hasKey(d, k) → i32 — `k in d` with a RUNTIME string key (the
   * `dyn.hasKey` libCall; the compile-time `dynHasKey` fold, per value).
   * HasProperty as far as the tree models it:
   *  - a primitive receiver (undefined, null, boolean, number, string)
   *    throws Node's TypeError "Cannot use 'in' operator to search for
   *    'k' in <String(d)>" — `in` never boxes its right operand;
   *  - OBJ answers through `memberLookup` — the own entry, then each
   *    prototype link where Object.create links exist, accessor members
   *    included, an island RegExp's own lastIndex too; an INHERITED
   *    Object.prototype name still answers false (SEMANTICS.md S015);
   *  - ARR, a tag call's strings array, FUNC (name, length, its own
   *    property table) and a Uint8Array's canonical indices answer exactly
   *    as Object.hasOwn does (hasOwn below, reused);
   *  - what the tree cannot answer is refused BY NAME, never answered
   *    false: a non-index key on a Uint8Array/Buffer or a typed array
   *    (its prototype's names), a net/http handle (S087 (f)), and an
   *    island (engine) value.
   * Borrows both; may throw (the pending check follows the call). */
  hasKey(): number {
    return this.cached("hasKey", [this.dynRef(), this.deps.strRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "'in' on");
      this.symFence(c, K, "'in' on");
      this.errProtoGuard(c, (x) => x.localGet(0), "'in' on");
      this.typedArm(c, 0, K, () => this.typedFence(c, "'in' on", (x) => x.i32Const(0)));
      this.arm(c, K, [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.STR], () => {
        this.deps.throwTypeError(c, (x) => {
          this.deps.lit(x, "Cannot use 'in' operator to search for '");
          x.localGet(1);
          x.call(this.deps.concat());
          this.deps.lit(x, "' in ");
          x.call(this.deps.concat());
          x.localGet(0);
          x.call(this.toStr());
          x.call(this.deps.concat());
        });
        c.i32Const(0);
      });
      if (this.handleLive()) {
        this.arm(c, K, [DK.HANDLE], () => {
          this.handleFence(c, "'in' or Object.hasOwn");
          c.i32Const(0);
        });
      }
      this.arm(c, K, [DK.OBJ], () => {
        if (this.builtinTablesLive) {
          // GH #183/#185: an untyped container's prototype members.
          c.localGet(0);
          c.localGet(1);
          c.call(this.builtinProtoHas());
          c.ifVoid();
          c.i32Const(1);
          c.return_();
          c.end();
        }
        // A class-instance view: its prototype's methods and getters are
        // `in` it, as in Node (the snapshot holds the own fields only).
        this.classViewHasMember(c, 0, 1);
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        // GH #191: a mirrored error's prototype method or accessor (and
        // an own member) is `in` it.
        if (this.deps.errView !== undefined) {
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errViewKind());
          c.f64Const(1);
          c.f64Eq();
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errViewKind());
          c.f64Const(3);
          c.f64Eq();
          c.i32Or();
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errViewKind());
          c.f64Const(5);
          c.f64Eq();
          c.i32Or();
          c.ifVoid();
          c.i32Const(1);
          c.return_();
          c.end();
        }
        // S138: an Error subclass's prototype member, which its encoding
        // lacks (Node: true).
        if (this.deps.errProtoDeclares !== undefined) {
          this.objPayload(c, (x) => x.localGet(0));
          c.localGet(1);
          c.call(this.errProtoFence());
        }
        this.objPayload(c, (x) => x.localGet(0));
        c.localGet(1);
        c.call(this.memberLookup());
        c.refIsNull();
        c.i32Eqz();
        if (this.regexLive) {
          // Unit F1: a RegExp's lastIndex is an own data property.
          this.objPayload(c, (x) => x.localGet(0));
          c.refTest(this.objRegexT());
          c.localGet(1);
          this.deps.lit(c, "lastIndex");
          c.call(this.deps.strEq());
          c.i32And();
          c.i32Or();
        }
      });
      // A Uint8Array/Buffer: canonical indices are hasOwn's answer below;
      // every other key asks the prototype (Buffer's or Uint8Array's
      // methods, `length` the inherited accessor), which is not modelled.
      this.arm(c, K, [DK.BYTES], () => {
        c.localGet(1);
        c.call(this.canonIdx());
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'in' with a non-index key on a Uint8Array or Buffer held in a dynamic value is not supported yet"));
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(0);
        c.localGet(1);
        c.call(this.hasOwn());
      });
      this.arm(c, K, [DK.JSVAL], () => {
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "'in' on an engine (island) value held in a dynamic value is not supported yet"));
        c.i32Const(0);
      });
      c.localGet(0);
      c.localGet(1);
      c.call(this.hasOwn());
      this.mb.setBody(idx, [I32 /* K=2 */], c.bytes());
    });
  }

  /** ToObject's refusal, shared by every walk that takes a receiver:
   * leaves a catchable TypeError in the cell, caller unwinds. */
  private pushToObjectFail(c: Code): void {
    this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert undefined or null to object"));
  }

  /** %w.dyn.idxKey(k) → the ARRAY-INDEX number `k` spells, or -1 when it
   * spells none — the ORDERING predicate, deliberately distinct from
   * `canonIdx`. Object.keys puts integer-like keys first, and the range
   * that qualifies is the full [0, 2^32-2]: canonIdx's overflow guard
   * bails around 2^31, which is harmless for reads (both rules answer
   * undefined) and WRONG here. Verified against Node with keys
   * {z, "4294967295", "4294967294", "0"} → ["0","4294967294","z",
   * "4294967295"]: 2^32-2 sorts as an index and 2^32-1 does not.
   * `scr_dyn_key_is_index` exactly, accumulating in f64 because the
   * answers do not fit i32. */
  idxKey(): number {
    return this.cached("idxKey", [this.deps.strRef()], [F64], (idx) => {
      const c = new Code();
      const N = 1;
      const I = 2;
      const V = 3;
      const U = 4;
      c.localGet(0);
      c.arrayLen();
      c.localTee(N);
      c.i32Eqz();
      c.localGet(N);
      c.i32Const(10); // 4294967294 is ten digits; anything longer cannot be one
      c.i32GtU();
      c.i32Or();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(N);
      c.i32Const(1);
      c.i32GtU();
      c.ifVoid();
      c.localGet(0);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Eq();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.end();
      c.f64Const(0);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x30);
      c.i32Sub();
      c.localTee(U);
      c.i32Const(9);
      c.i32GtU();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      c.f64Const(10);
      c.f64Mul();
      c.localGet(U);
      c.f64ConvertI32U();
      c.f64Add();
      c.localSet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(V);
      c.f64Const(4294967294);
      c.f64Gt();
      c.ifVoid();
      c.f64Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      this.mb.setBody(idx, [I32, I32, F64, I32], c.bytes());
    });
  }

  /** The SAME two-pass ordered walk `objWalk`'s OBJ arm runs (array-index
   * keys ascending first, then everything else in insertion order),
   * extracted so the P4 FUNC arm can point it at an `enumTable`'s own
   * payload without duplicating the algorithm. `O` must already hold the
   * OBJ payload to walk; every other parameter is a local INDEX in the
   * caller's own function (this method emits into the caller's `c`, it
   * has no locals of its own — the same convention `walkPush` already
   * uses for `mode`/`out`/`pair`). */
  private walkOrderedEntries(
    c: Code,
    O: number,
    N: number,
    I: number,
    E: number,
    BEST: number,
    BESTV: number,
    LAST: number,
    IV: number,
    MODE: number,
    OUT: number,
    PAIR: number,
    resolve?: { recv: number; tmp: number },
    syms?: number,
  ): void {
    const objT = this.objT();
    const entries = this.entriesArrayType();
    const entryT = this.entryT();
    // Unit A2: an accessor member's VALUE is its getter's answer (`this`
    // = the walked object) in the values and entries modes; mode 3 is the
    // entries walk that keeps the cell (the inspect renderer's `[Getter]`).
    // A throwing getter returns null from the walk, its error pending.
    const pushValue = (x: Code): void => {
      x.localGet(E);
      x.structGet(entryT, ENTRY_VALUE);
      if (resolve === undefined || !this.accessorsLive) return;
      x.localTee(resolve.tmp);
      this.isAccessorCell(x);
      x.localGet(MODE);
      x.i32Const(3);
      x.i32Ne();
      x.i32And();
      x.ifVoid();
      x.localGet(resolve.recv);
      x.localGet(resolve.tmp);
      x.call(this.callGetter());
      x.localTee(resolve.tmp);
      x.refIsNull();
      x.ifVoid();
      x.refNull(this.dynT());
      x.return_();
      x.end();
      x.end();
      x.localGet(resolve.tmp);
    };
    c.localGet(O);
    c.structGet(objT, OBJ_LEN);
    c.localSet(N);
    // Pass 1: index keys, ascending. Each round picks the smallest
    // index strictly greater than the last one emitted.
    c.f64Const(-1);
    c.localSet(LAST);
    c.block();
    c.loop();
    c.i32Const(-1);
    c.localSet(BEST);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(O);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(I);
    c.arrayGet(entries);
    c.structGet(entryT, ENTRY_KEY);
    c.call(this.idxKey());
    c.localTee(IV);
    c.localGet(LAST);
    c.f64Gt();
    c.ifVoid();
    // `best < 0 || iv < bestv` — BESTV is only meaningful once BEST
    // is set, so the two tests nest rather than `or`.
    c.localGet(BEST);
    c.i32Const(0);
    c.i32LtS();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    c.localGet(IV);
    c.localGet(BESTV);
    c.f64Lt();
    c.end();
    c.ifVoid();
    c.localGet(I);
    c.localSet(BEST);
    c.localGet(IV);
    c.localSet(BESTV);
    c.end();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(BEST);
    c.i32Const(0);
    c.i32LtS();
    c.brIf(1);
    c.localGet(BESTV);
    c.localSet(LAST);
    c.localGet(O);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(BEST);
    c.arrayGet(entries);
    c.localSet(E);
    this.walkPush(
      c,
      MODE,
      OUT,
      PAIR,
      (x) => {
        x.localGet(E);
        x.structGet(entryT, ENTRY_KEY);
      },
      pushValue,
    );
    c.br(0);
    c.end();
    c.end();
    // Pass 2: everything else, in insertion order (a symbol's reserved key
    // is no string key: pass 3, when asked).
    const pass = (symbols: boolean): void => {
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(O);
    c.structGet(objT, OBJ_ENTRIES);
    c.localGet(I);
    c.arrayGet(entries);
    c.localTee(E);
    c.structGet(entryT, ENTRY_KEY);
    if (symbols) {
      c.call(this.reservedKey());
    } else {
      c.call(this.idxKey());
      c.f64Const(0);
      c.f64Lt();
      if (this.symLive) {
        c.localGet(E);
        c.structGet(entryT, ENTRY_KEY);
        c.call(this.reservedKey());
        c.i32Eqz();
        c.i32And();
      }
    }
    c.ifVoid();
    this.walkPush(
      c,
      MODE,
      OUT,
      PAIR,
      (x) => {
        x.localGet(E);
        x.structGet(entryT, ENTRY_KEY);
      },
      pushValue,
    );
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    };
    pass(false);
    if (syms !== undefined && this.symLive) {
      // Pass 3 (spread, Object.assign, inspect): the symbol-keyed entries,
      // after every string key (OrdinaryOwnPropertyKeys' order).
      c.localGet(syms);
      c.ifVoid();
      pass(true);
      c.end();
    }
  }

  /** %w.dyn.reservedKey(key) → i32: is `key` a symbol's reserved property
   * key (SYM_KEY_PREFIX: U+D800 '@' '@')? */
  reservedKey(): number {
    return this.cached("reservedKey", [this.deps.strRef()], [I32], (idx) => {
      const s = this.deps.strType();
      const c = new Code();
      const F = 1;
      c.localGet(0);
      emitFlatCast(c, s);
      c.localTee(F);
      c.arrayLen();
      c.i32Const(3);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(F);
      c.i32Const(0);
      c.arrayGetU(s);
      c.i32Const(0xd800);
      c.i32Eq();
      c.localGet(F);
      c.i32Const(1);
      c.arrayGetU(s);
      c.i32Const(0x40);
      c.i32Eq();
      c.i32And();
      c.localGet(F);
      c.i32Const(2);
      c.arrayGetU(s);
      c.i32Const(0x40);
      c.i32Eq();
      c.i32And();
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: s }], c.bytes());
    });
  }

  /** %w.dyn.ownSymbols(d) → an array of the symbols keying d's own
   * enumerable properties, in insertion order (Object.getOwnPropertySymbols
   * over a dynamic value). A well-known symbol's key (no symbol value to
   * hand back here) stops by name. */
  ownSymbols(): number {
    return this.cached("ownSymbols", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      // Node lists non-enumerable symbol keys too, which the enumerable
      // walk below does not see: an object holding one stops by name.
      if (this.objModelLive) {
        c.localGet(0);
        c.call(this.om.hiddenHasSymKey());
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "Object.getOwnPropertySymbols over an object with a non-enumerable symbol-keyed property is not supported yet"));
        c.end();
      }
      const KS = 1;
      const A = 2;
      const N = 3;
      const I = 4;
      const K = 5;
      const S = 6;
      const OUT = 7;
      this.pushNewArr(c);
      c.localSet(OUT);
      c.localGet(0);
      c.i32Const(8); // keys, with the symbol keys
      c.call(this.objWalk());
      c.localTee(KS);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(KS));
      c.localSet(A);
      this.arrLen(c, (x) => x.localGet(A));
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(I));
      c.structGet(this.dynT(), DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localTee(K);
      c.call(this.reservedKey());
      c.ifVoid();
      c.localGet(K);
      c.call(this.deps.sym!.fromKey());
      c.localTee(S);
      c.refIsNull();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "Object.getOwnPropertySymbols over an object keyed by a well-known symbol (Symbol.hasInstance, Symbol.iterator, ...) held in a dynamic value is not supported yet"));
      c.end();
      c.localGet(OUT);
      this.boxSym(c, (x) => x.localGet(S));
      c.call(this.deps.arrPush());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [this.dynRef(), this.arrRef(), I32, I32, this.deps.strRef(), { kind: "ref", nullable: true, typeIndex: this.deps.sym!.symType() }, this.arrRef()], c.bytes());
    });
  }

  /** %w.dyn.keyGuard(key) → key: a program string key spelled with a
   * symbol's reserved prefix stops by name — it would alias a symbol key
   * (SEMANTICS.md S016's symbol-keys amendment). */
  /** Set by the emitter where reserved keys are live (a module uses
   * symbols, or the IR holds a reserved-prefix literal): the object store
   * checks every key it appends or looks up (storeKeyGuard). */
  storeGuardLive = false;

  /** The object store's own check, at its key append and lookup (objPut,
   * objAppend, the hidden table, the own-entry lookups): a key spelled
   * with the reserved U+D800 '@@' prefix must BE a reserved key this build
   * made — a symbol's key string itself (sym.isGenuineKey: identity, not
   * spelling) or one of the internal named keys (interned literals) — so
   * JSON.parse, defineProperty, getOwnPropertyDescriptor and every other
   * route that hands the store a program string stop by name rather than
   * alias a symbol's property. */
  storeKeyGuard(c: Code, pushKey: (c: Code) => void): void {
    if (!this.storeGuardLive) return;
    pushKey(c);
    c.call(this.storeKeyCheck());
  }

  private storeKeyCheck(): number {
    return this.cached("storeKeyCheck", [this.deps.strRef()], [], (idx) => {
      const s = this.deps.strType();
      const c = new Code();
      const F = 1;
      c.localGet(0);
      c.call(this.reservedKey());
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(0);
      emitFlatCast(c, s);
      c.localSet(F);
      // a symbol's key: U+D800 '@' '@' '#' id-hi id-lo, the very string
      if (this.deps.sym !== undefined) {
        c.localGet(F);
        c.arrayLen();
        c.i32Const(6);
        c.i32Eq();
        c.ifResult(I32);
        c.localGet(F);
        c.i32Const(3);
        c.arrayGetU(s);
        c.i32Const(0x23);
        c.i32Eq();
        c.else_();
        c.i32Const(0);
        c.end();
        c.ifVoid();
        c.localGet(F);
        c.call(this.deps.sym.isGenuineKey());
        c.ifVoid();
        c.return_();
        c.end();
        c.end();
      }
      // an internal named key (a well-known symbol's, the error mirror's
      // own-name marker): the interned literal itself
      for (const name of DynBuilder.INTERNAL_RESERVED_KEYS) {
        c.localGet(0);
        this.deps.lit(c, name);
        c.refEq();
        c.ifVoid();
        c.return_();
        c.end();
      }
      this.deps.fence(c, (x) => this.deps.lit(x, "a property key beginning with U+D800 '@@' (the form this build reserves for symbol keys) is not supported yet"));
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: s }], c.bytes());
    });
  }

  /** The reserved keys this build makes by name (objmodel.ts
   * SYM_KEY_PREFIX + a well-known symbol's name; nodes.ts ERR_OWN_NAME,
   * ERR_MSG_UNSURE). */
  private static readonly INTERNAL_RESERVED_KEYS = [
    "asyncIterator", "hasInstance", "isConcatSpreadable", "iterator", "match", "matchAll", "replace",
    "search", "species", "split", "toPrimitive", "toStringTag", "unscopables", "ownName", "ownMessage",
  ].map((n) => "\uD800@@" + n);

  keyGuard(): number {
    return this.cached("keyGuard", [this.deps.strRef()], [this.deps.strRef()], (idx) => {
      // (the frontend emits the guard only in a program that names Symbol
      // in some module — lower-objmodel.ts guardDynKey — and well-known
      // keys such as U3's Symbol.hasInstance need no symbol value here,
      // so the check is unconditional)
      const c = new Code();
      c.localGet(0);
      c.call(this.reservedKey());
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "a property key beginning with U+D800 '@@' (the form this build reserves for symbol keys) is not supported yet"));
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** One `objWalk` step, per mode: KEYS pushes the key, VALUES the value,
   * ENTRIES a fresh two-element pair. `pair` is the caller's scratch. */
  private walkPush(
    c: Code,
    mode: number,
    out: number,
    pair: number,
    pushKey: (c: Code) => void,
    pushValue: (c: Code) => void,
  ): void {
    const push = this.deps.arrPush();
    c.localGet(mode);
    c.i32Eqz(); // KEYS
    c.ifVoid();
    c.localGet(out);
    this.boxStr(c, pushKey);
    c.call(push);
    c.else_();
    c.localGet(mode);
    c.i32Const(1); // VALUES
    c.i32Eq();
    c.ifVoid();
    c.localGet(out);
    pushValue(c);
    c.call(push);
    c.else_();
    this.pushNewArr(c);
    c.localSet(pair);
    c.localGet(pair);
    this.boxStr(c, pushKey);
    c.call(push);
    c.localGet(pair);
    pushValue(c);
    c.call(push);
    c.localGet(out);
    this.boxArr(c, (x) => x.localGet(pair));
    c.call(push);
    c.end();
    c.end();
  }

  /** %w.dyn.objWalk(d, mode) → the fresh dyn array behind Object.keys
   * (mode 0), Object.values (1) and Object.entries (2) — `scr_dyn_objwalk`
   * ported. OBJ walks its members in JS OWN-KEY ORDER: array-index keys
   * ascending FIRST (the `idxKey` range, not canonIdx's), then everything
   * else in insertion order. ARR answers its dense indices; a nullish
   * receiver throws ToObject's TypeError; the scalar kinds have no own
   * enumerable string keys and answer the empty array.
   *
   * Two departures from the C body, neither observable:
   *  - C precomputes each key's index-ness into a scratch array and
   *    selection-scans that; the scan here re-derives it per pass, which
   *    is the same order without the allocation (dyn objects are small
   *    and index keys in them are rare).
   *  - STRING receivers list one key PER UTF-16 CODE UNIT, which is
   *    Node's own answer. C walks code POINTS over its UTF-8 storage and
   *    says so in a comment ("one entry where JS lists two lone
   *    surrogates"); S002's storage makes the exact answer free here, and
   *    the two agree on every string without an astral character — which
   *    is every string a corpus program can hold, since the C lane would
   *    already fail the differential on one. */
  /** %w.dyn.errUserView(obj) → obj itself, or for an error's dynamic
   * encoding a copy without its `%error` marker and the error's `name`,
   * `message`, `stack` and stamped `code` entries (GH #193): Node does not
   * list them (the marker does not exist; the rest are non-enumerable or on
   * the prototype), so a program's key listing or Object.assign walks the
   * copy and an expando the program wrote still shows — a `code` it wrote
   * included. A `name` the program made own is listed where it was first
   * written, and a `message` written over "" stops by name (err-own.ts).
   * The runtime's own walks (inspection, JSON) hide them their own way. */
  errUserView(): number {
    return this.cached("errUserView", [this.objRef()], [this.objRef()], (idx) => {
      const objT = this.objT();
      const entryT = this.entryT();
      const entries = this.entriesArrayType();
      const c = new Code();
      const CP = 1;
      const N = 2;
      const I = 3;
      const E = 4;
      const ERR = 5;
      c.localGet(0);
      c.call(this.errLinkOf());
      c.localTee(ERR);
      c.refIsNull();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.errNameFence(c, ERR);
      this.pushNewObj(c, false);
      c.localSet(CP);
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.localSet(N);
      const view = this.deps.errView;
      if (view !== undefined) {
        // GH #191: an error whose class mirrors it lists its own keys in
        // the encoding's order (Node's: errFieldSync places a property
        // first assigned after the crossing), values live, then the
        // program's expandos; errT's `name` and `message` only where the
        // class makes them own (kind 1), a place unknown (kind 4) stops.
        const KD = 6;
        c.localGet(0);
        this.deps.lit(c, ERRV_PROBE);
        c.call(this.errViewKind());
        c.f64Const(9);
        c.f64Eq();
        c.ifVoid();
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(0);
        c.structGet(objT, OBJ_ENTRIES);
        c.localGet(I);
        c.arrayGet(entries);
        c.localSet(E);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.localGet(E);
        c.structGet(entryT, ENTRY_KEY);
        this.deps.lit(c, "%error");
        c.call(this.deps.strEq());
        c.brIf(0);
        // an own `name` a write from outside the class made, a `message`
        // written over "" (err-own.ts)
        this.errOwn.markerArm(c, E, ERR, CP, 0);
        view(c, "kind", (x) => {
          x.localGet(ERR);
          x.localGet(E);
          x.structGet(entryT, ENTRY_KEY);
        });
        c.localTee(KD);
        c.f64Const(4);
        c.f64Eq();
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "JSON, a key listing or Object.assign of an instance of an Error subclass held in a dynamic value (unknown, any, a catch binding) whose own 'name' or 'message' is set where its place or presence is unknown (SEMANTICS.md S138)"));
        c.end();
        // errT's own members, unless the class owns them
        c.localGet(KD);
        c.f64Const(1);
        c.f64Ne();
        c.ifVoid();
        this.errHiddenEntry(c, E, ERR);
        c.brIf(1);
        c.end();
        c.localGet(CP);
        c.localGet(E);
        c.structGet(entryT, ENTRY_KEY);
        c.localGet(KD);
        c.f64Const(1);
        c.f64Eq();
        c.ifResult(this.dynRef());
        view(c, "get", (x) => {
          x.localGet(ERR);
          x.localGet(E);
          x.structGet(entryT, ENTRY_KEY);
        });
        c.else_();
        c.localGet(E);
        c.structGet(entryT, ENTRY_VALUE);
        c.end();
        c.call(this.objPut());
        c.br(0);
        c.end();
        c.end();
        c.localGet(CP);
        c.return_();
        c.end();
      }
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.localGet(I);
      c.arrayGet(entries);
      c.localSet(E);
      c.block();
      this.errOwn.markerArm(c, E, ERR, CP, 0);
      this.errHiddenEntry(c, E, ERR);
      c.brIf(0);
      c.localGet(CP);
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.call(this.objPut());
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(CP);
      this.mb.setBody(idx, [this.objRef(), I32, I32, this.entryRef(), { kind: "ref", nullable: true, typeIndex: this.deps.errT() }, F64], c.bytes());
    });
  }

  /** Pushes i32: is entry local `E` of the encoding of the error in local
   * `ERR` one the user view hides — the marker, the error's `name`,
   * `message` and `stack`, and a `code` the runtime placed (GH #193)? */
  private errHiddenEntry(c: Code, E: number, ERR: number): void {
    const entryT = this.entryT();
    c.i32Const(0);
    for (const key of ["%error", "name", "message", "stack"]) {
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      this.deps.lit(c, key);
      c.call(this.deps.strEq());
      c.i32Or();
    }
    c.localGet(E);
    c.structGet(entryT, ENTRY_KEY);
    this.deps.lit(c, "code");
    c.call(this.deps.strEq());
    c.ifResult(I32);
    this.errOwn.codeHidden(c, ERR);
    c.else_();
    c.i32Const(0);
    c.end();
    c.i32Or();
  }

  /** S138: when the error in local `err` (non-null) is an instance of a
   * user Error subclass setting its own `name`, a listing of its encoding
   * stops by name (Node lists the own name; the encoding cannot). */
  errNameFence(c: Code, err: number): void {
    const test = this.deps.errNameTest;
    if (test === undefined) return;
    test(c, (x) => x.localGet(err));
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "JSON, a key listing or Object.assign of an instance of an Error subclass setting its own name, held in a dynamic value (unknown, any, a catch binding) — Node lists the own name, the dynamic error does not (SEMANTICS.md S138)"),
    );
    c.end();
  }

  /** %w.dyn.errNameListFence(obj) — errNameFence over an encoding (JSON's
   * object walk): nothing for any other object. */
  errNameListFence(): number {
    return this.cached("errNameListFence", [this.objRef()], [], (idx) => {
      const c = new Code();
      const ERR = 1;
      if (this.deps.errNameTest !== undefined) {
        c.localGet(0);
        c.call(this.errLinkOf());
        c.localTee(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.errNameFence(c, ERR);
        c.end();
      }
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  }

  /** %w.dyn.objWalkUser(d, mode) — objWalk for a PROGRAM's key listing
   * (Object.keys/values/entries, an object rest): an error's encoding walks
   * as errUserView (GH #193). */
  objWalkUser(): number {
    return this.cached("objWalkUser", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      this.boxObj(c, (x) => {
        this.objPayload(x, (y) => y.localGet(0));
        x.call(this.errUserView());
      });
      c.localGet(1);
      c.call(this.objWalk());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.objWalk());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** GH #238: set by the emitter where the object model is live, before
   * any helper is built — the Error-family prototype objects exist (Error.
   * prototype read through the Error value, Object.getPrototypeOf of an
   * error), and every helper that could expose their members stops on
   * them (errProtoGuard). */
  errProtoLive = false;
  private errProtoGl: (number | null)[] = [null, null, null, null];

  private errProtoG(k: number): number {
    this.errProtoGl[k] ??= this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    return this.errProtoGl[k]!;
  }

  /** %w.dyn.errorProto<k>() → the prototype object of builtin error kind
   * `k` (0 Error, 1 TypeError, 2 RangeError, 3 SyntaxError), created once:
   * a linked object whose prototype is Error.prototype (kinds 1-3) or the
   * Object.prototype stand-in (Error). Only its identity is modeled. */
  errorProto(k: number): number {
    return this.cached(`errorProto${k}`, [], [this.dynRef()], (idx) => {
      const c = new Code();
      const g = this.errProtoG(k);
      c.globalGet(g);
      c.refIsNull();
      c.ifVoid();
      // U8b: unshaped, as keyGet fences reads through it (errProtoGuard).
      this.boxObj(c, (x) => this.pushNewLinkedObj(x, (y) => y.call(k === 0 ? this.om.objectProto() : this.errorProto(0)), false));
      c.globalSet(g);
      c.end();
      c.globalGet(g);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** %w.dyn.isErrProto(d) → i32: is `d` one of the error prototype objects? */
  isErrProto(): number {
    return this.cached("isErrProto", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      for (let k = 0; k < 4; k++) {
        const g = this.errProtoG(k);
        c.globalGet(g);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.globalGet(g);
        c.structGet(dynT, DYN_REF);
        c.refEq();
        c.ifVoid();
        c.i32Const(1);
        c.return_();
        c.end();
        c.end();
      }
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** GH #238: stop by name when the value `getD` pushes is an error
   * prototype object — only its identity is modeled (===, Set/WeakSet/Map
   * keys); `what` names the use. */
  errProtoGuard(c: Code, getD: (c: Code) => void, what: string): void {
    if (!this.errProtoLive) return;
    getD(c);
    c.call(this.isErrProto());
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, `${what} an error prototype (Error.prototype, or the prototype of an Error, TypeError, RangeError or SyntaxError) held as a dynamic value is not supported yet: only its identity is modeled`));
    c.unreachable();
    c.end();
  }

  /** Units U3 + U4 (review): set by the emitter when the program takes
   * `globalThis` as a dynamic value (om.builtinValue), before any helper
   * is built. */
  globalBoxLive = false;
  private globalBoxGl: number | null = null;

  /** The globalThis box (null until its builtin value is first built). */
  globalBoxG(): number {
    this.globalBoxGl ??= this.mb.addGlobal(this.dynRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.dynT());
    });
    return this.globalBoxGl;
  }

  /** Stop by name when the value `getD` pushes is the globalThis box:
   * its own keys are a stand-in (hidden accessors for the standard
   * globals), so no reflection may report them. */
  globalReflectGuard(c: Code, getD: (c: Code) => void, errProtoToo = true): void {
    if (errProtoToo) this.errProtoGuard(c, getD, "reflecting over (listing, copying, printing, serializing or describing the properties of)");
    if (!this.globalBoxLive) return;
    const dynT = this.dynT();
    c.globalGet(this.globalBoxG());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    getD(c);
    c.structGet(dynT, DYN_REF);
    c.globalGet(this.globalBoxG());
    c.structGet(dynT, DYN_REF);
    c.refEq();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "reflecting over globalThis held as a dynamic value (listing, copying, printing, serializing or describing its properties, or reading its prototype) is not supported yet"));
    c.unreachable();
    c.end();
    c.end();
  }

  objWalk(): number {
    return this.cached("objWalk", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const MODE = 1; // the walk selector, parameter 1
      const K = 2;
      const OUT = 3;
      const O = 4;
      const N = 5;
      const I = 6;
      const E = 7;
      const PAIR = 8;
      const BEST = 9;
      const BESTV = 10;
      const LAST = 11;
      const IV = 12;
      const A = 13;
      const S = 14;
      const CP = 15;
      const AB = 16;
      const FP = 17;
      const CELL = 18; // unit A2, only where accessors are live
      this.globalReflectGuard(c, (x) => x.localGet(0));
      const SYMS = this.accessorsLive ? 19 : 18;
      if (this.symLive) {
        // mode bit 8: the symbol-keyed entries too, after the string keys
        c.localGet(MODE);
        c.i32Const(8);
        c.i32And();
        c.localSet(SYMS);
        c.localGet(MODE);
        c.i32Const(7);
        c.i32And();
        c.localSet(MODE);
      }
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "walking the keys of");
      this.symFence(c, K, "walking the keys of");
      this.typedArm(c, 0, K, () => this.typedFence(c, "walking the keys of", (x) => x.refNull(dynT))); // Unit I
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => {
        this.pushToObjectFail(c);
        c.refNull(dynT);
      });
      // The ENGINE walks its own object in C. Neither JSVAL nor HANDLE is
      // constructible here.
      if (this.deps.handle !== undefined) {
        this.arm(c, K, [DK.HANDLE], () => {
          this.handleFence(c, "walking the keys");
          c.refNull(dynT);
        });
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.JSVAL, DK.HANDLE], () => this.unmodeledKindFence(c, [DK.JSVAL, DK.HANDLE]));
      }
      this.pushNewArr(c);
      c.localSet(OUT);
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.localSet(O);
        this.walkOrderedEntries(c, O, N, I, E, BEST, BESTV, LAST, IV, MODE, OUT, PAIR, { recv: 0, tmp: CELL }, this.symLive ? SYMS : undefined);
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      // P4, SITE C: enumTable entries ONLY (get-shaped surfaces read both
      // tables; LIST-shaped surfaces — this one — read enum only, H-4's
      // ruling). No table (defineProps never called on this function) ->
      // the empty array OUT already holds. SAME ordered walk the OBJ arm
      // just ran, pointed at the enum table's own payload.
      this.arm(c, K, [DK.FUNC], () => {
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        c.call(this.fnPropsFind());
        c.localTee(FP);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), 1);
        });
        c.localSet(O);
        this.walkOrderedEntries(c, O, N, I, E, BEST, BESTV, LAST, IV, MODE, OUT, PAIR, undefined, this.symLive ? SYMS : undefined);
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      this.arm(c, K, [DK.ARR], () => {
        this.arrPayload(c, (x) => x.localGet(0));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.walkPush(
          c,
          MODE,
          OUT,
          PAIR,
          (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
            x.call(this.deps.f64ToStr());
          },
          (x) => this.arrAt(x, (y) => y.localGet(A), (y) => y.localGet(I)),
        );
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      // BYTES lists its byte indices, ARR's arm with the element source
      // swapped — own keys are numeric indices ONLY (measured:
      // `Object.getOwnPropertyNames(new Uint8Array(n))` never includes
      // "length", unlike arrays/strings — hasOwn's arm has the same
      // measurement).
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayloadBytes(c, (x) => x.localGet(0));
        c.localSet(AB);
        this.bytesLenI32(c, (x) => x.localGet(AB));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.walkPush(
          c,
          MODE,
          OUT,
          PAIR,
          (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
            x.call(this.deps.f64ToStr());
          },
          (x) => {
            this.boxNum(x, (y) => {
              y.localGet(AB);
              y.localGet(I);
              y.f64ConvertI32U();
              y.call(this.deps.bytesGet());
            });
          },
        );
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localTee(S);
        c.arrayLen();
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        // One code UNIT as its own string — keyGet's "abc"[1].
        c.i32Const(1);
        c.arrayNewDefault(this.deps.strType());
        c.localSet(CP);
        c.localGet(CP);
        c.i32Const(0);
        c.localGet(S);
        c.localGet(I);
        c.arrayGetU(this.deps.strType());
        c.arraySet(this.deps.strType());
        this.walkPush(
          c,
          MODE,
          OUT,
          PAIR,
          (x) => {
            x.localGet(I);
            x.f64ConvertI32U();
            x.call(this.deps.f64ToStr());
          },
          (x) => this.boxStr(x, (y) => y.localGet(CP)),
        );
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        this.boxArr(c, (x) => x.localGet(OUT));
      });
      // NUM, BOOL, PROMISE: no own enumerable string keys. FUNC has its
      // OWN arm above now (P4) — the empty array here is only for the
      // truly key-less kinds.
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(
        idx,
        [
          I32,
          this.arrRef(),
          this.objRef(),
          I32,
          I32,
          this.entryRef(),
          this.arrRef(),
          I32,
          F64,
          F64,
          F64,
          this.arrRef(),
          this.deps.strRef(),
          this.deps.strRef(),
          this.deps.bytesRefU8(),
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=17 */,
          ...(this.accessorsLive ? [this.dynRef() /* CELL=18 */] : []),
          ...(this.symLive ? [I32 /* SYMS */] : []),
        ],
        c.bytes(),
      );
    });
  }

  /** %w.dyn.assign(target, src) → the target — `Object.assign` over dyn
   * values, `scr_dyn_assign` plus its `assign_from` helper. A nullish
   * TARGET throws ToObject's TypeError; a non-OBJ target copies nothing
   * (a dyn array has no property table); nullish sources copy nothing
   * (Node skips them); an OBJ source copies its members directly, last
   * write winning; the index-keyed kinds ride the ENTRIES walk, so the
   * copied key set is exactly what Object.keys answers for them. A
   * DOMException target's getter-only members (name, message, code) are
   * not written: in a module that can mint one, such a put refuses by
   * name (board #198), as a direct member write does; every other key
   * copies. */
  /** With `except`, the object REST copy (`const { a, ...rest } = src`
   * over a dynamic source): `%w.dyn.assignExcept(target, src, keys)`
   * copies the source's own enumerable members onto the fresh target
   * EXCEPT the names in `keys` (an ARR of STR boxes — the pattern's other
   * property names), CopyDataProperties with its excluded list: an
   * excluded member is never read, so its getter does not run. Only a
   * plain-object (OBJ) source is modeled; any other kind stops by name
   * (copying an array's, a string's or a function's members would
   * otherwise need their own walks). */
  private assignRaw(except = false): number {
    const params = except ? [this.dynRef(), this.dynRef(), this.dynRef()] : [this.dynRef(), this.dynRef()];
    return this.cached(except ? "assignExcept" : "assign", params, [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const B = except ? 1 : 0; // the excluded-keys parameter shifts every local
      const EX = 2; // (except only) the excluded-keys ARR
      const K = 2 + B;
      const O = 3 + B;
      const N = 4 + B;
      const I = 5 + B;
      const E = 6 + B;
      const PAIRS = 7 + B;
      const P = 8 + B;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.pushToObjectFail(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      // An ENGINE target runs the copy engine-side in C; unconstructible.
      this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      this.regexWriteFence(c, 0, K, (x) => x.refNull(dynT)); // Unit F1
      // INC-29 U1: a net handle as the target or a source is fenced
      // (SEMANTICS.md S087 (f)) — copying nothing would be a silent wrong
      // answer either way.
      const handleSide = (side: number, what: string): void => {
        if (!this.handleLive()) return;
        c.localGet(side);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.HANDLE);
        c.i32Eq();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, `Object.assign ${what} a ${this.handleNoun()} is not supported yet`));
        c.refNull(dynT);
        c.return_();
        c.end();
      };
      handleSide(0, "onto");
      handleSide(1, "from");
      if (this.tplLive && !except) {
        // S080: onto a tag call's FROZEN strings array (or its raw): the
        // source's first own enumerable key, a symbol key included, fails
        // its [[Set]] (tpl-frozen.ts).
        c.localGet(0);
        c.refTest(this.tplT());
        c.ifVoid();
        c.localGet(0);
        c.localGet(1);
        c.call(this.tpl.assignOnto());
        c.return_();
        c.end();
      }
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      c.localGet(0);
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      c.localSet(O);
      const dx = this.deps.domexPut;
      const DX = 9 + B;
      const KS = 10 + B;
      const ER = 11 + B;
      // Unit A2's two scratch members, after whichever frame is in use.
      const TV = (dx !== undefined ? 12 : 9) + B;
      const SV = TV + 1;
      // (except only) the scan index and the excluded list's length, after
      // every other local.
      const XJ = 2 + B + 7 + (dx !== undefined ? 3 : 0) + (this.accessorsLive ? 2 : 0);
      const XM = XJ + 1;
      if (dx !== undefined) {
        dx.isDomex(c, 0, ER);
        c.localSet(DX);
      }
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      // Unit I: copying FROM a dynamic typed array (its index keys) is not
      // modeled — it would otherwise copy nothing, silently.
      this.typedArm(c, 1, K, () => this.typedFence(c, "copying the members of", (x) => x.refNull(dynT)));
      if (except) {
        c.localGet(K);
        c.i32Const(DK.OBJ);
        c.i32Ne();
        c.ifVoid();
        this.deps.fence(c, (x) => this.deps.lit(x, "an object rest element over a dynamic value that is not a plain object is not supported yet"));
        c.refNull(dynT);
        c.return_();
        c.end();
        this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(EX)));
        c.localSet(XM);
      }
      this.arm(c, K, [DK.OBJ], () => {
        const objT = this.objT();
        const entries = this.entriesArrayType();
        const entryT = this.entryT();
        // GH #193: an error's encoding copies as its user view (no marker,
        // no name/message/code entries — Node copies none of them).
        this.boxObj(c, (x) => {
          this.objPayload(x, (y) => y.localGet(1));
          x.call(this.errUserView());
        });
        c.localSet(1);
        this.objPayload(c, (x) => x.localGet(1));
        c.structGet(objT, OBJ_LEN);
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.objPayload(c, (x) => x.localGet(1));
        c.structGet(objT, OBJ_ENTRIES);
        c.localGet(I);
        c.arrayGet(entries);
        c.localSet(E);
        // (except) the entry's body; an excluded key branches past it.
        c.block();
        if (except && this.symLive) {
          // An own symbol-keyed member: Node's rest copies it after the
          // string keys; this copy does not model that order — a named
          // stop rather than a dropped member.
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.call(this.reservedKey());
          c.ifVoid();
          this.deps.fence(c, (x) => this.deps.lit(x, "an object rest element over a dynamic value with symbol-keyed members is not supported yet"));
          c.refNull(dynT);
          c.return_();
          c.end();
        }
        if (except) {
          c.i32Const(0);
          c.localSet(XJ);
          c.block();
          c.loop();
          c.localGet(XJ);
          c.localGet(XM);
          c.i32GeU();
          c.brIf(1);
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          this.arrAt(c, (x) => this.arrPayload(x, (y) => y.localGet(EX)), (x) => x.localGet(XJ));
          c.structGet(dynT, DYN_REF);
          emitFlatCast(c, this.deps.strType());
          c.call(this.deps.strEq());
          c.brIf(2);
          c.localGet(XJ);
          c.i32Const(1);
          c.i32Add();
          c.localSet(XJ);
          c.br(0);
          c.end();
          c.end();
        }
        if (dx !== undefined) {
          // Only an OBJ source can carry a non-index key; the index-keyed
          // sources below never spell a getter-only member.
          c.localGet(DX);
          c.ifVoid();
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.localSet(KS);
          dx.refuseKey(c, KS);
          c.end();
        }
        if (this.objModelLive) {
          // Units U3 + U4: the source's getter answers; the write is the
          // target's [[Set]] (a setter runs, a read-only or getter-only
          // property throws, as Object.assign does in Node).
          c.localGet(E);
          c.structGet(entryT, ENTRY_VALUE);
          c.localSet(SV);
          this.resolveCellInto(c, 1, SV, (x) => x.refNull(dynT));
          c.localGet(0);
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.localGet(SV);
          c.call(this.om.set());
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        } else if (this.accessorsLive) {
          // Unit A2: a getter on the TARGET is not overwritten (Node's
          // Object.assign throws over a getter-only member; a literal's
          // spread would redefine it) — refused by name; a getter on the
          // SOURCE copies its answer (`this` = the source).
          c.localGet(O);
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.call(this.objGetRaw());
          c.localTee(TV);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(TV);
          this.isAccessorCell(c);
          c.ifVoid();
          // GH #86 review: Object.assign's Set throws over a getter-only
          // member in Node too — V8's TypeError, the receiver rendered
          // "#<Object>" for a plain-prototype target; any other target
          // (a null or linked prototype, which V8 renders otherwise) stays
          // the fence.
          c.localGet(O);
          c.structGet(objT, OBJ_PROTO);
          c.i32Const(OBJ_PROTO_PLAIN);
          c.i32Eq();
          c.ifVoid();
          this.deps.throwTypeError(c, (x) => {
            this.deps.lit(x, "Cannot set property ");
            x.localGet(E);
            x.structGet(entryT, ENTRY_KEY);
            x.call(this.deps.concat());
            this.deps.lit(x, " of #<Object> which has only a getter");
            x.call(this.deps.concat());
          });
          c.refNull(dynT);
          c.return_();
          c.end();
          this.deps.fence(c, (x) => {
            this.deps.lit(x, "copying onto the getter-only property '");
            x.localGet(E);
            x.structGet(entryT, ENTRY_KEY);
            x.call(this.deps.concat());
            this.deps.lit(x, "' of an island object is not supported yet");
            x.call(this.deps.concat());
          });
          c.refNull(dynT);
          c.return_();
          c.end();
          c.end();
          c.localGet(E);
          c.structGet(entryT, ENTRY_VALUE);
          c.localSet(SV);
          this.resolveCellInto(c, 1, SV, (x) => x.refNull(dynT));
          c.localGet(O);
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.localGet(SV);
          c.call(this.objPutW()); // GH #137: through to an error
        } else {
          c.localGet(O);
          c.localGet(E);
          c.structGet(entryT, ENTRY_KEY);
          c.localGet(E);
          c.structGet(entryT, ENTRY_VALUE);
          c.call(this.objPutW()); // GH #137: through to an error
        }
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(0);
      });
      // The index-keyed sources go through their own ENTRIES walk, which
      // is what makes the copied keys agree with Object.keys by
      // construction. (BYTES belongs here in C too; its own objWalk arm
      // — increment 18 stage C — answers this correctly now, no special
      // case needed here.)
      this.arm(c, K, [DK.ARR, DK.STR, DK.BYTES], () => {
        c.localGet(1);
        c.i32Const(2); // ENTRIES
        c.call(this.objWalk());
        c.localSet(PAIRS);
        this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(PAIRS)));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        this.arrAt(
          c,
          (x) => this.arrPayload(x, (y) => y.localGet(PAIRS)),
          (x) => x.localGet(I),
        );
        c.localSet(P);
        c.localGet(O);
        this.arrAt(
          c,
          (x) => this.arrPayload(x, (y) => y.localGet(P)),
          (x) => x.i32Const(0),
        );
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        this.arrAt(
          c,
          (x) => this.arrPayload(x, (y) => y.localGet(P)),
          (x) => x.i32Const(1),
        );
        c.call(this.objPutW()); // GH #137: through to an error
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.localGet(0);
      });
      // Nullish sources copy nothing; the scalar kinds have no own
      // enumerable string keys. Either way the target answers unchanged.
      c.localGet(0);
      this.mb.setBody(
        idx,
        dx !== undefined
          ? [
              I32,
              this.objRef(),
              I32,
              I32,
              this.entryRef(),
              this.dynRef(),
              this.dynRef(),
              I32,
              this.deps.strRef(),
              { kind: "ref", nullable: true, typeIndex: this.deps.errT() },
              ...(this.accessorsLive ? [this.dynRef(), this.dynRef()] : []),
              ...(except ? [I32, I32] : []),
            ]
          : [
              I32,
              this.objRef(),
              I32,
              I32,
              this.entryRef(),
              this.dynRef(),
              this.dynRef(),
              ...(this.accessorsLive ? [this.dynRef(), this.dynRef()] : []),
              ...(except ? [I32, I32] : []),
            ],
        c.bytes(),
      );
    });
  }

  /** %w.dyn.spreadSource(src) → the value an island object spread copies
   * from (unit A1): a FUNC with an own-property table answers that
   * table's ENUMERABLE half (an ordinary OBJ, `defineProps`'s enumT), so
   * `assign` copies exactly the members Node's CopyDataProperties would;
   * an object carrying the error encoding's `%error` marker (a caught
   * error held in an `any`) refuses by name, null with the Error pending:
   * Node's error members are non-enumerable and copy nothing, while the
   * encoding's would copy, marker included, and make the copy an error
   * (S021/S025); every other value answers itself. */
  spreadSource(): number {
    return this.cached("spreadSource", [this.dynRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const FP = 1;
      if (this.typedLive) {
        // Unit I: a dynamic typed array's elements are not an entry table.
        c.localGet(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.localSet(2);
        this.typedArm(c, 0, 2, () => this.typedFence(c, "spreading", (x) => x.refNull(this.dynT())));
      }
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      // GH #191: an error's own encoding copies what Node's
      // CopyDataProperties would — its listing (errUserView: a mirrored
      // class's own members, a program's expandos).
      this.objPayload(c, (x) => x.localGet(0));
      c.call(this.errLinkOf());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.boxObj(c, (x) => {
        this.objPayload(x, (y) => y.localGet(0));
        x.call(this.errUserView());
      });
      c.return_();
      c.end();
      this.objPayload(c, (x) => x.localGet(0));
      this.deps.lit(c, "%error");
      c.call(this.objGet());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "spreading an error value (an object carrying the reserved %error member) into an island object literal is not supported yet"));
      c.refNull(this.dynT());
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.call(this.fnPropsFind());
      c.localTee(FP);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(FP);
      c.structGet(this.fnPropsT(), 1);
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }, ...(this.typedLive ? [I32] : [])], c.bytes());
    });
  }

  /** %w.dyn.iterFail(d) — GetIterator's refusal in its VALUE-DESCRIBING
   * form: "<desc> is not iterable (cannot read property
   * Symbol(Symbol.iterator))" where desc names the value ("undefined",
   * "object null", "number 5", "boolean true", "function", bare "object" —
   * Node says the last one for a plain `{}` too, not only for nullish).
   * Every word of THAT form is V8's, verified.
   *
   * It is the FALLBACK, not the whole story: where V8 can render the
   * source expression it says "arr[0] is not iterable" instead, and
   * iterPack takes a compile-time spelling for exactly that reason. The
   * lowering supplies one for an identifier and a dotted member but not
   * for a computed access, so a `for...of` over `arr[0]` lands here and
   * answers the kind wording where Node names the source —
   * SEMANTICS.md S017. Leaves the TypeError in the cell; the caller
   * unwinds. */
  iterFail(): number {
    return this.cached("iterFail", [this.dynRef()], [], (idx) => {
      const c = new Code();
      const D = 1;
      c.localGet(0);
      c.call(this.v8Desc());
      this.deps.lit(c, " is not iterable (cannot read property Symbol(Symbol.iterator))");
      c.call(this.deps.concat());
      c.localSet(D);
      this.deps.throwTypeError(c, (x) => x.localGet(D));
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.v8Desc(d) → V8's TYPED rendering of a value inside a message:
   * "undefined", "object null", "boolean true", "number 5",
   * `string "abc"`, "function", and bare "object" for every object —
   * arrays, plain objects and errors alike. Verified against Node.
   *
   * TWO messages share it, which is why it is a helper rather than
   * iterFail's inline nest: the not-iterable text above and the callable-
   * callback gate below ("<desc> is not a function" from `arr.map(5)`).
   * The C runtime renders the gate's operand with `scr_dyn_display_buf`
   * instead — ToString, so "5" where V8 says "number 5" and "abc" where
   * it says `string "abc"` — an inherited approximation this lane does
   * not need, having the renderer already. The STRING arm is reachable
   * only from the gate: iterFail never sees one, because strings iterate. */
  v8Desc(): number {
    return this.cached("v8Desc", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const concat = this.deps.concat();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.deps.lit(c, "bigint "); this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); c.call(this.deps.concat()); });
      this.symFence(c, K, "iterating");
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "object null"));
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "boolean true");
        c.else_();
        this.deps.lit(c, "boolean false");
        c.end();
      });
      this.arm(c, K, [DK.NUM], () => {
        this.deps.lit(c, "number ");
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.call(this.deps.f64ToStr());
        c.call(concat);
      });
      this.arm(c, K, [DK.STR], () => {
        // V8 QUOTES the string and escapes nothing inside it — an
        // embedded quote lands raw ('a"b' renders `string "a"b"`).
        this.deps.lit(c, 'string "');
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.call(concat);
        this.deps.lit(c, '"');
        c.call(concat);
      });
      this.arm(c, K, [DK.FUNC], () => this.deps.lit(c, "function"));
      // ARR, OBJ, BYTES, PROMISE, HANDLE, JSVAL — V8's "object".
      this.deps.lit(c, "object");
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.v8Str(d) → the text V8 folds a whole VALUE into an error
   * message with: `Object::NoSideEffectsToString`, which is deliberately
   * NOT `String(d)` — building a message must not run user code, so a
   * user `toString` is never called and V8 falls back to a description of
   * the value's SHAPE. Measured against Node, arm by arm: a plain object
   * renders as the constructor form `#<Object>` (and `{toString(){...}}`
   * renders `[object Object]`, the one case this tier cannot reach —
   * a dyn object has no user prototype to carry a `toString`); an array
   * renders `[object Array]`; a promise `#<Promise>`; an Error renders
   * through Error.prototype.toString, which is what the `%error`
   * encoding's shape gives for free (`String(err)` and this agree, and
   * both agree with Node for an error that crossed the boundary — see
   * S021, and S025 for what a user object spelling `%error` gets
   * instead). Scalars are their ordinary ToString image, so they simply
   * fall through to `toStr`.
   *
   * `sort`'s comparator gate is the only caller — the one message in this
   * file that folds in a value rather than naming its type the way
   * `v8Desc` does. */
  v8Str(): number {
    return this.cached("v8Str", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const O = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => { this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); });
      this.symFence(c, K, "iterating");
      this.arm(c, K, [DK.ARR], () => this.deps.lit(c, "[object Array]"));
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "#<Promise>"));
      this.arm(c, K, [DK.OBJ], () => {
        this.objPayload(c, (x) => x.localGet(0));
        c.localTee(O);
        this.deps.lit(c, "%error");
        c.call(this.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(O);
        c.call(this.errStr());
        c.return_();
        c.end();
        if (this.builtinObjsLive) {
          // An opaque container stand-in names its class (board #218). K
          // is free: this arm returns.
          c.localGet(O);
          c.structGet(this.objT(), OBJ_PROTO);
          c.localSet(K);
          this.pushByBuiltinProto(c, K, (name) => `#<${name}>`, (x) => this.deps.lit(x, "#<Object>"));
        } else {
          this.deps.lit(c, "#<Object>");
        }
      });
      c.localGet(0);
      c.call(this.toStr());
      this.mb.setBody(idx, [I32, this.objRef()], c.bytes());
    });
  }

  /** Push every element of an ITERABLE dyn (ARR or STR) onto the vector
   * in `out` — the shared body of the destructuring pack and its
   * first-N cousin. Strings step by CODE POINT (an astral character
   * arrives unsplit, the string iterator's contract, unlike a keyed
   * read's code unit); `limit` < 0 drains, otherwise it stops after that
   * many steps and PADS with undefined. */
  private emitIterSteps(
    c: Code,
    out: number,
    kindLocal: number,
    /** The local holding the step count, or null to drain the source. */
    limit: number | null,
    locals: { A: number; N: number; I: number; S: number; CP: number; AT: number },
  ): void {
    const dynT = this.dynT();
    const { A, N, I, S, CP, AT } = locals;
    const push = this.deps.arrPush();
    c.localGet(kindLocal);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.ifVoid();
    this.arrPayload(c, (x) => x.localGet(0));
    c.localSet(A);
    this.arrLen(c, (x) => x.localGet(A));
    c.localSet(N);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(limit ?? N);
    c.i32GeU();
    c.brIf(1);
    c.localGet(out);
    c.localGet(I);
    c.localGet(N);
    c.i32LtU();
    c.ifResult(this.dynRef());
    this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(I));
    c.else_();
    c.globalGet(this.undefinedGlobal());
    c.end();
    c.call(push);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.else_();
    // STR: a running cursor over the code POINTS. C restarts the walk at
    // every step (its own O(n²) shape); the cursor answers identically.
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.deps.strType());
    c.localTee(S);
    c.arrayLen();
    c.localSet(N);
    c.i32Const(0);
    c.localSet(AT);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    if (limit === null) {
      // Draining: the cursor reaching the end IS the exit.
      c.localGet(AT);
      c.localGet(N);
    } else {
      c.localGet(I);
      c.localGet(limit);
    }
    c.i32GeU();
    c.brIf(1);
    c.localGet(out);
    c.localGet(AT);
    c.localGet(N);
    c.i32LtU();
    c.ifResult(this.dynRef());
    c.localGet(S);
    c.localGet(AT);
    c.f64ConvertI32U();
    c.call(this.deps.strCpAt());
    c.localSet(CP);
    c.localGet(AT);
    c.localGet(CP);
    c.arrayLen();
    c.i32Add();
    c.localSet(AT);
    this.boxStr(c, (x) => x.localGet(CP));
    c.else_();
    c.globalGet(this.undefinedGlobal());
    c.end();
    c.call(push);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.end();
  }

  /** The locals `emitIterSteps` works in, in the order both callers
   * declare them (both take the dyn value as parameter 0). */
  private iterLocals(base: number): { A: number; N: number; I: number; S: number; CP: number; AT: number } {
    return { A: base, N: base + 1, I: base + 2, S: base + 3, CP: base + 4, AT: base + 5 };
  }

  private iterLocalTypes(): ValType[] {
    return [this.arrRef(), I32, I32, this.deps.strRef(), this.deps.strRef(), I32];
  }

  /** %w.dyn.iterN(d, n) → a fresh dyn array of exactly `n` elements —
   * GetIterator plus the first N steps, as ARRAY DESTRUCTURING sees it
   * (`sc_dyn_iter_n`). Arrays step by index, strings by code point, and
   * everything past the end is undefined (which is what makes a pattern
   * longer than its source bind undefined rather than throw). A
   * non-iterable throws V8's wording through iterFail. */
  iterN(): number {
    return this.cached("iterN", [this.dynRef(), I32], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const OUT = 3;
      const L = this.iterLocals(4);
      this.emitIterSrc(c, 0);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "iterating");
      this.symFence(c, K, "iterating");
      this.typedArm(c, 0, K, () => this.typedFence(c, "iterating", (x) => x.refNull(dynT))); // Unit I
      // Buffers step by BYTE in C; unconstructible here, and the
      // not-iterable throw below would be a wrong claim about one.
      this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(0);
      c.call(this.iterFail());
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushNewArr(c);
      c.localSet(OUT);
      this.emitIterSteps(c, OUT, K, 1, L);
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [I32, this.arrRef(), ...this.iterLocalTypes()], c.bytes());
    });
  }

  /** %w.dyn.iterPack(d, msg) → the WHOLE source as a fresh dyn array —
   * the for-of / rest-pattern drain (`scr_dyn_iter_pack`). Same iterable
   * kinds and same steps as iterN; the difference is the terminator and
   * the refusal, which prefers the caller's compile-time `msg` (the
   * destructuring form, which names the SOURCE spelling) and falls back
   * to iterFail's value wording when that string is empty. */
  iterPack(): number {
    return this.cached("iterPack", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const OUT = 3;
      const L = this.iterLocals(4);
      this.emitIterSrc(c, 0);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "iterating");
      this.symFence(c, K, "iterating");
      this.typedArm(c, 0, K, () => this.typedFence(c, "iterating", (x) => x.refNull(dynT))); // Unit I
      this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      // `msg != NULL && msg->len > 0` — the length read must not run on a
      // null reference, and wasm's i32.and does NOT short-circuit, so the
      // two tests NEST (json.ts's pushCurOr0, same trap avoided).
      c.localGet(1);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(1);
      c.arrayLen();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => x.localGet(1));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.end();
      c.localGet(0);
      c.call(this.iterFail());
      c.refNull(dynT);
      c.return_();
      c.end();
      this.pushNewArr(c);
      c.localSet(OUT);
      this.emitIterSteps(c, OUT, K, null, L);
      this.boxArr(c, (x) => x.localGet(OUT));
      this.mb.setBody(idx, [I32, this.arrRef(), ...this.iterLocalTypes()], c.bytes());
    });
  }

  /** %w.dyn.iterLive(d, msg) → the for-of source (GH #119): a dyn ARRAY
   * is answered ITSELF, so the loop's index walk reads each element live
   * and re-reads the length every step — ArrayIterator's walk, which sees
   * elements the body pushes and stops early when it pops. Every other
   * kind drains through iterPack (strings are immutable; an engine
   * value steps through its own iterator protocol there). */
  iterLive(): number {
    return this.cached("iterLive", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const S = 2;
      if (this.builtinTablesLive) {
        // GH #183/#185: an untyped Map is walked itself, live (iterLen /
        // iterAt read its table each step; holes are skipped by the loop),
        // its table held still while the walk runs (iterDone releases it).
        c.localGet(0);
        c.call(this.builtinOf());
        c.i32Const(OBJ_PROTO_MAP);
        c.i32Eq();
        c.ifVoid();
        this.builtinMapOf(c, 0);
        c.call(this.deps.builtinTables!.mapFn("iterEnter"));
        c.localGet(0);
        c.return_();
        c.end();
      }
      c.localGet(0);
      c.localSet(S);
      this.emitIterSrc(c, S);
      c.localGet(S);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(this.iterPack());
      this.mb.setBody(idx, [this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.spreadPush(vec, src, what, iterPath) — one spread source
   * FLATTENED onto an argument vector (INC-27 U5): the call-side
   * `f(...xs)` and Object.assign's source pack both build through it.
   * Arrays push element by element (a hole as undefined), strings by
   * code POINT (a paired surrogate stays whole, a lone one is kept),
   * bytes by element value. Every other kind throws V8's spread TypeError
   * — and V8 has two families of text, chosen by the spread's SYNTACTIC
   * position, which the caller passes as `iterPath`:
   *   - 0, the single spread in the last argument position (V8's
   *     optimized apply path): a nullish source spells the spread
   *     expression, "<what> is not iterable (cannot read property
   *     undefined|null)", and every other kind is "Spread syntax requires
   *     ...iterable[Symbol.iterator] to be a function";
   *   - 1, every other position (the iterator protocol runs): the value-
   *     describing text iterFail already renders.
   * C's scr_dyn_arr_push_spread and scr_dyn_pack_push_spread_iter, one
   * for one. Leaves the TypeError in the cell; the caller checks. */
  spreadPush(): number {
    return this.cached("spreadPush", [this.arrRef(), this.dynRef(), this.deps.strRef(), I32], [], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 4;
      const A = 5;
      const N = 6;
      const I = 7;
      const S = 8;
      const CP = 9;
      const AT = 10;
      const E = 11;
      const BR = 12;
      const push = this.deps.arrPush();
      this.emitIterSrc(c, 1);
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigFence(c, K, "spreading");
      this.symFence(c, K, "spreading");
      this.typedArm(c, 1, K, () => this.typedFence(c, "spreading", () => {})); // Unit I
      this.arm(c, K, [DK.ARR], () => {
        this.arrPayload(c, (x) => x.localGet(1));
        c.localSet(A);
        this.arrLen(c, (x) => x.localGet(A));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(0);
        this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(I));
        c.localTee(E);
        c.refIsNull();
        c.ifResult(this.dynRef());
        c.globalGet(this.undefinedGlobal());
        c.else_();
        c.localGet(E);
        c.end();
        c.call(push);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localTee(S);
        c.arrayLen();
        c.localSet(N);
        c.i32Const(0);
        c.localSet(AT);
        c.block();
        c.loop();
        c.localGet(AT);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(S);
        c.localGet(AT);
        c.f64ConvertI32U();
        c.call(this.deps.strCpAt());
        c.localSet(CP);
        c.localGet(AT);
        c.localGet(CP);
        c.arrayLen();
        c.i32Add();
        c.localSet(AT);
        c.localGet(0);
        this.boxStr(c, (x) => x.localGet(CP));
        c.call(push);
        c.br(0);
        c.end();
        c.end();
      });
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayloadBytes(c, (x) => x.localGet(1));
        c.localSet(BR);
        this.bytesLenI32(c, (x) => x.localGet(BR));
        c.localSet(N);
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(N);
        c.i32GeU();
        c.brIf(1);
        c.localGet(0);
        this.boxNum(c, (x) => {
          x.localGet(BR);
          x.localGet(I);
          x.f64ConvertI32U();
          x.call(this.deps.bytesGet());
        });
        c.call(push);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
      });
      // Unconstructible on this tier (the header): no guess at them.
      if (this.deps.handle !== undefined) {
        this.arm(c, K, [DK.HANDLE], () => this.handleFence(c, "spreading"));
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      }
      this.arm(c, K, [DK.UNDEF, DK.NULL, DK.BOOL, DK.NUM, DK.OBJ, DK.FUNC, DK.PROMISE], () => {
        c.localGet(3);
        c.ifVoid();
        c.localGet(1);
        c.call(this.iterFail());
        c.else_();
        c.localGet(K);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.localGet(K);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        this.deps.throwTypeError(c, (x) => {
          x.localGet(2);
          this.deps.lit(x, " is not iterable (cannot read property ");
          x.call(this.deps.concat());
          x.localGet(K);
          x.i32Const(DK.UNDEF);
          x.i32Eq();
          x.ifResult(this.deps.strRef());
          this.deps.lit(x, "undefined)");
          x.else_();
          this.deps.lit(x, "null)");
          x.end();
          x.call(this.deps.concat());
        });
        c.else_();
        this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Spread syntax requires ...iterable[Symbol.iterator] to be a function"));
        c.end();
        c.end();
      });
      c.unreachable();
      this.mb.setBody(
        idx,
        [I32, this.arrRef(), I32, I32, this.deps.strRef(), this.deps.strRef(), I32, this.dynRef(), this.deps.bytesRefU8()],
        c.bytes(),
      );
    });
  }

  /** %w.dyn.assignAll(target, pack) → target — variadic Object.assign
   * over the already-flattened source pack (INC-27 U5; C's
   * scr_dyn_assign_all): a nullish TARGET throws ToObject's TypeError
   * before any source is looked at, then each source copies through
   * `assign` left to right, and the TARGET itself answers (identity).
   * Any target that is not a plain object — an array, a scalar, bytes, a
   * function — refuses by name: `assign` would leave an array untouched
   * and answer a scalar unwrapped where Node copies onto the array and
   * wraps the scalar (board #193 keeps that answer for the two-argument
   * form). The libCall is may-throw, so the refusal is a catchable Error
   * at its site. Null with the error in the cell. */
  assignAll(): number {
    return this.cached("assignAll", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      const A = 3;
      const N = 4;
      const I = 5;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.pushToObjectFail(c);
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Ne();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "Object.assign onto a non-plain-object target is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      this.arrPayload(c, (x) => x.localGet(1));
      c.localSet(A);
      this.arrLen(c, (x) => x.localGet(A));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      c.localGet(0);
      this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(I));
      c.call(this.assign());
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(0);
      this.mb.setBody(idx, [I32, this.arrRef(), I32, I32], c.bytes());
    });
  }

  /** %w.dyn.kindName(d) → the noun a check failure reports, verbatim from
   * `scr_dyn_kind_name`. A NULL box is "undefined" — C's missing-object-
   * member case, which reaches this the same way. */
  kindName(): number {
    return this.cached("kindName", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "undefined"); // a missing object member
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.bigArm(c, K, () => this.deps.lit(c, "bigint"));
      this.symArm(c, K, () => this.deps.lit(c, "symbol"));
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "null"));
      this.arm(c, K, [DK.BOOL], () => this.deps.lit(c, "boolean"));
      this.arm(c, K, [DK.NUM], () => this.deps.lit(c, "number"));
      this.arm(c, K, [DK.STR], () => this.deps.lit(c, "string"));
      this.arm(c, K, [DK.ARR], () => this.deps.lit(c, "array"));
      this.arm(c, K, [DK.OBJ], () => this.deps.lit(c, "object"));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      // This function's OWN consumer (keySet's "Cannot create property
      // 'x' on Y" fallthrough — a divergence to begin with, S016's
      // precedent: Node never throws there for a real Buffer OR a plain
      // Uint8Array, so there is nothing in Node to check either flavor's
      // wording against) still needs the RIGHT noun, not just A noun —
      // Node's broader convention of naming values by their EXACT
      // constructor (measured elsewhere: `Buffer.compare(a, new
      // Uint32Array(1))` → "...Received an instance of Uint32Array", a
      // DIFFERENT message family kindName does not feed today — board
      // #26) is what justifies making the flag decide "Buffer" vs
      // "Uint8Array" here too, not a fixed literal.
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayload(c, (x) => x.localGet(0));
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "Buffer");
        c.else_();
        this.deps.lit(c, "Uint8Array");
        c.end();
      });
      this.arm(c, K, [DK.FUNC], () => this.deps.lit(c, "function"));
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "Promise"));
      this.arm(c, K, [DK.JSVAL], () => this.deps.lit(c, "an island value"));
      // HANDLE alone is left: C answers the handle's runtime class name
      // ("got IncomingMessage"), a registry lookup with no producer on
      // this tier. INC-29 U1: a node:net handle names its class.
      if (this.deps.handle !== undefined) {
        this.handleClassName(c, () => c.localGet(0), "");
      } else {
        c.unreachable();
      }
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** %w.dyn.specificType(d) → the ERR_INVALID_ARG_TYPE "Received ..."
   * clause, `determineSpecificType` (internal/errors.js) ported verbatim
   * — board #26, `error.argTypeThrow`'s renderer. A NULL box answers
   * "undefined" (kindName's own missing-member convention); this
   * function is never actually fed one — `got` is always an evaluated
   * expression — but the guard costs nothing and matches the template.
   *
   * Two of Node's switch arms are UNREACHABLE through this representation
   * and are not built: `bigint` and `symbol` have no DK kind at all (this
   * tier boxes neither), so no dyn value can ever carry one in. A class
   * instance never reaches here as an OBJ either — `emitDynFromBody`'s
   * object case refuses BY NAME for any class not rooted in `%Error`,
   * before `argTypeThrow`'s libCall node is even built — so OBJ here is
   * always a plain record, which is always "an instance of Object".
   *
   * HANDLE and JSVAL fall to the trailing BARE `unreachable` — no name,
   * code, or message, unlike `refuse`'s diagnosed refusals elsewhere in
   * this file; there is nothing to grep. kindName() answers JSVAL "an
   * island value" for ITS OWN consumer (checkFail's message, an already-
   * approximate internal diagnostic with no Node scenario to match in the
   * first place) — but THIS function feeds a message the corpus compares
   * to live Node byte-for-byte, and neither kind has a Node-exact answer
   * to target: no real TS source Node also compiles can hand either one
   * to this libCall's `got`. No Node-exact render, no approximation — the
   * trap is the loud answer, not a placeholder. */
  specificType(): number {
    return this.cached("specificType", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const NUMV = 2;
      const S = 3;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "undefined");
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.symArm(c, K, () => {
        this.deps.lit(c, "type symbol (");
        this.symPayload(c, 0);
        c.call(this.deps.sym!.toStr());
        c.call(this.deps.concat());
        this.deps.lit(c, ")");
        c.call(this.deps.concat());
      });
      this.bigArm(c, K, () => { this.deps.lit(c, "type bigint ("); this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); c.call(this.deps.concat()); this.deps.lit(c, "n)"); c.call(this.deps.concat()); });
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "null"));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.ARR], () => this.deps.lit(c, "an instance of Array"));
      this.arm(c, K, [DK.OBJ], () => {
        if (this.builtinObjsLive) {
          // An opaque container stand-in names its class (board #218). K
          // is free: this arm returns.
          this.objPayload(c, (x) => x.localGet(0));
          c.structGet(this.objT(), OBJ_PROTO);
          c.localSet(K);
          this.pushByBuiltinProto(c, K, (name) => `an instance of ${name}`, (x) => this.deps.lit(x, "an instance of Object"));
        } else {
          this.deps.lit(c, "an instance of Object");
        }
      });
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "an instance of Promise"));
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "type boolean (true)");
        c.else_();
        this.deps.lit(c, "type boolean (false)");
        c.end();
      });
      this.arm(c, K, [DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.localSet(NUMV);
        // `value === 0` catches BOTH zeros; `1 / value` sorts them the
        // same way Node's own check does (`-0` divides to `-Infinity`).
        c.localGet(NUMV);
        c.f64Const(0);
        c.f64Eq();
        c.ifVoid();
        c.f64Const(1);
        c.localGet(NUMV);
        c.f64Div();
        c.f64Const(Number.NEGATIVE_INFINITY);
        c.f64Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "type number (-0)");
        c.else_();
        this.deps.lit(c, "type number (0)");
        c.end();
        c.return_();
        c.end();
        // `value !== value` — NaN is the only f64 that fails self-equality.
        c.localGet(NUMV);
        c.localGet(NUMV);
        c.f64Ne();
        c.ifVoid();
        this.deps.lit(c, "type number (NaN)");
        c.return_();
        c.end();
        c.localGet(NUMV);
        c.f64Const(Number.POSITIVE_INFINITY);
        c.f64Eq();
        c.ifVoid();
        this.deps.lit(c, "type number (Infinity)");
        c.return_();
        c.end();
        c.localGet(NUMV);
        c.f64Const(Number.NEGATIVE_INFINITY);
        c.f64Eq();
        c.ifVoid();
        this.deps.lit(c, "type number (-Infinity)");
        c.return_();
        c.end();
        this.deps.lit(c, "type number (");
        c.localGet(NUMV);
        c.call(this.deps.f64ToStr());
        c.call(this.deps.concat());
        this.deps.lit(c, ")");
        c.call(this.deps.concat());
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localSet(S);
        // `value.length > 28 && (value = value.slice(0, 25) + "...")` —
        // the quote check below runs on this (possibly truncated) value,
        // exactly Node's order, never the original.
        c.localGet(S);
        c.arrayLen();
        c.i32Const(28);
        c.i32GtU();
        c.ifVoid();
        c.localGet(S);
        c.f64Const(0);
        c.f64Const(25);
        c.call(this.deps.strSlice());
        this.deps.lit(c, "...");
        c.call(this.deps.concat());
        c.localSet(S);
        c.end();
        c.localGet(S);
        this.deps.lit(c, "'");
        c.f64Const(0);
        c.call(this.deps.strIndexOf());
        c.f64Const(-1);
        c.f64Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "type string ('");
        c.localGet(S);
        c.call(this.deps.concat());
        this.deps.lit(c, "')");
        c.call(this.deps.concat());
        c.else_();
        this.deps.lit(c, "type string (");
        c.localGet(S);
        c.call(this.deps.jsonQuoteStr());
        c.call(this.deps.concat());
        this.deps.lit(c, ")");
        c.call(this.deps.concat());
        c.end();
      });
      this.arm(c, K, [DK.FUNC], () => {
        this.deps.lit(c, "function ");
        // errors.js's `value.name`: a read, so a redefined name shows
        c.localGet(0);
        c.call(this.fnNameProp());
        c.localTee(S);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        c.localGet(S);
        c.end();
        c.call(this.deps.concat());
      });
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayload(c, (x) => x.localGet(0));
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "an instance of Buffer");
        c.else_();
        this.deps.lit(c, "an instance of Uint8Array");
        c.end();
      });
      // HANDLE and JSVAL are what's left — see the header note. INC-29
      // U1: a node:net handle is determineSpecificType's "an instance of
      // <constructor name>".
      if (this.deps.handle !== undefined) {
        this.arm(c, K, [DK.HANDLE], () => this.handleClassName(c, () => c.localGet(0), "an instance of "));
      }
      c.unreachable();
      this.mb.setBody(idx, [I32, F64, this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.pathRender(p) → the failure path, `scr_dyn_path_render`'s
   * grammar: `$` at the root, `.key` per object step, `[idx]` per array
   * step, rendered outermost-first by recursing into the parent. */
  pathRender(): number {
    return this.cached("pathRender", [this.pathRef()], [this.deps.strRef()], (idx) => {
      const pathT = this.pathT();
      const c = new Code();
      const HEAD = 1;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "$");
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(pathT, PATH_PARENT);
      c.call(idx); // the parent renders first
      c.localSet(HEAD);
      c.localGet(0);
      c.structGet(pathT, PATH_KEY);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(HEAD);
      this.deps.lit(c, ".");
      c.call(this.deps.concat());
      c.localGet(0);
      c.structGet(pathT, PATH_KEY);
      c.call(this.deps.concat());
      c.return_();
      c.end();
      c.localGet(HEAD);
      this.deps.lit(c, "[");
      c.call(this.deps.concat());
      c.localGet(0);
      c.structGet(pathT, PATH_INDEX);
      c.f64ConvertI32U(); // C's "%zu" — indices are non-negative
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      this.deps.lit(c, "]");
      c.call(this.deps.concat());
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.checkFail(path, want, got) — `scr_dyn_check_fail`: render
   * "expected <want> at <path>, got <kind>" and END the program at that
   * fence (GH #86 review, SEMANTICS.md S122: a check Node never makes).
   * Never returns; the callers' unwinds after it are dead code. */
  checkFail(): number {
    return this.cached("checkFail", [this.pathRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const MSG = 3;
      const concat = this.deps.concat();
      this.deps.lit(c, "expected ");
      c.localGet(1);
      c.call(concat);
      this.deps.lit(c, " at ");
      c.call(concat);
      c.localGet(0);
      c.call(this.pathRender());
      c.call(concat);
      this.deps.lit(c, ", got ");
      c.call(concat);
      c.localGet(2);
      c.call(this.kindName());
      c.call(concat);
      c.localSet(MSG);
      // GH #86 review (SEMANTICS.md S122): a check Node never makes — the
      // checked-dynamic boundary's mismatch ENDS the program.
      this.deps.fence(c, (w) => w.localGet(MSG), "SC1100");
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  }

  /* ── the ERROR encoding, and the identity that rides it ───────────────
   *
   * An error crossing into `unknown` becomes an OBJ carrying the reserved
   * `%error` key beside `name`, `message` and — when stamped — `code`.
   * Both producers (`caughtToDyn` and the error-rooted `dynFrom`) build it
   * HERE, through one cache, because JS identity says the same error is
   * one value however often it crosses: `scr_dyn_from_error`'s
   * `scr_errdyn_cache` answered that natively. Without it `x === y` over
   * two crossings of one error would answer false where BOTH Node and the
   * C lane answer true, which is the cross-lane disagreement S014's
   * rationale rules out.
   *
   * GH #146: the answer lives ON the error — errT's encoding slot
   * (deps.errBox, emitter.ts ERR_BOX), written by the first crossing — so
   * a crossing is constant time and the encoding lives as long as its
   * error. (It used to be C's algorithm, a linear scan of a process-long
   * list with an entry per error, which made a loop of fresh crossings
   * quadratic.) A user `extends Error` class carries the slot in errT's
   * prefix; its own fields start past it (classes.ts plan). The list
   * remains for the one pairing the slot cannot answer backwards: an
   * ALIEN `%error` object's rebuilt error (errCachePut), found from the
   * object by toError's scan. */

  private errLinkType: number | null = null;
  /** `$errLink` — the marker's payload: the error, and the encoding it
   * marks (GH #137). */
  errLinkT(): number {
    if (this.errLinkType !== null) return this.errLinkType;
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
    const objRef = this.objRef();
    this.errLinkType = this.mb.openStructType("dyn:errLink", [
      { storage: errRef, mutable: false },
      { storage: objRef, mutable: false },
    ]);
    return this.errLinkType;
  }

  private errDynType: number | null = null;
  private errDynHeadGlobal: number | null = null;

  /** `$errDyn` — one cache entry: the error, its box, and the next link. */
  private errDynT(): number {
    if (this.errDynType !== null) return this.errDynType;
    // selfStructType's contract: nothing inside `make` may intern a type.
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
    const dynRef = this.dynRef();
    this.errDynType = this.mb.selfStructType("dyn:errDyn", (self) => [
      { storage: errRef, mutable: false },
      { storage: dynRef, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
    ]);
    return this.errDynType;
  }

  private errDynHead(): number {
    if (this.errDynHeadGlobal !== null) return this.errDynHeadGlobal;
    const t = this.errDynT();
    this.errDynHeadGlobal = this.mb.addGlobal(
      { kind: "ref", nullable: true, typeIndex: t },
      true,
      (w) => {
        w.u8(0xd0); // ref.null $errDyn
        w.sleb(t);
      },
    );
    return this.errDynHeadGlobal;
  }

  /** %w.dyn.fromError(e) → the `%error` OBJ for this error instance, the
   * SAME box every time — `scr_dyn_from_error` ported. `e` may be any
   * error the tier can build: the builtin `errT` or a user class that
   * subtypes it, and both read their name/message/%code from errT's own
   * slots. A null `name` or `message` contributes the empty string rather
   * than a STR box over a null payload (C's fields are never null; ours
   * are typed nullable, so the guard is the honest reading).
   *
   * The members it writes are ordinary own entries, so they ENUMERATE
   * where Node's Error hides its own — SEMANTICS.md S021. */
  fromError(): number {
    return this.cached(
      "fromError",
      [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }],
      [this.dynRef()],
      (idx) => {
        const errT = this.deps.errT();
        const c = new Code();
        const B = 1;
        const O = 2;
        const D = 3;
        const S = 4;
        // GH #146: this error's box if it has one already — its own slot,
        // constant time (the list scan this replaces made a loop of fresh
        // crossings quadratic).
        // GH #193: anything else in the slot is null or the pending
        // markers sentinel (err-own.ts), placed once this build is done.
        c.localGet(0);
        c.structGet(errT, this.deps.errBox());
        c.localTee(B);
        c.refTest(this.dynT());
        c.ifVoid();
        c.localGet(B);
        c.refCast(this.dynT());
        c.return_();
        c.end();
        // SEMANTICS.md S138: an instance of a program's own Error subclass
        // with OWN data (fields, parameter properties, `this.x = …`) would
        // lose it in the encoding, which carries name, message and code
        // only: the crossing stops by name (#191 carries them).
        if (this.deps.errStopTest !== undefined) {
          this.deps.errStopTest(c, (x) => x.localGet(0));
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "an instance of an Error subclass with own properties (fields, parameter properties, this.x assignments) crossing into a dynamic value (unknown, any, a catch binding) — the dynamic error carries only name, message and code (SEMANTICS.md S138)"),
          );
          c.end();
        }
        // A first crossing builds the encoding.
        this.pushNewObj(c, false);
        c.localSet(O);
        const view = this.deps.errView;
        const KS = 5;
        if (view !== undefined) {
          // GH #191: an instance of a user Error subclass the frontend
          // mirrors: its own keys present now, in Node's order (keys()
          // stops by name where that order is unknown). Taken before the
          // encoding exists, so a stop leaves nothing half-built.
          view(c, "keys", (x) => x.localGet(0));
          c.localSet(KS);
        }
        const put = (key: string, pushValue: () => void): void => {
          c.localGet(O);
          this.deps.lit(c, key);
          pushValue();
          c.call(this.objPut());
        };
        // The marker's VALUE is unobservable through any surface but the
        // keyed read; C stores `true` and so does this.
        // GH #137: the marker is `true` to every reader, and its unused
        // ref field carries `{ error, owner }` — the encoding's O(1) link
        // back (errLinkOf). The link answers only for the object it was
        // built in, so a copy of the marker (`c[k] = e[k]` over the keys)
        // and user data (`{"%error": true}` from JSON.parse, S025) never
        // reach the error.
        put("%error", () => {
          c.i32Const(DK.BOOL);
          c.f64Const(1);
          c.localGet(0);
          c.localGet(O);
          c.structNew(this.errLinkT());
          c.structNew(this.dynT());
        });
        // GH #191: the mirrored keys' places, ahead of errT's own members
        // (an own `name` listed where the class sets it); their values
        // follow once the encoding is published (below).
        const KA = 6;
        const KN = 7;
        const KI = 8;
        const KK = 9;
        const eachKey = (body: () => void): void => {
          c.localGet(KS);
          c.structGet(this.dynT(), DYN_KIND);
          c.i32Const(DK.ARR);
          c.i32Eq();
          c.ifVoid();
          this.arrPayload(c, (x) => x.localGet(KS));
          c.localSet(KA);
          this.arrLen(c, (x) => x.localGet(KA));
          c.localSet(KN);
          c.i32Const(0);
          c.localSet(KI);
          c.block();
          c.loop();
          c.localGet(KI);
          c.localGet(KN);
          c.i32GeU();
          c.brIf(1);
          this.arrAt(c, (x) => x.localGet(KA), (x) => x.localGet(KI));
          c.structGet(this.dynT(), DYN_REF);
          emitFlatCast(c, this.deps.strType());
          c.localSet(KK);
          body();
          c.localGet(KI);
          c.i32Const(1);
          c.i32Add();
          c.localSet(KI);
          c.br(0);
          c.end();
          c.end();
          c.end();
        };
        if (view !== undefined) {
          eachKey(() => {
            c.localGet(O);
            c.localGet(KK);
            c.globalGet(this.undefinedGlobal());
            c.call(this.objPut());
          });
        }
        const strSlot = (slot: number): void => {
          this.boxStr(c, (x) => {
            x.localGet(0);
            x.structGet(errT, slot);
            x.localTee(S);
            x.refIsNull();
            x.ifResult(this.deps.strRef());
            this.deps.lit(x, "");
            x.else_();
            x.localGet(S);
            x.end();
          });
        };
        put("name", () => strSlot(this.deps.errName()));
        put("message", () => strSlot(this.deps.errMessage()));
        // `code` is present only when stamped — C's `if (e->code)`.
        c.localGet(0);
        c.structGet(errT, this.deps.errCode());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        put("code", () => {
          this.boxStr(c, (x) => {
            x.localGet(0);
            x.structGet(errT, this.deps.errCode());
          });
        });
        c.end();
        this.deps.fromErrorExtra?.(c, 0, O);
        this.boxObj(c, (x) => x.localGet(O));
        c.localSet(D);
        // Publish before answering, so the next crossing finds it.
        c.localGet(0);
        c.localGet(D);
        c.structSet(errT, this.deps.errBox());
        if (view !== undefined) {
          // GH #191: the own members' values, after publishing (a field
          // holding the error itself finds this encoding).
          eachKey(() => {
            c.localGet(O);
            c.localGet(KK);
            view(c, "get", (x) => {
              x.localGet(0);
              x.localGet(KK);
            });
            c.call(this.objPut());
          });
        }
        // GH #193: markers written before this crossing, in their places.
        this.errOwn.placePending(c, B, O);
        c.localGet(D);
        this.mb.setBody(
          idx,
          [
            { kind: "ref", nullable: true, typeIndex: EQ_HEAP },
            this.objRef(),
            this.dynRef(),
            this.deps.strRef(),
            ...(this.deps.errView !== undefined ? [this.dynRef(), this.arrRef(), I32, I32, this.deps.strRef()] : []),
          ],
          c.bytes(),
        );
      },
    );
  }

  /** %w.dyn.errCachePut(err, d) — enter one (error, box) pair at the head
   * of the identity cache fromError and toError scan (INC-27 U5): the
   * rebuilt error of an ALIEN `%error` object (the emitter's
   * errFromDynHelper, C's scr_errdyn_put) so its next crossing answers
   * the same box. GH #146: the error's own slot answers fromError, and
   * the list (now holding these alien pairs only) answers toError. */
  errCachePut(): number {
    return this.cached(
      "errCachePut",
      [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }, this.dynRef()],
      [],
      (idx) => {
        const entryT = this.errDynT();
        const head = this.errDynHead();
        const c = new Code();
        c.localGet(0);
        c.localGet(1);
        c.structSet(this.deps.errT(), this.deps.errBox());
        c.localGet(0);
        c.localGet(1);
        c.globalGet(head);
        c.structNew(entryT);
        c.globalSet(head);
        this.mb.setBody(idx, [], c.bytes());
      },
    );
  }

  /** %w.dyn.toError(d) → the errRef `d` was boxed from, or NULL — the
   * REVERSE of `fromError()`, new for the dyn-adapter phase's completion-
   * callback done-mint (a `cb(err)` err argument arrives as a plain dyn
   * value; `afterWriteCore`/`finalDoneCore`/etc. all take a typed errRef,
   * so a truthy-and-`isError()` argument needs to unbox back to the
   * SAME real instance, not a reconstruction — Node's own `cb(existingErr)`
   * observably preserves identity, e.g. a later `err === original`
   * check). A real encoding (fromError's) answers through its marker's
   * link (GH #137), constant time; the scan below finds only the alien
   * pairs errCachePut enters (GH #146: fromError no longer lists its
   * own). */
  toError(): number {
    return this.cached(
      "toError",
      [this.dynRef()],
      [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }],
      (idx) => {
        // GH #137: the encoding's marker carries the error (fromError), so
        // a real encoding is a read. Anything else that reached the cache
        // (a parsed object carrying the marker, narrowed to an Error once:
        // S025) is found by the scan, as before.
        const errRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.errT() };
        const entryT = this.errDynT();
        const head = this.errDynHead();
        const c = new Code();
        const N = 1;
        const L = 2;
        c.localGet(0);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.OBJ);
        c.i32Eq();
        c.ifVoid();
        this.objPayload(c, (x) => x.localGet(0));
        c.call(this.errLinkOf());
        c.localTee(L);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(L);
        c.return_();
        c.end();
        c.end();
        c.globalGet(head);
        c.localSet(N);
        c.block();
        c.loop();
        c.localGet(N);
        c.refIsNull();
        c.brIf(1);
        c.localGet(N);
        c.structGet(entryT, 1); // dynRef
        c.localGet(0);
        c.refEq();
        c.ifVoid();
        c.localGet(N);
        c.structGet(entryT, 0); // errRef
        c.return_();
        c.end();
        c.localGet(N);
        c.structGet(entryT, 2);
        c.localSet(N);
        c.br(0);
        c.end();
        c.end();
        c.refNull(this.deps.errT());
        this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: entryT }, errRef], c.bytes());
      },
    );
  }

  /** %w.dyn.errProtoFence(obj, key) — SEMANTICS.md S138. When `obj` is
   * the encoding of an instance of one of the program's own Error
   * subclasses whose class chain declares a prototype method or accessor
   * named `key`, the read, call or `in` that asked ends the program by name
   * (the encoding has no prototype members: Node would find it). Any other
   * object or key: nothing (it reads undefined, as in Node). */
  errProtoFence(): number {
    return this.cached("errProtoFence", [this.objRef(), this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const ERR = 2;
      const declares = this.deps.errProtoDeclares;
      if (declares !== undefined) {
        c.localGet(0);
        c.call(this.errLinkOf());
        c.localTee(ERR);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(ERR);
        c.localGet(1);
        c.call(declares());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, "a method or accessor of an Error subclass read, called or tested with 'in' through a dynamic value (unknown, any, a catch binding) — the dynamic error carries no prototype members (SEMANTICS.md S138)"),
        );
        c.end();
        c.end();
      }
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], c.bytes());
    });
  }

  /** %w.dyn.errLinkOf(obj) → the error an encoding was built from, or NULL
   * for any other object (GH #137): the marker is the encoding's FIRST
   * entry (fromError puts it first, and an entry never moves) and its ref
   * field holds the error. Constant time — one entry read and one key
   * compare — so a write to any object can afford to ask. */
  errLinkOf(): number {
    return this.cached("errLinkOf", [this.objRef()], [{ kind: "ref", nullable: true, typeIndex: this.deps.errT() }], (idx) => {
      const objT = this.objT();
      const entryT = this.entryT();
      const errT = this.deps.errT();
      const c = new Code();
      const E = 1;
      const V = 2;
      const K = 3;
      c.localGet(0);
      c.structGet(objT, OBJ_LEN);
      c.i32Eqz();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(objT, OBJ_ENTRIES);
      c.i32Const(0);
      c.arrayGet(this.entriesArrayType());
      c.localTee(E);
      c.structGet(entryT, ENTRY_KEY);
      c.arrayLen();
      c.i32Const(6);
      c.i32Ne();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(E);
      c.structGet(entryT, ENTRY_KEY);
      this.deps.lit(c, "%error");
      c.call(this.deps.strEq());
      c.i32Eqz();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(E);
      c.structGet(entryT, ENTRY_VALUE);
      c.localTee(V);
      c.refIsNull();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      // The link answers only inside the object it was built in.
      const linkT = this.errLinkT();
      c.localGet(V);
      c.structGet(this.dynT(), DYN_REF);
      c.refTest(linkT);
      c.i32Eqz();
      c.ifVoid();
      c.refNull(errT);
      c.return_();
      c.end();
      c.localGet(V);
      c.structGet(this.dynT(), DYN_REF);
      c.refCast(linkT);
      c.localTee(K);
      c.structGet(linkT, 1);
      c.localGet(0);
      c.refEq();
      c.ifResult({ kind: "ref", nullable: true, typeIndex: errT });
      c.localGet(K);
      c.structGet(linkT, 0);
      c.else_();
      c.refNull(errT);
      c.end();
      this.mb.setBody(idx, [this.entryRef(), this.dynRef(), { kind: "ref", nullable: true, typeIndex: linkT }], c.bytes());
    });
  }

  /* ── P4: dyn.defineProps's OWN identity-keyed side table ──────────────
   *
   * C hangs an own-property table off `ScrClosure.props` (the closure,
   * never the box: boxing the same function twice yields distinct boxes
   * sharing one closure, and JS has ONE function object — a property
   * write must be visible through every box). On this tier there is no
   * single closure struct TYPE to widen — FN_CLOS is stored as `eq`
   * precisely because its wasm type is per-SIGNATURE (the box cannot
   * name it) — so a field cannot be added to "the closure struct"
   * because there are many. The answer is the SAME shape `$errDyn`
   * above already runs for the identical problem: a MODULE-GLOBAL side
   * table keyed by FN_CLOS identity, scanned with `ref.eq`, alive for
   * the process, deliberately not hung off the payload type.
   *
   * WHY FN_CLOS IS THE KEY, and why this needs no new invariant:
   * FN_CLOS-equality is DEFINITIONALLY the relation `%w.dyn.strictEq`
   * uses for `===` on functions — a table keyed on it cannot disagree
   * with `===`; if two `===`-equal functions ever carried different
   * FN_CLOS, `===` would break FIRST and this table would inherit the
   * bug rather than create one. Keying on the dyn BOX instead (easier
   * to reach at some call sites) IS THE BUG this design rules out by
   * construction: a box-keyed table would diverge from `===` identity
   * and — since OBJ/box values COPY across the `unknown` boundary
   * (S014) while a box-keyed table entry would not follow the copy —
   * silently vanish on exactly the crossing S014 already measures.
   *
   * TWO TABLES, not one flag-carrying table (H-4's ruling: `enumerable`
   * IS honoured). `enumerable` needs a per-entry bit; widening the
   * shared `$dynEntry` (every dyn OBJ in the program pays for one rare
   * shape) or a parallel bitset (two structures to keep in step) both
   * lose to the simplest option: an ENTIRELY SEPARATE table for each
   * flag state. `enumT`/`hidT` are ordinary dyn OBJ values — the exact
   * `objPut`/`objGet`/`objWalk` machinery every other OBJ already uses,
   * unchanged. get/hasOwn consult BOTH (enum first); keys/render/
   * for-in/objWalk consult enumT ONLY.
   *
   * LAZY, like C: `fnPropsFind` returning null is the fast path every
   * FUNC read takes today (a program that never calls defineProps
   * allocates nothing); `fnPropsEnsure` is the ONLY thing that ever
   * conses a new entry, and only on a genuine miss. */

  private fnPropsType: number | null = null;
  private fnPropsHeadGlobal: number | null = null;

  /** `$fnProps` — one cache entry: the function's closure identity, its
   * two property tables, and the next link. Mirrors `$errDyn`'s own
   * shape field-for-field, one field wider. */
  private fnPropsT(): number {
    if (this.fnPropsType !== null) return this.fnPropsType;
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };
    const dynRef = this.dynRef();
    this.fnPropsType = this.mb.selfStructType("dyn:fnProps", (self) => [
      { storage: closRef, mutable: false },
      { storage: dynRef, mutable: false },
      { storage: dynRef, mutable: false },
      { storage: { kind: "ref", nullable: true, typeIndex: self }, mutable: false },
    ]);
    return this.fnPropsType;
  }

  private fnPropsHead(): number {
    if (this.fnPropsHeadGlobal !== null) return this.fnPropsHeadGlobal;
    const t = this.fnPropsT();
    this.fnPropsHeadGlobal = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: t }, true, (w) => {
      w.u8(0xd0); // ref.null $fnProps
      w.sleb(t);
    });
    return this.fnPropsHeadGlobal;
  }

  /** Does Object.prototype answer a call by this name (invoke's
   * objProtoCall)? */
  inheritsFromObjectProto(name: string): boolean {
    return DynBuilder.OBJPROTO_METHODS.has(name);
  }

  /** `%w.dyn.fnOwnGet(fn, name)` → a FUNC dyn's own property (enumerable
   * table first, then the hidden one — keyGet's order), or null when it
   * has none: unlike keyGet, an own property holding undefined answers
   * that undefined, not null (OrdinaryToPrimitive's "present but not
   * callable", board #251). */
  fnOwnGet(): number {
    return this.cached("fnOwnGet", [this.dynRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const c = new Code();
      const FP = 2;
      const R = 3;
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.call(this.fnPropsFind());
      c.localTee(FP);
      c.refIsNull();
      c.ifVoid();
      c.refNull(this.dynT());
      c.return_();
      c.end();
      for (const field of [1, 2]) {
        this.objPayload(c, (x) => {
          x.localGet(FP);
          x.structGet(this.fnPropsT(), field);
        });
        c.localGet(1);
        c.call(this.objGet());
        c.localTee(R);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(R);
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }, this.dynRef()], c.bytes());
    });
  }

  /** %w.dyn.fnPropsFind(clos) -> $fnProps? — the scan alone, no build:
   * `fnPropsEnsure` is the ONLY writer, so every ordinary READ site
   * (keyGet/hasOwn/objWalk) calls THIS, never `fnPropsEnsure`, and pays
   * nothing beyond the scan on the fast (no-defineProps-ever-called)
   * path. */
  fnPropsFind(): number {
    return this.cached(
      "fnPropsFind",
      [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }],
      [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }],
      (idx) => {
        const entryT = this.fnPropsT();
        const head = this.fnPropsHead();
        const c = new Code();
        const N = 1;
        c.globalGet(head);
        c.localSet(N);
        c.block();
        c.loop();
        c.localGet(N);
        c.refIsNull();
        c.brIf(1);
        c.localGet(N);
        c.structGet(entryT, 0); // clos
        c.localGet(0);
        c.refEq();
        c.ifVoid();
        c.localGet(N);
        c.return_();
        c.end();
        c.localGet(N);
        c.structGet(entryT, 3); // next
        c.localSet(N);
        c.br(0);
        c.end();
        c.end();
        c.refNull(entryT);
        this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: entryT }], c.bytes());
      },
    );
  }

  /** %w.dyn.fnPropsEnsure(clos) -> $fnProps — find, else cons a fresh
   * entry with two EMPTY OBJ tables and publish it as the new head
   * before returning (the SAME "publish before answering, so the next
   * crossing finds it" discipline `fromError` uses). The only call
   * site is `defineProps` itself. */
  fnPropsEnsure(): number {
    return this.cached(
      "fnPropsEnsure",
      [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }],
      [{ kind: "ref", nullable: true, typeIndex: this.fnPropsT() }],
      (idx) => {
        const entryT = this.fnPropsT();
        const head = this.fnPropsHead();
        const c = new Code();
        const HIT = 1;
        const ENUM_T = 2;
        const HID_T = 3;
        c.localGet(0);
        c.call(this.fnPropsFind());
        c.localTee(HIT);
        c.refIsNull();
        c.i32Eqz();
        c.ifResult({ kind: "ref", nullable: true, typeIndex: entryT });
        c.localGet(HIT);
        c.else_();
        this.pushNewObj(c, false);
        c.localSet(ENUM_T);
        this.pushNewObj(c, false);
        c.localSet(HID_T);
        c.localGet(0);
        this.boxObj(c, (x) => x.localGet(ENUM_T));
        this.boxObj(c, (x) => x.localGet(HID_T));
        c.globalGet(head);
        c.structNew(entryT);
        c.globalSet(head);
        c.globalGet(head);
        c.end();
        this.mb.setBody(
          idx,
          [
            { kind: "ref", nullable: true, typeIndex: entryT },
            this.objRef(),
            this.objRef(),
          ],
          c.bytes(),
        );
      },
    );
  }

  /** %w.dyn.defineProps(target, descs) -> target — `Object.
   * defineProperties(target, descs)`, `scr_dyn_define_props` ported —
   * WHAT C GETS RIGHT kept verbatim (the target-check text, the
   * ToString-not-inspect descriptor message, a missing `value` ->
   * undefined, the return-target identity, the loud non-Type accessor
   * Error's exact wording); FOUR places this rewrites C's OWN shape to
   * match NODE instead (measured, not ported):
   *   - C-3: C throws on a non-OBJECT `descs`; Node no-ops (ToObject on
   *     a primitive has no own keys to iterate). A NULLISH descs is
   *     DIFFERENT again — Node's own ToObject(null/undefined) throws
   *     BEFORE defineProperties' own body ever runs, own measurement —
   *     so nullish still throws (ToObject's own text), non-nullish
   *     non-object no-ops.
   *   - C-4: C requires `kind == OBJ` for EVERY descriptor value; Node's
   *     own ToPropertyDescriptor just does ordinary property GETS on
   *     it, which works on anything Type()===Object — `isObject()`
   *     (P2's own predicate) OR'd with FUNC, exactly the design's own
   *     phrasing. The four field reads (value/get/set/enumerable) go
   *     through the GENERIC `keyGet` dispatch, not `objGet` directly, so
   *     an ARR or FUNC descriptor value reads its fields the same way
   *     Node's own property gets would (answering undefined for all
   *     four on an ordinary array/function, which is what makes C-4's
   *     "defines undefined" observable behavior fall out for free
   *     rather than needing its own special case).
   *   - H-1: an OBJ target's NON-enumerable case REFUSES BY NAME (a
   *     new, loud, REGISTERED divergence where Node succeeds — S-entry
   *     cites this exact reach) rather than silently storing it
   *     visibly, C's own behavior.
   *   - H-4: `enumerable` IS HONOURED for a FUNC target (C-2's own gap)
   *     — the SITE A table split, not a single visible-only table.
   * NOT PORTED: the two `scr_dyn_isl_fence` calls C opens with, and any
   * pending-check between them — DK.JSVAL is permanently unreachable on
   * this tier (dyn.ts:93-108's own deletion), so an island fence here
   * would be dead code, the same omission P2 already made elsewhere. */
  private definePropsRaw(): number {
    return this.cached("defineProps", [this.dynRef(), this.dynRef()], [this.dynRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const TK = 2;
      const DSK = 3;
      const DENTS = 4;
      const DVEC = 5;
      const N = 6;
      const I = 7;
      const PAIR = 8;
      const PP = 9;
      const KEY = 10;
      const DV = 11;
      const DVK = 12;
      const GETV = 13;
      const SETV = 14;
      const VALUE = 15;
      const ENUMD = 16;
      const ENUMB = 17;
      const FP = 18;

      // Target: OBJ or FUNC, else Node's own TypeError (verbatim from C).
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(TK);
      this.regexWriteFence(c, 0, TK, (x) => x.refNull(dynT)); // Unit F1
      c.localGet(TK);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.localGet(TK);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Object.defineProperties called on non-object"));
      c.refNull(dynT);
      c.return_();
      c.end();

      // Descs: nullish throws ToObject's own text (measured — this is a
      // DIFFERENT throw than the non-object one above, reached before
      // defineProperties' own body ever inspects descs). EVERY OTHER
      // shape is handed to objWalk's own per-kind dispatch (mode 2,
      // entries) — Node's own defineProperties does ToObject(descs)
      // then walks ITS OWN ENUMERABLE KEYS, and objWalk already answers
      // exactly that for every kind on this tier, so there is no
      // separate OBJ-only gate to write:
      //   - OBJ/ARR/BYTES walk their real own-enumerable entries — an
      //     ARR entry `[{value:1,enumerable:true}]` defines key "0"
      //     (MEASURED); a BYTES entry's own elements are raw numbers,
      //     so C-4's own object-like check below throws on the FIRST
      //     one for any non-empty typed array (MEASURED: `new
      //     Uint8Array([9,8])` throws "...: 9").
      //   - FUNC walks its OWN `$fnProps` enumT (P4's own table) — a
      //     bare function has none and no-ops (objWalk's own empty
      //     fallback); a function WITH an enumerable own property
      //     process it as a real descriptor (MEASURED).
      //   - STRING walks its OWN characters, each one immediately
      //     failing the object-like check below — reproducing Node's
      //     real "Property description must be an object: <char>"
      //     BYTE-FOR-BYTE, including WHICH character: the loop below
      //     processes entries IN ORDER and throws on the first bad
      //     one, so `"ab"` names `"a"` (MEASURED) and `""` walks zero
      //     entries, i.e. no-ops (MEASURED — the length-0 boundary a
      //     naive `typeof` check cannot see).
      //   - NUM/BOOL/PROMISE/HANDLE (no own enumerable keys, no
      //     producer, or both) answer objWalk's own EMPTY-array
      //     fallback, so the loop below does nothing — Node's own
      //     no-op for exactly these kinds (MEASURED: 5, true, 0, -0,
      //     Symbol(), a boxed Number all no-op).
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.localSet(DSK);
      c.localGet(DSK);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(DSK);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Cannot convert undefined or null to object"));
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(1);
      c.i32Const(2); // Object.entries mode
      c.call(this.objWalk());
      c.localSet(DENTS);
      this.arrPayload(c, (x) => x.localGet(DENTS));
      c.localSet(DVEC);
      this.arrLen(c, (x) => x.localGet(DVEC));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(DVEC), (x) => x.localGet(I));
      c.localSet(PAIR);
      this.arrPayload(c, (x) => x.localGet(PAIR));
      c.localSet(PP);
      this.arrAt(c, (x) => x.localGet(PP), (x) => x.i32Const(0));
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.deps.strType());
      c.localSet(KEY);
      this.arrAt(c, (x) => x.localGet(PP), (x) => x.i32Const(1));
      c.localTee(DV);
      c.structGet(dynT, DYN_KIND);
      c.localSet(DVK);
      // C-4: object-LIKE, not kind==OBJ — isObject() (ARR/OBJ/BYTES/
      // PROMISE/HANDLE) OR FUNC (isObject() excludes FUNC by design,
      // typeof "function" not "object" — the SAME reason keyGet's own
      // FUNC arm is separate from its OBJ arm).
      c.localGet(DV);
      c.call(this.isObject());
      c.localGet(DVK);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwTypeError(c, (x) => {
        this.deps.lit(x, "Property description must be an object: ");
        x.localGet(DV);
        x.call(this.toStr());
        x.call(this.deps.concat());
      });
      c.refNull(dynT);
      c.return_();
      c.end();
      // A FUNCTION as the descriptor: legal in Node (its own get/set/
      // value members are read), but on this tier it is also how the
      // front end's deferred fence arrives for a descriptor it could not
      // hold as a dyn value (an accessor `{ get() {...} }`, a record with
      // function fields) — read as a descriptor that would define
      // `undefined` silently, so it refuses by name (unit A1 review).
      c.localGet(DVK);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      this.deps.fence(c, (x) =>
        this.deps.lit(x, "a function as a property descriptor on a dynamic value is not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      // Accessors: the loud, non-Type Error, C's own wording verbatim
      // (H-3 — Node accepts get/set, this tier does not model them).
      // "Present" is a KIND check against DK.UNDEF, not identity against
      // the canonical undefined global — keyGet's missing-key answer is
      // not guaranteed to be that exact singleton on every path, but
      // every undefined value carries DK.UNDEF (truthy()'s own arm, and
      // every DSK/TK gate above, all key off the tag the same way).
      c.localGet(DV);
      this.deps.lit(c, "get");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(GETV);
      c.localGet(DV);
      this.deps.lit(c, "set");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(SETV);
      c.localGet(GETV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.localGet(SETV);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Ne();
      c.i32Or();
      c.ifVoid();
      this.deps.fence(c, (x) => this.deps.lit(x, "accessor (get/set) property descriptors on a dynamic value are not supported yet"));
      c.refNull(dynT);
      c.return_();
      c.end();
      // value: a missing key already reads undefined through keyGet.
      c.localGet(DV);
      this.deps.lit(c, "value");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(VALUE);
      // enumerable: H-4 — which table this entry lands in (FUNC target
      // only; the OBJ target's own H-1 gate runs below). `truthy()`
      // already answers a plain i32 0/1 — no ladder needed.
      c.localGet(DV);
      this.deps.lit(c, "enumerable");
      c.i32Const(1);
      c.call(this.keyGet());
      c.localSet(ENUMD);
      c.localGet(ENUMD);
      c.call(this.truthy());
      c.localSet(ENUMB);
      // Target dispatch.
      c.localGet(TK);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      // H-1: a non-enumerable OBJ-target property REFUSES BY NAME — a
      // new, loud, REGISTERED divergence (Node succeeds silently; the
      // S-entry names this exact reach). enumerable:true works normally
      // through the ordinary OBJ path (measured: OBJ has no hidden
      // plane, and unlike FUNC there is no closure to hang one off).
      c.localGet(ENUMB);
      c.i32Eqz();
      c.ifVoid();
      this.deps.fence(c, (x) =>
          this.deps.lit(
            x,
            "Object.defineProperties: a non-enumerable property descriptor on a plain-object dynamic value is not supported yet",
          ));
      c.refNull(dynT);
      c.return_();
      c.else_();
      this.objPayload(c, (x) => x.localGet(0));
      c.localGet(KEY);
      c.localGet(VALUE);
      c.call(this.objPut());
      c.end();
      c.else_();
      this.fnPayload(c, (x) => x.localGet(0));
      c.structGet(this.fnT(), FN_CLOS);
      c.call(this.fnPropsEnsure());
      c.localSet(FP);
      // H-4: enumerable selects which of fnProps' TWO tables (field 1 =
      // enumT, field 2 = hidT — fnPropsT's own layout) receives this
      // entry; both branches otherwise do the identical objPut.
      c.localGet(ENUMB);
      c.ifVoid();
      this.objPayload(c, (x) => {
        x.localGet(FP);
        x.structGet(this.fnPropsT(), 1);
      });
      c.localGet(KEY);
      c.localGet(VALUE);
      c.call(this.objPut());
      c.else_();
      this.objPayload(c, (x) => {
        x.localGet(FP);
        x.structGet(this.fnPropsT(), 2);
      });
      c.localGet(KEY);
      c.localGet(VALUE);
      c.call(this.objPut());
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(0);
      this.mb.setBody(
        idx,
        [
          I32 /* TK=2 */,
          I32 /* DSK=3 */,
          this.dynRef() /* DENTS=4 */,
          this.arrRef() /* DVEC=5 */,
          I32 /* N=6 */,
          I32 /* I=7 */,
          this.dynRef() /* PAIR=8 */,
          this.arrRef() /* PP=9 */,
          this.deps.strRef() /* KEY=10 */,
          this.dynRef() /* DV=11 */,
          I32 /* DVK=12 */,
          this.dynRef() /* GETV=13 */,
          this.dynRef() /* SETV=14 */,
          this.dynRef() /* VALUE=15 */,
          this.dynRef() /* ENUMD=16 */,
          I32 /* ENUMB=17 */,
          { kind: "ref", nullable: true, typeIndex: this.fnPropsT() } /* FP=18 */,
        ],
        c.bytes(),
      );
    });
  }

  /* ── prototype-method DISPATCH (scr_dyn_invoke) ───────────────────────
   *
   * `recv.m(args)` where `m` is a name more than one dyn-representable
   * prototype declares, so a stored-member read would silently mis-answer
   * real methods. C's honesty ladder, per (kind, name):
   *
   *   - implemented: JS-exact semantics;
   *   - the name IS on that kind's JS prototype but has no implementation
   *     here: a LOUD "not supported yet" Error, never a wrong answer
   *     (SEMANTICS.md S023 names every pair that takes this rung, and the
   *     non-number index argument that takes it from any receiver);
   *   - the name is not on that kind's prototype: Node's own
   *     "<spelling> is not a function", because that IS the JS answer;
   *   - OBJ: the own member calls (own properties shadow prototypes in JS
   *     too), otherwise the same is-not-a-function;
   *   - undefined/null: Node's "Cannot read properties of ...".
   *
   * ONE HELPER PER METHOD NAME, not one cascade. C compares `method`
   * against every name with `strcmp` because a shared runtime function
   * cannot know its caller; here the name is a COMPILE-TIME constant at
   * every dynInvoke site, so the cascade collapses into a per-name helper
   * that dispatches on the receiver's KIND alone — and the ladder's third
   * rung falls out statically, because a name no other prototype declares
   * simply has no arm but ARR's (or STR's, or OBJ's own-member one) and
   * lands on the shared is-not-a-function tail. That is also why the
   * HANDLE-only names (`on`, `write`, `end`, `listen`, ...) need no
   * refusal: their helpers are complete and JS-exact on every kind this
   * tier can build. The two texts the ladder needs per name — the nullish
   * read and the unsupported fence — become interned LITERALS rather than
   * runtime concatenations, for the same reason.
   *
   * `args` is the ordinary dyn vector `dynCall` builds; `what` is the
   * callee's compile-time source spelling (SEMANTICS.md S018's string).
   * A null answer means an exception is pending, exactly C's contract. */

  /** Array.prototype names with a real arm below. */
  private static readonly ARR_METHODS = new Set([
    "push", "pop", "shift", "unshift", "slice", "at", "indexOf", "lastIndexOf",
    "includes", "join", "concat", "reverse", "sort", "forEach", "map", "filter",
    "some", "every", "find", "findIndex", "flatMap", "flat",
    // Unit H (`any[]` is the island array): the rest of the methods a
    // static any[] answered through its own intrinsics.
    "reduce", "reduceRight", "findLast", "findLastIndex", "toReversed", "toSorted",
    "with", "splice", "fill", "toString",
  ]);

  /** Array.prototype names with NO arm here: an island array calling one
   * takes the loud named fence, never the is-not-a-function tail (a
   * TypeError Node would not throw). */
  private static readonly ARR_UNSUPPORTED = new Set([
    "copyWithin", "keys", "values", "entries", "toSpliced", "toLocaleString",
  ]);

  /** How deep `flat`'s FlattenIntoArray recursion goes before it throws
   * the RangeError V8's own stack overflow throws there (SEMANTICS.md
   * S043's unit-P amendment). Node v24.18.1 overflows between 8000 and
   * 9000 levels, depending on the stack already in use; this tier stops
   * at a fixed depth the wasm stack always has room for. */
  static readonly FLAT_MAX_NEST = 1000;

  /** %w.dyn.flatInto(out, src, depth, nest) — ECMA-262's
   * FlattenIntoArray over a dyn vector: every element of `src` in order
   * onto `out`, an element that is itself an ARR flattened one level
   * deeper while `depth` (already ToIntegerOrInfinity'd, >= 0, possibly
   * +Infinity) is above 0. A null slot is a hole (HasProperty false) and
   * is skipped; the source length is read once and an index the array
   * has since shrunk past is skipped (the live vector is re-read each
   * step, as JS reads the live array). Past FLAT_MAX_NEST nested levels —
   * a cyclic array under `flat(Infinity)` among them — it leaves V8's
   * own "Maximum call stack size exceeded" RangeError in the cell; the
   * caller checks. Only DK.ARR flattens (IsArray): typed arrays, strings,
   * objects with a length push whole, as in JS. */
  flatInto(): number {
    return this.cached("flatInto", [this.arrRef(), this.arrRef(), F64, I32], [], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const OUT = 0, SRC = 1, DEPTH = 2, NEST = 3;
      const N = 4, I = 5, E = 6;
      this.arrLen(c, (x) => x.localGet(SRC));
      c.localSet(N);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeU();
      c.brIf(1);
      // Shrunk past: HasProperty is false from here on.
      c.localGet(I);
      this.arrLen(c, (x) => x.localGet(SRC));
      c.i32GeU();
      c.brIf(1);
      this.arrAt(c, (x) => x.localGet(SRC), (x) => x.localGet(I));
      c.localTee(E);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(DEPTH);
      c.f64Const(0);
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(E);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      c.localGet(NEST);
      c.i32Const(DynBuilder.FLAT_MAX_NEST);
      c.i32GeU();
      c.ifVoid();
      this.deps.throwError(c, "%RangeError", "RangeError", (x) => this.deps.lit(x, "Maximum call stack size exceeded"));
      c.return_();
      c.end();
      c.localGet(OUT);
      this.arrPayload(c, (x) => x.localGet(E));
      c.localGet(DEPTH);
      c.f64Const(1);
      c.f64Sub();
      c.localGet(NEST);
      c.i32Const(1);
      c.i32Add();
      c.call(idx);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
      c.else_();
      c.localGet(OUT);
      c.localGet(E);
      c.call(this.arrPush());
      c.end();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      this.mb.setBody(idx, [I32, I32, this.dynRef()], c.bytes());
    });
  }

  /** String.prototype's legacy HTML methods (Annex B): a STR receiver
   * takes the loud named fence, never the is-not-a-function tail. Every
   * other kind (an OBJ owning the member — picocolors' `pc.bold`) takes
   * its ordinary rung. */
  static readonly STR_UNSUPPORTED = new Set([
    "anchor", "big", "blink", "bold", "fixed", "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup",
    // String.prototype's regex methods on a dynamic string: unmodelled
    // here (a RegExp argument would need Symbol.match/search dispatch), so
    // they stop by name rather than throwing a wrong "is not a function".
    "match", "matchAll", "search",
  ]);

  /** String.prototype names with an arm — implemented or fenced. */
  private static readonly STR_METHODS = new Set([
    "slice", "at", "concat", "indexOf", "lastIndexOf", "includes",
    "replace", "replaceAll", "charAt",
  ]);

  /** Function.prototype names with an arm. */
  private static readonly FN_METHODS = new Set(["apply", "call", "bind"]);

  /** Object.prototype names every non-nullish receiver inherits (board
   * #191) — a call, not a member read, so S015's own-only reads do not
   * apply. toLocaleString and toString (A3 review: `o.toString()` on an
   * island object threw "is not a function" while `String(o)` worked) are
   * answered only on OBJ receivers, as the ToString conversion: Array's,
   * Number's and Function's own versions differ, and those kinds keep
   * their own arms or the is-not-a-function tail below. */
  private static readonly OBJPROTO_METHODS = new Set(["hasOwnProperty", "propertyIsEnumerable", "isPrototypeOf", "valueOf", "toLocaleString", "toString"]);

  /** Number.prototype names with an arm (increment 21 stage B, gate 2;
   * INC-25 P4 gains "toPrecision" and toString's non-10 radix, D4 ii/iii
   * — the header comment below the OLD radix-fence framing is corrected
   * at its own site, not here). */
  private static readonly NUM_METHODS = new Set(["toFixed", "toString", "toPrecision"]);

  /** INC-29 U1: does this module box node:net handles? */
  handleLive(): boolean {
    return this.deps.handle !== undefined;
  }

  /** #227: the fences' name for a handle ("net handle", "fetch value"). */
  handleNoun(): string {
    return this.deps.handle?.noun ?? "net handle";
  }

  /** INC-29 U1: the loud fence for an operation the handle surface does
   * not model (a plain Error, the invoke ladder's own stance). */
  private handleFence(c: Code, what: string): void {
    this.deps.fence(c, (x) => this.deps.lit(x, `${what} on a ${this.handleNoun()} is not supported yet`));
  }

  /** INC-29 U1: push the handle's class name from its tag in DYN_NUM. */
  private handleClassName(c: Code, d: () => void, prefix: string): void {
    const more = this.deps.handle?.classNames;
    if (more !== undefined) {
      // INC-29 U2: http's handles (tags 3..6) name their classes too.
      for (const [tag, name] of more) {
        d();
        c.structGet(this.dynT(), DYN_NUM);
        c.f64Const(tag);
        c.f64Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, `${prefix}${name}`);
        c.else_();
      }
      d();
      c.structGet(this.dynT(), DYN_NUM);
      c.f64Const(1);
      c.f64Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, `${prefix}Socket`);
      c.else_();
      this.deps.lit(c, `${prefix}Server`);
      c.end();
      for (let i = 0; i < more.length; i++) c.end();
      return;
    }
    d();
    c.structGet(this.dynT(), DYN_NUM);
    c.f64Const(1);
    c.f64Eq();
    c.ifResult(this.deps.strRef());
    this.deps.lit(c, `${prefix}Socket`);
    c.else_();
    this.deps.lit(c, `${prefix}Server`);
    c.end();
  }

  /** %w.dyn.notFn(what) — Node's catchable "<what> is not a function",
   * `dyn_throw_not_fn`. The CALLER pushes the null result and returns. */
  notFn(): number {
    return this.cached("notFn", [this.deps.strRef()], [], (idx) => {
      const c = new Code();
      const MSG = 1;
      c.localGet(0);
      this.deps.lit(c, " is not a function");
      c.call(this.deps.concat());
      c.localSet(MSG);
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.cbGate(args) → i32 — the callable-callback test every
   * callback-taking array method opens with (`dyn_cb_check`): argument 0
   * must be a FUNC, and anything else throws JS's own
   * "<desc> is not a function" with V8's TYPED rendering of the operand
   * (see `v8Desc` — the C runtime renders its ToString image instead).
   * Answers 0 with the exception pending. */
  cbGate(): number {
    return this.cached("cbGate", [this.arrRef()], [I32], (idx) => {
      const c = new Code();
      const CB = 1;
      const MSG = 2;
      c.localGet(0);
      c.structGet(this.deps.arrVec().struct, VEC_LEN);
      c.i32Eqz();
      c.ifResult(this.dynRef());
      c.globalGet(this.undefinedGlobal());
      c.else_();
      this.arrAt(c, (x) => x.localGet(0), (x) => x.i32Const(0));
      c.end();
      c.localTee(CB);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(CB);
      c.call(this.v8Desc());
      this.deps.lit(c, " is not a function");
      c.call(this.deps.concat());
      c.localSet(MSG);
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      c.i32Const(0);
      this.mb.setBody(idx, [this.dynRef(), this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.callCb(cb, item, i, recv) — `dyn_call_cb`: the three
   * arguments JS hands an array callback, in a fresh vector. Null means
   * the callback threw. */
  callCb(): number {
    return this.cached(
      "callCb",
      [this.dynRef(), this.dynRef(), I32, this.dynRef()],
      [this.dynRef()],
      (idx) => {
        const c = new Code();
        const V = 4;
        this.pushNewArr(c);
        c.localSet(V);
        c.localGet(V);
        c.localGet(1);
        c.call(this.arrPush());
        c.localGet(V);
        this.boxNum(c, (x) => {
          x.localGet(2);
          x.f64ConvertI32U();
        });
        c.call(this.arrPush());
        c.localGet(V);
        c.localGet(3);
        c.call(this.arrPush());
        c.localGet(0);
        c.localGet(V);
        // C's `what` for a callback frame, verbatim: a throw from inside
        // the callback carries its own message, so this only surfaces
        // when the callback slot holds a non-function — which the gate
        // above already rejected.
        this.deps.lit(c, "callback");
        c.call(this.callFn());
        this.mb.setBody(idx, [this.arrRef()], c.bytes());
      },
    );
  }

  /** %w.dyn.idxArg(args, i, dflt, undefTo, nanTo, what) → f64 —
   * `dyn_index_arg`: ToIntegerOrInfinity over an OPTIONAL index
   * argument. A number truncates toward zero; ANY OTHER KIND throws the
   * loud fence rather than guessing, because Node would ToNumber-coerce
   * it and this tier has no coercion. The caller tests the pending flag.
   *
   * THE THREE f64s ARE THREE SPEC BRANCHES, and they are declared in the
   * order the tests below fire, so a call site reads top to bottom:
   * `dflt` for an ABSENT argument, `undefTo` for one PRESENT and
   * `undefined`, `nanTo` for a number that is NaN. Most methods answer
   * all three with the same value and pass it three times; the two that
   * do not are the reason this is not one parameter.
   *
   * `Array.prototype.lastIndexOf` separates dflt from undefTo. ECMA-262
   * branches on argument PRESENCE — "if fromIndex is present, let n be
   * ToIntegerOrInfinity(fromIndex), else let n be len - 1" — so an
   * explicit `undefined` is present and coerces to 0, searching index 0
   * alone: `[1,2,3,1,2,3].lastIndexOf(2, undefined)` is -1 where the
   * absent form answers 4. Every other index argument in this file
   * spells its default AS the undefined case ("if end is undefined, let
   * relativeEnd be len"), so the two coincide and cannot be told apart.
   *
   * `String.prototype.lastIndexOf` separates nanTo. It runs ToNumber
   * and then maps NaN to +∞ (`"abcabc".lastIndexOf("a", NaN)` is 3, the
   * whole string) where everything else takes ToIntegerOrInfinity's
   * NaN → 0. Both spellings are JS-exact for their own method; passing
   * the values in keeps each split visible at the call site instead of
   * hidden here. */
  idxArg(): number {
    return this.cached(
      "idxArg",
      [this.arrRef(), I32, F64, F64, F64, this.deps.strRef()],
      [F64],
      (idx) => {
        const c = new Code();
        const A = 6;
        const MSG = 7;
        const N = 8;
        c.localGet(1);
        c.localGet(0);
        c.structGet(this.deps.arrVec().struct, VEC_LEN);
        c.i32GeU();
        c.ifVoid();
        c.localGet(2);
        c.return_();
        c.end();
        this.arrAt(c, (x) => x.localGet(0), (x) => x.localGet(1));
        c.localSet(A);
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Eq();
        c.ifVoid();
        // PRESENT and undefined — not the same question as absent, for
        // the one method whose spec branches on presence.
        c.localGet(3);
        c.return_();
        c.end();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.ifVoid();
        // NaN is the only double that fails `n == n`.
        c.localGet(A);
        c.structGet(this.dynT(), DYN_NUM);
        c.localGet(A);
        c.structGet(this.dynT(), DYN_NUM);
        c.f64Ne();
        c.ifResult(F64);
        c.localGet(4);
        c.else_();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_NUM);
        c.f64Trunc();
        c.end();
        c.return_();
        c.end();
        // A string, boolean or null index: ToNumber as JS runs it (no user
        // code can run for a primitive), then the same NaN/truncate rule —
        // `xs.splice("2", "1")` is `xs.splice(2, 1)` in Node (unit H).
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.STR);
        c.i32Eq();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.BOOL);
        c.i32Eq();
        c.i32Or();
        c.localGet(A);
        c.structGet(this.dynT(), DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Eq();
        c.i32Or();
        c.ifVoid();
        c.localGet(A);
        c.call(this.deps.jsToNumber());
        c.localSet(N);
        c.localGet(N);
        c.localGet(N);
        c.f64Ne();
        c.ifResult(F64);
        c.localGet(4);
        c.else_();
        c.localGet(N);
        c.f64Trunc();
        c.end();
        c.return_();
        c.end();
        c.localGet(5);
        this.deps.lit(c, ": non-number index arguments on a dynamic receiver are not supported yet");
        c.call(this.deps.concat());
        c.localSet(MSG);
        this.deps.fence(c, (x) => x.localGet(MSG));
        c.f64Const(0);
        this.mb.setBody(idx, [this.dynRef(), this.deps.strRef(), F64], c.bytes());
      },
    );
  }

  /** %w.dyn.relIdx(rel, len) → i32 — JS's relative-index normalization,
   * `dyn_rel_index`: negatives count from the end and clamp at 0,
   * positives clamp at `len`. Both clamps happen BEFORE the truncation,
   * so the `i32.trunc_f64_s` below can never see an out-of-range double. */
  relIdx(): number {
    return this.cached("relIdx", [F64, I32], [I32], (idx) => {
      const c = new Code();
      const R = 2;
      c.localGet(0);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(1);
      c.f64ConvertI32U();
      c.localGet(0);
      c.f64Add();
      c.localTee(R);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(R);
      c.i32TruncF64S();
      c.end();
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.f64ConvertI32U();
      c.f64Gt();
      c.ifResult(I32);
      c.localGet(1);
      c.else_();
      c.localGet(0);
      c.i32TruncF64S();
      c.end();
      this.mb.setBody(idx, [F64], c.bytes());
    });
  }

  /** %w.dyn.strLastIdx(s, needle, from) → f64 —
   * String.prototype.lastIndexOf's backward scan. The tier's string
   * surface has no lastIndexOf of its own (strings.ts stops at
   * `indexOf`), so this is the one place it exists: `matchAt` from the
   * start position down, which answers that position for the empty
   * needle exactly as JS does.
   *
   * `from` takes the spec's clamp to [0, len] — NOT the relative-index
   * treatment `Array.prototype.lastIndexOf` gives its own argument. A
   * string position never counts from the end (`"abcabc"
   * .lastIndexOf("a", -1)` is 0, not 3), which is the whole reason the
   * clamp lives here rather than at the shared `relIdx`. It mirrors
   * `%w.str.indexOf`, which clamps its `from` the same way. */
  strLastIdx(): number {
    return this.cached(
      "strLastIdx",
      [this.deps.strRef(), this.deps.strRef(), F64],
      [F64],
      (idx) => {
        const c = new Code();
        const I = 3;
        const L = 4;
        c.localGet(0);
        c.arrayLen();
        c.localSet(L);
        c.localGet(2);
        c.f64Const(0);
        c.f64Le();
        c.ifResult(I32);
        c.i32Const(0);
        c.else_();
        c.localGet(2);
        c.localGet(L);
        c.f64ConvertI32U();
        c.f64Ge();
        c.ifResult(I32);
        c.localGet(L);
        c.else_();
        c.localGet(2);
        c.i32TruncF64S();
        c.end();
        c.end();
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(0);
        c.localGet(1);
        c.localGet(I);
        c.call(this.deps.strMatchAt());
        c.ifVoid();
        c.localGet(I);
        c.f64ConvertI32U();
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Eqz();
        c.brIf(1);
        c.localGet(I);
        c.i32Const(1);
        c.i32Sub();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.f64Const(-1);
        this.mb.setBody(idx, [I32, I32], c.bytes());
      },
    );
  }

  /** %w.dyn.sortCmp(cmp, x, y) → f64: one comparison of `Array.prototype.sort`
   * over elements the sort's pre-processing already rid of undefined. With a
   * comparator its answer is ToNumber's (NaN reads as 0 in the sort; a throw leaves
   * the exception pending, which the sort tests). A null `cmp` takes
   * SortCompareDefault: two numbers through their spellings, anything else as the
   * ToString images ordered by UTF-16 code unit. */
  sortCmp(): number {
    return this.cached("sortCmp", [this.dynRef(), this.dynRef(), this.dynRef()], [F64], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const V = 3;
      const R = 4;
      const FX = 5;
      const FY = 6;
      const XI = 7;
      const YI = 8;
      const SX = 9;
      const SY = 10;
      c.localGet(0);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      this.pushNewArr(c);
      c.localSet(V);
      c.localGet(V);
      c.localGet(1);
      c.call(this.arrPush());
      c.localGet(V);
      c.localGet(2);
      c.call(this.arrPush());
      c.localGet(0);
      c.localGet(V);
      this.deps.lit(c, "comparefn");
      c.call(this.callFn());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      c.localGet(R);
      c.call(this.deps.jsToNumber());
      c.return_();
      c.end();
      const isNum = (l: number): void => {
        c.localGet(l);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NUM);
        c.i32Eq();
      };
      isNum(1);
      isNum(2);
      c.i32And();
      c.ifVoid();
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.localSet(FX);
      c.localGet(2);
      c.structGet(dynT, DYN_NUM);
      c.localSet(FY);
      emitNumberCompareDefault(c, FX, FY, XI, YI, this.deps.arraySort().smiCompare(), () => this.deps.f64ToStr(), () => this.deps.strCmpU16());
      c.return_();
      c.end();
      // GH #134: each element's own conversion (x first, as V8's
      // SortCompareDefault); a member's throw answers 0 with the
      // exception pending, which the sort tests.
      c.localGet(1);
      c.call(this.toStrUser());
      c.localTee(SX);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      c.localGet(2);
      c.call(this.toStrUser());
      c.localTee(SY);
      c.refIsNull();
      c.ifVoid();
      c.f64Const(0);
      c.return_();
      c.end();
      c.localGet(SX);
      c.localGet(SY);
      c.call(this.deps.strCmpU16());
      c.f64ConvertI32S();
      this.mb.setBody(idx, [this.arrRef(), this.dynRef(), F64, F64, I32, I32, this.deps.strRef(), this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.sortClass(d) → 0 an element, 1 undefined, 2 a hole (a null slot). */
  private sortClass(): number {
    return this.cached("sortClass", [this.dynRef()], [I32], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(2);
      c.else_();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  private sortInstance(): SortInstance {
    const v = this.deps.arrVec();
    return {
      key: "dyn",
      elem: this.dynRef(),
      arrayType: v.bufType,
      packed: false,
      ctx: this.dynRef(),
      compare: this.sortCmp(),
      classify: this.sortClass(),
    };
  }

  /** %w.sort.dyn.vecSort(vec, cmp) → i32 ok: V8's TimSort over the dyn vector
   * (sort.ts). Answers 0 with the exception pending when a comparator threw. */
  sortArr(): number {
    return this.deps.arraySort().vecSort(
      this.sortInstance(),
      this.deps.arrVec(),
      (c) => c.globalGet(this.undefinedGlobal()),
      (c) => c.refNull(this.dynT()),
    );
  }

  /** %w.sort.dyn.vecToSorted(vec, cmp) → the sorted copy, null when a comparator
   * threw. */
  toSortedArr(): number {
    return this.deps.arraySort().vecToSorted(this.sortInstance(), this.deps.arrVec(), (c) => c.globalGet(this.undefinedGlobal()));
  }

  /** %w.dyn.nullishRecv:&lt;method&gt;(recv) — the TypeError a NULLISH
   * receiver earns, with the member name folded in at COMPILE time (the
   * helper is per-name, like `invoke` below). Throws and returns; the
   * caller tests the pending flag.
   *
   * It is a helper of its own because the throw has to happen at the
   * MEMBER GET, which in `u.m(f())` is before `f()` runs — so the emitter
   * calls this the moment the receiver is evaluated and `invoke`'s
   * arguments are never built. `invoke` opens with the same call, which
   * keeps one spelling of the message and leaves the ladder's first rung
   * real for any future caller that has its arguments already. */
  nullishRecv(method: string): number {
    return this.cached(`nullishRecv:${method}`, [this.dynRef()], [], (idx) => {
      const c = new Code();
      const K = 1;
      const MSG = 2;
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.localTee(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.localGet(K);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifResult(this.deps.strRef());
      this.deps.lit(c, `Cannot read properties of undefined (reading '${method}')`);
      c.else_();
      this.deps.lit(c, `Cannot read properties of null (reading '${method}')`);
      c.end();
      c.localSet(MSG);
      this.deps.throwTypeError(c, (x) => x.localGet(MSG));
      c.end();
      this.mb.setBody(idx, [I32, this.deps.strRef()], c.bytes());
    });
  }

  /** %w.dyn.invoke:&lt;method&gt;(recv, args, what) → the call's result, or
   * null with an exception pending. See the section header for the
   * ladder and for why there is one of these per method NAME. */
  private invokeRaw(method: string): number {
    return this.cached(
      `invoke:${method}`,
      [this.dynRef(), this.arrRef(), this.deps.strRef()],
      [this.dynRef()],
      (idx) => {
        const dynT = this.dynT();
        const vecT = this.deps.arrVec().struct;
        const concat = this.deps.concat();
        const c = new Code();
        // One local frame for every method, so the indices below read the
        // same whichever arms a given name grows. Unused slots cost a
        // zero in the locals declaration and nothing at runtime.
        const K = 3;
        const A = 4;
        const N = 5;
        const I = 6;
        const ARGC = 7;
        const OUT = 8;
        const E = 9;
        const R = 10;
        const CB = 11;
        const MSG = 12;
        const S = 13;
        const F0 = 14;
        const F1 = 15;
        const M = 16;
        const J = 17;
        const B = 18;
        const A2 = 19;
        const R2S = 20;

        /** Argument `i` as JS sees it: the value, or `undefined` past the
         * end — C's `argc > i ? args[i] : scr_dyn_undefined()`. */
        const argAt = (i: number): void => {
          c.i32Const(i);
          c.localGet(ARGC);
          c.i32LtU();
          c.ifResult(this.dynRef());
          this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(i));
          c.else_();
          c.globalGet(this.undefinedGlobal());
          c.end();
        };
        /** Bail out of a sub-helper that may have thrown. */
        const bailIfPending = (): void => {
          c.globalGet(this.deps.excKind());
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
        };
        /** Node's is-not-a-function, then the null result. */
        const throwNotFn = (): void => {
          c.localGet(2);
          c.call(this.notFn());
          c.refNull(dynT);
        };
        /** The LOUD fence for a name that IS on this prototype but has no
         * implementation here — `dyn_throw_unsupported`, a plain Error so
         * a `catch (e) { e instanceof TypeError }` handler does not
         * mistake a missing feature for a type error. */
        const throwUnsupported = (proto: string): void => {
          this.deps.fence(c, (x) =>
            this.deps.lit(x, `'${proto}.prototype.${method}' on a dynamic value is not supported yet`));
          c.refNull(dynT);
        };
        /** `local = payload vector`, then `N = its length`. */
        const loadArr = (): void => {
          this.arrPayload(c, (x) => x.localGet(0));
          c.localSet(A);
          this.arrLen(c, (x) => x.localGet(A));
          c.localSet(N);
        };
        /** A counted forward loop `for (I = from; I < limitPush(); I++)`. */
        const forLoop = (pushLimit: () => void, body: () => void): void => {
          c.block();
          c.loop();
          c.localGet(I);
          pushLimit();
          c.i32GeU();
          c.brIf(1);
          body();
          c.localGet(I);
          c.i32Const(1);
          c.i32Add();
          c.localSet(I);
          c.br(0);
          c.end();
          c.end();
        };

        c.localGet(0);
        c.structGet(dynT, DYN_KIND);
        c.localSet(K);
        if (this.deps.big !== undefined && method === "toString") {
          this.arrLen(c, (x) => x.localGet(1));
          c.localSet(ARGC);
        }
        if (method === "valueOf") {
          this.bigArm(c, K, () => c.localGet(0));
        } else if (method === "toString") {
          // toString(radix?): an absent/undefined radix is 10, a number
          // radix takes BigInt.prototype.toString's RangeError
          this.bigArm(c, K, () => {
            c.localGet(ARGC);
            c.i32Eqz();
            c.ifVoid();
            this.boxStr(c, (x) => {
              this.bigPayload(x, 0);
              x.call(this.deps.big!.toStr10());
            });
            c.return_();
            c.end();
            this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
            c.localSet(E);
            c.localGet(E);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.UNDEF);
            c.i32Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              this.bigPayload(x, 0);
              x.call(this.deps.big!.toStr10());
            });
            c.return_();
            c.end();
            c.localGet(E);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.NUM);
            c.i32Ne();
            c.ifVoid();
            this.deps.fence(c, (x) => this.deps.lit(x, "BigInt.prototype.toString with a non-number radix on a BigInt held in a dynamic value is not supported yet"));
            c.unreachable();
            c.end();
            this.bigPayload(c, 0);
            c.localGet(E);
            c.structGet(dynT, DYN_NUM);
            c.call(this.deps.big!.toStrRadix());
            c.localSet(S);
            c.globalGet(this.deps.excKind());
            c.ifVoid();
            c.refNull(dynT);
            c.return_();
            c.end();
            this.boxStr(c, (x) => x.localGet(S));
          });
        } else {
          this.bigFence(c, K, `calling '${method}' on`);
        }
        if (method === "toString") {
          // Symbol.prototype.toString: `Symbol(desc)`
          this.symArm(c, K, () => {
            this.boxStr(c, (x) => {
              this.symPayload(x, 0);
              x.call(this.deps.sym!.toStr());
            });
          });
        } else {
          this.symFence(c, K, `calling '${method}' on`);
        }
        this.typedArm(c, 0, K, () => this.typedFence(c, `calling '${method}' on`, (x) => x.refNull(dynT))); // Unit I
        this.arrLen(c, (x) => x.localGet(1));
        c.localSet(ARGC);
        if (this.tplLive && DynBuilder.VIEW_MUTATORS.has(method)) {
          // S080: a mutating Array method on a tag call's FROZEN strings
          // array (or its frozen raw): push and pop throw Node's TypeError,
          // the others stop by name.
          c.localGet(0);
          c.refTest(this.tplT());
          c.ifVoid();
          const lenStr = (x: Code, delta: number): void => {
            this.boxNum(x, (y) => {
              this.arrLen(y, (z) => this.arrPayload(z, (w) => w.localGet(0)));
              y.f64ConvertI32S();
              if (delta !== 0) {
                y.f64Const(delta);
                y.f64Add();
              }
            });
            x.call(this.toStr());
          };
          if (method === "push") {
            this.deps.throwTypeError(c, (x) => {
              x.localGet(ARGC);
              x.i32Eqz();
              x.ifResult(this.deps.strRef());
              this.deps.lit(x, "Cannot assign to read only property 'length' of object '[object Array]'");
              x.else_();
              this.deps.lit(x, "Cannot add property ");
              lenStr(x, 0);
              x.call(concat);
              this.deps.lit(x, ", object is not extensible");
              x.call(concat);
              x.end();
            });
          } else if (method === "pop") {
            this.deps.throwTypeError(c, (x) => {
              this.deps.lit(x, "Cannot delete property '");
              lenStr(x, -1);
              x.call(concat);
              this.deps.lit(x, "' of [object Array]");
              x.call(concat);
            });
          } else {
            this.deps.fence(c, (x) => this.deps.lit(x, `'Array.prototype.${method}' on a tagged template's frozen strings array is not supported yet`));
          }
          c.refNull(dynT);
          c.return_();
          c.end();
        }

        // Nullish receivers: Node's property-read message. The emitter
        // has already run this test at the member get, before it built a
        // single argument (JS's order — `nullishRecv`'s doc); this is the
        // rung kept whole so the ladder still reads top to bottom and so
        // the helper answers correctly however it is called.
        c.localGet(0);
        c.call(this.nullishRecv(method));
        bailIfPending();

        // GH #133: an INDEX name (`handlers[0](4)` reaching a method-call
        // form) names an element, never a prototype method: the keyed read
        // (view-aware, every kind), then a function member called with
        // `this` bound to the receiver, else "<what> is not a function".
        if (DynBuilder.isIndexName(method)) {
          c.localGet(0);
          this.deps.lit(c, method);
          c.i32Const(0);
          c.call(this.keyGet());
          c.localSet(M);
          bailIfPending();
          c.localGet(M);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.FUNC);
          c.i32Eq();
          c.ifVoid();
          c.localGet(0);
          c.call(this.thisPush());
          c.localGet(M);
          c.localGet(1);
          c.localGet(2);
          c.call(this.callFn());
          c.localSet(R);
          c.call(this.thisPop());
          c.localGet(R);
          c.return_();
          c.end();
          throwNotFn();
          c.return_();
        }

        // GH #135: `x.constructor(...)` where the receiver owns no
        // `constructor` member calls the INHERITED constructor in Node
        // (`e.constructor("m")` builds another TypeError, `(5).constructor`
        // is Number) — not modeled, so a named fence rather than the own
        // member arms' "is not a function". An own member (and a typed
        // array, whose arm below fences already) is called as before.
        if (method === "constructor") {
          c.localGet(K);
          c.i32Const(DK.BYTES);
          c.i32Ne();
          c.ifVoid();
          c.localGet(0);
          this.deps.lit(c, "constructor");
          c.i32Const(0);
          c.call(this.keyGet());
          c.localTee(M);
          c.refIsNull();
          c.ifVoid();
          c.refNull(dynT);
          c.return_();
          c.end();
          c.localGet(M);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.UNDEF);
          c.i32Eq();
          c.ifVoid();
          this.deps.fence(c, (x) =>
            this.deps.lit(x, "calling a constructor read from a dynamic value (`x.constructor(...)`) is not supported yet on the wasm lane"));
          c.refNull(dynT);
          c.return_();
          c.end();
          c.end();
        }

        // OBJ: the OWN member calls — own properties shadow prototypes in
        // JS too, so this arm exists for every name. C binds the
        // receiver through the ambient-`this` window for the call
        // (scr_dyn_invoke.c:358-363 — `scr_dyn_this_push_dyn(recv)`
        // around `scr_dyn_call`, unconditionally popped after); ported
        // below via thisPush/thisPop, R staging callFn()'s result across
        // the pop the way C's local `r` does.
        /** Board #191: Object.prototype's `method` over receiver 0,
         * leaving the dyn result. Every own member is enumerable on the
         * tree except an array's or a string's `length` and a function's
         * `name` / `length` (hasOwn's arms), so propertyIsEnumerable is
         * hasOwn minus those; the tree has no prototype objects, so
         * isPrototypeOf is always false; valueOf is ToObject(this), the
         * receiver itself. */
        const objProtoCall = (): void => {
          // GH #238 (review): an error prototype's Object.prototype methods
          // (toString, toLocaleString, isPrototypeOf, ...) are its own
          // chain's in Node — Error.prototype.toString among them.
          this.errProtoGuard(c, (x) => x.localGet(0), "calling an Object.prototype method on");
          if (method === "valueOf") {
            c.localGet(0);
            return;
          }
          if (method === "isPrototypeOf") {
            this.boxBool(c, (x) => x.i32Const(0));
            return;
          }
          if (method === "toLocaleString") {
            // GH #134: Object.prototype.toLocaleString is
            // `this.toString()`, the member's own answer (any value) when
            // there is a toString member to find.
            this.primMemberInto(c, 0, M, "toString", (x) => x.refNull(dynT));
            c.localGet(M);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            c.localGet(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.FUNC);
            c.i32Eq();
            c.i32Eqz();
            c.ifVoid();
            // V8's typed "<rendering> is not a function" is not built here.
            this.deps.fence(c, (x) => this.deps.lit(x, "toLocaleString over an object whose toString member is not a function is not supported yet"));
            c.refNull(dynT);
            c.return_();
            c.end();
            c.localGet(0);
            c.call(this.thisPush());
            c.localGet(M);
            c.i32Const(0);
            c.i32Const(0);
            c.arrayNewDefault(this.deps.arrVec().bufType);
            c.structNew(this.deps.arrVec().struct);
            this.deps.lit(c, "toString");
            c.call(this.callFn());
            c.localSet(R);
            c.call(this.thisPop());
            c.localGet(R);
            c.return_();
            c.end();
          }
          if (method === "toLocaleString" || method === "toString") {
            // OBJ only (OBJPROTO_METHODS' doc): this.toString(), which on
            // the tree is the ToString conversion (no toString member to
            // find here — invoke's own-member rung and the block above
            // answer that).
            c.localGet(0);
            c.call(this.toStr());
            c.localSet(S);
            bailIfPending();
            this.boxStr(c, (x) => x.localGet(S));
            return;
          }
          // hasOwnProperty / propertyIsEnumerable: ToPropertyKey(key).
          argAt(0);
          c.call(this.toStr());
          c.localSet(S);
          bailIfPending();
          if (method === "propertyIsEnumerable" && this.objModelLive) {
            // Units U3 + U4: a plain object's own property answers its
            // own enumerable attribute (a defineProperty'd key may be
            // hidden).
            c.localGet(K);
            c.i32Const(DK.OBJ);
            c.i32Eq();
            c.ifVoid();
            c.localGet(0);
            c.localGet(S);
            c.call(this.om.ownDesc());
            c.localTee(M);
            c.refIsNull();
            c.ifVoid();
            c.refNull(dynT);
            c.return_();
            c.end();
            this.boxBool(c, (x) => {
              x.localGet(M);
              x.structGet(dynT, DYN_KIND);
              x.i32Const(DK.UNDEF);
              x.i32Eq();
              x.ifResult(I32);
              x.i32Const(0);
              x.else_();
              x.localGet(M);
              this.deps.lit(x, "enumerable");
              x.i32Const(0);
              x.call(this.keyGet());
              x.call(this.truthy());
              x.end();
            });
            c.return_();
            c.end();
          }
          this.boxBool(c, (x) => {
            x.localGet(0);
            x.localGet(S);
            x.call(this.hasOwn());
            if (method === "propertyIsEnumerable") {
              // hasOwn AND NOT (an array's or string's `length`, or a
              // function's `name` / `length`).
              this.pushIsLength(x, (y) => y.localGet(S));
              x.localGet(K);
              x.i32Const(DK.ARR);
              x.i32Eq();
              x.localGet(K);
              x.i32Const(DK.STR);
              x.i32Eq();
              x.i32Or();
              x.i32And();
              x.localGet(K);
              x.i32Const(DK.FUNC);
              x.i32Eq();
              this.pushIsLength(x, (y) => y.localGet(S));
              x.localGet(S);
              this.deps.lit(x, "name");
              x.call(this.deps.strEq());
              x.i32Or();
              x.i32And();
              x.i32Or();
              if (this.tplLive) {
                // S080 / unit A2: a tag call's strings array owns `raw`,
                // non-enumerable.
                x.localGet(0);
                x.refTest(this.tplT());
                x.localGet(S);
                this.deps.lit(x, "raw");
                x.call(this.deps.strEq());
                x.i32And();
                x.i32Or();
              }
              x.i32Eqz();
              x.i32And();
            }
          });
        };
        const objProto = DynBuilder.OBJPROTO_METHODS.has(method);

        this.arm(c, K, [DK.OBJ], () => {
          if (this.urlLive && (method === "toString" || method === "toJSON")) {
            // Unit I: a URL's toString/toJSON (its only methods) answer its
            // href; any other name takes the ordinary object ladder below
            // (Object.prototype's, else "<x> is not a function").
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objUrlT());
            c.ifVoid();
            this.boxStr(c, (x) => {
              this.objPayload(x, (y) => y.localGet(0));
              x.call(this.urlHref());
            });
            c.return_();
            c.end();
          }
          if (this.regexLive && ["test", "exec", "toString", "compile"].includes(method)) {
            // Unit F1: an island RegExp's own methods. test is the typed
            // RegExp.prototype.test (RegExpBuiltinExec: a global or sticky
            // regex reads and moves the value's own lastIndex); exec (its
            // result array carries index/input/groups, which a dyn array
            // cannot hold) and compile fence by name.
            const reT = this.deps.regex!.reType();
            const pushRe = (x: Code): void => {
              this.objPayload(x, (y) => y.localGet(0));
              x.refCast(this.objRegexT());
              x.structGet(this.objRegexT(), this.objPayloadSlot());
              x.refCast(reT);
            };
            this.objPayload(c, (x) => x.localGet(0));
            c.refTest(this.objRegexT());
            c.ifVoid();
            if (method === "toString") {
              this.boxStr(c, (x) => {
                this.objPayload(x, (y) => y.localGet(0));
                x.call(this.regexStr());
              });
              c.return_();
            } else if (method === "test") {
              argAt(0);
              c.call(this.toStr());
              c.localSet(S);
              this.boxBool(c, (x) => {
                pushRe(x);
                x.localGet(S);
                x.call(this.deps.regex!.test());
              });
              c.return_();
            } else {
              this.deps.fence(c, (x) =>
                this.deps.lit(x, `'RegExp.prototype.${method}' on an island value is not supported yet`));
              c.refNull(dynT);
              c.return_();
            }
            c.end();
          }
          this.objPayload(c, (x) => x.localGet(0));
          this.deps.lit(c, method);
          if (this.accessorsLive || this.protoLinkLive) {
            // Unit A2: the method member is looked up along the prototype
            // chain, and an accessor member is read through its getter
            // first (`o.m()` with `get m()` calls what the getter answers).
            c.call(this.memberLookup());
            c.localTee(M);
            c.refIsNull();
            c.i32Eqz();
            c.ifVoid();
            this.resolveCellInto(c, 0, M, (x) => x.refNull(dynT));
            c.end();
            c.localGet(M);
          } else {
            c.call(this.objGet());
          }
          c.localSet(M);
          // GH #191: a mirrored error's own method (or member) of that name.
          if (this.deps.errView !== undefined) {
            c.localGet(M);
            c.refIsNull();
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            this.deps.lit(c, method);
            c.call(this.errLiveMemberCall());
            c.localSet(M);
            c.end();
          }
          c.localGet(M);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(M);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.FUNC);
          c.i32Eq();
          c.ifVoid();
          c.localGet(0);
          c.call(this.thisPush());
          c.localGet(M);
          c.localGet(1);
          c.localGet(2);
          c.call(this.callFn());
          c.localSet(R);
          c.call(this.thisPop());
          c.localGet(R);
          c.return_();
          c.end();
          c.end();
          // S138: a method an Error subclass declares, which its encoding
          // lacks (any other name keeps the answers below).
          if (this.deps.errProtoDeclares !== undefined) {
            c.localGet(M);
            c.refIsNull();
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            this.deps.lit(c, method);
            c.call(this.errProtoFence());
            c.end();
          }
          if (objProto) {
            // No own member, and a prototype to inherit from: every proto
            // code but null-prototype's reaches Object.prototype (a Map
            // stand-in through Map.prototype, which declares none of
            // these names).
            c.localGet(M);
            c.refIsNull();
            c.ifVoid();
            this.objPayload(c, (x) => x.localGet(0));
            c.structGet(this.objT(), OBJ_PROTO);
            this.protoIsNull(c);
            c.i32Eqz();
            c.ifVoid();
            objProtoCall();
            c.return_();
            c.end();
            c.end();
          }
          throwNotFn();
        });

        // A function's OWN member called as a method (`Vue.use(plugin)`,
        // `Sub.extend(o)` -- statics a program assigned to a function):
        // the member, with `this` bound to the function; it shadows the
        // Function.prototype members below, as in Node.
        {
          c.localGet(K);
          c.i32Const(DK.FUNC);
          c.i32Eq();
          c.ifVoid();
          c.localGet(0);
          this.deps.lit(c, method);
          c.call(this.fnOwnGet());
          c.localTee(M);
          c.refIsNull();
          c.i32Eqz();
          c.ifVoid();
          c.localGet(M);
          c.structGet(dynT, DYN_KIND);
          c.i32Const(DK.FUNC);
          c.i32Eq();
          c.ifVoid();
          c.localGet(0);
          c.call(this.thisPush());
          c.localGet(M);
          c.localGet(1);
          c.localGet(2);
          c.call(this.callFn());
          c.localSet(R);
          c.call(this.thisPop());
          c.localGet(R);
          c.return_();
          c.end();
          throwNotFn();
          c.return_();
          c.end();
          c.end();
        }

        // `f.toString()` on a function: Function.prototype.toString, the
        // same answer as String(f) (the toStr FUNC arm: a JavaScript
        // definition's own source, else a stop by name; SEMANTICS.md S019).
        if (method === "toString") {
          this.arm(c, K, [DK.FUNC], () => {
            this.boxStr(c, (x) => {
              x.localGet(0);
              x.call(this.toStr());
            });
            c.return_();
          });
        }

        if (DynBuilder.FN_METHODS.has(method)) {
          this.arm(c, K, [DK.FUNC], () => {
            if (method === "apply") {
              // `f.apply(thisArg, argsArray)` — thisArg (`args[0]`, or
              // undefined absent) binds the ambient receiver for the
              // call window, C's scr_dyn_invoke.c:370-390 exactly: both
              // the nullish/absent-argsArray branch below and the real
              // array branch further down push it before their own
              // `callFn()` and pop after, R staging the result across
              // the pop the way C's local `r` does.
              argAt(1);
              c.localTee(M);
              c.structGet(dynT, DYN_KIND);
              c.localSet(B);
              c.localGet(B);
              c.i32Const(DK.UNDEF);
              c.i32Eq();
              c.localGet(B);
              c.i32Const(DK.NULL);
              c.i32Eq();
              c.i32Or();
              c.ifVoid();
              argAt(0);
              c.call(this.thisPush());
              c.localGet(0);
              this.pushNewArr(c);
              c.localGet(2);
              c.call(this.callFn());
              c.localSet(R);
              c.call(this.thisPop());
              c.localGet(R);
              c.return_();
              c.end();
              // A non-array argsArray splits the way Node splits it. An
              // OBJECT is array-LIKE: Node runs CreateListFromArrayLike
              // over its `length` and index members and SUCCEEDS. This
              // tier does not read them, so that side takes the ladder's
              // own loud fence — borrowing the message below would be a
              // lie about a case Node answers. A PRIMITIVE is the case
              // the message is actually FOR, and Node throws it there
              // too: `f.apply(null, "ab")`, verified against Node.
              // SEMANTICS.md S023.
              c.localGet(B);
              c.i32Const(DK.ARR);
              c.i32Ne();
              c.ifVoid();
              c.localGet(B);
              c.i32Const(DK.OBJ);
              c.i32Eq();
              c.localGet(B);
              c.i32Const(DK.FUNC);
              c.i32Eq();
              c.i32Or();
              c.localGet(B);
              c.i32Const(DK.PROMISE);
              c.i32Eq();
              c.i32Or();
              c.ifVoid();
              this.deps.fence(c, (x) =>
                this.deps.lit(
                  x,
                  "'Function.prototype.apply' with an array-like argsArray on a dynamic value is not supported yet",
                ));
              c.refNull(dynT);
              c.return_();
              c.end();
              this.deps.throwTypeError(c, (x) =>
                this.deps.lit(x, "CreateListFromArrayLike called on non-object"),
              );
              c.refNull(dynT);
              c.return_();
              c.end();
              // The array's own payload IS the argument vector — no copy,
              // exactly C's `list->v.arr.items, list->v.arr.len`.
              argAt(0);
              c.call(this.thisPush());
              c.localGet(0);
              this.arrPayload(c, (x) => x.localGet(M));
              c.localGet(2);
              c.call(this.callFn());
              c.localSet(R);
              c.call(this.thisPop());
              c.localGet(R);
              return;
            }
            // `f.call(thisArg, ...rest)` — the tail, repacked. thisArg
            // (`args[0]`, or undefined absent) binds the ambient
            // receiver exactly like apply's, C's scr_dyn_invoke.c:392-396.
            this.pushNewArr(c);
            c.localSet(OUT);
            c.i32Const(1);
            c.localSet(I);
            forLoop(
              () => c.localGet(ARGC),
              () => {
                c.localGet(OUT);
                this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
                c.call(this.arrPush());
              },
            );
            if (method === "bind") {
              // Unit U4: a bound function over the receiver.
              c.localGet(0);
              argAt(0);
              c.localGet(OUT);
              c.call(this.om.bindFn());
              return;
            }
            argAt(0);
            c.call(this.thisPush());
            c.localGet(0);
            c.localGet(OUT);
            c.localGet(2);
            c.call(this.callFn());
            c.localSet(R);
            c.call(this.thisPop());
            c.localGet(R);
          });
        }

        if (DynBuilder.ARR_METHODS.has(method)) {
          this.arm(c, K, [DK.ARR], () => {
            loadArr();
            /** `A[i]` for a loop cursor — the vector struct is re-read
             * every step, so a `push` from inside a callback that
             * REPLACED the buffer is picked up (JS iterates the live
             * array, and so does this). */
            const elemAt = (cursor: number): void => {
              this.arrAt(c, (x) => x.localGet(A), (x) => x.localGet(cursor));
            };
            /** The live length, C's `recv->v.arr.len` read fresh. */
            const liveLen = (): void => {
              this.arrLen(c, (x) => x.localGet(A));
            };
            switch (method) {
              case "push": {
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(ARGC),
                  () => {
                    c.localGet(A);
                    this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
                    c.call(this.arrPush());
                  },
                );
                this.boxNum(c, (x) => {
                  this.arrLen(x, (y) => y.localGet(A));
                  x.f64ConvertI32U();
                });
                return;
              }
              case "pop":
              case "shift": {
                c.localGet(N);
                c.i32Eqz();
                c.ifVoid();
                c.globalGet(this.undefinedGlobal());
                c.return_();
                c.end();
                if (method === "pop") {
                  c.localGet(N);
                  c.i32Const(1);
                  c.i32Sub();
                  c.localSet(I);
                  elemAt(I);
                  c.localSet(E);
                } else {
                  c.i32Const(0);
                  c.localSet(I);
                  elemAt(I);
                  c.localSet(E);
                  // The close-up. `array.copy` would say the same thing
                  // in one instruction, but only over the raw buffers,
                  // and the loop keeps every access going through the
                  // one accessor pair the rest of this file uses.
                  forLoop(
                    () => {
                      c.localGet(N);
                      c.i32Const(1);
                      c.i32Sub();
                    },
                    () => {
                      this.arrSet(
                        c,
                        (x) => x.localGet(A),
                        (x) => x.localGet(I),
                        (x) => {
                          x.localGet(I);
                          x.i32Const(1);
                          x.i32Add();
                          x.localSet(J);
                          this.arrAt(x, (y) => y.localGet(A), (y) => y.localGet(J));
                        },
                      );
                    },
                  );
                }
                c.localGet(A);
                c.localGet(N);
                c.i32Const(1);
                c.i32Sub();
                c.structSet(vecT, VEC_LEN);
                c.localGet(E);
                return;
              }
              case "unshift": {
                // Grow first (the push path reallocates and takes the
                // capacity question with it), then rotate the old block
                // up and drop the new arguments into the front. The
                // rotation runs BACKWARD so it never reads a slot it has
                // already overwritten.
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(ARGC),
                  () => {
                    c.localGet(A);
                    this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
                    c.call(this.arrPush());
                  },
                );
                c.localGet(N);
                c.localSet(I);
                c.block();
                c.loop();
                c.localGet(I);
                c.i32Eqz();
                c.brIf(1);
                c.localGet(I);
                c.i32Const(1);
                c.i32Sub();
                c.localSet(I);
                c.localGet(I);
                c.localGet(ARGC);
                c.i32Add();
                c.localSet(J);
                this.arrSet(
                  c,
                  (x) => x.localGet(A),
                  (x) => x.localGet(J),
                  (x) => this.arrAt(x, (y) => y.localGet(A), (y) => y.localGet(I)),
                );
                c.br(0);
                c.end();
                c.end();
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(ARGC),
                  () => {
                    this.arrSet(
                      c,
                      (x) => x.localGet(A),
                      (x) => x.localGet(I),
                      (x) => this.arrAt(x, (y) => y.localGet(1), (y) => y.localGet(I)),
                    );
                  },
                );
                this.boxNum(c, (x) => {
                  this.arrLen(x, (y) => y.localGet(A));
                  x.f64ConvertI32U();
                });
                return;
              }
              case "slice": {
                c.localGet(1);
                c.i32Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F0);
                bailIfPending();
                // The END defaults to `len` and spells its undefined
                // case AS that default ("if end is undefined, let
                // relativeEnd be len"), so absent and undefined answer
                // the same thing here.
                c.localGet(1);
                c.i32Const(1);
                c.localGet(N);
                c.f64ConvertI32U();
                c.localGet(N);
                c.f64ConvertI32U();
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F1);
                bailIfPending();
                c.localGet(F0);
                c.localGet(N);
                c.call(this.relIdx());
                c.localSet(I);
                c.localGet(F1);
                c.localGet(N);
                c.call(this.relIdx());
                c.localSet(J);
                this.pushNewArr(c);
                c.localSet(OUT);
                forLoop(
                  () => c.localGet(J),
                  () => {
                    c.localGet(OUT);
                    elemAt(I);
                    c.call(this.arrPush());
                  },
                );
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "flat": {
                // Array.prototype.flat(depth): depthNum is 1 when depth is
                // undefined (absent or passed), else ToIntegerOrInfinity
                // (ToNumber, NaN to 0, truncate; ±Infinity kept), and a
                // negative depth flattens nothing (FlattenIntoArray only
                // descends while depth > 0). A fresh array, always.
                // An object depth would need ToPrimitive (valueOf/toString),
                // which %w.jsToNumber does not run: a loud fence, idxArg's
                // own text shape, never a silent NaN-to-0.
                argAt(0);
                c.localTee(M);
                c.structGet(dynT, DYN_KIND);
                c.localSet(B);
                c.localGet(B);
                c.i32Const(DK.NUM);
                c.i32Ne();
                c.localGet(B);
                c.i32Const(DK.STR);
                c.i32Ne();
                c.i32And();
                c.localGet(B);
                c.i32Const(DK.BOOL);
                c.i32Ne();
                c.i32And();
                c.localGet(B);
                c.i32Const(DK.NULL);
                c.i32Ne();
                c.i32And();
                c.localGet(B);
                c.i32Const(DK.UNDEF);
                c.i32Ne();
                c.i32And();
                c.ifVoid();
                c.localGet(2);
                this.deps.lit(c, ": non-primitive depth arguments on a dynamic receiver are not supported yet");
                c.call(concat);
                c.localSet(MSG);
                this.deps.fence(c, (x) => x.localGet(MSG));
                c.refNull(dynT);
                c.return_();
                c.end();
                c.localGet(M);
                c.structGet(dynT, DYN_KIND);
                c.i32Const(DK.UNDEF);
                c.i32Eq();
                c.ifResult(F64);
                c.f64Const(1);
                c.else_();
                c.localGet(M);
                c.call(this.deps.jsToNumber());
                c.localSet(F0);
                c.localGet(F0);
                c.localGet(F0);
                c.f64Ne();
                c.ifResult(F64);
                c.f64Const(0);
                c.else_();
                c.localGet(F0);
                c.f64Trunc();
                c.end();
                c.end();
                c.localSet(F0);
                bailIfPending();
                this.pushNewArr(c);
                c.localSet(OUT);
                c.localGet(OUT);
                c.localGet(A);
                c.localGet(F0);
                c.i32Const(0);
                c.call(this.flatInto());
                bailIfPending();
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "at": {
                c.localGet(1);
                c.i32Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F0);
                bailIfPending();
                c.localGet(F0);
                c.f64Const(0);
                c.f64Lt();
                c.ifVoid();
                c.localGet(N);
                c.f64ConvertI32U();
                c.localGet(F0);
                c.f64Add();
                c.localSet(F0);
                c.end();
                c.localGet(F0);
                c.f64Const(0);
                c.f64Lt();
                c.localGet(F0);
                c.localGet(N);
                c.f64ConvertI32U();
                c.f64Ge();
                c.i32Or();
                c.ifVoid();
                c.globalGet(this.undefinedGlobal());
                c.return_();
                c.end();
                c.localGet(F0);
                c.i32TruncF64S();
                c.localSet(I);
                elemAt(I);
                return;
              }
              case "indexOf":
              case "lastIndexOf":
              case "includes": {
                argAt(0);
                c.localSet(CB);
                // Argument 1 is the fromIndex, and ARRAY's rule for it is
                // the RELATIVE one: a negative counts from the end,
                // ToIntegerOrInfinity sends NaN to 0. (The String arms
                // below clamp instead — see `strLastIdx`.) The C runtime
                // ignores this argument on both receivers, which is a
                // gap rather than a stance and is tracked as one — the
                // lanes therefore differ here, S023's closing note.
                // `indexOf` and
                // `includes` scan up from it, so `relIdx` says the whole
                // thing: its clamp at `len` leaves the loop with nothing
                // to do, which is the spec's `n >= len` answer.
                //
                // `lastIndexOf` needs its own normalization rather than
                // `relIdx`, because it defaults to the LAST index and its
                // negative does not clamp at zero: a start that lands
                // below zero scans nothing at all, where `relIdx` would
                // helpfully move it to 0 and find a match JS does not
                // ([1,2,3].lastIndexOf(1, -5) is -1, not 0).
                if (method === "lastIndexOf") {
                  // The ONE index argument whose spec branches on
                  // PRESENCE rather than on the value: absent takes
                  // len - 1, but an explicit `undefined` is present and
                  // ToIntegerOrInfinity's it to 0, which searches index
                  // 0 alone. Hence the two different defaults — see
                  // `idxArg`.
                  c.localGet(1);
                  c.i32Const(1);
                  c.localGet(N);
                  c.f64ConvertI32U();
                  c.f64Const(1);
                  c.f64Sub();
                  c.f64Const(0);
                  c.f64Const(0);
                  c.localGet(2);
                  c.call(this.idxArg());
                  c.localSet(F0);
                  bailIfPending();
                  c.localGet(F0);
                  c.f64Const(0);
                  c.f64Lt();
                  c.ifVoid();
                  c.localGet(N);
                  c.f64ConvertI32U();
                  c.localGet(F0);
                  c.f64Add();
                  c.localSet(F0);
                  c.end();
                  // I is the countdown's EXCLUSIVE top, so the scan runs
                  // over min(start, len - 1) down to 0 — or over nothing,
                  // for a start still negative after the shift.
                  c.localGet(F0);
                  c.f64Const(0);
                  c.f64Lt();
                  c.ifResult(I32);
                  c.i32Const(0);
                  c.else_();
                  c.localGet(F0);
                  c.localGet(N);
                  c.f64ConvertI32U();
                  c.f64Const(1);
                  c.f64Sub();
                  c.f64Gt();
                  c.ifResult(I32);
                  c.localGet(N);
                  c.else_();
                  c.localGet(F0);
                  c.i32TruncF64S();
                  c.i32Const(1);
                  c.i32Add();
                  c.end();
                  c.end();
                  c.localSet(I);
                  c.block();
                  c.loop();
                  c.localGet(I);
                  c.i32Eqz();
                  c.brIf(1);
                  c.localGet(I);
                  c.i32Const(1);
                  c.i32Sub();
                  c.localSet(I);
                  elemAt(I);
                  c.localGet(CB);
                  c.call(this.strictEq());
                  c.ifVoid();
                  this.boxNum(c, (x) => {
                    x.localGet(I);
                    x.f64ConvertI32U();
                  });
                  c.return_();
                  c.end();
                  c.br(0);
                  c.end();
                  c.end();
                  this.boxNum(c, (x) => x.f64Const(-1));
                  return;
                }
                c.localGet(1);
                c.i32Const(1);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F0);
                bailIfPending();
                c.localGet(F0);
                c.localGet(N);
                c.call(this.relIdx());
                c.localSet(I);
                forLoop(
                  () => c.localGet(N),
                  () => {
                    elemAt(I);
                    c.localGet(CB);
                    // `includes` matches NaN where the other two do not:
                    // SameValueZero against strict equality, JS's own
                    // split (`svZero`).
                    c.call(method === "includes" ? this.svZero() : this.strictEq());
                    c.ifVoid();
                    if (method === "includes") this.boxBool(c, (x) => x.i32Const(1));
                    else {
                      this.boxNum(c, (x) => {
                        x.localGet(I);
                        x.f64ConvertI32U();
                      });
                    }
                    c.return_();
                    c.end();
                  },
                );
                if (method === "includes") this.boxBool(c, (x) => x.i32Const(0));
                else this.boxNum(c, (x) => x.f64Const(-1));
                return;
              }
              case "toString":
              case "join": {
                // Array.prototype.toString is join() with no separator
                // argument (unit H — the island array's own toString).
                if (method === "toString") {
                  c.i32Const(0);
                  c.localSet(ARGC);
                }
                // The separator: an explicit non-undefined argument's
                // TEXT, "," otherwise. Nested rather than `i32.and` —
                // the kind read below indexes the vector.
                this.deps.lit(c, ",");
                c.localSet(S);
                c.localGet(ARGC);
                c.ifVoid();
                this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
                c.localTee(M);
                c.structGet(dynT, DYN_KIND);
                c.i32Const(DK.UNDEF);
                c.i32Ne();
                c.ifVoid();
                c.localGet(M);
                c.call(this.toStrUser());
                c.localSet(S);
                bailIfPending();
                c.end();
                c.end();
                this.deps.lit(c, "");
                c.localSet(MSG);
                // V8's join-stack cycle guard (GH #134 review): a join of
                // an array already being joined answers "".
                c.localGet(0);
                c.call(this.joinEnter());
                c.i32Eqz();
                c.ifVoid();
                this.boxStr(c, (x) => x.localGet(MSG));
                c.return_();
                c.end();
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(N),
                  () => {
                    c.localGet(I);
                    c.ifVoid();
                    c.localGet(MSG);
                    c.localGet(S);
                    c.call(concat);
                    c.localSet(MSG);
                    c.end();
                    // A null or undefined ELEMENT contributes nothing —
                    // Array.prototype.join's own rule, and toStr's array
                    // arm says the same thing one level down.
                    elemAt(I);
                    c.localTee(E);
                    c.structGet(dynT, DYN_KIND);
                    c.localSet(B);
                    c.localGet(B);
                    c.i32Const(DK.UNDEF);
                    c.i32Eq();
                    c.localGet(B);
                    c.i32Const(DK.NULL);
                    c.i32Eq();
                    c.i32Or();
                    c.i32Eqz();
                    c.ifVoid();
                    // GH #134: the element's own conversion (a toString /
                    // valueOf member is called; its throw propagates).
                    c.localGet(E);
                    c.call(this.toStrUser());
                    c.localSet(R2S);
                    c.globalGet(this.deps.excKind());
                    c.ifVoid();
                    c.call(this.joinLeave());
                    c.refNull(dynT);
                    c.return_();
                    c.end();
                    c.localGet(MSG);
                    c.localGet(R2S);
                    c.call(concat);
                    c.localSet(MSG);
                    c.end();
                  },
                );
                c.call(this.joinLeave());
                this.boxStr(c, (x) => x.localGet(MSG));
                return;
              }
              case "concat": {
                this.pushNewArr(c);
                c.localSet(OUT);
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(N),
                  () => {
                    c.localGet(OUT);
                    elemAt(I);
                    c.call(this.arrPush());
                  },
                );
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(ARGC),
                  () => {
                    this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
                    c.localTee(E);
                    c.structGet(dynT, DYN_KIND);
                    c.i32Const(DK.ARR);
                    c.i32Eq();
                    c.ifVoid();
                    // An ARRAY argument spills its elements — one level,
                    // JS's own concat depth.
                    this.arrPayload(c, (x) => x.localGet(E));
                    c.localSet(A2);
                    c.i32Const(0);
                    c.localSet(J);
                    c.block();
                    c.loop();
                    c.localGet(J);
                    this.arrLen(c, (x) => x.localGet(A2));
                    c.i32GeU();
                    c.brIf(1);
                    c.localGet(OUT);
                    this.arrAt(c, (x) => x.localGet(A2), (x) => x.localGet(J));
                    c.call(this.arrPush());
                    c.localGet(J);
                    c.i32Const(1);
                    c.i32Add();
                    c.localSet(J);
                    c.br(0);
                    c.end();
                    c.end();
                    c.else_();
                    c.localGet(OUT);
                    c.localGet(E);
                    c.call(this.arrPush());
                    c.end();
                  },
                );
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "reverse": {
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => {
                    c.localGet(N);
                    c.i32Const(1);
                    c.i32ShrU();
                  },
                  () => {
                    c.localGet(N);
                    c.i32Const(1);
                    c.i32Sub();
                    c.localGet(I);
                    c.i32Sub();
                    c.localSet(J);
                    elemAt(I);
                    c.localSet(E);
                    this.arrSet(
                      c,
                      (x) => x.localGet(A),
                      (x) => x.localGet(I),
                      (x) => this.arrAt(x, (y) => y.localGet(A), (y) => y.localGet(J)),
                    );
                    this.arrSet(
                      c,
                      (x) => x.localGet(A),
                      (x) => x.localGet(J),
                      (x) => x.localGet(E),
                    );
                  },
                );
                // Reverse answers the RECEIVER, by identity.
                c.localGet(0);
                return;
              }
              case "sort": {
                argAt(0);
                c.localTee(CB);
                c.structGet(dynT, DYN_KIND);
                c.localSet(B);
                c.localGet(B);
                c.i32Const(DK.UNDEF);
                c.i32Ne();
                c.localGet(B);
                c.i32Const(DK.FUNC);
                c.i32Ne();
                c.i32And();
                c.ifVoid();
                // V8 folds the whole received VALUE in here — unlike the
                // callback gate above, which names its type. The image is
                // NOT `String(v)`: building a message must not run user
                // code, so an object renders "#<Object>" and an array
                // "[object Array]" (`v8Str`, measured against Node).
                this.deps.lit(c, "The comparison function must be either a function or undefined: ");
                c.localGet(CB);
                c.call(this.v8Str());
                c.call(concat);
                c.localSet(MSG);
                this.deps.throwTypeError(c, (x) => x.localGet(MSG));
                c.refNull(dynT);
                c.return_();
                c.end();
                c.localGet(N);
                c.i32Const(1);
                c.i32GtU();
                c.ifVoid();
                c.localGet(A);
                c.localGet(B);
                c.i32Const(DK.FUNC);
                c.i32Eq();
                c.ifResult(this.dynRef());
                c.localGet(CB);
                c.else_();
                c.refNull(dynT);
                c.end();
                c.call(this.sortArr());
                c.i32Eqz();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                c.end();
                c.localGet(0);
                return;
              }
              case "forEach":
              case "map":
              case "filter":
              case "some":
              case "every":
              case "find":
              case "findIndex":
              // `flatMap` is UNREACHABLE today: the frontend's dispatch
              // allowlist does not carry the name, so no `dynInvoke` node
              // ever asks for this helper. The arm stays filled anyway,
              // on the S019 ERR_-arm precedent and the sequencing rule
              // this file runs on — an arm transcribed before its
              // producer exists is one that lands RIGHT when the producer
              // does. Adding the name to DYN_DISPATCH_METHODS is the
              // whole of its activation.
              case "flatMap": {
                c.localGet(1);
                c.call(this.cbGate());
                c.i32Eqz();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
                c.localSet(CB);
                const collects = method === "map" || method === "filter" || method === "flatMap";
                if (collects) {
                  this.pushNewArr(c);
                  c.localSet(OUT);
                }
                if (method === "map") {
                  // map binds `len` for its RESULT too (the spec builds
                  // the output array at exactly that length before the
                  // first step), so the output is pre-filled here and the
                  // loop WRITES rather than appends. A step the shrink
                  // guard below skips therefore leaves its slot at THE
                  // undefined immortal, where Node leaves a HOLE: length,
                  // `join`'s empty rendering and an indexed read all
                  // agree, and only ENUMERATION parts company — the
                  // padded-slot difference SEMANTICS.md S016 registers.
                  c.i32Const(0);
                  c.localSet(I);
                  forLoop(
                    () => c.localGet(N),
                    () => {
                      c.localGet(OUT);
                      c.globalGet(this.undefinedGlobal());
                      c.call(this.arrPush());
                    },
                  );
                }
                c.i32Const(0);
                c.localSet(I);
                // THE LENGTH IS CAPTURED ONCE — every method here reads
                // it before the first step and never again, so elements
                // the callback APPENDS are not visited. That is the
                // spec's shape (`len` is bound before the Repeat) and
                // Node's behavior, verified; the C runtime re-reads the
                // length as its limit and does visit them, which is a
                // bug this lane does not inherit. The elements
                // themselves stay live: each step re-reads `A[i]`, so an
                // in-place write IS seen, and an index the array has
                // since SHRUNK past is SKIPPED rather than called for —
                // JS skips it too (HasProperty is false there), and a
                // dense vector has nothing to read. `map`'s OUTPUT keeps
                // the captured length across that skip; the other
                // collectors are dense in Node too, so theirs simply
                // ends up shorter.
                /** What one surviving step does with the callback's
                 * answer, once the shrink guard and the throw check are
                 * behind it. */
                const consume = (): void => {
                  if (method === "map") {
                    // Into the slot this step OWNS — the output was
                    // pre-sized above, so a skipped step leaves a gap
                    // rather than closing it up.
                    this.arrSet(
                      c,
                      (x) => x.localGet(OUT),
                      (x) => x.localGet(I),
                      (x) => x.localGet(R),
                    );
                    return;
                  }
                  if (method === "flatMap") {
                    c.localGet(R);
                    c.structGet(dynT, DYN_KIND);
                    c.i32Const(DK.ARR);
                    c.i32Eq();
                    c.ifVoid();
                    this.arrPayload(c, (x) => x.localGet(R));
                    c.localSet(A2);
                    c.i32Const(0);
                    c.localSet(J);
                    c.block();
                    c.loop();
                    c.localGet(J);
                    this.arrLen(c, (x) => x.localGet(A2));
                    c.i32GeU();
                    c.brIf(1);
                    c.localGet(OUT);
                    this.arrAt(c, (x) => x.localGet(A2), (x) => x.localGet(J));
                    c.call(this.arrPush());
                    c.localGet(J);
                    c.i32Const(1);
                    c.i32Add();
                    c.localSet(J);
                    c.br(0);
                    c.end();
                    c.end();
                    c.else_();
                    // A non-array result stays whole — JS keeps it.
                    c.localGet(OUT);
                    c.localGet(R);
                    c.call(this.arrPush());
                    c.end();
                    return;
                  }
                  c.localGet(R);
                  c.call(this.truthy());
                  c.localSet(B);
                  if (method === "filter") {
                    c.localGet(B);
                    c.ifVoid();
                    c.localGet(OUT);
                    c.localGet(E);
                    c.call(this.arrPush());
                    c.end();
                    return;
                  }
                  if (method === "forEach") return;
                  // The four that ANSWER from inside the loop.
                  c.localGet(B);
                  if (method === "every") c.i32Eqz();
                  c.ifVoid();
                  if (method === "some") this.boxBool(c, (x) => x.i32Const(1));
                  else if (method === "every") this.boxBool(c, (x) => x.i32Const(0));
                  else if (method === "find") c.localGet(E);
                  else {
                    this.boxNum(c, (x) => {
                      x.localGet(I);
                      x.f64ConvertI32U();
                    });
                  }
                  c.return_();
                  c.end();
                };
                forLoop(
                  () => c.localGet(N),
                  () => {
                    c.localGet(I);
                    liveLen();
                    c.i32LtU();
                    c.ifVoid();
                    elemAt(I);
                    c.localSet(E);
                    c.localGet(CB);
                    c.localGet(E);
                    c.localGet(I);
                    c.localGet(0);
                    c.call(this.callCb());
                    c.localTee(R);
                    c.refIsNull();
                    c.ifVoid();
                    c.refNull(dynT);
                    c.return_();
                    c.end();
                    consume();
                    c.end();
                  },
                );
                if (collects) this.boxArr(c, (x) => x.localGet(OUT));
                else if (method === "some") this.boxBool(c, (x) => x.i32Const(0));
                else if (method === "every") this.boxBool(c, (x) => x.i32Const(1));
                else if (method === "findIndex") this.boxNum(c, (x) => x.f64Const(-1));
                else c.globalGet(this.undefinedGlobal()); // forEach, find
                return;
              }
              // ── unit H: `any[]` IS the island array, so the methods a
              // static any[] answered through its own intrinsics now run
              // here — each arm is ECMA-262's algorithm over the dense
              // vector (elements read live, the length captured where the
              // spec captures it), Node-measured texts.
              case "reduce":
              case "reduceRight": {
                const right = method === "reduceRight";
                c.localGet(1);
                c.call(this.cbGate());
                c.i32Eqz();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
                c.localSet(CB);
                if (right) {
                  c.localGet(N);
                  c.i32Const(1);
                  c.i32Sub();
                } else {
                  c.i32Const(0);
                }
                c.localSet(I);
                c.localGet(ARGC);
                c.i32Const(2);
                c.i32GeU();
                c.ifVoid();
                argAt(1);
                c.localSet(R);
                c.else_();
                c.localGet(N);
                c.i32Eqz();
                c.ifVoid();
                this.deps.throwTypeError(c, (x) => this.deps.lit(x, "Reduce of empty array with no initial value"));
                c.refNull(dynT);
                c.return_();
                c.end();
                elemAt(I);
                c.localSet(R);
                c.localGet(I);
                c.i32Const(right ? -1 : 1);
                c.i32Add();
                c.localSet(I);
                c.end();
                c.block();
                c.loop();
                // Forward: k < len (the captured length); backward: k >= 0.
                c.localGet(I);
                if (right) {
                  c.i32Const(0);
                  c.i32LtS();
                } else {
                  c.localGet(N);
                  c.i32GeU();
                }
                c.brIf(1);
                // An index the array has since shrunk past is absent
                // (HasProperty false) and skipped, as the spec skips it.
                c.localGet(I);
                liveLen();
                c.i32LtU();
                c.ifVoid();
                this.pushNewArr(c);
                c.localSet(A2);
                c.localGet(A2);
                c.localGet(R);
                c.call(this.arrPush());
                c.localGet(A2);
                elemAt(I);
                c.call(this.arrPush());
                c.localGet(A2);
                this.boxNum(c, (x) => {
                  x.localGet(I);
                  x.f64ConvertI32U();
                });
                c.call(this.arrPush());
                c.localGet(A2);
                c.localGet(0);
                c.call(this.arrPush());
                c.localGet(CB);
                c.localGet(A2);
                this.deps.lit(c, "callback");
                c.call(this.callFn());
                c.localTee(R);
                c.refIsNull();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                c.end();
                c.localGet(I);
                c.i32Const(right ? -1 : 1);
                c.i32Add();
                c.localSet(I);
                c.br(0);
                c.end();
                c.end();
                c.localGet(R);
                return;
              }
              case "findLast":
              case "findLastIndex": {
                c.localGet(1);
                c.call(this.cbGate());
                c.i32Eqz();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
                c.localSet(CB);
                c.localGet(N);
                c.i32Const(1);
                c.i32Sub();
                c.localSet(I);
                c.block();
                c.loop();
                c.localGet(I);
                c.i32Const(0);
                c.i32LtS();
                c.brIf(1);
                // Get(O, k) for every k — an index past a shrink reads
                // undefined (findLast does not skip absent indices).
                c.localGet(I);
                liveLen();
                c.i32LtU();
                c.ifResult(this.dynRef());
                elemAt(I);
                c.else_();
                c.globalGet(this.undefinedGlobal());
                c.end();
                c.localSet(E);
                c.localGet(CB);
                c.localGet(E);
                c.localGet(I);
                c.localGet(0);
                c.call(this.callCb());
                c.localTee(R);
                c.refIsNull();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                c.localGet(R);
                c.call(this.truthy());
                c.ifVoid();
                if (method === "findLast") {
                  c.localGet(E);
                } else {
                  this.boxNum(c, (x) => {
                    x.localGet(I);
                    x.f64ConvertI32U();
                  });
                }
                c.return_();
                c.end();
                c.localGet(I);
                c.i32Const(1);
                c.i32Sub();
                c.localSet(I);
                c.br(0);
                c.end();
                c.end();
                if (method === "findLast") c.globalGet(this.undefinedGlobal());
                else this.boxNum(c, (x) => x.f64Const(-1));
                return;
              }
              case "toReversed": {
                this.pushNewArr(c);
                c.localSet(OUT);
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(N),
                  () => {
                    c.localGet(N);
                    c.i32Const(1);
                    c.i32Sub();
                    c.localGet(I);
                    c.i32Sub();
                    c.localSet(J);
                    c.localGet(OUT);
                    elemAt(J);
                    c.call(this.arrPush());
                  },
                );
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "toSorted": {
                argAt(0);
                c.localTee(CB);
                c.structGet(dynT, DYN_KIND);
                c.localSet(B);
                c.localGet(B);
                c.i32Const(DK.UNDEF);
                c.i32Ne();
                c.localGet(B);
                c.i32Const(DK.FUNC);
                c.i32Ne();
                c.i32And();
                c.ifVoid();
                this.deps.lit(c, "The comparison function must be either a function or undefined: ");
                c.localGet(CB);
                c.call(this.v8Str());
                c.call(concat);
                c.localSet(MSG);
                this.deps.throwTypeError(c, (x) => x.localGet(MSG));
                c.refNull(dynT);
                c.return_();
                c.end();
                c.localGet(A);
                c.localGet(B);
                c.i32Const(DK.FUNC);
                c.i32Eq();
                c.ifResult(this.dynRef());
                c.localGet(CB);
                c.else_();
                c.refNull(dynT);
                c.end();
                c.call(this.toSortedArr());
                c.localTee(OUT);
                c.refIsNull();
                c.ifVoid();
                c.refNull(dynT);
                c.return_();
                c.end();
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "with": {
                c.localGet(1);
                c.i32Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F0);
                bailIfPending();
                // actualIndex = rel >= 0 ? rel : len + rel; out of
                // [0, len) is V8's RangeError over the argument's text.
                c.localGet(F0);
                c.f64Const(0);
                c.f64Lt();
                c.ifVoid();
                c.localGet(F0);
                c.localGet(N);
                c.f64ConvertI32U();
                c.f64Add();
                c.localSet(F0);
                c.end();
                c.localGet(F0);
                c.f64Const(0);
                c.f64Lt();
                c.localGet(F0);
                c.localGet(N);
                c.f64ConvertI32U();
                c.f64Ge();
                c.i32Or();
                c.ifVoid();
                this.deps.lit(c, "Invalid index : ");
                argAt(0);
                c.call(this.toStr());
                c.call(concat);
                c.localSet(MSG);
                this.deps.throwError(c, "%RangeError", "RangeError", (x) => x.localGet(MSG));
                c.refNull(dynT);
                c.return_();
                c.end();
                c.localGet(F0);
                c.i32TruncF64S();
                c.localSet(J);
                this.pushNewArr(c);
                c.localSet(OUT);
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => c.localGet(N),
                  () => {
                    c.localGet(OUT);
                    c.localGet(I);
                    c.localGet(J);
                    c.i32Eq();
                    c.ifResult(this.dynRef());
                    argAt(1);
                    c.else_();
                    elemAt(I);
                    c.end();
                    c.call(this.arrPush());
                  },
                );
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "splice": {
                // start (relative), then deleteCount: absent with no
                // start → 0, absent with a start → len - start, else
                // clamp(ToIntegerOrInfinity(dc), 0, len - start).
                c.localGet(1);
                c.i32Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F0);
                bailIfPending();
                c.localGet(F0);
                c.localGet(N);
                c.call(this.relIdx());
                c.localSet(B);
                c.localGet(ARGC);
                c.i32Eqz();
                c.ifVoid();
                c.i32Const(0);
                c.localSet(J);
                c.else_();
                c.localGet(N);
                c.localGet(B);
                c.i32Sub();
                c.localSet(J);
                c.localGet(ARGC);
                c.i32Const(2);
                c.i32GeU();
                c.ifVoid();
                c.localGet(1);
                c.i32Const(1);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F1);
                bailIfPending();
                c.localGet(F1);
                c.f64Const(0);
                c.f64Lt();
                c.ifVoid();
                c.f64Const(0);
                c.localSet(F1);
                c.end();
                c.localGet(F1);
                c.localGet(J);
                c.f64ConvertI32U();
                c.f64Lt();
                c.ifVoid();
                c.localGet(F1);
                c.i32TruncF64U();
                c.localSet(J);
                c.end();
                c.end();
                c.end();
                // The removed run, then the tail, then the rebuild:
                // truncate to start, the new items, the tail back on.
                this.pushNewArr(c);
                c.localSet(OUT);
                c.localGet(B);
                c.localSet(I);
                forLoop(
                  () => {
                    c.localGet(B);
                    c.localGet(J);
                    c.i32Add();
                  },
                  () => {
                    c.localGet(OUT);
                    elemAt(I);
                    c.call(this.arrPush());
                  },
                );
                this.pushNewArr(c);
                c.localSet(A2);
                c.localGet(B);
                c.localGet(J);
                c.i32Add();
                c.localSet(I);
                forLoop(
                  () => c.localGet(N),
                  () => {
                    c.localGet(A2);
                    elemAt(I);
                    c.call(this.arrPush());
                  },
                );
                c.localGet(A);
                c.localGet(B);
                c.structSet(vecT, VEC_LEN);
                c.i32Const(2);
                c.localSet(I);
                forLoop(
                  () => c.localGet(ARGC),
                  () => {
                    c.localGet(A);
                    this.arrAt(c, (x) => x.localGet(1), (x) => x.localGet(I));
                    c.call(this.arrPush());
                  },
                );
                c.i32Const(0);
                c.localSet(I);
                forLoop(
                  () => this.arrLen(c, (x) => x.localGet(A2)),
                  () => {
                    c.localGet(A);
                    this.arrAt(c, (x) => x.localGet(A2), (x) => x.localGet(I));
                    c.call(this.arrPush());
                  },
                );
                this.boxArr(c, (x) => x.localGet(OUT));
                return;
              }
              case "fill": {
                c.localGet(1);
                c.i32Const(1);
                c.f64Const(0);
                c.f64Const(0);
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F0);
                bailIfPending();
                c.localGet(1);
                c.i32Const(2);
                c.localGet(N);
                c.f64ConvertI32U();
                c.localGet(N);
                c.f64ConvertI32U();
                c.f64Const(0);
                c.localGet(2);
                c.call(this.idxArg());
                c.localSet(F1);
                bailIfPending();
                c.localGet(F0);
                c.localGet(N);
                c.call(this.relIdx());
                c.localSet(I);
                c.localGet(F1);
                c.localGet(N);
                c.call(this.relIdx());
                c.localSet(J);
                argAt(0);
                c.localSet(E);
                forLoop(
                  () => c.localGet(J),
                  () => {
                    this.arrSet(
                      c,
                      (x) => x.localGet(A),
                      (x) => x.localGet(I),
                      (x) => x.localGet(E),
                    );
                  },
                );
                c.localGet(0);
                return;
              }
              default:
                // ARR_METHODS and this switch are one list; a name in the
                // set with no arm is an emitter bug, not a runtime one.
                throw new Error(`wasm emitter bug: no ARR arm for dyn invoke '${method}'`);
            }
          });
        }

        if (DynBuilder.ARR_UNSUPPORTED.has(method)) {
          this.arm(c, K, [DK.ARR], () => throwUnsupported("Array"));
        }
        if (DynBuilder.STR_UNSUPPORTED.has(method)) {
          this.arm(c, K, [DK.STR], () => throwUnsupported("String"));
        }

        if (DynBuilder.STR_METHODS.has(method)) {
          this.arm(c, K, [DK.STR], () => {
            c.localGet(0);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.deps.strType());
            c.localSet(S);
            if (method === "slice") {
              c.localGet(1);
              c.i32Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F0);
              bailIfPending();
              // The end's undefined case IS its default here too.
              c.localGet(1);
              c.i32Const(1);
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F1);
              bailIfPending();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(F0);
                x.localGet(F1);
                x.call(this.deps.strSlice());
              });
              return;
            }
            if (method === "at") {
              // Mirrors the ARRAY "at" arm above exactly (idxArg's
              // relative-index resolve, negative-wraps-from-end,
              // out-of-range → undefined — surfaces.ts's own note: the
              // validated exit throws Node's catchable TypeError for
              // THAT case, not this op), reading a UTF-16 code UNIT
              // slice instead of an array element (1113's measured
              // need: `.at()` on a plain ASCII string — code-unit vs.
              // code-point indexing is not a distinguishable question
              // for it, and no target program exercises an astral
              // index here).
              c.localGet(1);
              c.i32Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F0);
              bailIfPending();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.ifVoid();
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.localGet(F0);
              c.f64Add();
              c.localSet(F0);
              c.end();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.localGet(F0);
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.f64Ge();
              c.i32Or();
              c.ifVoid();
              c.globalGet(this.undefinedGlobal());
              c.return_();
              c.end();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(F0);
                x.localGet(F0);
                x.f64Const(1);
                x.f64Add();
                x.call(this.deps.strSlice());
              });
              return;
            }
            if (method === "concat") {
              throwUnsupported("String");
              return;
            }
            if (method === "charAt") {
              // Oracle-measured (unlike `.at`): NO negative wrap, and
              // out-of-range answers "" rather than undefined —
              // `"hello".charAt(-1)` and `.charAt(10)` are both "",
              // `.charAt()` (no arg, ToIntegerOrInfinity default 0) is
              // "h". `idxArg`'s own default-0 behavior on a missing/
              // undefined argument already matches this.
              c.localGet(1);
              c.i32Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
              c.localGet(2);
              c.call(this.idxArg());
              c.localSet(F0);
              bailIfPending();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.localGet(F0);
              c.localGet(S);
              c.arrayLen();
              c.f64ConvertI32U();
              c.f64Ge();
              c.i32Or();
              c.ifResult(this.dynRef());
              this.boxStr(c, (x) => this.deps.lit(x, ""));
              c.else_();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(F0);
                x.localGet(F0);
                x.f64Const(1);
                x.f64Add();
                x.call(this.deps.strSlice());
              });
              c.end();
              return;
            }
            if (method === "replace" || method === "replaceAll") {
              // surfaces.ts's ISLAND_SURFACE table declares both STRING-
              // only (`args: [STRING, STRING]`, no regex form) — the
              // island-surface call sites (1113/1114) always marshal
              // real strings; a non-STR argument is not a reachable
              // shape from that path, checked anyway (the same
              // discipline indexOf/lastIndexOf/includes use below) so a
              // future genuinely-dynamic caller fences loudly rather
              // than trapping a bad refCast.
              c.localGet(ARGC);
              c.i32Const(2);
              c.i32GeU();
              c.ifVoid();
              this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
              c.localTee(M);
              c.structGet(dynT, DYN_KIND);
              c.i32Const(DK.STR);
              c.i32Eq();
              this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(1));
              c.structGet(dynT, DYN_KIND);
              c.i32Const(DK.STR);
              c.i32Eq();
              c.i32And();
              c.ifVoid();
              this.boxStr(c, (x) => {
                x.localGet(S);
                x.localGet(M);
                x.structGet(dynT, DYN_REF);
                emitFlatCast(x, this.deps.strType());
                this.arrAt(x, (y) => y.localGet(1), (y) => y.i32Const(1));
                x.structGet(dynT, DYN_REF);
                emitFlatCast(x, this.deps.strType());
                x.call(this.strReplaceHelper(method === "replaceAll"));
              });
              c.return_();
              c.end();
              c.end();
              throwUnsupported("String");
              return;
            }
            // indexOf / lastIndexOf / includes: real when the needle is
            // itself a string, the loud fence otherwise (Node ToStrings
            // it; this tier has no coercion — C's exact split).
            c.localGet(ARGC);
            c.i32Const(1);
            c.i32GeU();
            c.ifVoid();
            this.arrAt(c, (x) => x.localGet(1), (x) => x.i32Const(0));
            c.localTee(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.STR);
            c.i32Eq();
            c.ifVoid();
            c.localGet(M);
            c.structGet(dynT, DYN_REF);
            emitFlatCast(c, this.deps.strType());
            c.localSet(MSG);
            // Argument 1 is the position. A STRING's is CLAMPED to
            // [0, len] rather than taken relatively — `"abcabc"
            // .indexOf("a", -2)` is 0, where the array method's -2 would
            // count from the end. Both callees below own that clamp
            // (%w.str.indexOf documents its own; `strLastIdx` mirrors
            // it), so the raw double goes straight through.
            c.localGet(1);
            c.i32Const(1);
            if (method === "lastIndexOf") {
              // ...and lastIndexOf takes ToNumber, not
              // ToIntegerOrInfinity: a missing position, an explicit
              // `undefined` and an explicit NaN all mean +∞, which the
              // clamp turns into `len` — the whole string, JS-exact.
              // (Unlike the ARRAY method above, presence changes
              // nothing here: ToNumber(undefined) is NaN either way.)
              c.f64Const(Infinity);
              c.f64Const(Infinity);
              c.f64Const(Infinity);
            } else {
              c.f64Const(0);
              c.f64Const(0);
              c.f64Const(0);
            }
            c.localGet(2);
            c.call(this.idxArg());
            c.localSet(F0);
            bailIfPending();
            if (method === "lastIndexOf") {
              this.boxNum(c, (x) => {
                x.localGet(S);
                x.localGet(MSG);
                x.localGet(F0);
                x.call(this.strLastIdx());
              });
            } else if (method === "includes") {
              this.boxBool(c, (x) => {
                x.localGet(S);
                x.localGet(MSG);
                x.localGet(F0);
                x.call(this.deps.strIndexOf());
                x.f64Const(-1);
                x.f64Ne();
              });
            } else {
              this.boxNum(c, (x) => {
                x.localGet(S);
                x.localGet(MSG);
                x.localGet(F0);
                x.call(this.deps.strIndexOf());
              });
            }
            c.return_();
            c.end();
            c.end();
            throwUnsupported("String");
          });
        }

        // Number.prototype (increment 21 stage B, gate 2/review round 1):
        // toString (base-10 fast path via f64ToStr; an EXPLICIT non-10
        // radix FENCES loudly rather than silently answering the base-10
        // text — SB2: fractional-radix formatting is V8-internals
        // (DoubleToRadixCString) with zero measured corpus need, and a
        // wrong-base digit string is exactly the "silently wrong" shape
        // the project's absolute rule forbids) and toFixed (2084/761/
        // 765's measured need, ECMA-262 Number::toFixed ported to
        // %w.dyn.toFixed). Every OTHER NUM receiver call — the
        // remaining four placeholder names (toLocaleString/valueOf/
        // toExponential/toPrecision) reached this way rather than
        // through the callFn placeholder rescue, and any name NUM's
        // prototype does not declare — falls through to `throwNotFn()`
        // below, Node's own answer for a missing method.
        if (DynBuilder.NUM_METHODS.has(method)) {
          this.arm(c, K, [DK.NUM], () => {
            if (method === "toFixed") {
              // The RECEIVER is already NUM-kind (this arm's own guard);
              // the DIGITS argument gets the full ToNumber conversion
              // (SB4, review round 1: `(5).toFixed("2")` → "5.00",
              // oracle-measured — a bare DYN_NUM read on a non-NUM
              // argument would read the union's OTHER field, garbage).
              this.boxStr(c, (x) => {
                x.localGet(0);
                x.structGet(dynT, DYN_NUM);
                argAt(0);
                x.call(this.deps.jsToNumber());
                x.call(this.deps.toFixed());
              });
              return;
            }
            if (method === "toPrecision") {
              // p undefined -> f64ToStr(x) (`(5).toPrecision()` = "5"),
              // the SAME rule the placeholder-call site's own toPrecision
              // branch applies (D4-ii, INC-25 P4); else ToNumber(p) then
              // the shared helper.
              argAt(0);
              c.localTee(M);
              c.structGet(dynT, DYN_KIND);
              c.i32Const(DK.UNDEF);
              c.i32Eq();
              c.ifResult(this.dynRef());
              this.boxStr(c, (x) => {
                x.localGet(0);
                x.structGet(dynT, DYN_NUM);
                x.call(this.deps.f64ToStr());
              });
              c.else_();
              this.boxStr(c, (x) => {
                x.localGet(0);
                x.structGet(dynT, DYN_NUM);
                x.localGet(M);
                x.call(this.deps.jsToNumber());
                x.call(this.deps.toPrecision());
              });
              c.end();
              return;
            }
            // toString (D4-iii, INC-25 P4): an ABSENT radix defaults to
            // 10 BEFORE any ToNumber coercion (ECMA-262's own default
            // parameter, not `ToNumber(undefined)` which would be NaN) —
            // f64ToStr directly. Otherwise ToNumber + ToIntegerOrInfinity
            // the radix ONCE; a coerced value of exactly 10 (however
            // spelled — `"10"`, `10.0`, the receiver's own fast path)
            // ALSO takes the f64ToStr route, matching Torque's
            // Number.prototype.toString, which never enters
            // DoubleToRadixCString for radix 10 by any spelling. Range
            // check [2,36] next; then NaN(x)->"NaN", Infinity(x)->its
            // text, ±0(x)->"0" (measured: `(-0).toString(2)` = "0" — the
            // caller's own special cases, `%w.toRadix` itself REQUIRES a
            // finite nonzero `x`); else `%w.toRadix(x, ri)`.
            argAt(0);
            c.localTee(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.UNDEF);
            c.i32Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              x.localGet(0);
              x.structGet(dynT, DYN_NUM);
              x.call(this.deps.f64ToStr());
            });
            c.return_();
            c.end();
            c.localGet(M);
            c.call(this.deps.jsToNumber());
            c.localSet(F0);
            c.localGet(F0);
            c.localGet(F0);
            c.f64Ne();
            c.ifResult(F64);
            c.f64Const(0);
            c.else_();
            c.localGet(F0);
            c.f64Trunc();
            c.end();
            c.localSet(F0);
            c.localGet(F0);
            c.f64Const(10);
            c.f64Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              x.localGet(0);
              x.structGet(dynT, DYN_NUM);
              x.call(this.deps.f64ToStr());
            });
            c.return_();
            c.end();
            c.localGet(F0);
            c.f64Const(2);
            c.f64Lt();
            c.localGet(F0);
            c.f64Const(36);
            c.f64Gt();
            c.i32Or();
            c.ifVoid();
            this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
              this.deps.lit(x, "toString() radix argument must be between 2 and 36"),
            );
            c.refNull(dynT);
            c.return_();
            c.end();
            c.localGet(F0);
            c.i32TruncF64S();
            c.localSet(J);
            c.localGet(0);
            c.structGet(dynT, DYN_NUM);
            c.localSet(F1);
            c.localGet(F1);
            c.localGet(F1);
            c.f64Ne();
            c.ifVoid();
            this.boxStr(c, (x) => this.deps.lit(x, "NaN"));
            c.return_();
            c.end();
            c.localGet(F1);
            c.i64ReinterpretF64();
            c.i64Const(0x7fffffffffffffffn);
            c.i64And();
            c.f64ReinterpretI64();
            c.f64Const(Infinity);
            c.f64Eq();
            c.ifVoid();
            this.boxStr(c, (x) => {
              x.localGet(F1);
              x.f64Const(0);
              x.f64Lt();
              x.ifResult(this.deps.strRef());
              this.deps.lit(x, "-Infinity");
              x.else_();
              this.deps.lit(x, "Infinity");
              x.end();
            });
            c.return_();
            c.end();
            c.localGet(F1);
            c.f64Const(0);
            c.f64Eq();
            c.ifVoid();
            this.boxStr(c, (x) => this.deps.lit(x, "0"));
            c.return_();
            c.end();
            this.boxStr(c, (x) => {
              x.localGet(F1);
              x.localGet(J);
              x.call(this.deps.toRadix());
            });
          });
        }

        // BYTES, HANDLE and JSVAL boxes are UNCONSTRUCTIBLE on this tier
        // (their producers are libCalls the backend refuses), so their
        // arms cannot be reached — and a trap says so, where the
        // is-not-a-function tail below would be a quiet wrong answer for
        // the names their prototypes really do declare.
        const bytesMethods = this.deps.bytesMethods;
        if (bytesMethods !== undefined && (method === "slice" || method === "at")) {
          // INC-29 U1: Buffer.prototype.slice (a VIEW: adjustOffset's
          // clamps, the bytes shared) or TypedArray.prototype.slice (a
          // copy) by the payload's Buffer flag, and
          // TypedArray.prototype.at. Index arguments are numbers (idxArg
          // fences any other kind, loudly).
          this.arm(c, K, [DK.BYTES], () => {
            const bt = this.deps.bytesTypeU8();
            const bufT = bytesMethods.bufType();
            const bytes = (x: Code): void => this.bytesPayloadBytes(x, (y) => y.localGet(0));
            this.bytesLenI32(c, bytes);
            c.localSet(N);
            c.localGet(1);
            c.i32Const(0);
            c.f64Const(0);
            c.f64Const(0);
            c.f64Const(0);
            c.localGet(2);
            c.call(this.idxArg());
            c.localSet(F0);
            bailIfPending();
            if (method === "at") {
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.ifVoid();
              c.localGet(N);
              c.f64ConvertI32U();
              c.localGet(F0);
              c.f64Add();
              c.localSet(F0);
              c.end();
              c.localGet(F0);
              c.f64Const(0);
              c.f64Lt();
              c.localGet(F0);
              c.localGet(N);
              c.f64ConvertI32U();
              c.f64Ge();
              c.i32Or();
              c.ifVoid();
              c.globalGet(this.undefinedGlobal());
              c.return_();
              c.end();
              this.boxNum(c, (x) => {
                bytes(x);
                x.localGet(F0);
                x.call(this.deps.bytesGet());
              });
              return;
            }
            c.localGet(1);
            c.i32Const(1);
            c.localGet(N);
            c.f64ConvertI32U();
            c.localGet(N);
            c.f64ConvertI32U();
            c.f64Const(0);
            c.localGet(2);
            c.call(this.idxArg());
            c.localSet(F1);
            bailIfPending();
            c.localGet(F0);
            c.localGet(N);
            c.call(this.relIdx());
            c.localSet(I);
            c.localGet(F1);
            c.localGet(N);
            c.call(this.relIdx());
            c.localSet(J);
            c.localGet(J);
            c.localGet(I);
            c.i32Sub();
            c.localTee(B);
            c.i32Const(0);
            c.i32LtS();
            c.ifVoid();
            c.i32Const(0);
            c.localSet(B);
            c.end();
            this.bytesPayload(c, (x) => x.localGet(0));
            c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
            c.ifResult(this.dynRef());
            // A Buffer: the view.
            this.boxBytes(c, (x) => {
              this.pushNewBytesPayload(
                x,
                (y) => {
                  bytes(y);
                  y.structGet(bt, 0);
                  bytes(y);
                  y.structGet(bt, 1);
                  y.localGet(I);
                  y.i32Add();
                  y.localGet(B);
                  y.structNew(bt);
                },
                (y) => y.i32Const(1),
              );
            });
            c.else_();
            // No Buffer flag: a Uint8Array, so TypedArray.prototype.slice,
            // a copy. A Buffer that crossed the generic path is a
            // Uint8Array on this side (SEMANTICS.md S037), so it slices as
            // one too — a copy where Node's Buffer slice is a view (S037's
            // INC-29 U1 amendment registers it).
            this.boxBytes(c, (x) => {
              this.pushNewBytesPayload(
                x,
                (y) => {
                  y.localGet(B);
                  y.arrayNewDefault(bufT);
                  y.refAsNonNull();
                  y.i32Const(0);
                  y.localGet(B);
                  y.structNew(bt);
                },
                (y) => y.i32Const(0),
              );
            });
            c.localTee(E);
            this.bytesPayloadBytes(c, (x) => x.localGet(E));
            c.structGet(bt, 0);
            c.i32Const(0);
            bytes(c);
            c.structGet(bt, 0);
            bytes(c);
            c.structGet(bt, 1);
            c.localGet(I);
            c.i32Add();
            c.localGet(B);
            c.arrayCopy(bufT, bufT);
            c.end();
          });
        }
        if (method === "sort" || method === "toSorted") {
          // Sorting a typed array through a dynamic value, where the static
          // lowering's element type is out of reach.
          this.arm(c, K, [DK.BYTES], () => {
            this.deps.throwError(c, "%Error", "Error", (x) =>
              this.deps.lit(x, `calling '${method}' on a typed array held in a dynamic value is not supported yet`),
            );
            c.refNull(dynT);
          });
        }
        if (method === "constructor" && this.deps.bytesCtor !== undefined) {
          // Unit I: `a.constructor(...)` on a Uint8Array / Buffer held in
          // a dynamic value — calling the constructor is not modeled (the
          // 32-bit kinds take typedArm's same refusal above); catchable,
          // where the arm below would trap.
          this.arm(c, K, [DK.BYTES], () => {
            this.deps.fence(c, (x) =>
              this.deps.lit(x, "calling 'constructor' on a typed array held in a dynamic value is not supported yet"));
            c.refNull(dynT);
          });
        }
        const handle = this.deps.handle;
        if (handle !== undefined) {
          // INC-29 U1: a node:net handle's own members (net.ts), or the
          // loud fence for one it does not model.
          this.arm(c, K, [DK.HANDLE], () => {
            const h = handle.invoke(method);
            if (h !== null) {
              c.localGet(0);
              c.localGet(1);
              c.localGet(2);
              c.call(h);
            } else {
              this.handleFence(c, `'${method}'`);
              c.refNull(dynT);
            }
          });
          this.arm(c, K, [DK.BYTES, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.JSVAL]));
        } else {
          this.arm(c, K, [DK.BYTES, DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.BYTES, DK.HANDLE, DK.JSVAL]));
        }

        // Board #191: the Object.prototype names every remaining kind
        // inherits (OBJ answered them in its own arm).
        if (objProto && method !== "toLocaleString" && method !== "toString") {
          this.arm(c, K, [DK.NUM, DK.BOOL, DK.STR, DK.ARR, DK.FUNC, DK.PROMISE], objProtoCall);
        }

        // Units U3 + U4: a FUNC's own member (an ES5 constructor's static,
        // the Object value's non-enumerable statics) called with `this`
        // bound to the function.
        if (this.objModelLive && !DynBuilder.FN_METHODS.has(method)) {
          this.arm(c, K, [DK.FUNC], () => {
            c.localGet(0);
            this.deps.lit(c, method);
            c.i32Const(0);
            c.call(this.keyGet());
            c.localSet(M);
            bailIfPending();
            c.localGet(M);
            c.structGet(dynT, DYN_KIND);
            c.i32Const(DK.FUNC);
            c.i32Eq();
            c.ifVoid();
            c.localGet(0);
            c.call(this.thisPush());
            c.localGet(M);
            c.localGet(1);
            c.localGet(2);
            c.call(this.callFn());
            c.localSet(R);
            c.call(this.thisPop());
            c.localGet(R);
            c.return_();
            c.end();
            throwNotFn();
          });
        }

        // NUM, BOOL, PROMISE, and FUNC/ARR/STR for the names their own
        // prototypes do not declare: JS's own answer.
        throwNotFn();
        this.mb.setBody(
          idx,
          [
            I32, // K
            this.arrRef(), // A
            I32, // N
            I32, // I
            I32, // ARGC
            this.arrRef(), // OUT
            this.dynRef(), // E
            this.dynRef(), // R
            this.dynRef(), // CB
            this.deps.strRef(), // MSG
            this.deps.strRef(), // S
            F64, // F0
            F64, // F1
            this.dynRef(), // M
            I32, // J
            I32, // B
            this.arrRef(), // A2
            this.deps.strRef(), // R2S
          ],
          c.bytes(),
        );
      },
    );
  }

  /* ── increment 21 stage B, gate 2: String.prototype.replace/replaceAll
   * (STRING patterns only — surfaces.ts's ISLAND_SURFACE table declares
   * no regex form) and Number.prototype.toFixed, over the SAME `invoke`
   * ladder above. Oracle-measured corners (scratchpad/oracle2/
   * replace.mjs): `replace` takes the FIRST match only; `replaceAll`
   * with a NON-empty pattern replaces every non-overlapping match left
   * to right; `replaceAll` with the EMPTY pattern inserts at every one
   * of length+1 positions (between every unit and at both ends) —
   * `"aaa".replaceAll("","b")` is `"bababab"`; plain (single) `replace`
   * with an empty pattern inserts ONCE, at position 0 only. The
   * replacement text is NOT inserted raw: `getSubstitutionHelper` runs
   * ECMA-262 GetSubstitution over it first (review round 1, SB5) —
   * `$$`/`$&`/`` $` ``/`$'` expand, everything else (including `$1`-`$9`,
   * never special here since a string pattern has no capture groups) is
   * literal. */

  private strReplaceOnceFunc: number | null = null;
  private strReplaceAllFunc: number | null = null;

  /** %w.strReplace{Once,All}(s, pat, repl) → str. */
  private strReplaceHelper(all: boolean): number {
    const cached = all ? this.strReplaceAllFunc : this.strReplaceOnceFunc;
    if (cached !== null) return cached;
    const strRef = this.deps.strRef();
    const idx = this.mb.declareFunc(
      this.mb.funcType([strRef, strRef, strRef], [strRef]),
      all ? "%w.strReplaceAll" : "%w.strReplaceOnce",
    );
    if (all) this.strReplaceAllFunc = idx;
    else this.strReplaceOnceFunc = idx;
    const c = new Code();
    const S = 0, PAT = 1, REPL = 2;
    const L = 3, NL = 4, POS = 5, AT = 6, OUT = 7;
    const indexOf = this.deps.strIndexOf();
    const slice = this.deps.strSlice();
    const concat = this.deps.concat();
    c.localGet(S);
    c.arrayLen();
    c.localSet(L);
    c.localGet(PAT);
    c.arrayLen();
    c.localSet(NL);
    if (!all) {
      // Single replace: one match (or none) — the empty pattern matches
      // at position 0 only (strIndexOf's own "empty needle found at the
      // clamped position" rule, clamped from fromIndex=0).
      c.localGet(S);
      c.localGet(PAT);
      c.f64Const(0);
      c.call(indexOf);
      c.localSet(POS);
      c.localGet(POS);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(strRef);
      c.localGet(S);
      c.else_();
      {
        c.localGet(S);
        c.i32Const(0);
        c.f64ConvertI32S();
        c.localGet(POS);
        c.call(slice);
        // GetSubstitution (SB5, review round 1): $$/$&/$`/$' now expand
        // against the match at [POS, POS+NL) — a raw REPL concat used to
        // pass every `$`-form through as literal text.
        c.localGet(S);
        c.localGet(POS);
        c.localGet(NL);
        c.f64ConvertI32S();
        c.localGet(REPL);
        c.call(this.getSubstitutionHelper());
        c.call(concat);
        c.localGet(S);
        c.localGet(POS);
        c.localGet(NL);
        c.f64ConvertI32S();
        c.f64Add();
        c.localGet(L);
        c.f64ConvertI32S();
        c.call(slice);
        c.call(concat);
      }
      c.end();
      this.mb.setBody(idx, [I32, I32, F64], c.bytes());
      return idx;
    }
    // replaceAll, non-empty pattern: scan left to right, advancing past
    // each match's SOURCE span (never into `repl`'s own text — matches
    // are found in the ORIGINAL string, `strIndexOf` never sees `repl`).
    // Empty pattern: NL===0 forces `strIndexOf` to answer POS itself
    // every time, so the generic loop below would spin forever advancing
    // by 0 — the empty-pattern case is walked explicitly instead, one
    // unit at a time, `repl` between and at both ends.
    c.localGet(NL);
    c.i32Eqz();
    c.ifResult(strRef);
    {
      this.deps.lit(c, "");
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(AT);
      c.block();
      c.loop();
      // GetSubstitution (SB5): the empty-pattern insertion's own "match"
      // is zero-length AT this position — $&/$`/$' still expand against
      // it (measured: `"ab".replaceAll("", "[$`-$&-$\'']")` sees a real,
      // if empty, $& at every insertion point).
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(AT);
      c.f64ConvertI32S();
      c.f64Const(0);
      c.localGet(REPL);
      c.call(this.getSubstitutionHelper());
      c.call(concat);
      c.localSet(OUT);
      c.localGet(AT);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(AT);
      c.f64ConvertI32S();
      c.localGet(AT);
      c.i32Const(1);
      c.i32Add();
      c.f64ConvertI32S();
      c.call(slice);
      c.call(concat);
      c.localSet(OUT);
      c.localGet(AT);
      c.i32Const(1);
      c.i32Add();
      c.localSet(AT);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
    }
    c.else_();
    {
      this.deps.lit(c, "");
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(POS);
      c.block();
      c.loop();
      c.localGet(S);
      c.localGet(PAT);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.call(indexOf);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.localGet(L);
      c.f64ConvertI32S();
      c.call(slice);
      c.call(concat);
      c.localSet(OUT);
      c.br(2);
      c.end();
      c.localGet(S);
      c.localGet(PAT);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.call(indexOf);
      c.i32TruncF64S();
      c.localSet(AT);
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.localGet(AT);
      c.f64ConvertI32S();
      c.call(slice);
      c.call(concat);
      // GetSubstitution (SB5): the match found at AT, length NL.
      c.localGet(S);
      c.localGet(AT);
      c.f64ConvertI32S();
      c.localGet(NL);
      c.f64ConvertI32S();
      c.localGet(REPL);
      c.call(this.getSubstitutionHelper());
      c.call(concat);
      c.localSet(OUT);
      c.localGet(AT);
      c.localGet(NL);
      c.i32Add();
      c.localSet(POS);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
    }
    c.end();
    this.mb.setBody(idx, [I32, I32, I32, I32, strRef], c.bytes());
    return idx;
  }

  private getSubstitutionFunc: number | null = null;

  /** %w.getSubstitution(s, mStart, mLen, repl) → str — ECMA-262
   * GetSubstitution, the STRING-PATTERN subset (no capture groups exist
   * for a plain-string `replace`/`replaceAll` pattern, so `$1`-`$9`/`$<name>`
   * are never special — Node's own answer, oracle-measured:
   * `"abc".replace("b","$1")` → `"a$1c"`, the `$` and digit both literal).
   * `$$` → one `$`; `$&` → the matched substring `s.slice(mStart,
   * mStart+mLen)`; `` $` `` → the prefix `s.slice(0, mStart)`; `$'` → the
   * suffix `s.slice(mStart+mLen, s.length)`; a `$` with no recognized
   * following character (including a TRAILING `$`) passes through as a
   * literal `$`, consuming only itself — oracle-measured (review round
   * 1, SB5): `"abc".replace("b","$")` → `"a$c"`, `"abc".replace("b","$x")`
   * → `"a$xc"`. */
  private getSubstitutionHelper(): number {
    if (this.getSubstitutionFunc !== null) return this.getSubstitutionFunc;
    const strRef = this.deps.strRef();
    const strType = this.deps.strType();
    const idx = this.mb.declareFunc(this.mb.funcType([strRef, F64, F64, strRef], [strRef]), "%w.getSubstitution");
    this.getSubstitutionFunc = idx;
    const c = new Code();
    const S = 0, MSTART = 1, MLEN = 2, REPL = 3;
    const RL = 4, SL = 5, I = 6, OUT = 7, C1 = 8, APPEND = 9, SKIP = 10;
    const slice = this.deps.strSlice();
    const concat = this.deps.concat();
    c.localGet(REPL);
    c.arrayLen();
    c.localSet(RL);
    c.localGet(S);
    c.arrayLen();
    c.localSet(SL);
    this.deps.lit(c, "");
    c.localSet(OUT);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(RL);
    c.i32GeS();
    c.brIf(1);
    // Default: one literal character, advance by 1.
    c.localGet(REPL);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.f64ConvertI32S();
    c.call(slice);
    c.localSet(APPEND);
    c.i32Const(1);
    c.localSet(SKIP);
    c.localGet(REPL);
    c.localGet(I);
    c.arrayGetU(strType);
    c.i32Const(0x24); // '$'
    c.i32Eq();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localGet(RL);
    c.i32LtS();
    c.i32And();
    c.ifVoid();
    {
      c.localGet(REPL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(strType);
      c.localSet(C1);
      c.localGet(C1);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.ifVoid();
      this.deps.lit(c, "$");
      c.localSet(APPEND);
      c.i32Const(2);
      c.localSet(SKIP);
      c.else_();
      {
        c.localGet(C1);
        c.i32Const(0x26); // '&'
        c.i32Eq();
        c.ifVoid();
        c.localGet(S);
        c.localGet(MSTART);
        c.localGet(MSTART);
        c.localGet(MLEN);
        c.f64Add();
        c.call(slice);
        c.localSet(APPEND);
        c.i32Const(2);
        c.localSet(SKIP);
        c.else_();
        {
          c.localGet(C1);
          c.i32Const(0x60); // '`'
          c.i32Eq();
          c.ifVoid();
          c.localGet(S);
          c.f64Const(0);
          c.localGet(MSTART);
          c.call(slice);
          c.localSet(APPEND);
          c.i32Const(2);
          c.localSet(SKIP);
          c.else_();
          {
            c.localGet(C1);
            c.i32Const(0x27); // "'"
            c.i32Eq();
            c.ifVoid();
            c.localGet(S);
            c.localGet(MSTART);
            c.localGet(MLEN);
            c.f64Add();
            c.localGet(SL);
            c.f64ConvertI32S();
            c.call(slice);
            c.localSet(APPEND);
            c.i32Const(2);
            c.localSet(SKIP);
            c.else_();
            // '$' with no recognized follower: literal '$', consume 1.
            this.deps.lit(c, "$");
            c.localSet(APPEND);
            c.i32Const(1);
            c.localSet(SKIP);
            c.end();
          }
          c.end();
        }
        c.end();
      }
      c.end();
    }
    c.end();
    c.localGet(OUT);
    c.localGet(APPEND);
    c.call(concat);
    c.localSet(OUT);
    c.localGet(I);
    c.localGet(SKIP);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(OUT);
    this.mb.setBody(idx, [I32, I32, I32, strRef, I32, strRef, I32], c.bytes());
    return idx;
  }
}

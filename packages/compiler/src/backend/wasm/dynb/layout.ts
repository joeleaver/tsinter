/* The checked-dynamic value's layout: ScrDynKind's codes, the field
 * indices of $dyn and its payload structs, the prototype codes, and
 * toStr's named refusal. What dyn.ts's DynBuilder, its parts (dynb/)
 * and the modules that build or read dynamic values share. */

/** ScrDynKind's numeric values, shared verbatim with the deleted C runtime
 * (they were a cross-lane contract): never renumber, never insert. */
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

/** The DYN_NUM of a STR box that a Readable.from stream handed over as an
 * element (every other string's is 0). Node hands the program the string
 * whatever the program's types say, and code that calls it a Buffer often
 * works there all the same (`(c: Buffer) => c.toString()`). A typed Buffer
 * slot cannot hold a string, so entering one such a string becomes its
 * utf8 bytes instead of stopping the program; any other string still
 * fails the check. Read only by dynCheck and dynMatch
 * (assembler/dyn/stream-text.ts). */
export const STREAM_TEXT = 1;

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
/** A view's integrity accessor integ(q, k) (null unless dynamic code can
 * ask or raise its type's integrity level; frontend integrity-views.ts,
 * SEMANTICS.md S156): om.isIntegrity's answer, om.integrity's raise and
 * om.delete's check. */
export const VIEW_F4 = 7;
/** A record view's inherited enumerable keys, inh() → a JS array (null
 * unless its record's prototype may be a prototype literal: frontend
 * proto-literal/views.ts, SEMANTICS.md S161): `in` and for-in through the
 * view see them, as Node's prototype walk does. */
export const VIEW_F5 = 8;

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
export const FN_PROTO_MEMBERS = [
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
export const BUILTIN_OBJ_NAMES: readonly [number, string][] = [
  [OBJ_PROTO_MAP, "Map"],
  [OBJ_PROTO_WEAKMAP, "WeakMap"],
  [OBJ_PROTO_WEAKSET, "WeakSet"],
];

/** `eq`'s s33 encoding — the payload slot's heap type. Every GC object is
 * a subtype, and unlike `any` it admits `ref.eq` (see the header). */
export const EQ_HEAP = -0x13;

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

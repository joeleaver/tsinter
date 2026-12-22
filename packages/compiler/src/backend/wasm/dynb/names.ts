/* The name tables dyn.ts's DynBuilder and its parts (dynb/) consult:
 * the builtin containers' methods and prototype names, the URL,
 * typed-array and RegExp members, the canonical index spelling, the
 * view-aware Array methods, the reserved keys, and the prototype
 * method names dispatch has an arm for. */
import { OBJ_PROTO_MAP, OBJ_PROTO_WEAKMAP, OBJ_PROTO_WEAKSET } from "./layout.js";

export const BUILTIN_ARITY: Readonly<Record<string, number>> = {
  get: 1, set: 2, has: 1, delete: 1, add: 1, clear: 0, forEach: 1, keys: 0, values: 0, entries: 0,
};

/** The names `in` finds on an untyped container's prototype chain (its
 * class's own prototype; Object.prototype's keep their S015 answers),
 * per class. */
export const BUILTIN_PROTO_NAMES_BY_CLASS: ReadonlyMap<number, readonly string[]> = new Map([
  [OBJ_PROTO_MAP, ["size", "get", "set", "has", "delete", "clear", "forEach", "keys", "values", "entries", "constructor"]],
  [OBJ_PROTO_WEAKMAP, ["get", "set", "has", "delete", "constructor"]],
  [OBJ_PROTO_WEAKSET, ["add", "has", "delete", "constructor"]],
]);

export const BUILTIN_PROTO_NAMES: ReadonlySet<string> = new Set(
  [...BUILTIN_PROTO_NAMES_BY_CLASS.values()].flat(),
);

/** The URL members a read answers (the modeled getters) or fences by
 * name (the components url-whatwg.ts does not expose, and the methods
 * read as values). */
export const URL_FENCED = ["hash", "port", "origin", "username", "password", "searchParams", "toString", "toJSON", "constructor"];

export const TYPED_ELEMS: readonly (readonly ["u32" | "i32" | "f32" | "f64", number, string])[] = [
  ["u32", 1, "Uint32Array"],
  ["i32", 2, "Int32Array"],
  ["f32", 3, "Float32Array"],
  ["f64", 4, "Float64Array"],
];

/** The names `in` finds on a typed array besides its indices: every
 * %TypedArray%.prototype and Uint32Array.prototype own name (Node v24's
 * lists, read off the prototypes). Object.prototype's names stay false,
 * S015's stance for every dynamic object. */
export const TYPED_IN_NAMES: ReadonlySet<string> = new Set([
  "constructor", "buffer", "byteLength", "byteOffset", "length", "entries", "keys", "values", "at",
  "copyWithin", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex", "forEach",
  "includes", "indexOf", "join", "lastIndexOf", "map", "reverse", "reduce", "reduceRight", "set", "slice",
  "some", "sort", "subarray", "toReversed", "toSorted", "with", "toLocaleString", "toString", "BYTES_PER_ELEMENT",
]);

export const TYPED_PROTO_FNS = [
  "at", "copyWithin", "entries", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex",
  "forEach", "includes", "indexOf", "join", "keys", "lastIndexOf", "map", "reduce", "reduceRight", "reverse",
  "set", "slice", "some", "sort", "subarray", "toLocaleString", "toReversed", "toSorted", "toString", "values",
  "with", "buffer", "byteOffset", "hasOwnProperty", "valueOf", "propertyIsEnumerable", "isPrototypeOf",
  "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
];

/** Object.prototype's own names but `constructor`, for a receiver whose
 * nearer prototypes have none of them (a DataView). */
export const OBJECT_PROTO_KEYS = [
  "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "valueOf", "toLocaleString",
  "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
];

/** DataView.prototype's own names (Node v24) but `constructor`, and
 * `byteLength`, which the BYTES arm answers. */
export const DATAVIEW_PROTO_MEMBERS = [
  "buffer", "byteOffset",
  ...["Int8", "Uint8", "Int16", "Uint16", "Int32", "Uint32", "Float16", "Float32", "Float64", "BigInt64", "BigUint64"]
    .flatMap((t) => [`get${t}`, `set${t}`]),
];

/** Buffer.prototype's own names (Node v24) that %TypedArray%.prototype has
 * not (those are in TYPED_PROTO_FNS). */
export const BUFFER_PROTO_MEMBERS = [
  ...["read", "write"].flatMap((op) => [
    ...["UInt8", "Uint8", "Int8"].map((t) => op + t),
    ...["BigUInt64", "BigUint64", "BigInt64", "UInt", "UInt32", "UInt16", "Uint", "Uint32", "Uint16", "Int", "Int32", "Int16", "Float", "Double"]
      .flatMap((t) => [`${op}${t}LE`, `${op}${t}BE`]),
  ]),
  ...["ascii", "base64", "base64url", "latin1", "hex", "ucs2", "utf8"].flatMap((e) => [`${e}Slice`, `${e}Write`]),
  "parent", "offset", "copy", "equals", "inspect", "compare", "write", "toJSON", "swap16", "swap32", "swap64",
];

/** The RegExp.prototype members (functions and accessors) that a read
 * either answers (the accessors below) or fences by name. */
export const REGEX_ACCESSORS = new Map<string, string | null>([
  ["source", null], ["flags", null], ["global", "g"], ["ignoreCase", "i"], ["multiline", "m"],
  ["dotAll", "s"], ["unicode", "u"], ["sticky", "y"], ["hasIndices", "d"], ["unicodeSets", "v"],
]);
export const REGEX_PROTO_FNS = ["exec", "test", "toString", "compile"];

/** A canonical array-index spelling ("0", "17"): an element, not a
 * method name (GH #133). */
export function isIndexName(name: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(name);
}

export const VIEW_MUTATORS: ReadonlySet<string> = new Set([
  "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin",
]);
export const VIEW_WALKERS: ReadonlySet<string> = new Set([
  "forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
  "reduce", "reduceRight", "flatMap",
]);

export const VIEW_LIVE_WALKERS: ReadonlySet<string> = new Set([
  "forEach", "map", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
]);

/** The methods an untyped Map, WeakMap or WeakSet answers from its
 * table (GH #183/#185), per class. */
export const BUILTIN_METHODS: ReadonlyMap<string, readonly number[]> = new Map([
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

/** The reserved keys this build makes by name (om/layout.ts
 * SYM_KEY_PREFIX + a well-known symbol's name; nodes.ts ERR_OWN_NAME,
 * ERR_MSG_UNSURE). */
export const INTERNAL_RESERVED_KEYS = [
  "asyncIterator", "hasInstance", "isConcatSpreadable", "iterator", "match", "matchAll", "replace",
  "search", "species", "split", "toPrimitive", "toStringTag", "unscopables", "ownName", "ownMessage",
].map((n) => "\uD800@@" + n);

/** Array.prototype names with a real arm below. */
export const ARR_METHODS = new Set([
  "push", "pop", "shift", "unshift", "slice", "at", "indexOf", "lastIndexOf",
  "includes", "join", "concat", "reverse", "sort", "forEach", "map", "filter",
  "some", "every", "find", "findIndex", "flatMap", "flat",
  // Unit H (`any[]` is the island array): the rest of the methods a
  // static any[] answered through its own intrinsics.
  "reduce", "reduceRight", "findLast", "findLastIndex", "toReversed", "toSorted",
  "with", "splice", "fill", "toString",
]);

/** String.prototype methods with no arm here, the legacy HTML ones
 * (Annex B) first: a STR receiver takes the loud named fence, never the is-not-a-function tail. Every
 * other kind (an OBJ owning the member — picocolors' `pc.bold`) takes
 * its ordinary rung. */
export const STR_UNSUPPORTED = new Set([
  "anchor", "big", "blink", "bold", "fixed", "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup",
  // String.prototype's regex methods on a dynamic string: unmodelled
  // here (a RegExp argument would need Symbol.match/search dispatch), so
  // they stop by name rather than throwing a wrong "is not a function".
  "match", "matchAll", "search",
  // The methods the front end answers itself for the dotted spelling
  // (calls/dyn-receiver.ts): a literal-keyed call (`s["trim"]()`,
  // `s?.["trim"]()`) dispatches here instead.
  "charCodeAt", "codePointAt", "endsWith", "isWellFormed", "localeCompare", "normalize", "padEnd", "padStart", "repeat",
  "split", "startsWith", "substr", "substring", "toLocaleLowerCase", "toLocaleString", "toLocaleUpperCase", "toLowerCase",
  "toUpperCase", "toWellFormed", "trim", "trimEnd", "trimLeft", "trimRight", "trimStart",
]);

/** String.prototype names with an arm — implemented or fenced. */
export const STR_METHODS = new Set([
  "slice", "at", "concat", "indexOf", "lastIndexOf", "includes",
  "replace", "replaceAll", "charAt",
]);

/** Function.prototype names with an arm. */
export const FN_METHODS = new Set(["apply", "call", "bind"]);

/** Object.prototype names every non-nullish receiver inherits (board
 * #191) — a call, not a member read, so S015's own-only reads do not
 * apply. toLocaleString and toString (A3 review: `o.toString()` on an
 * island object threw "is not a function" while `String(o)` worked) are
 * answered only on OBJ receivers, as the ToString conversion: Array's,
 * Number's and Function's own versions differ, and those kinds keep
 * their own arms or the is-not-a-function tail below. (String's and
 * Boolean's toString is that conversion too: invoke-rawb/inherited.ts.) */
export const OBJPROTO_METHODS = new Set(["hasOwnProperty", "propertyIsEnumerable", "isPrototypeOf", "valueOf", "toLocaleString", "toString"]);

/** Number.prototype names with an arm (increment 21 stage B, gate 2;
 * INC-25 P4 gains "toPrecision" and toString's non-10 radix, D4 ii/iii
 * — the header comment below the OLD radix-fence framing is corrected
 * at its own site, not here). */
export const NUM_METHODS = new Set(["toFixed", "toString", "toPrecision"]);

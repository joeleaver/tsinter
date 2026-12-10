/* The lowered method surfaces of the standard containers: the Array,
 * Map, Set and Set-composition method-name sets and the string
 * intrinsic-method table (STR_METHODS). Membership is only half of each
 * check: the resolved symbol must be declared by the standard library
 * (provenance.ts's isStdlibMember). */
import { BOOL, F64, IrStrIntrinsicMethod, IrType, STRING, arrayOf } from "../../../ir/nodes.js";

/** The lowered Array<T> method surface. Like STR_METHODS, membership is
 * only half the check — the resolved symbol must be declared by the
 * standard library (isStdlibMember); lib-declared array methods outside
 * this set hit the SC2020 fence. */
export const ARRAY_METHODS = new Set([
  "push",
  "pop",
  "concat",
  "map",
  "filter",
  "forEach",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "some",
  "every",
  "at",
  "flatMap",
  "reduce",
  "reduceRight",
  "indexOf",
  "includes",
  "join",
  "slice",
  "toReversed",
  "toSpliced",
  "toSorted",
  "with",
]);

/** The lowered Map<K, V> method surface. Like ARRAY_METHODS, membership is
 * only half the check — the resolved symbol must be declared by the
 * standard library (isStdlibMember). `size` is a property, handled in
 * property-access position. */
export const MAP_METHODS = new Set(["get", "set", "has", "delete", "clear", "forEach"]);

/** The lowered Set<T> method surface — Map's minus get/set plus add.
 * `size` is a property, handled in property-access position. */
export const SET_METHODS = new Set(["add", "has", "delete", "clear", "forEach"]);

/** The ES2025 Set composition surface (union/intersection/…): desugared
 * to interned helper loops over the set iteration primitives — no user
 * code runs mid-loop, so the walks need no enter/exit bracketing. The
 * lib accepts any ReadonlySetLike argument; only a real Set lowers (the
 * argument's has/size must be the builtins for the desugar to BE the
 * spec's algorithm). */
export const SET_COMBINE_METHODS = new Set([
  "union",
  "intersection",
  "difference",
  "symmetricDifference",
  "isSubsetOf",
  "isSupersetOf",
  "isDisjointFrom",
]);

/** String methods lowered to `strIntrinsic` (`.length` is handled in
 * property-access position). Membership here is only half the check: the
 * resolved symbol must also be declared by the standard library (see
 * isStdlibMember), so a user-declared `slice` on some other type can never
 * smuggle itself in by name. `minArgs`/`maxArgs` pin the LOWERED call
 * forms: the lib declares wider signatures (optional position/fromIndex
 * parameters) that typecheck but have no lowering — those forms are fenced
 * per site instead of silently dropping arguments. */
export const STR_METHODS: Record<
  string,
  { method: IrStrIntrinsicMethod; result: IrType; minArgs: number; maxArgs: number }
> = {
  charCodeAt: { method: "charCodeAt", result: F64, minArgs: 1, maxArgs: 1 },
  charAt: { method: "charAt", result: STRING, minArgs: 1, maxArgs: 1 },
  indexOf: { method: "indexOf", result: F64, minArgs: 1, maxArgs: 2 },
  // includes with a position argument is indexOf's clamp exactly (the
  // spec routes both through StringIndexOf) — the emitter composes
  // scr_str_index_of(...) != -1 for the two-argument form.
  includes: { method: "includes", result: BOOL, minArgs: 1, maxArgs: 2 },
  startsWith: { method: "startsWith", result: BOOL, minArgs: 1, maxArgs: 1 },
  endsWith: { method: "endsWith", result: BOOL, minArgs: 1, maxArgs: 1 },
  slice: { method: "slice", result: STRING, minArgs: 0, maxArgs: 2 },
  // substring: slice's clamp-and-swap sibling (negatives clamp to 0
  // instead of counting from the end; start > end swaps).
  substring: { method: "substring", result: STRING, minArgs: 1, maxArgs: 2 },
  repeat: { method: "repeat", result: STRING, minArgs: 1, maxArgs: 1 },
  trim: { method: "trim", result: STRING, minArgs: 0, maxArgs: 0 },
  trimStart: { method: "trimStart", result: STRING, minArgs: 0, maxArgs: 0 },
  trimEnd: { method: "trimEnd", result: STRING, minArgs: 0, maxArgs: 0 },
  // The Annex B aliases (lib.es2019 declares them as trimStart/trimEnd's
  // deprecated twins — same behavior, per spec).
  trimLeft: { method: "trimStart", result: STRING, minArgs: 0, maxArgs: 0 },
  trimRight: { method: "trimEnd", result: STRING, minArgs: 0, maxArgs: 0 },
  // The STRING-separator split, no limit (the lib's limit parameter
  // fences by arity here; regex separators lowered earlier as
  // regexIntrinsic). Empty separator splits per UTF-16 code unit —
  // astral halves become U+FFFD (SEMANTICS.md divergence 2, the same
  // substitution the island's boundary marshal applied).
  split: { method: "split", result: arrayOf(STRING), minArgs: 1, maxArgs: 1 },
  // padStart/padEnd with the fill omitted: Node pads with " " — the
  // lowering completes the default (lowerStringMethodCall).
  padStart: { method: "padStart", result: STRING, minArgs: 1, maxArgs: 2 },
  padEnd: { method: "padEnd", result: STRING, minArgs: 1, maxArgs: 2 },
  // The lre-backed pair (ECMA Default Case Conversion, final sigma
  // included — scr_regex.c): static now, no island needed; their presence
  // flips the regex LINK switch (moduleUsesRegex).
  toLowerCase: { method: "toLowerCase", result: STRING, minArgs: 0, maxArgs: 0 },
  toUpperCase: { method: "toUpperCase", result: STRING, minArgs: 0, maxArgs: 0 },
  // The ES2024 well-formedness pair — no-ops over the runtime's
  // well-formed storage (constant true / the identity, per spec on
  // well-formed input; where Node would answer false the program already
  // diverged at the string's creation, SEMANTICS.md 2).
  isWellFormed: { method: "isWellFormed", result: BOOL, minArgs: 0, maxArgs: 0 },
  toWellFormed: { method: "toWellFormed", result: STRING, minArgs: 0, maxArgs: 0 },
};

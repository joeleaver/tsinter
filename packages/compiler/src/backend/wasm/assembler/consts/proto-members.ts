/* jsOp:getProp's prototype-member tables: the Number.prototype methods
 * with real placeholders, and the Object, Function, Array, String and
 * Boolean prototype method names that fence. */

/** jsOp:getProp's PROTOTYPE-MEMBER surface (increment 21, stage A,
 * post-review): an island receiver's property read can name a REAL
 * prototype method Node answers a function for — S015's divergence
 * ("keyed reads on `unknown` see OWN properties only") does NOT cover
 * jsval: S015 is a REGISTERED divergence for the checked-dynamic `dyn`
 * world, where every operation is frontend-rejected by DEFAULT and the
 * missing-prototype-chain gap is the accepted, documented cost; jsval's
 * contract is the OPPOSITE stance — "operations on jsval compile to
 * engine calls with JS-exact semantics" (nodes.ts's own jsval doc) — so
 * silently answering `undefined` where Node answers a function is not a
 * registrable divergence here, it is a miscompile. dyn.ts's keyGet has
 * no NUM/general-prototype arm because, pre-increment-21, NOTHING could
 * reach one this way (S015 is reachable ONLY through the dyn world's
 * OWN keyed-read node, dynKeyGet, which the frontend already routes
 * around prototype members for `unknown` receivers by convention, not
 * by a hard fence — y3-dyn-num-read.js reaches keyGet on a genuine dyn
 * NUM today and gets S015's undefined, correctly, on BOTH lanes; that
 * path is UNCHANGED by this increment). jsOp:getProp is the FIRST
 * reader that can reach a NUM/BOOL/STR/ARR/OBJ/FUNC prototype name
 * through a representation with no engine to ask, so it needs its own
 * closed tables and a LOUD fence — S023 is the precedent (the dyn
 * INVOKE surface already fences unmodeled (kind, method) pairs at
 * RUNTIME with a plain, catchable Error, never a silent wrong answer).
 *
 * FIRST DRAFT of the Number table was bounded to 2086-destructuring-
 * island-globals.ts's two measured names (toString, toFixed) — WRONG,
 * caught before landing: TypeScript's own Number interface
 * (lib.es5.d.ts) type-checks a destructure of ANY of Number.prototype's
 * six own members off a number literal, not just the two 2086 happens
 * to use (measured directly, `const { toPrecision } = 5;` — TS accepts
 * it, Node answers "function", the two-name table silently answered
 * "undefined"). SECOND DRAFT assumed the checker's admission bound the
 * ENTIRE reachable surface to those six — ALSO WRONG (review finding
 * p4b/p3): `export const { hasOwnProperty } = 5;` ALSO type-checks and
 * ALSO answers "function" in Node (Object.prototype's own members apply
 * through EVERY kind's prototype chain, not just the receiver's most-
 * derived one). The tables below are Node-measured
 * (`Object.getOwnPropertyNames(<Ctor>.prototype)` filtered to own
 * function-valued members, `constructor` excluded as not a method-
 * shaped destructure target) for every kind stage A's jsOp:getProp can
 * receive: Object.prototype (every kind), Array.prototype (ARR),
 * String.prototype (STR), Boolean.prototype (BOOL) — plus the six
 * Number.prototype names, which alone get REAL placeholders (F2's
 * interned-per-name globals, nativeMethodPlaceholderHelper) rather than
 * a fence, since 2086 needs `typeof` on them to answer "function" and
 * no stage-A program calls or identity-compares one. Everything else in
 * these tables FENCES loudly (getProp's own dispatch helper) rather
 * than answering undefined; a name in NO table keeps keyGet's own
 * undefined, which is Node-exact for a genuinely missing key on every
 * kind these tables cover. */
export const NUM_PROTO_METHOD_ARITY: ReadonlyMap<string, number> = new Map([
  ["toString", 1],
  ["toLocaleString", 0],
  ["valueOf", 0],
  ["toFixed", 1],
  ["toExponential", 1],
  ["toPrecision", 1],
]);

/** `Object.getOwnPropertyNames(Object.prototype)`, functions only,
 * `constructor` and `__proto__` excluded (the latter is an ACCESSOR —
 * `typeof ({}).__proto__` is "object", never "function", so it is not a
 * getProp-fence candidate at all: reading it degrades to keyGet's own
 * OBJ-kind catch-all, out of this table's business) — applies to EVERY
 * jsOp:getProp receiver kind (own-property lookup takes precedence for
 * OBJ; see the getProp dispatch helper). 10 names total (review round 2,
 * D2: the round-1 table had 6 — the four annex-B accessor DEFINERS are
 * function-valued too, Node-measured on every kind's chain: `typeof
 * (5).__defineGetter__` is "function", same for string/boolean/array/
 * object receivers). */
export const OBJECT_PROTO_MEMBERS: ReadonlySet<string> = new Set([
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toString",
  "valueOf",
  "toLocaleString",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

/** `Object.getOwnPropertyNames(Function.prototype)`, functions only,
 * `constructor` excluded — FUNC receivers only; checked BEFORE
 * Object.prototype so `toString` attributes to Function.prototype, not
 * Object.prototype (review round 2, D1: FUNC's own `toString` override
 * matters the same way ARRAY_PROTO_MEMBERS' and STRING_PROTO_MEMBERS'
 * do). Reachable via F2's own placeholders: `const f: any = v.toString;
 * typeof f.call` — `f` is a FUNC-kind jsval (the Number-six placeholder),
 * and `.call`/`.apply`/`.bind` on it are real Function.prototype members
 * this tier does not implement. `name` and `length` stay modeled (S020),
 * never in this table.
 *
 * `caller`/`arguments` are EXCLUDED from this table — CORRECTED (review
 * round 3, R2: the first draft claimed they were "not reachable as plain
 * getProp reads," false, disproven by compiling and running the
 * reviewer's own h1 shape). They ARE reachable, real, Node-measured own
 * members of Function.prototype; they are excluded from this SET
 * specifically because they are THROWING ACCESSORS under strict mode
 * (Node raises its own TypeError merely on ACCESS, before any value
 * could be produced), not because nothing reaches them — the same
 * function-valued-only contract that excludes `__proto__` from
 * OBJECT_PROTO_MEMBERS. Fenced via the getProp case's own gate instead
 * (`isFunctionFence` in protoFenceGetPropHelper), attributed
 * "Function.prototype.caller"/"Function.prototype.arguments" — one step
 * short of Node's own throw (a fence instead of modeling the accessor's
 * exact TypeError), but never silent-undefined. */
export const FUNCTION_PROTO_MEMBERS: ReadonlySet<string> = new Set(["apply", "bind", "call", "toString"]);

/** `Object.getOwnPropertyNames(Array.prototype)`, functions only,
 * `constructor` excluded — ARR receivers only; checked BEFORE
 * Object.prototype so an override (toString/toLocaleString) fences
 * under the right constructor name. `length` and canonical indices stay
 * modeled (keyGet's own ARR arm), never fenced. */
export const ARRAY_PROTO_MEMBERS: ReadonlySet<string> = new Set([
  "at", "concat", "copyWithin", "fill", "find", "findIndex", "findLast", "findLastIndex",
  "lastIndexOf", "pop", "push", "reverse", "shift", "unshift", "slice", "sort", "splice",
  "includes", "indexOf", "join", "keys", "entries", "values", "forEach", "filter", "flat",
  "flatMap", "map", "every", "some", "reduce", "reduceRight", "toReversed", "toSorted",
  "toSpliced", "with", "toLocaleString", "toString",
]);

/** `Object.getOwnPropertyNames(String.prototype)`, functions only,
 * `constructor` excluded — STR receivers only; checked BEFORE
 * Object.prototype for the same override reason as ARRAY_PROTO_MEMBERS.
 * `length` and canonical indices stay modeled, never fenced. */
export const STRING_PROTO_MEMBERS: ReadonlySet<string> = new Set([
  "anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat",
  "endsWith", "fontcolor", "fontsize", "fixed", "includes", "indexOf", "isWellFormed",
  "italics", "lastIndexOf", "link", "localeCompare", "match", "matchAll", "normalize",
  "padEnd", "padStart", "repeat", "replace", "replaceAll", "search", "slice", "small",
  "split", "strike", "sub", "substr", "substring", "sup", "startsWith", "toString",
  "toWellFormed", "trim", "trimStart", "trimLeft", "trimEnd", "trimRight",
  "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase", "toUpperCase", "valueOf",
]);

/** `Object.getOwnPropertyNames(Boolean.prototype)`, functions only,
 * `constructor` excluded — BOOL receivers only; checked BEFORE
 * Object.prototype for the same override reason as the other two. */
export const BOOLEAN_PROTO_MEMBERS: ReadonlySet<string> = new Set(["toString", "valueOf"]);

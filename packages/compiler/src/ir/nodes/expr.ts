/* Expressions: the IrExpr union, its operator and narrowing-mark types,
 * and the error-encoding keys declared beside them (ERRV_PROBE,
 * ERR_OWN_NAME, ERR_MSG_UNSURE). */
import type { CheckedNarrowing } from "../checked-narrowing.js";
import type { IrStrIntrinsicMethod, IrRegexIntrinsicMethod, IrArrIntrinsicMethod, IrBytesIntrinsicMethod, IrMapIntrinsicMethod, IrSetIntrinsicMethod } from "./intrinsics.js";
import type { IrJsOp } from "./island.js";
import type { IrLibFn } from "./lib-fn.js";
import type { IrStmt } from "./stmts.js";
import type { IrType, SrcLoc } from "./types.js";

/** Numeric binary ops. The bitwise six (`&`/`|`/`^`/`<<`/`>>`/`>>>`) have
 * JS ToInt32/ToUint32 semantics — operands convert (NaN/±Infinity → 0,
 * truncate, wrap mod 2^32), the operation runs in 32-bit space (shift
 * counts mask to 5 bits), and the result returns to f64 (`>>>` as Uint32,
 * the rest as Int32) — backends emit the scr_bit_* runtime helpers. */
/** GH #191: the key whose `%errv.kind` answer (9) says the error is one
 * the mirror helpers cover — a lone surrogate first, which no listing
 * shows. */
export const ERRV_PROBE = "\uD800%errv";

/** GH #191: the encoding entry marking where an error's `name` became own
 * through a write from outside its class (err-own.ts nameWritten); the
 * symbol-key prefix keeps it out of every walker but the listing's. */
export const ERR_OWN_NAME = "\uD800@@ownName";

/** S080 (GH #193): the encoding entry marking where an error's `message`
 * was written while its slot held "" — an absent message (the write makes
 * an own ENUMERABLE property in Node) or a present empty one (it stays
 * non-enumerable); the slot cannot tell them apart, so a listing stops by
 * name there (err-own.ts messageWriting). */
export const ERR_MSG_UNSURE = "\uD800@@ownMessage";

export type IrNumBinOp =
  | "+" | "-" | "*" | "/" | "%" | "**"
  | "&" | "|" | "^" | "<<" | ">>" | ">>>"
  | "<" | "<=" | ">" | ">=" | "===" | "!==";

export type IrStrCmpOp = "<" | "<=" | ">" | ">=";

/** Narrowing assert mode's mark on a narrowed read (`downcast`,
 * `unionNarrow`): what the narrowing analysis said of it — "fresh" (proven:
 * a wrong value stops with SC9003) or "stale" (stale or after a stale read:
 * SC9004, the stop it warned of). */
export type NarrowingAssertMark = "fresh" | "stale";

export type IrExpr =
  /** `spelling` (ask 4's representability input) is the author's SOURCE
   * spelling of a decimal integer literal, present exactly when that
   * spelling does not round-trip f64 (`9007199254740993` reads back as
   * 9007199254740992) — the library integer-boundary check refuses on the
   * spelling, never on the already-rounded value. Round-tripping literals
   * and non-integer spellings carry nothing, so the IR is byte-identical
   * for every program that held its numbers. */
  | {
      kind: "numLit";
      value: number;
      spelling?: string;
      /** A folded tuple `t.length` (the arity constant): the tuple binding
       * it was read from. Nothing evaluates it; it keeps the read visible
       * to the analyses that ask who still observes a value (S125: a copy
       * written through a cast alias is observable while the original's
       * length is read). */
      tupleOf?: IrExpr;
      type: IrType;
      loc: SrcLoc;
    }
  | { kind: "strLit"; value: string; type: IrType; loc: SrcLoc }
  | { kind: "boolLit"; value: boolean; type: IrType; loc: SrcLoc }
  /** An `undefined` or `null` literal; `type` is the matching unit kind.
   * Valid ONLY as the immediate value of a `unionWrap` (the frontend's slot
   * coercion wraps it with the unit arm's tag) — unit types have no
   * standalone runtime value, so a bare unitLit anywhere else is a
   * validator error and an emitter bug. */
  | { kind: "unitLit"; unit: "undefined" | "null"; type: IrType; loc: SrcLoc }
  /** Unit U (Joe's 2026-10-28 ruling): the `undefined` a PLAIN slot of
   * `type` holds — f64, bool, string, every ref kind, or a union (whose
   * undefined is its undefined arm, or the reserved-tag instance when it
   * has none). Exists only in modules lowered with `undefSlots` (the
   * WasmGC lanes; the validator rejects it elsewhere): undefined flowing
   * into a plain slot the checker approved (`c: string | undefined =
   * undefined` narrowed to string, a lying `undefined!`) carries it,
   * where the native lanes throw the stranded-unit TypeError. */
  | { kind: "slotUndef"; type: IrType; loc: SrcLoc }
  /** Unit U: true iff `operand` (a non-unit, non-dynamic value) holds its
   * slot kind's undefined (`slotUndef`) — `x === undefined`, `x == null`,
   * `typeof x`, `x ?? d` on a value TypeScript types as a plain `T` that
   * JS can still leave undefined (an array read past the end, a missing
   * record key). `undefSlots` modules only. Evaluates the operand once. */
  | { kind: "isUndef"; operand: IrExpr; type: IrType; loc: SrcLoc }
  /** Unit U: does array `arr` hold an element of its kind's undefined?
   * With `holes`, only once the program has made a HOLE somewhere (a
   * write past an array's end) — this tier stores a hole as the element's
   * undefined, so such an element may be one. The guard behind the loud
   * fences of the operations where Node tells a hole from undefined
   * (printing, the hole-skipping callbacks, indexOf) and of sort's
   * undefined-last rule. `undefSlots` modules only; bool. */
  | { kind: "arrHasUndef"; arr: IrExpr; holes?: true; type: IrType; loc: SrcLoc }
  | { kind: "varRef"; localId: string; type: IrType; loc: SrcLoc }
  /** Numeric operands; comparisons yield bool. `===`/`!==` additionally
   * accept two same-typed arrays: reference identity (pointer compare),
   * matching JS object equality — and two same-typed CLASS VALUES, where
   * the pointer compare IS class identity (one immortal object per
   * class). */
  | { kind: "bin"; op: IrNumBinOp; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** `~` is JS bitwise NOT: ToInt32 the operand, complement, back to f64. */
  | { kind: "unary"; op: "-" | "!" | "~"; operand: IrExpr; type: IrType; loc: SrcLoc }
  /** `x++` / `x--` / `++x` / `--x` in EXPRESSION position over an f64 local
   * or module global: reads the binding, writes the binding ±1, and yields
   * the OLD value (postfix, prefix=false) or the NEW value (prefix=true) —
   * JS-exact for typed-number receivers (no ToNumber coercion can be
   * observed). Statement-position ++/-- keeps its historic `assign`
   * desugar; this node exists for value positions (`arr[i++]`, `{ index:
   * jobIndex++ }`). Type is always f64. */
  | { kind: "incDec"; op: "+" | "-"; prefix: boolean; localId: string; type: IrType; loc: SrcLoc }
  /** `--obj.f` / `obj.f++` in EXPRESSION position over a CLASS field: one
   * receiver evaluation, read-modify-write of the field, yielding the OLD
   * (postfix) or NEW (prefix) value — countdown.js's `if (--this.limit ===
   * 0)`. f64 fields compute in place (JS-exact); fieldDyn marks a
   * CHECKED-DYNAMIC field (a JS implicit-any ctor assignment): the number
   * validates OUT of the box (dynCheck's catchable TypeError on
   * non-numbers — the documented dyn arithmetic stance, never a silent
   * ToNumber), computes, and boxes back into the slot (old box released
   * after the unlink, like fieldSet). Type is always f64. */
  | { kind: "fieldIncDec"; op: "+" | "-"; prefix: boolean; obj: IrExpr; className: string; field: string; fieldDyn: boolean; type: IrType; loc: SrcLoc }
  /** `x = e` in EXPRESSION position over a local or module global: evaluates
   * `value` once, writes the binding, and yields the assigned value — JS
   * evaluation order (`while ((idx = s.indexOf("\n")) !== -1)`). The type is
   * the binding's type (the frontend coerces the RHS into it, exactly like
   * statement-position `assign`). Statement position keeps the `assign`
   * statement; this node exists for value positions. */
  | { kind: "assignExpr"; localId: string; value: IrExpr; type: IrType; loc: SrcLoc }
  /** JS ToBoolean: f64 is false iff 0, -0, or NaN; string is false iff empty.
   * Operand is f64|string (bool needs no conversion) or a UNION — the ARM
   * value's ToBoolean via a per-union interned helper (unit arms false;
   * f64/string/bool arms per-value; ref arms — arrays, records, objects,
   * functions, maps, sets, promises, ... — always true; jsval arms ask the
   * engine). Result is bool. */
  | { kind: "toBool"; operand: IrExpr; type: IrType; loc: SrcLoc }
  /** Distinct from `bin`: short-circuits, and has JS value semantics — the
   * result is the deciding operand itself (`a && b` ≡ `toBool(a) ? b : a`),
   * not a bool. Operands and result share one kind: f64, string, bool, or
   * one UNION type (the deciding test is the union's per-arm ToBoolean; the
   * frontend pre-coerces plain arm operands into the union, so both sides
   * arrive union-typed). */
  | { kind: "logical"; op: "&&" | "||"; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** `undefNaN` (WasmGC lanes only, Unit U — SEMANTICS.md S119 (h)): JS
   * `+` whose string-typed side may hold the slot undefined while the
   * other side is a number/boolean ("left"/"right": that side undefined)
   * or another such string ("both": both undefined) — Node's answer is
   * the NUMBER NaN there, which this string result cannot hold, so the
   * backend ends the program at the pre-rendered fence `message`. `when`:
   * the other operand is a union, and this pure test says it does not
   * hold a string at run time. */
  | { kind: "strConcat"; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc; undefNaN?: { side: "left" | "right" | "both"; message: string; when?: IrExpr } }
  | { kind: "strEq"; negated: boolean; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** String ordering. Ordinary source comparisons omit `utf16` and retain
   * scriptc's documented code-point order; the default Array sort comparator
   * sets it to request ECMAScript's UTF-16 code-unit order. */
  | { kind: "strCmp"; op: IrStrCmpOp; left: IrExpr; right: IrExpr; utf16?: boolean; type: IrType; loc: SrcLoc }
  /** f64|bool → string, JS-exact (Number::toString / "true"/"false").
   * Union operands dispatch through the per-union ToString helper (arms
   * fenced to unit/string/f64/bool by the frontend); a CAUGHT operand is
   * `String(e)` over the exception snapshot (scr_caught_to_string).
   * `hint: "default"` (GH #134, dyn operands only): the `+` operator's
   * conversion — ToPrimitive with the DEFAULT hint (`valueOf` before
   * `toString`), then ToString — where a bare node is `String(u)` /
   * `${u}`, the STRING hint (`toString` first). Backends without the
   * object protocol may ignore it. */
  | { kind: "toString"; operand: IrExpr; hint?: "default"; type: IrType; loc: SrcLoc }
  /** Lazily-branched conditional: exactly one arm evaluates. */
  | { kind: "ternary"; cond: IrExpr; then: IrExpr; else_: IrExpr; type: IrType; loc: SrcLoc }
  /** Nullish coalescing `a ?? b` — `logical`'s lazily-branched shape with
   * the left's runtime TAG against its unit arms as the test instead of
   * ToBoolean (JS-exact: ONLY null/undefined take the right side — 0, "",
   * and false do not). `left` is a unit-armed union; `right` evaluates
   * lazily, only when the tag IS a unit arm, and has the node's type.
   * Exactly two result shapes exist (frontend-enforced, validated):
   * pass-through — `type` equals `left.type` and the non-unit left value is
   * the result box itself — and narrowed — the union has ONE non-unit arm,
   * `type` equals it, and the payload is extracted unionNarrow-style (+1
   * for ref kinds) under the checker's proof that the tag matches. Unions
   * with several non-unit arms narrowing to a sub-union are fenced. */
  | { kind: "nullish"; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** `u || d` where u is a union and the checker types the RESULT as u's
   * single non-unit arm (`value || null`-style picks resolved to a plain
   * default: `marker() || "default"`): evaluate u exactly ONCE, ToBoolean
   * of the ARM value (the per-union truthy helper — unit arms falsy,
   * ""/0/NaN/false falsy, object arms truthy), extract the arm when
   * truthy (+1 for ref kinds — the only truthy values live in that arm),
   * evaluate d lazily otherwise. JS value semantics exactly; `nullish`'s
   * sibling with truthiness in place of the unit-tag test.
   *
   * `retag` widens that to the case where the checker types the result as
   * ANOTHER UNION (`process.env.X || null` is `string | null`; `||
   * 3000` is `string | number`): `type` is then that union and the truthy
   * side hands the whole left box to the named union→union retag helper
   * instead of extracting one arm, so u may have any number of non-unit
   * arms. The helper's stranded-unit-arm throw is unreachable here BY
   * CONSTRUCTION — the truthiness test has already ruled those arms out,
   * which is exactly why the left cannot be coerced eagerly into a target
   * the checker built by DROPPING them. The helper consumes its argument
   * (the ordinary call convention), so the truthy side must not also
   * release the left. */
  /** `falseArm`: the left union's bool arm is proved (syntactically, by the
   * frontend) to hold only `false`, so it is falsy like a unit arm and the
   * node's type is the one other arm. */
  | { kind: "orDefault"; left: IrExpr; right: IrExpr; retag?: string; falseArm?: true; type: IrType; loc: SrcLoc }
  /** Optional chaining `a?.b` / `a?.m(...)` / `f?.()` / `a?.[i]` — the
   * `nullish` test inverted: `receiver` is a unit-armed union with exactly
   * ONE non-unit arm, evaluated exactly once; when its runtime tag is a
   * unit arm the result is the interned undefined arm of `type` (JS-exact:
   * a null receiver still yields undefined) and `body` never evaluates —
   * argument side effects included. Otherwise the narrowed receiver binds
   * to `id` (read via chainRecv inside `body`, +1 per read for ref kinds)
   * and `body` produces the result: `type` when non-void (an
   * undefined-armed union; the frontend pre-wraps the member value into
   * it), or nothing (`type` void — the `cb?.()` statement form, where the
   * checker's `void | undefined` maps to void). */
  | { kind: "optChain"; id: string; receiver: IrExpr; body: IrExpr; type: IrType; loc: SrcLoc }
  /** The narrowed receiver inside an enclosing optChain's `body`, by the
   * chain's `id` — typed as the union's single non-unit arm; each read is
   * +1 for ref kinds (a borrowed bind temp backs it). Valid nowhere else
   * (validated against the active-chain stack). */
  | { kind: "chainRecv"; id: string; type: IrType; loc: SrcLoc }
  /** String method/property with UTF-16 (JS-exact) index semantics. Optional
   * arguments are OMITTED from `args` (never encoded as non-finite literals —
   * the IR must stay JSON-safe); backends fill the defaults: indexOf position
   * 0, slice start 0, slice end +Infinity. */
  | {
      kind: "strIntrinsic";
      method: IrStrIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      /** WasmGC lanes, on charAt only (Unit U, SEMANTICS.md S119): `s[i]`
       * and `s.at(i)`, whose out-of-range answer is `undefined`, not "":
       * the backend turns charAt's empty answer into the string slot's
       * undefined, and for "index" also a fractional or NaN index, which
       * names no element. args[0] is then a pure read. */
      undefOob?: "index" | "at";
      type: IrType;
      loc: SrcLoc;
    }
  /** A regex literal `/ab+c/gi`. `pattern` is the text between the slashes
   * exactly as written (escapes UNprocessed — the regex engine parses them),
   * `flags` the trailing flags in source order (alphabet fenced to gimsuy by
   * the frontend). Backends may intern ONE immortal compiled program per
   * (pattern, flags) pair, but each EVALUATION is a fresh value with
   * lastIndex 0 (board #301 — see the regex type). WHAT HAPPENS WHEN THE ENGINE REJECTS THE PATTERN
   * is PER-LANE, not shared (SEMANTICS.md S065): the wasm tier compiles at
   * COMPILE TIME and reports there (no binary emitted — zero program
   * output, matching Node's own parse-time failure); the native lanes
   * compile lazily at first use and ABORT UNCATCHABLY there, after any
   * side effects already run. Node itself throws a catchable SyntaxError
   * at parse time. Result is +1 (the fresh value). (The PER-LANE paragraph
   * predates follow-up unit D: every lane now judges a literal at build
   * time — S065.) */
  | { kind: "regexLit"; pattern: string; flags: string; type: IrType; loc: SrcLoc }
  /** The strings object of a tagged template `tag\`a${x}b\`` — the COOKED
   * span texts. `key` is a per-SITE identity (the spec canonicalizes the
   * template object per template-literal occurrence, so two sites with
   * identical text are DISTINCT objects while one site evaluated twice is
   * the SAME object — the memoizing-tag idiom): backends intern ONE
   * immortal static string array per key, like regex literals. `type` is
   * always string[]. Result is +1 (a no-op retain on the immortal).
   * Divergences live at the frontend: the array is not frozen (a tag
   * mutating its readonly parameter would diverge — tsc rejects the
   * spelling) and `.raw` does not exist on it (reads fence by name;
   * String.raw itself lowers separately, splicing raw text directly). */
  | { kind: "templateStrings"; key: string; cooked: string[]; type: IrType; loc: SrcLoc }
  /** A tagged template's strings object handed to an implicit-any
   * JavaScript tag (WasmGC lanes): the per-SITE interned DYNAMIC array —
   * frozen, carrying its frozen `raw` array of the raw spans — so the tag's
   * dynamic body sees Node's object (SEMANTICS.md S080). DYN-typed. */
  | { kind: "tplStringsDyn"; key: string; cooked: string[]; raw: string[]; type: IrType; loc: SrcLoc }
  /** A regex operation (see IrRegexIntrinsicMethod for the surface and the
   * receiver/arg conventions). The receiver and args are BORROWED;
   * string/array results are owned (+1). `replaceAll`, `matchAll` and
   * `collectAll` MAY THROW catchable TypeErrors (backends seed their
   * may-throw analyses on them, and on split); a global or sticky regex
   * reads and writes its lastIndex as the spec says (board #301). */
  | {
      kind: "regexIntrinsic";
      method: IrRegexIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** Array literal `[a, b, c]`, spreads included (`[...xs, b]`). `type` is
   * the array type; every element's type is `type.elem` EXCEPT positions
   * listed in `spreads`, whose expressions are same-typed ARRAYS copied
   * element-by-element at construction (JS-exact: a fresh array, source
   * untouched). Allocates; the result is owned (+1); ownership of
   * refcounted plain elements MOVES into the array, spread sources are
   * BORROWED (their elements copy in retained). */
  | {
      kind: "arrayLit";
      elems: IrExpr[];
      spreads?: number[];
      /** Unit U (`undefSlots` modules only): the literal has an elision
       * (`[1, , 3]`) — a HOLE, stored as the element's undefined; building
       * it raises the module's holes flag (SEMANTICS.md S119 (b)). */
      holes?: true;
      type: IrType;
      loc: SrcLoc;
    }
  /** Mapper-less `Array.from({ length: n })` — a length-n array of ABSENT
   * slots: unions carrying an undefined arm hold the interned undefined
   * instance (reads are JS-exact), every other refcounted element kind
   * holds NULL — a slot that MUST be assigned before it is read (the
   * pMap/allSettled fill-by-index pattern; reads of unassigned slots trap
   * where Node yields undefined — SEMANTICS.md 46). Scalar elements have
   * no absent value and are fenced by the frontend. The bound is ToLength
   * via the `i <= n - 1` loop form (fractions truncate; negative/NaN give
   * an empty array). Allocates; the result is owned (+1). */
  | { kind: "arrayNewLen"; length: IrExpr; type: IrType; loc: SrcLoc }
  /** Element read `a[i]`. Index is f64; a non-integer or out-of-bounds index
   * traps at runtime (JS returns undefined — documented divergence; in an
   * `undefSlots` module it reads the element kind's undefined, S119). For
   * refcounted elements the result is a fresh owned (+1) reference. */
  | { kind: "arrayGet"; arr: IrExpr; index: IrExpr; type: IrType; loc: SrcLoc }
  /** Array method/property on an array receiver: `length` (f64), `push`
   * (VARIADIC like JS — zero or more elem-typed args; every argument
   * evaluates before any appends, then each appends in order; returns the
   * new length as f64, the unchanged length for the zero-argument call —
   * ownership of refcounted args MOVES into the array), `pushSpread` (`a.push(...src)`:
   * one arg of the RECEIVER's own array type, BORROWED — its elements
   * append in order, count snapshotted first so `a.push(...a)` duplicates
   * exactly like JS; returns the new length), `pop` (returns elem — traps on an
   * empty array; ownership moves OUT to the caller), `indexOf` (one
   * elem-typed arg, BORROWED; strict equality — NaN never matches; → f64),
   * `includes` (one elem-typed arg, borrowed; SameValueZero — NaN DOES
   * match; → bool), `join` (one string arg, borrowed; f64/bool/string
   * elements only — validated; → owned string), `shift` (zero args; JS
   * shift exactly — undefined on an empty array, else the first element
   * out with the tail sliding down; the result type is the interned
   * `elem | undefined` union — union ELEMENTS are frontend-fenced, so the
   * arms never collide; ref ownership moves out into the box), and
   * `splice` (the REMOVAL forms only — one or two f64 args, Node's
   * relative/clamped start and clamped count, an omitted count removes to
   * the end [backends fill +Infinity, the slice convention]; the result is
   * a fresh +1 array of the removed elements IN ORDER, their ownership
   * MOVED from the receiver; insertion forms are frontend-fenced). */
  | {
      kind: "arrIntrinsic";
      method: IrArrIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** Typed-array / Buffer construction — `new Uint8Array(x)`,
   * `Buffer.from(u8 | number[])`, `Buffer.alloc(n)`. `type` is the bytes
   * type; the SOURCE's static type picks the form:
   * - null — `new Uint8Array()`: a fresh zero-length buffer. Never throws.
   * - f64 — a zero-filled buffer of that length (ToIndex: NaN → 0,
   *   truncate; a negative/huge result THROWS Node's "Invalid typed array
   *   length" RangeError catchably — backends' may-throw analyses seed on
   *   bytesNew with a non-bytes, non-array source).
   * - bytes (same elem — frontend-fenced) — an independent COPY. Never
   *   throws.
   * - array of f64 — a per-element-coerced copy (ToUint8/ToUint32/float).
   *   Never throws.
   * The source is BORROWED; the result is owned (+1). */
  | { kind: "bytesNew"; source: IrExpr | null; type: IrType; loc: SrcLoc }
  /** Typed-array/Buffer method or property on a bytes receiver — see
   * IrBytesIntrinsicMethod for the surface and conventions. Methods in
   * MAY_THROW_BYTES_METHODS raise catchable RangeErrors (may-throw
   * seeds); `get` traps on invalid indices instead (the array runtime's
   * discipline — never catchable). */
  | {
      kind: "bytesIntrinsic";
      method: IrBytesIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** `new Map<K, V>()` — allocate an empty map. `type` is the map type
   * (key/value fences already enforced by the frontend); the result is
   * owned (+1). `seed` carries the entries of the SUPPORTED seeded form —
   * `new Map([[k, v], ...])`, an array literal of pair literals at the
   * construction site — lowered pairwise (each key K-typed, each value
   * V-typed, source order; a repeated key overwrites like set()). The
   * entries array itself never exists at runtime: backends construct the
   * empty map and set() each pair. Tuple-array VALUE seeds desugar in the
   * frontend to a construct-and-set loop (lowerMapSeedArrayNew) and never
   * reach this node; other argument shapes (iterables, another Map) stay
   * frontend-fenced. */
  | { kind: "mapNew"; seed?: { key: IrExpr; value: IrExpr }[]; type: IrType; loc: SrcLoc }
  /** Map method/property on a map receiver (`type` of the receiver is the
   * map; K/V below are its key/value types): `get` (one K arg, borrowed →
   * the interned `V | undefined` union, owned +1 — the undefined arm is the
   * miss; because `undefined` sorts LAST in canonical arm order, a union V
   * keeps its tags and the stored box IS the result), `set` (K borrowed,
   * V moves in; replacing releases the old value; → void — the ambient
   * declares void, not the JS `this`, so chaining is a type error), `has`
   * (K borrowed → bool, SameValueZero), `delete` (K borrowed → bool;
   * releases the entry), `size` (→ f64 live count), `clear` (→ void), and
   * the desugar-internal iteration primitives: `iterCount` (→ f64, dense
   * entries INCLUDING tombstones — re-read each pass so callback appends
   * are visited), `iterLive` (f64 index → bool), `iterKey` (f64 index → K,
   * +1 for strings), `iterValue` (f64 index → V, +1 for ref kinds),
   * `iterEnter`/`iterExit` (→ void, bracket a forEach loop: no compaction
   * while the depth is nonzero). The receiver is borrowed. */
  | {
      kind: "mapIntrinsic";
      method: IrMapIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** `new Set<T>()` — allocate an empty set. `type` is the set type (the
   * element fence already enforced by the frontend); the result is owned
   * (+1). `seed` carries the SUPPORTED seeded form — `new Set(values)`
   * where values is any T[]-typed expression (literal or variable; T
   * already a legal element type) — one borrowed array whose elements
   * add() in order (duplicates collapse, first insertion position wins,
   * SameValueZero — exactly JS). Non-array seeds (another Set, general
   * iterables) stay frontend-fenced. */
  | { kind: "setNew"; seed?: IrExpr; type: IrType; loc: SrcLoc }
  /** Set method/property on a set receiver (`type` of the receiver is the
   * set; T below is its element type): `add` (one T arg, borrowed — the
   * runtime retains stored strings; → void, the JS `this` result is
   * frontend-fenced like Map set's chaining), `has`/`delete` (T borrowed →
   * bool, SameValueZero), `size` (→ f64 live count), `clear` (→ void), and
   * the desugar-internal iteration primitives with mapIntrinsic's exact
   * contract — `iterKey` reads the ELEMENT (f64 index → T, +1 for
   * strings); there is no iterValue. The receiver is borrowed. */
  | {
      kind: "setIntrinsic";
      method: IrSetIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** Call of a user function declared in this module, by name. */
  /** `keepThis`: callValue's flag of that name (an async body's start). */
  | { kind: "call"; callee: string; args: IrExpr[]; type: IrType; keepThis?: true; loc: SrcLoc }
  /** Direct call of a manifest-bound native C symbol. Arguments are
   * borrowed (native code may inspect but never retain string/bytes
   * pointers); scalar results return by value. The import's ABI signature
   * lives once on IrModule.ffiImports and the validator checks this call
   * against it. Native code is outside scriptc's exception protocol: it
   * must return normally and must not retain or mutate borrowed storage. */
  | { kind: "ffiCall"; import: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** Library mode (WasmGC): a call of a host import, `module`.`name`, one
   * of IrModule.wasmLib.imports. The arguments are TS values in the IR
   * types of the import's classes (wasmLibClassType); the backend applies
   * the boundary conversions (checked where SEMANTICS.md S143 says). */
  | { kind: "hostCall"; module: string; name: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** Closure creation: a function value over `fnName` (a module function),
   * capturing the listed boxed locals of the CREATING function (localIds,
   * in the callee's captures[] order). The result is owned (+1); the closure
   * itself retains each captured box. A reference to a top-level declared
   * function lowers to a zero-capture closure — backends must intern that
   * case so `f === f` is true (JS function identity).
   *
   * BOARD #89: `identityOriginal`, when present, names ONE entry of
   * `captures` (func-typed) whose VALUE is what this closure's reference
   * identity should transparently answer as at every func-identity site
   * (bin ===/!==, assert.refEqFn, deepStrictEqual's func case, and the
   * EventEmitter off()/listenerCount() family) — funcCoerceAdapter's own
   * wrapper (lowerer.ts's `funcCoerceAdapter`) sets this to its sole
   * capture unconditionally, since every one of its dispositions
   * (param coercion, return coercion, stranded/trap-only) closes over
   * EXACTLY the wrapped original and nothing else. CALLING is completely
   * unaffected — this field changes NOTHING about how the closure is
   * built or invoked (see each backend's own consumer for why: wasm
   * REGISTERS the already-built env struct into the universal-unwrap
   * cascade rather than minting a different struct; C/LLVM populate a
   * new field alongside, never replacing, the ordinary construction). */
  | { kind: "closure"; fnName: string; captures: string[]; identityOriginal?: string; type: IrType; loc: SrcLoc }
  /** Indirect call of a func-typed value. Args follow `call`'s convention
   * (callee owns its params, callers pass +1). The callee expression is an
   * ordinary owned temp, released at statement end. */
  /** `keepThis`: a lowering-internal call (an async body's resume kick) that
   * runs inside its caller's receiver bracket, so the emitter does not run
   * it with `this` undefined as it does every other call through a value. */
  | { kind: "callValue"; callee: IrExpr; args: IrExpr[]; type: IrType; keepThis?: true; loc: SrcLoc }
  /** The currently-executing closure, as a value (+1). Valid only inside a
   * lifted function. Exists so a named nested function can recurse on itself
   * WITHOUT capturing its own binding — a box holding its own closure would
   * be a reference cycle, which naive RC can never free. */
  | { kind: "selfRef"; type: IrType; loc: SrcLoc }
  /** `yield e` — only inside generator functions (validated). Stores the
   * operand in the generator's out-slot (moved in, typed `yieldT`; null =
   * `yield;`, the undefined arm — the frontend guarantees yieldT admits
   * it) and switches back to the resumer; the expression's value is the
   * NEXT `.next(v)` argument (typed `nextT`, +1 for refcounted kinds).
   * MAY-THROW SEED: a consumer `.throw(e)` surfaces here as the pending
   * exception (catchable by the body's own try/catch), and `.return(v)`
   * as the GENRET sentinel — pending like an exception, it unwinds
   * through finally blocks but must NOT be taken by catch handlers
   * (backends emit a sentinel re-unwind prologue at catch entry inside
   * generator bodies; scr_exc_genret_pending answers it). */
  | { kind: "yieldExpr"; value: IrExpr | null; type: IrType; loc: SrcLoc }
  /** One consumer resume of a generator: `g.next(arg)`, `g.return(arg)`,
   * `g.throw(arg)`, and the for-of/yield* desugars. `gen` is a borrowed
   * generator-typed temp. `arg` is the sent value (moves in): next's
   * TNext (null = valueless resume — only when nextT is the undefined
   * unit or dyn), return's TReturn (null = `.return()`, the undefined
   * done-value), throw's payload (any throwable type — the throw
   * statement's operand contract). Result is the interned IteratorResult
   * record `{ done: bool, value: V }` (+1) where V is the canonical union
   * of yieldT, retT (when it carries a value), and undefined — collapsed
   * when one member survives. Semantics per mode on an UNSTARTED /
   * SUSPENDED / DONE generator: next runs the body to its next
   * suspension or completion / return completes without running the body
   * unless suspended (then the GENRET unwind runs finallys; a finally
   * yield answers done:false and parks the return value) / throw on a
   * non-suspended generator marks it done and re-throws at the call site.
   * MAY-THROW SEED: a body exception (or the injected throw) propagates
   * into the caller synchronously. */
  | { kind: "genResume"; mode: "next" | "return" | "throw"; gen: IrExpr; arg: IrExpr | null; type: IrType; loc: SrcLoc }
  /** Await a promise: parks the current fiber until it settles; a rejected
   * promise re-throws into the awaiter (may-throw seed). Result is the
   * promise's inner value (+1 for refcounted kinds). Only inside async fns. */
  | { kind: "awaitExpr"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Await of a promise-or-absent union (`Promise<T> | undefined`, the
   * mapped `Promise<T> | void`): `value` is a union whose arm `promiseTag`
   * is a promise and whose other arms are all units. The promise arm awaits
   * like awaitExpr (parks, re-throws rejections — may-throw seed); a unit
   * arm takes exactly ONE microtask hop (JS: await of a non-thenable) and
   * yields itself. `type` is void when the promise's inner is void and the
   * only unit arm is undefined; otherwise the interned union of the inner
   * type and the unit arms (+1). Only inside async fns. */
  | { kind: "awaitUnionExpr"; value: IrExpr; promiseTag: number; type: IrType; loc: SrcLoc }
  /** `new Promise<T>((resolve) => ...)`: creates a pending promise and runs
   * the executor synchronously with a resolve closure; an executor throw
   * rejects the promise (JS-exact). Result +1. */
  | { kind: "newPromise"; executor: IrExpr; type: IrType; loc: SrcLoc }
  /** `Promise.withResolvers<T>()`: a pending promise plus its runtime
   * resolve/reject closures (the newPromise pieces without an executor),
   * assembled into the record `{ promise, resolve, reject }` — `type` is
   * that record; the shape's promise field carries T, resolve is
   * (T) => void (() => void for void T), reject is (%Error) => void.
   * Result +1; never throws. */
  | { kind: "promiseWithResolvers"; type: IrType; loc: SrcLoc }
  /** `new C(args)`: allocate (fields zeroed), then call `%C.constructor`
   * with the new object as arg 0 (retained — the ctor owns and releases its
   * `this` param like any callee). Result is owned (+1). */
  | { kind: "new"; className: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** The class itself as a value: a pointer to `className`'s immortal
   * class object (type `classval:className`, +1 — a no-op retain on the
   * immortal, kept for the uniform owned-temp discipline, the regexLit
   * pattern). The frontend notes an edge to `%className.constructor` at
   * every classRef, so a value's construct thunk always has a constructor
   * to call; backends emit class objects (and thunks) for exactly the
   * classes some classRef in the module names. */
  | { kind: "classRef"; className: string; type: IrType; loc: SrcLoc }
  /** `new X(args)` through a class VALUE: call the class object's
   * construct thunk. `callee` is classval-typed; args are completed
   * against `%<callee.className>.constructor`'s ABI — sound because every
   * legal classval flow preserves the constructor ABI (the upcast rule) —
   * and follow `call`'s ownership (callee owns, +1 in). `type` is
   * `object:<callee.className>` (a runtime descendant rides the ordinary
   * upcast story); result owned (+1). May throw whenever constructors may
   * (backends treat it like an indirect call). */
  | { kind: "newValue"; callee: IrExpr; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** `x instanceof X` with a DYNAMIC right-hand side (a classval-typed
   * value): the preorder-interval check with the interval loaded from the
   * class object — `vt(x)->pre` within `[X->pre, X->post]`. The frontend
   * emits this only when the operand's static class and the target
   * classval's class are both hierarchy members (the operand carries a
   * vt; a standalone target has exactly one possible runtime value and
   * folds statically instead). Operands borrowed; result bool. */
  | { kind: "instanceOfValue"; value: IrExpr; classValue: IrExpr; type: IrType; loc: SrcLoc }
  /** Implicit widening of a derived-class value into a base-class slot
   * (`type` is the base; the operand's class is a strict descendant).
   * Prefix layout makes this a pointer reinterpret: SAME object, no RC
   * traffic — ownership of the operand transfers to the result. Also
   * widens CLASS VALUES (`classval:D` into `classval:C`): the identical
   * pointer, type-only — legal exactly when D strictly descends from C
   * AND the two constructors' completed ABIs are equal (param-wise
   * typeEquals; validator-enforced), the invariant `newValue` completion
   * rests on. */
  | { kind: "upcast"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Implicit widening of a promise value into a VOID-promise slot (an
   * inferred Promise<never>/Promise<void> return whose body built a
   * concrete-inner promise — `return Promise.reject(value)` typed
   * promise<dyn>). One C representation (ScrPromise*), so this is a
   * type-only reinterpret: awaiting through the slot ignores the
   * fulfillment payload (scr_await_void) and rejections flow untyped.
   * Ownership of the operand transfers to the result, like upcast. */
  | { kind: "promiseVoidWiden"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** A PURE ARITY-DROP function widening (board #85): `value`'s func type
   * has STRICTLY FEWER params than `type`, every SHARED param position and
   * the return type are typeEquals-IDENTICAL (no rest on either side) —
   * the ONLY difference is trailing params `value` never sees. This is an
   * INVOCATION rule in JS (extra call arguments are simply ignored), not a
   * value-shape coercion — Node mints no new function object for it, so
   * this node must not either: `value`'s reference identity survives
   * through it. Distinct from `upcast`/`promiseVoidWiden` in that NO
   * SINGLE representation covers every arity in the wasm backend (closure
   * struct/func-ref pairs are exact-arity-typed there — see closSigFor);
   * per-backend meaning: C/LLVM (uniformly-typed opaque closure pointer,
   * calling-signature chosen fresh per call site) treat this as a literal
   * type-only reinterpret exactly like upcast, zero runtime cost. wasm
   * builds an identity-transparent marker adapter (board #75's
   * listenerAdapterBase/listenerAdapterFn/universalUnwrapFn family,
   * generalized) — a thin wrapper is unavoidable there (WasmGC func-refs
   * require exact arity), but every identity-observing wasm op already
   * consulting universalUnwrapFn sees straight through it. Never produced
   * for the param/return-COERCING or STRANDED (trap-only) funcCoerceAdapter
   * dispositions — those keep minting a real wrapper (board #89 tracks
   * their own residual identity loss). Ownership of the operand transfers
   * to the result, like upcast. */
  | { kind: "arityWiden"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Checker-trusted narrowing of a base-class value to a subclass (`type`
   * is the subclass). The frontend emits this only where tsc's control-flow
   * narrowing has already proven the dynamic class (an `instanceof` guard)
   * — the same trust-the-checker contract as unionNarrow: no runtime check,
   * a pointer reinterpret with ownership transferring like upcast. */
  | { kind: "downcast"; value: IrExpr; type: IrType;
      /** A class union's arm taken as a descendant (GH #171): the run-time
       * class is checked, and an instance of another class stops by name. */
      classUnion?: true;
      /** Narrowing assert mode (CompileOptions.narrowingAssert, design
       * narrowing-after-calls.md unit N1): the WasmGC emitter checks the
       * run-time class exactly. An instance of another class stops with
       * SC9003 where the narrowing analysis proved the read fresh ("fresh":
       * a write the analysis missed, or a narrowing that never held), with
       * SC9004 where it called it stale ("stale": as it warned). Never set
       * outside assert mode. */
      narrowingAssert?: NarrowingAssertMark;
      /** The checked residual (narrowing-after-calls.md unit N2, §5.3;
       * ir/checked-narrowing.ts): the read may have been replaced since its
       * narrowing and its use needs `type`. The emitter checks the run-time
       * class exactly, and an instance of another class stops naming the
       * reference and the type assumed. */
      checked?: CheckedNarrowing; loc: SrcLoc }
  /** `x instanceof C` where x's static class and C are both in extends-
   * hierarchies: an O(1) preorder-interval check against the vtable the
   * value carries (`C.pre <= vt(x)->pre <= C.post`). Statically-decided
   * cases (standalone classes, and always-true/unrelated combinations)
   * never reach the IR — the frontend folds them. The operand is borrowed;
   * the result is a plain bool. */
  | { kind: "instanceOf"; value: IrExpr; className: string; type: IrType; loc: SrcLoc }
  /** Method call that must dispatch on the receiver's DYNAMIC class:
   * `className` is the receiver's static class, `args[0]` the receiver
   * (typed exactly `object:className`), and some strict subclass overrides
   * `method` — the backend calls through the vtable slot of the method's
   * root-most declaring class. Monomorphic calls (no override reachable
   * from the static class) stay ordinary `call` nodes — whole-program
   * devirtualization is the frontend's job. Ownership follows `call`:
   * callees own their params, callers pass +1. */
  | { kind: "virtualCall"; className: string; method: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** Field read `obj.f`. Refcounted fields come out retained (+1). */
  | { kind: "fieldGet"; obj: IrExpr; className: string; field: string; type: IrType; loc: SrcLoc }
  /** Record literal `{ a: 1, b: "x" }`. `type` is the record type; `fields`
   * are in SOURCE order (JS evaluates property values in source order) and
   * cover the shape's fields exactly once each (validated — a source literal
   * omitting OPTIONAL fields reaches the IR already completed: the frontend
   * appends the wrapped undefined arm for each omitted one). Allocates
   * (fields zeroed) and returns owned (+1); ownership of refcounted field
   * values MOVES into the record. */
  /** Entries flagged `overflow` are UNDECLARED keys of an index-signature
   * shape (their values have the shape's indexValue type — dyn included);
   * they insert into the overflow map in list order, interleaved with the
   * declared writes (one list keeps JS source-order evaluation). */
  /** Entries flagged `drop` are fields the shape MAPPING dropped (the
   * PromiseSettledResult honest subset — SEMANTICS.md 46): the value
   * expression still evaluates in its source-order slot (the awaited
   * mapper in `{ status: "fulfilled", value: await fn(...) }` must run and
   * may throw), but nothing is stored — the emitter releases the result
   * with the statement frame. Any value type is legal here, void included
   * (an awaited Promise<void>). */
  | { kind: "recordLit"; fields: { name: string; value: IrExpr; overflow?: true; drop?: true }[]; type: IrType; loc: SrcLoc }
  /** Record field read `r.f` — mirrors `fieldGet`: refcounted fields come
   * out retained (+1). */
  | { kind: "recordGet"; obj: IrExpr; shapeId: string; field: string; spreadCopy?: true; type: IrType; loc: SrcLoc }
  /** Dynamic-keyed record read `r[k]` (string key, evaluated at runtime).
   * Declared fields are tried FIRST (an emitted string-switch — field
   * access exactness is preserved: a declared name always answers from the
   * struct slot), then the overflow map on index-signature shapes. `type`
   * is the CHECKER's type for the access: the index signature's value type
   * (dyn for `unknown`; with noUncheckedIndexedAccess, its
   * `V | undefined` union). A MISSING key produces: the undefined dyn
   * singleton when `type` is dyn; the undefined arm when `type` is an
   * undefined-armed union; otherwise a TRAP — the checker claimed V and no
   * undefined is representable (the array OOB policy; on declared-only
   * shapes tsc's keyof check makes the trap unreachable without an `as`
   * smuggle). Declared-field values surface as `type`: V-typed fields read
   * directly, dyn results build a dyn COPY of the field value (the dynFrom
   * conversion — deep for composites, documented), union results wrap.
   * The key and object are borrowed; refcounted results are owned (+1).
   * `overflowOnly` (set when the key is a LITERAL that names no declared
   * field): the read touches only the overflow map — declared fields need
   * not surface as `type`, and the emitted helper skips the string-switch. */
  | { kind: "recordKeyGet"; obj: IrExpr; shapeId: string; key: IrExpr; overflowOnly?: true; type: IrType; loc: SrcLoc }
  /** Static value → dyn conversion (`type` is always dyn): the operand
   * (a JSON-safe type — f64/string/bool/record/array/union, validated)
   * converts to a fresh dyn tree, DEEP-COPYING composites (the jsMarshal
   * aliasing stance; a dyn value can never alias static storage). An
   * undefined-armed union's undefined arm becomes the undefined dyn
   * singleton. A FUNCTION operand (canBoxFuncIntoDyn — the mustCall shape:
   * a typed closure flowing into an untyped JS helper's implicit-any
   * param) BOXES instead of copying: the checked-dynamic tree's function kind carries the
   * retained closure, a compiled per-signature call thunk (per-argument
   * dynCheck into the declared param types, result dynFrom'd back — JS
   * arity: extras ignored, missing args are the undefined dyn value and
   * must satisfy the param's type or the thunk throws the catchable
   * TypeError), the interned signature key (dynCheck's exact-unwrap fast
   * path), and `fnName` — the best-effort static spelling for inspect
   * ([Function: name]) and Node-shaped call errors. The operand is
   * borrowed; the result is owned (+1). Never throws. `srcText` (only in a
   * module that calls structuredClone): a function value's source text,
   * which Node's DataCloneError quotes. `fnProto`: a function value whose
   * kind is known — 1 it owns `prototype`, 2 it does not (arrows, methods,
   * async functions) — or'd with GH #156's kind bits FN_PROTO_ASYNC /
   * FN_PROTO_GENERATOR (inspect's `[AsyncFunction: f]` header). `isBuffer` (GH #138): a bytes<u8> value the checker
   * types as a Buffer — the BYTES payload's Buffer flag (SEMANTICS.md S037). */
  | { kind: "dynFrom"; value: IrExpr; fnName?: string; srcText?: string; fnProto?: number; /** A function value: Node's `length` (parameters before the first default or rest), stamped from its definition; absent, the declared count. */ fnLength?: number; isBuffer?: true; type: IrType; loc: SrcLoc }
  /** Island value → dyn conversion (`type` is always dyn; the operand
   * is always jsval): the jsval→dyn crossing — an 'any'-typed engine
   * value flowing into an 'unknown'/'object'/JS-residue slot wraps BY
   * REFERENCE as the checked-dynamic tree's SCR_DYN_JSVAL kind (scr_dyn_from_jsval).
   * Engine scalars (number/string/boolean/null/undefined) normalize to
   * the native dyn kinds at wrap time, so wrapped nodes only ever hold
   * engine objects/arrays/functions; typeof/truthiness/String()/=== on
   * the wrapped node route to the engine, un-armed dyn walks fence
   * loudly, and scr_jsval_from_dyn unwraps the SAME engine value back
   * (identity round trip). The operand is borrowed; the result is owned
   * (+1). Never throws. */
  | { kind: "dynFromJsval"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** CALLING a dyn value — `fn(a, b)` where fn is checked-dynamic (an
   * implicit-any JS binding, a dyn record member, a dynKeyGet result).
   * Arguments are ALREADY dyn-typed (typed values box through dynFrom at
   * the call's coercion — function args included); `type` is always dyn.
   * A non-function callee kind throws the catchable Node-shaped TypeError
   * "`calleeName` is not a function" BEFORE evaluating no arguments —
   * actually args evaluate first, source order, then the callee kind is
   * tested (JS evaluates callee before args, but the callee EXPRESSION
   * already evaluated; only the callability test is deferred — Node's
   * message exactly). A function callee calls through the boxed thunk:
   * per-arg validation against the boxed signature (mismatches throw the
   * path-annotated TypeError), result converted back to dyn. Callee and
   * args are borrowed; the result is owned (+1). MAY THROW.
   *
   * `spreads` (the runtime-arity form — `f(...args)`, the rest-forwarding
   * idiom): entries name indices into `args` whose dyn values FLATTEN into
   * the argument vector at the call — JS's spread over the checked-dynamic tree's iterable
   * kinds (arrays element-by-element, strings by code point, bytes by
   * byte; every other kind throws V8's exact spread-call TypeError,
   * catchably — `what` is the spread expression's source spelling, which
   * the nullish text spells), evaluated and flattened left-to-right (JS's
   * ArgumentListEvaluation). The emitters build one fresh argument array
   * and apply through it.
   *
   * `recvThis` (GH #133, the element call `fns[i](2)`): the callee is a
   * keyed read (`keyedReadRecv`) and the call runs with `this` bound to
   * that read's receiver, which evaluates once (the validator checks the
   * shape). */
  | { kind: "dynCall"; callee: IrExpr; calleeName: string; args: IrExpr[]; spreads?: { arg: number; what: string }[]; recvThis?: true; type: IrType; loc: SrcLoc }
  /** Prototype-method DISPATCH on a dyn receiver — `recv.m(...)` where `m`
   * is a name a dyn-representable prototype declares (Array/String/
   * Function shared names: push, slice, join, forEach, map, apply, ...),
   * so a stored-member read would silently mis-answer real methods. The
   * runtime (scr_dyn_invoke) dispatches on the receiver's KIND:
   * implemented (kind, name) pairs run JS-exact semantics; a real-but-
   * unimplemented method throws a LOUD "not supported yet" Error; a name
   * the kind's prototype lacks throws Node's catchable "<calleeName> is
   * not a function"; OBJ receivers call the own member (own properties
   * shadow prototypes in JS too); undefined/null receivers throw Node's
   * "Cannot read properties of ...". Arguments are already dyn.
   * `calleeName` is the source spelling for the error texts. Receiver and
   * args are borrowed; the result is owned (+1). MAY THROW. */
  | { kind: "dynInvoke"; recv: IrExpr; method: string; calleeName: string; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** A dyn ARRAY built element-by-element (JS mixed-element literals —
   * `['pwd', []]` — and evolving `[]` declarations): each element is
   * already a dyn value; the result owns them. Never throws. `holes`
   * (GH #214 H3, undefSlots modules only): the ascending positions of the
   * result that are HOLES (the literal's elisions, `[1, , 3]`); `elems`
   * fill the other positions in order, so the length is their sum. */
  | { kind: "dynArrLit"; elems: IrExpr[]; holes?: readonly number[]; type: IrType; loc: SrcLoc }
  /** A dyn OBJECT built member-by-member. With no `fields` it is the empty
   * object (the JS stand-in for opaque container values — `new WeakMap()`
   * in harness code: the value exists for identity; every reached METHOD
   * use meets its own fence). With `fields` it is a JS object literal whose
   * keys are RUNTIME values (the computed-key idiom `{ [field]: criteria,
   * actual: 0 }` in test/common's _mustCallInner): each entry's key is a
   * string-typed expression (identifier/string keys lower to strLits;
   * computed keys evaluate their expression and pass through ToString —
   * JS's ToPropertyKey on the string side), each value is already dyn, and
   * entries evaluate key-then-value in SOURCE order (JS's object-literal
   * evaluation order; later duplicate keys win, insertion order preserved —
   * the checked-dynamic tree's own set semantics). Keys and values are borrowed (the member
   * retains the value in). Never throws itself. `builtin` names the class
   * of an opaque container stand-in (JavaScript's untyped `new Map()`,
   * `new WeakMap()`, `new WeakSet()`): the wasm backend tags the object
   * with it, so conversion, inspection, cloning, deep equality and
   * iteration answer as that class (board #218); the native backends
   * ignore it. */
  | { kind: "dynObjLit"; fields?: { key: IrExpr; value: IrExpr }[]; builtin?: "Map" | "WeakMap" | "WeakSet"; type: IrType; loc: SrcLoc }
  /** Runtime kind test on a dyn value — the narrowing tests tsc's
   * control flow understands on `unknown`: `typeof v === "string" |
   * "number" | "boolean" | "undefined"` and the unit comparisons `v ===
   * undefined` / `v === null` (`"nullish"` is the LOOSE `v == null` pair —
   * undefined or null in one test), and `v instanceof Uint8Array`
   * (`"bytes"` — the checked-dynamic tree's bytes kind; Node's Buffer IS a Uint8Array
   * subclass and both worlds answer true for it, SEMANTICS.md 45), plus
   * the two object-family tests: `"object"` is `typeof v === "object"`
   * exactly (true for the checked-dynamic tree's object, array, bytes, AND null kinds —
   * JS's oldest wart preserved), `"array"` is `Array.isArray(v)` (the
   * array kind alone), and `"truthy"` is ToBoolean over the whole dyn
   * (`if (v)` on unknown): undefined/null false, bool by value, number
   * falsy exactly for 0, -0, and NaN, string falsy exactly when empty,
   * object/array/bytes always true — JS-exact for every kind. A pure
   * kind-tag compare against the dyn node's kind (truthy also reads the
   * scalar payload); the operand is
   * borrowed, nothing allocates, never throws. Result is bool. Narrowed
   * READS afterwards bridge through `dynCheck` extraction
   * (trust-but-VERIFY: unlike unionNarrow, a read reached with a lying
   * kind throws instead of misreading the payload). `"error"` is
   * `v instanceof Error` on an unknown value: true exactly for the checked-dynamic tree's
   * error encoding — an object carrying the reserved "%error" key, the
   * shape caughtToDyn builds for Error payloads (SEMANTICS.md 67) — so a
   * caught Error passed through an unknown slot answers true like Node;
   * dynCheck against %Error extracts it. `"function"` is `typeof v ===
   * "function"` — true exactly for the checked-dynamic tree's function kind (boxed
   * closures); function values are truthy and answer FALSE to the
   * `"object"` test, JS-exact. */
  /** `view`: ArrayBuffer.isView — the bytes kind or a dynamic typed array
   * of any element kind (`bytes` alone is the Uint8Array/Buffer test). */
  | { kind: "dynTest"; test: "string" | "number" | "boolean" | "undefined" | "null" | "nullish" | "bytes" | "view" | "object" | "array" | "truthy" | "error" | "function" | "regex"; negated?: true; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Keyed read on a dyn value — `pkg.name` / `pkg["k"]` / the
   * `pkg?.scripts` chain step on a JSON.parse result. `key` is
   * string-typed (a strLit for the dot form); `type` is always dyn. An
   * OBJ receiver answers the member (+1) or the undefined singleton (the
   * own-property answer — prototype members like `toString` answer
   * undefined, SEMANTICS.md S015); ARR answers `length` and canonical
   * in-range indices, STR answers `length` (UTF-16-exact), both
   * undefined otherwise; NUM/BOOL/BYTES answer undefined. An
   * undefined/null receiver THROWS the catchable Node-shaped TypeError
   * ("Cannot read properties of undefined (reading 'k')") — unless
   * `optional` is set (a `?.` step, or a later step of a chain whose
   * earlier `?.` guards it): then it answers the undefined singleton,
   * JS's short-circuit. Receiver and key are borrowed; the result is
   * owned (+1). */
  | { kind: "dynKeyGet"; key: IrExpr; optional?: true; value: IrExpr; type: IrType; loc: SrcLoc }
  /** `"k" in pkg` on a dyn receiver (literal keys only): OBJ answers
   * own-member presence (a member holding the undefined value still
   * answers true — the checked-dynamic tree stores presence, unlike the record form's
   * SEMANTICS.md 55 stance), ARR answers true for "length" and canonical
   * in-range indices, everything else answers false (tsc admits `in`
   * only on object-typed operands, so unit receivers — where JS throws —
   * are checker-unreachable and answer false). An INHERITED name answers
   * false too, where Node walks the prototype chain and says true —
   * SEMANTICS.md S015, whose own-properties-only stance covers the
   * presence operator for the same reason it covers the keyed read.
   * Borrowed operand, no
   * allocation, never throws. Result is bool. */
  | { kind: "dynHasKey"; key: string; negated?: true; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Strict equality between a dyn value and a SCALAR-typed value
   * (`v !== ""`, `v === 5` — one side `unknown`, the other f64/string/
   * bool): a guarded kind test plus payload compare — true exactly when
   * the checked-dynamic tree holds that scalar kind AND the payloads are strictly equal
   * (C == for numbers: NaN false, ±0 equal — JS-exact; bytewise for
   * strings). `left`/`right` keep SOURCE order (evaluation order is
   * JS's); at least one side is dyn-typed — BOTH-dyn compares run the
   * runtime's whole-dyn strict equality (scr_dyn_strict_eq: scalars by
   * value, units by kind, reference kinds by node identity — JS-exact
   * within the checked-dynamic tree's aliasing story). Both operands are borrowed,
   * nothing allocates, never throws. Result is bool. */
  | { kind: "dynScalarEq"; left: IrExpr; right: IrExpr; negated?: true; type: IrType; loc: SrcLoc }
  /** Statements inside an expression: `stmts` run in order, then `result`
   * is the expression's value — the lift behind assignment-as-expression
   * forms whose statement lowering needs temps and writes (destructuring
   * assignments in value position, keyed dyn writes yielding the RHS).
   * `type` IS result's type. Restricted on purpose: stmts must be
   * straight-line (varDecl/assign/exprStmt/field-and-record writes — no
   * control flow, no jumps; the validator enforces the subset), and any
   * varDecl-introduced local is a function local like every hidden temp. */
  | { kind: "seqExpr"; stmts: IrStmt[]; result: IrExpr; type: IrType; loc: SrcLoc }
  /** RequireObjectCoercible with V8's destructuring TypeError: throws
   * "Cannot destructure 'SPELLING' as it is undefined." (or "…null.") on
   * a nullish value — the property form "Cannot destructure property
   * 'FIRSTPROP' of 'SPELLING' …" when `firstProp` is set (V8 names the
   * pattern's first property) — and yields the value unchanged otherwise.
   * `spelling` is the RHS's compile-time source spelling. Value and type
   * are dyn (the dyn helper) or jsval (the island's prelude guard —
   * engine-thrown, catchable like every boundary throw). */
  | { kind: "dynDestrCheck"; value: IrExpr; spelling: string; firstProp?: string; type: IrType; loc: SrcLoc }
  /** GetIterator + the first `count` steps, as array destructuring sees
   * it. Over a dyn value: arrays step by index, strings by code point,
   * Buffers by byte; everything else throws V8's exact "<desc> is not
   * iterable (cannot read property Symbol(Symbol.iterator))" TypeError.
   * Over an island (jsval) value the engine runs the REAL iterator
   * protocol (user iterables included, IteratorClose per spec) behind the
   * same V8 message for non-iterables. The result is a FRESH array (dyn
   * or engine, matching the operand) of exactly `count` elements
   * (undefined-padded past the end) — the empty pattern passes count 0
   * and uses only the validation. Value is borrowed; the result is owned
   * (+1). */
  | { kind: "dynIterN"; value: IrExpr; count: number; type: IrType; loc: SrcLoc }
  /** The OVERFLOW key list of an index-signature record, in JS OWN-KEY
   * order (canonical array indices ascending first, then insertion order —
   * the runtime's scr_map_keys_js_order): a fresh string[] snapshot, the
   * iteration surface behind Object.keys/values/entries over hybrid
   * shapes. `obj` must be a record whose shape carries an indexValue; the
   * receiver is borrowed, the array is owned (+1). Declared fields are NOT
   * listed (they never live in the overflow map — the lowering prepends
   * them from the shape). Never throws. With `part` (GH #227, WasmGC
   * lanes only): "index" lists only the canonical array-index keys (the
   * ascending prefix), "named" only the rest, in insertion order — the
   * keys an order vector's markers stand for. */
  | { kind: "recordOvfKeys"; obj: IrExpr; shapeId: string; part?: "index" | "named"; type: IrType; loc: SrcLoc }
  /** GH #132: a record's own-key ORDER, as V8 keeps it — a number[] laid
   * out as one presence flag per field of recordOrderFields(shape) (1 =
   * own key) followed by the field numbers of its own keys in creation
   * order (GH #227: on a hybrid shape, a -1 MARKER stands for the next
   * non-index overflow key, in the overflow map's insertion order; index
   * keys take no marker, JS lists them first) — or the array slot's
   * undefined while the record is on the
   * FAST PATH, whose own keys are the declared order filtered by the
   * SEMANTICS.md S091 key rule (lowering/record-order.ts). With `hi`, the
   * fast path's high-water mark instead (f64: 0 unknown, else 2 + the
   * highest field number holding a non-index key, or 1 for none).
   * `undefSlots` modules only. Borrowed; never throws. */
  | { kind: "recordOrder"; obj: IrExpr; shapeId: string; hi?: true; type: IrType; loc: SrcLoc }
  /** Union construction: wrap an arm value into a fresh tagged box (the
   * frontend inserts these wherever a `B` flows into an `A | B` slot).
   * `tag` is the arm's index in the union's canonical arm list; `value` has
   * exactly that arm's type; `type` is the union. Allocates, returns owned
   * (+1); ownership of a refcounted payload MOVES into the union. Unions are
   * immutable once constructed. */
  | { kind: "unionWrap"; unionId: string; tag: number; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Runtime test on a catch binding (`value` is a caught-typed varRef,
   * borrowed). The primitive tests ("string"/"number"/"boolean") compare
   * the snapshot's kind tag — exactly what `typeof e === "..."` observes;
   * "instanceof" requires `className` (a hierarchy class) and tests an OBJ
   * payload's vtable preorder against its interval (false for every other
   * payload kind). `negated` flips the result (the `!==` spelling). */
  | {
      kind: "caughtTest";
      value: IrExpr;
      test: "string" | "number" | "boolean" | "instanceof";
      className?: string;
      negated?: boolean;
      type: IrType;
      loc: SrcLoc;
    }
  /** Checker-trusted extraction of a catch binding's payload as `type` —
   * the caught analog of unionNarrow: the frontend emits this only where
   * tsc's control-flow narrowing has already proven the matching test
   * (`e instanceof C` / `typeof e === "string"`), so the read is
   * kind-UNCHECKED at runtime. `type` is f64, bool, string, or a
   * hierarchy-class object; refcounted results come out retained (+1). */
  | { kind: "caughtNarrow"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** CHECKED extraction of a catch binding's payload as a hierarchy-class
   * instance — the caught analog of dynCheck, emitted for `e as C` casts
   * on catch bindings (the `(err as Error).message` idiom): an OBJ payload
   * inside C's preorder interval extracts (+1); every other payload THROWS
   * a catchable TypeError naming the class. Node's `as` is erasure — the
   * checked cast is the documented trust-but-verify stance for dynamic
   * values, extended to exception payloads. `type` is C's object type;
   * may-throw seeds like dynCheck. */
  | { kind: "caughtCheck"; value: IrExpr; className: string; type: IrType; loc: SrcLoc }
  /** A catch binding flowing into an `unknown` slot (`options.onError?.(e)`
   * — the caught snapshot converting to a dyn value, the typed→unknown
   * deep-copy stance extended to exception payloads, SEMANTICS.md 67).
   * Runtime dispatch on the snapshot's kind: string/number/boolean payloads
   * become the exact dyn scalars; an Error-family OBJ payload becomes the
   * dyn's error encoding — an object with the reserved "%error" marker key
   * plus "name"/"message" (and "code" when stamped), so `instanceof Error`
   * (dynTest "error"), the %Error dynCheck extraction, and String() answer
   * like Node; every other payload (records, arrays, closures, unions,
   * non-Error hierarchy objects — type-erased at runtime) becomes an EMPTY
   * dyn object: truthy, typeof "object", fields unreadable — the
   * "[object Object]" approximation, documented. `value` is a caught-typed
   * varRef (borrowed); `type` is dyn; the result is a fresh tree (+1),
   * never aliasing the payload. Never throws. */
  | { kind: "caughtToDyn"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Union payload extraction, tag-UNCHECKED: `value` is union-typed,
   * `type` is arms[tag], and the backend reads the payload assuming the tag
   * — SOUNDNESS RESTS ON tsc's control-flow narrowing (the frontend emits
   * this only where the checker has already narrowed the expression to that
   * arm; see docs/ir.md). Refcounted payloads come out retained (+1). */
  | { kind: "unionNarrow"; unionId: string; tag: number; value: IrExpr; type: IrType;
      /** Only GH #171 builds this node (class-unions.ts usesClassUnions). */
      classUnion?: true;
      /** Narrowing assert mode (as on `downcast`): the emitter compares the
       * tag exactly and another member stops with SC9003 or SC9004; the
       * slot's undefined passes as S119 has it. */
      narrowingAssert?: NarrowingAssertMark;
      /** The checked residual (as on `downcast`): the emitter compares the
       * tag exactly, the slot's undefined passes (S119), and another member
       * stops naming the reference and the member assumed. */
      checked?: CheckedNarrowing; loc: SrcLoc }
  /** Discriminant read `r.kind` on a union receiver: every arm is a
   * record/class possessing field `field` with the SAME primitive IR type
   * (f64|string|bool — `type`). Backends switch on the runtime tag and read
   * the field from the concretely-typed payload; string results come out
   * retained (+1). Composes with existing `strEq`/`bin`/`switch` nodes for
   * the narrowing tests themselves. */
  | { kind: "unionDisc"; unionId: string; field: string; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Keyed read `r.f` / `r[k]` on a union receiver whose arms answer
   * DIFFERENT (but joinable) types — the unionDisc generalization for
   * index-signature and optional-chain shapes (`env.PORTLESS_PORT` on
   * `ProcessEnv | Record<string, string>`, the tail read of
   * `loaded?.config.script`). `key` is a string-typed expression (a strLit
   * for dot access), evaluated ONCE before the tag switch. `type` is the
   * JOIN of the per-arm answers (each arm's declared answer is `type`
   * itself or one of its arms). Per arm, the backend answers: a record arm
   * with the key as a DECLARED field (literal keys only) reads the slot
   * and wraps into `type` when needed; a record arm with an index
   * signature goes through the per-(shape, type) keyed-read helper (the
   * recordKeyGet machinery — missing keys yield the undefined arm of
   * `type`, or trap when `type` has none, the same policy as the
   * single-record read); a UNIT arm (undefined/null — reachable only
   * through optional-chain tails, where JS answers undefined) yields the
   * interned undefined arm of `type`. The receiver and key are borrowed;
   * refcounted results are owned (+1). Never throws (a smuggled miss
   * traps in the helper). */
  | { kind: "unionKeyGet"; unionId: string; key: IrExpr; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Union tag test: true iff `value`'s runtime tag equals `tag` (negated:
   * differs). The narrowing test for UNIT arms — the frontend lowers
   * `v === undefined` / `v !== null` on a union-typed v here (tsc's
   * control-flow narrowing then types the branches, and reads inside them
   * bridge via unionNarrow as usual). Composes like unionDisc: the result
   * is a plain bool for if/while/ternary/! to consume. The union operand is
   * an ordinary borrowed temp; no ownership changes. */
  | {
      kind: "unionIsTag";
      unionId: string;
      tag: number;
      negated: boolean;
      value: IrExpr;
      type: IrType;
      /** Only GH #171 builds this node (class-unions.ts usesClassUnions). */
      classUnion?: true;
      loc: SrcLoc;
    }
  /** `===`/`!==` between two values of the SAME union: JS-exact strict
   * equality of the ARM values via a per-union interned helper — different
   * tags are never equal (distinct types, and null !== undefined), unit
   * arms of equal tag are equal, f64 arms compare with C `==` (NaN !== NaN,
   * +0 === -0), string arms compare bytes, bool arms compare values, and
   * ref arms (arrays, records, objects, functions, maps, sets, ...) compare
   * POINTER IDENTITY — exactly JS object equality. A union-vs-plain-arm
   * comparison (`u === "text"`) arrives here after the frontend wraps the
   * plain side (payload identity is preserved by the wrap, so ref-arm
   * semantics stay JS-exact). Operands are borrowed; result is a plain
   * bool. `negated` is the `!==` spelling. `sameValue` upgrades the f64
   * arm's compare from `===` to SameValue (NaN equals NaN, +0 differs
   * from -0) — the Object.is lowering; every other arm's compare is
   * shared between the two semantics. */
  | {
      kind: "unionEq";
      unionId: string;
      negated: boolean;
      sameValue: boolean;
      left: IrExpr;
      right: IrExpr;
      type: IrType;
      loc: SrcLoc;
    }
  /** Backend-special-cased operations. console.log: f64/string/bool args,
   * void. console.error (console.warn lowers here too — Node's warn IS
   * error): the same args and formatting, written to STDERR; stdout
   * flushes first so merged (2>&1) output keeps source order.
   * promise.race: every arg is a PROMISE (the array literal's
   * entries, lowered individually — the array never materializes), the
   * type is the checker's combined result promise; the backend emits a
   * fresh promise plus one scr_promise_race_add per entry with an
   * interned per-(entry-inner → result-inner) adapter (raceAdapterFor) —
   * same-type entries share the runtime's copy adapter, arm entries wrap
   * into the result union, sub-union entries re-tag arm-wise. First
   * settle wins; rejections copy raw and count handled on the entry.
   * promise.reject: one %Error-rooted arg (the reason — rejection
   * payloads share the thrown-Error representation), type is the
   * context-named result promise; the backend mints a fresh promise and
   * rejects it through the exception cell (scr_throw_obj +
   * scr_promise_reject_pending), so the result enters the unhandled
   * ledger until observed, exactly like a reject() call.
   * promise.resolve: zero args (Promise<void>) or one PLAIN value of the
   * result's inner type (promise arguments never reach here — the
   * frontend returns them as-is, the spec's native-promise identity;
   * thenables and promise-armed unions fence); the backend mints a fresh
   * promise and fulfills it immediately per the inner kind. */
  | { kind: "intrinsic"; name: "console.log" | "console.error" | "promise.race" | "promise.all" | "promise.allSettled" | "promise.reject" | "promise.resolve" | "module.await"; args: IrExpr[]; type: IrType; loc: SrcLoc }
  /** Standard-library call (`process` members, node:fs functions). `fn` is a
   * closed union; arg/result types are fixed per member (validated against
   * LIB_FN_SIGS). Property READS (`process.argv`, `process.platform`) are
   * zero-arg libCalls. Args are BORROWED by the operation (frame temps
   * release at statement end); refcounted results come back owned (+1) —
   * `process.argv` returns +1 on ONE interned array (JS identity:
   * `process.argv === process.argv` is true; mutations persist across
   * reads), everything else is fresh. fs.* members can throw (catchable
   * string payloads formatted like Node's messages) — backends must consult
   * the may-throw seed set (MAY_THROW_LIB_FNS) in their analysis and emit
   * pending checks; process.* members never throw. `process.exit` flushes
   * stdout and terminates the process without running exit handlers.
   * `fmtS` (GH #134, insp.dynS only): the call is util.format's `%s`
   * specifier, which String()s an object with a user-defined toString;
   * a plain console argument (no flag) always inspects. Backends without
   * the object protocol may ignore it. */
  | { kind: "libCall"; fn: IrLibFn; args: IrExpr[]; fmtS?: true; type: IrType; loc: SrcLoc }
  /** `JSON.stringify(v)` — type-DIRECTED serialization: `value`'s static IR
   * type must be JSON-safe (f64/string/bool/record/array/union of those,
   * recursively — validated), and backends emit one serializer per type used
   * in stringify position (interned, like the array-HOF desugars) instead of
   * walking any runtime tag. Output is Node-compatible byte-for-byte with
   * ONE documented divergence: record fields serialize in canonical (sorted)
   * order, not insertion order (SEMANTICS.md). NaN/±Infinity stringify as
   * `null` and -0 as `0`, exactly like JS; a record field holding the
   * undefined arm of its union (an optional field) is DROPPED from the
   * output — Node's rule for undefined-valued properties. The value is
   * BORROWED; the result string is owned (+1). Never throws. */
  | { kind: "jsonStringify"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** The dynamic-boundary check — a CHECKED cast `dynValue as T`: validate
   * the dyn value's JSON dyn against `type` (a non-dyn, JSON-representable
   * IR type) and BUILD the typed value (+1), or THROW a catchable
   * TypeError-flavored, path-annotated string ("TypeError: expected number
   * at $.items[2].price, got string") through the exception cell. Semantics:
   * numbers/strings/bools match strictly (no coercions); records are
   * WIDTH-TOLERANT (extra JSON keys are ignored — this is check-and-extract,
   * not shape equality; missing or wrong-typed fields throw, EXCEPT that a
   * missing key for an undefined-armed union field — an optional field —
   * builds the interned undefined arm instead); arrays check every element;
   * unions try arms in canonical order and the first FULL match wins (no
   * match → throw; an undefined arm matches no dyn value); JSON null matches
   * exactly the nullT arm of a union target (bare null targets cannot
   * exist). MAY THROW:
   * backends' may-throw analyses must treat it like a `throw` statement.
   * The dyn operand is borrowed; the result is owned (+1). This is
   * scriptc-specific behavior — JS `as` never checks (SEMANTICS.md
   * documents it as the headline divergence: a lying cast throws instead of
   * corrupting memory). */
  | { kind: "dynCheck"; value: IrExpr; type: IrType; loc: SrcLoc }
  /** Static → island marshal (--dynamic builds only). `value`'s type is
   * f64/string/bool (marshaled by value) or a JSON-safe composite
   * (record/array/union — marshaled as a DEEP COPY through the emitted
   * type-directed JSON serializer and the engine's JSON parser; the
   * aliasing divergence is documented in SEMANTICS.md). Result is an
   * owned (+1) jsval; the operand is borrowed. Never throws. */
  | { kind: "jsMarshal"; value: IrExpr; /** A function value only (U1a): the spelling of the binding it is marshaled from — the box's `name` (S020), as dynFrom carries it. */ fnName?: string; /** As dynFrom's. */ srcText?: string; fnProto?: number; fnLength?: number; /** GH #138: a bytes<u8> value the checker types as a Buffer (dynFrom's `isBuffer`). */ isBuffer?: true; type: IrType; loc: SrcLoc }
  /** An operation on island values (--dynamic builds only), executed by
   * the embedded engine with JS-exact semantics (coercions come from
   * pinned prelude closures, not C reimplementations). `args` are
   * jsval-typed and borrowed. Result `type` per op: arithmetic
   * (add/sub/mul/div/mod/pow), unary neg/plus, getProp/getIdx,
   * callMethod/callFn/globalGet → jsval (+1); comparisons
   * (lt/le/gt/ge/eq/neq), truthy, not → bool; typeof, toStr → string (+1);
   * setProp/setIdx → void. `name` carries the property/method identifier
   * for getProp/setProp/callMethod/globalGet, absent otherwise. MAY THROW
   * (engine
   * exceptions bridge into the exception cell, catchably) — backends'
   * may-throw analyses must seed on every jsOp like a `throw`. */
  | {
      kind: "jsOp";
      op: IrJsOp;
      name?: string;
      /** callMethod and callFn: V8's rendering of the callee (`o.zz`,
       * `o[16]`, `num`, board #243 review), for "<x> is not a function"
       * where the backend builds that text itself; absent when the source
       * has no rendered form (the backend then names the method, or the
       * callee binding). */
      spelling?: string;
      /** callFn only (GH #133, the element call `handlers[0](4)`): the
       * callee (args[0]) is a keyed read (`keyedReadRecv`) and the call
       * runs with `this` bound to that read's receiver, which evaluates
       * once (the validator checks the shape). */
      recvThis?: true;
      /** arrLit only (GH #214 H3, undefSlots modules only): the ascending
       * positions of the result that are HOLES (elisions); `args` fill
       * the other positions in order — dynArrLit's `holes`. */
      holes?: readonly number[];
      args: IrExpr[];
      type: IrType;
      loc: SrcLoc;
    }
  /** Island → static validated exit (--dynamic builds only): `value` is
   * jsval-typed, `type` is the static target. STRICT for primitives (a
   * non-number refuses to exit as number — no coercion); composite
   * targets round-trip through the engine's JSON.stringify and the
   * existing dynCheck walker for the target (width-tolerant records,
   * path-annotated failures — identical semantics to `dyn as T`). MAY
   * THROW a catchable TypeError-shaped string. The operand is borrowed;
   * the result is owned (+1) for refcounted targets. */
  | { kind: "jsExit"; value: IrExpr; type: IrType; fresh?: true; loc: SrcLoc }
  /** A typed composite (array, tuple or record) shared INTO the island as
   * a live VIEW (unit H, SEMANTICS.md S115) — no copy. `value` is the
   * static composite (borrowed; it is the view's identity: two views of
   * one static value are one island value); `fns` are island functions
   * (jsMarshal'd closures over `value`) the view's operations call — for
   * an array or tuple [len(), get(i), set(i, v), truncate(n)], for a
   * record [keys(), get(k), set(k, v)]; `typeKey` names the static type
   * (jsUnview's check). Result: an island value (+1). May throw (an
   * engine surprise minting the view). */
  | { kind: "jsView"; value: IrExpr; typeKey: string; record: boolean; label: string; fns: IrExpr[]; type: IrType; loc: SrcLoc }
  /** The reverse of jsView: an island value that IS a view of a `type`
   * static value (same typeKey) answers that static value itself (+1); any
   * other value throws the catchable named TypeError carrying `what`. */
  | { kind: "jsUnview"; value: IrExpr; typeKey: string; what: string; type: IrType; loc: SrcLoc;
      /** A CLASS slot (type is object:C): the view's token must be an
       * instance of C or a subclass (a class-instance view, class-views.ts),
       * not a view of exactly typeKey. */
      classTest?: true }
  /** Is the dynamic value a class-instance VIEW whose instance is a
   * `className` (subclasses included)? `type` is bool; never throws. The
   * dynamic side of `v instanceof C` for a program class C (class-views.ts). */
  | { kind: "jsViewOfClass"; value: IrExpr; className: string; type: IrType; loc: SrcLoc }
  /** Unit U2b (docs/design/dynamic-values.md §4.3 step 2): does the island
   * value `value` fit the typed composite `target` EXACTLY — every record
   * holding exactly its type's keys, in the order the typed record lists
   * them, every value of the declared kind — so that a typed copy of it
   * cannot be told from it? `type` is bool. Never throws, never copies.
   * `lenient`: declared keys may be missing (S119 holds them as undefined,
   * printed as Node prints the missing key); no undeclared key, order kept.
   * `width` (with lenient, a record target only): a top-level key the type
   * does not declare is skipped rather than failing — the copy is a NEW
   * object built from a fresh literal (S125: a spread a plain function
   * returns), so dropping it is #148's judgement, not this test's; nested
   * values stay exact.
   * WasmGC lanes only. */
  | { kind: "jsFits"; value: IrExpr; target: IrType; type: IrType; lenient?: true; width?: true; loc: SrcLoc }
  /** Island → static PROMISE bridge (--dynamic builds only): `value` is a
   * jsval whose declared type is Promise<T> (a package call's promise —
   * it lives in the engine); the result is a fresh pending static promise
   * the engine promise settles. `type` is promise-of-jsval (the settled
   * engine value crosses as a retained handle; typed uses exit like any
   * jsval) or promise-of-void (T mapped to void — nothing to carry).
   * Fulfillment wakes parked awaiters through the ready queue; rejection
   * crosses like a bridged exception (engine Errors become real static
   * Errors) and re-throws at the await or enters the unhandled ledger.
   * Bridging one engine promise twice makes two independent static
   * observers of the same settlement — semantically equivalent to two
   * independent `.then()`/`await` subscriptions on one Node promise
   * (each observer gets its own reaction, both see the same eventual
   * outcome), so this is NOT a registered divergence — no SEMANTICS.md
   * entry covers it because there is nothing to register; the wasm
   * backend's jsBridgePromise (increment 21 stage C) mints an
   * independent destination promise and reaction per bridge, verified
   * against this reading. Operand borrowed; result +1. MAY THROW
   * only on an engine-level surprise minting the subscription — backends
   * seed may-throw and emit the pending check like other island ops. */
  | { kind: "jsBridgePromise"; value: IrExpr; type: IrType; loc: SrcLoc };

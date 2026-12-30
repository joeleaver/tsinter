/* String and regex intrinsics, template strings, arrays, bytes, maps and
 * sets: the IrExpr members from "strIntrinsic" to "setIntrinsic". One family
 * of the IrExpr union (../expr.ts), which is the union of its families, each
 * a contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. */
import type { IrStrIntrinsicMethod, IrRegexIntrinsicMethod, IrArrIntrinsicMethod, IrBytesIntrinsicMethod, IrMapIntrinsicMethod, IrSetIntrinsicMethod } from "../intrinsics.js";
import type { IrBytesKind, IrBytesResultKind, IrType, SrcLoc } from "../types.js";
import type { IrExpr } from "../expr.js";

export type IrExprBuiltin =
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
      /** Lowering only: `undefOob` is "at" once this index, made from a
       * tuple's length, settles to a whole constant. */
      wholeIndex?: IrExpr;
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
      /** The elements are this tuple's, read in place of the array it is to
       * JavaScript: the literal becomes the tuple itself where its shape
       * `opens` (frontend tuple-open-pass.ts, which drops the mark
       * otherwise). */
      sameTuple?: IrExpr;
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
  | { kind: "arrayGet"; arr: IrExpr; index: IrExpr; known?: true; type: IrType; loc: SrcLoc }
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
   * The source is BORROWED; the result is owned (+1). `bytesKind` is what the
   * program gets for it in Node: `new Uint8Array(n)` and `Buffer.alloc(n)`
   * are the same construction otherwise. */
  | { kind: "bytesNew"; source: IrExpr | null; bytesKind: IrBytesKind; type: IrType; loc: SrcLoc }
  /** Typed-array/Buffer method or property on a bytes receiver — see
   * IrBytesIntrinsicMethod for the surface and conventions. Methods in
   * MAY_THROW_BYTES_METHODS raise catchable RangeErrors (may-throw
   * seeds); `get` traps on invalid indices instead (the array runtime's
   * discipline — never catchable). `bytesKind` is what the program gets for
   * the result, on the two methods whose result is not always of one class:
   * `dataViewNew` (a DataView, or the Buffer of `Buffer.from(x.buffer)`) and
   * `slice` (the receiver's class, or toSorted's Uint8Array). */
  | {
      kind: "bytesIntrinsic";
      method: Exclude<IrBytesIntrinsicMethod, "dataViewNew" | "slice">;
      receiver: IrExpr;
      args: IrExpr[];
      bytesKind?: undefined;
      /** `get`: its receiver may be missing, tested once the index has run.
       * `setFrom`, `setFromArray`, `writeStr`: their source may, tested behind
       * the numbers (backend/shared/missing/). */
      checked?: number[];
      type: IrType;
      loc: SrcLoc;
    }
  | { kind: "bytesIntrinsic"; method: "dataViewNew"; receiver: IrExpr; args: IrExpr[]; bytesKind: IrBytesKind; type: IrType; loc: SrcLoc }
  | { kind: "bytesIntrinsic"; method: "slice"; receiver: IrExpr; args: IrExpr[]; bytesKind: IrBytesResultKind; type: IrType; loc: SrcLoc }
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
   * while the depth is nonzero). The receiver is borrowed. `checked` (set by
   * backend/shared/missing/add-presence.ts, on a weak map's `set`): the
   * operands that may be missing, tested once all have run. */
  | {
      kind: "mapIntrinsic";
      method: IrMapIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      checked?: number[];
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
   * strings); there is no iterValue. The receiver is borrowed. `checked`: as a
   * mapIntrinsic's, on a weak set's `add`. */
  | {
      kind: "setIntrinsic";
      method: IrSetIntrinsicMethod;
      receiver: IrExpr;
      args: IrExpr[];
      checked?: number[];
      type: IrType;
      loc: SrcLoc;
    };

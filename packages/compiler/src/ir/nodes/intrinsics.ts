/* Intrinsic method names: arrays, maps, sets, strings, bytes and
 * regexes, with the may-throw sets of the array and bytes methods. */

/* ── expressions ───────────────────────────────────────────────────────── */

/** The complete array method/property surface (mirrors ambient/scriptc.d.ts).
 * `map`/`filter`/`forEach` are NOT here: the frontend desugars them to
 * synthetic loop functions over existing nodes (see docs/ir.md). */
/** `slice` is JS-exact shallow copy (ToIntegerOrInfinity indices, negatives
 * from the end, clamping; omitted args omitted from `args` — backends fill
 * 0 / +Infinity, the strIntrinsic convention); ref elements retain into
 * the fresh array. */
export type IrArrIntrinsicMethod =
  | "length"
  | "push"
  | "pushSpread"
  | "pop"
  | "indexOf"
  | "includes"
  | "join"
  | "slice"
  | "shift"
  | "splice"
  /** ES2023 copying methods. `toSpliced` receives [start, deleteCount,
   * itemsArray], with omitted arguments completed by the frontend;
   * `with` receives [index, value] and throws Node's catchable RangeError
   * when the relative index is out of range. */
  | "toReversed"
  | "toSpliced"
  | "with"
  /** The WasmGC lanes' V8 sorts (backend/wasm/sort.ts; the c and llvm lanes keep the
   * lowering's insertion sort and never see these). `sort` and `toSorted` take the
   * comparator, or nothing for the default order (string and number elements only:
   * the lowering passes a comparator for the others). `typedSort` sorts an f64
   * element list as a typed array sorts: the merge sort with a comparator, numeric
   * ascending without. */
  | "sort"
  | "toSorted"
  | "typedSort";

/** Array intrinsics whose runtime implementation can raise a catchable
 * exception (rather than the static tier's deliberate index traps). */
export const MAY_THROW_ARR_METHODS: ReadonlySet<IrArrIntrinsicMethod> = new Set([
  "with",
  "sort",
  "toSorted",
  "typedSort",
]);

/** The Map method/property surface (mirrors ambient/scriptc.d.ts) plus the
 * iteration primitives behind the forEach desugar. `forEach` itself is NOT
 * here — like array map/filter/forEach it desugars in the frontend to a
 * synthetic loop function whose body walks the dense entries array with
 * `iterCount`/`iterLive`/`iterKey`/`iterValue` (indices stay stable under
 * callback mutation because the runtime never compacts between
 * `iterEnter`/`iterExit` — live-iteration semantics, Node-exact). The iter*
 * members are compiler-internal: no ambient declaration reaches them. */
export type IrMapIntrinsicMethod =
  | "get"
  | "set"
  | "has"
  | "delete"
  | "size"
  | "clear"
  | "iterCount"
  | "iterLive"
  | "iterKey"
  | "iterValue"
  | "iterEnter"
  | "iterExit";

/** The Set method/property surface — Map's minus get/set/iterValue (there
 * is no value slot; `add` fills set's role) plus `add`. `forEach` desugars
 * in the frontend exactly like Map's, over the same iteration primitives —
 * iterKey doubles as the element read (JS's Set forEach passes the element
 * as both `value` and `key`). */
export type IrSetIntrinsicMethod =
  | "add"
  | "has"
  | "delete"
  | "size"
  | "clear"
  | "iterCount"
  | "iterLive"
  | "iterKey"
  | "iterEnter"
  | "iterExit"
  /** `[...set]` and friends: drain the live entries into a FRESH elem[]
   * in insertion order (tombstones skipped — the same walk the forEach
   * desugar does, folded into one runtime call; no user code runs during
   * the drain, so live-iteration rules are moot). Receiver borrowed;
   * the array is owned (+1), string elements retained into it. */
  | "toArray";

/** The complete string method/property surface (mirrors ambient/scriptc.d.ts).
 * toLowerCase/toUpperCase are ECMA Default Case Conversion over
 * libunicode's tables (the WasmGC tier's casing-tables.ts).
 * `split` is the STRING-separator form (regex separators are
 * regexIntrinsic), no limit: args[0] the separator, result a fresh +1
 * string[] — the empty separator splits per UTF-16 code unit (astral
 * halves become U+FFFD, divergence 2). `padStart`/`padEnd` take (target
 * length, fill) — the frontend completes an omitted fill to " ", Node's
 * default. `trimStart`/`trimEnd` are trim's one-sided halves. */
export type IrStrIntrinsicMethod =
  | "length"
  | "charCodeAt"
  | "charAt"
  | "indexOf"
  | "includes"
  | "startsWith"
  | "endsWith"
  | "slice"
  | "substring"
  | "repeat"
  | "trim"
  | "trimStart"
  | "trimEnd"
  | "split"
  | "padStart"
  | "padEnd"
  | "toLowerCase"
  | "toUpperCase"
  // isWellFormed()/toWellFormed() — no-ops over the runtime's well-formed
  // storage (lone surrogates became U+FFFD at their producers): constant
  // true and the identity, per spec on well-formed input.
  | "isWellFormed"
  | "toWellFormed"
  // a.localeCompare(b) with no locale (or one whose collation is root's):
  // -1/0/1 by ICU's root collation (SEMANTICS.md S120) — args[0] the other
  // string.
  | "localeCompare"
  // a.localeCompare(b, <root-collation locale>, { sensitivity: "base" }):
  // the same collation at primary strength only (case and accents
  // ignored) — WasmGC lanes only (the frontend refuses it elsewhere).
  | "localeCompareBase"
  // The string iterator's step: the full code-POINT character at a UTF-16
  // index (astral chars come back whole where charAt truncates) — for-of
  // over strings desugars onto it, advancing by the result's length.
  | "cpAt";

/** The typed-array/Buffer method surface (bytesIntrinsic). Receiver/arg
 * conventions (validated): `length`/`byteLength` are property reads → f64;
 * `get` takes one f64 index → f64 (trap on any invalid index, like
 * arrayGet — the write side is the bytesSet STATEMENT); `slice` takes
 * 0–2 f64 relative indices (omitted args are OMITTED from `args`, like
 * strIntrinsic — backends fill start 0 / end +Infinity) → a fresh
 * same-elem bytes COPY; `subarray` takes the same 0–2 f64 relative
 * indices → a same-elem VIEW aliasing the receiver's storage (JS's
 * TypedArray.prototype.subarray; Buffer's slice(), subarray's deprecated
 * Node alias, lowers here too — only plain typed arrays' slice copies);
 * `setFrom` (`dst.set(src, offset?)`) takes a
 * same-elem bytes src and an optional f64 offset (omitted = 0) → void,
 * THROWS Node's RangeError on overflow (may-throw seed); `toString` takes
 * a string encoding arg plus an OPTIONAL 0–2 f64 [start, end) byte window
 * (the frontend completes an omitted encoding to "utf8", fences
 * non-literal/unsupported encodings, and — this is the validated
 * contract, not "one encoding arg only" as an earlier draft of this
 * comment claimed — supplies the receiver's length for an omitted `end`
 * of the 2-arg range form, since an explicit negative end clamps to empty
 * in Node and no in-band sentinel can represent "omitted" safely; u8
 * receivers only) → owned +1 string, never throws; the numeric families (u8
 * receivers only) carry their KIND as args[0], always a strLit the
 * backend maps to the runtime's tag: `readNum` [kind, offset] /
 * `writeNum` [kind, value, offset] cover the fixed widths (kind "u8",
 * "i8", then "u16be"/"u16le"-style width+endian tokens through "f64le");
 * `readNumVar` [kind, offset, byteLength] / `writeNumVar` [kind, value,
 * offset, byteLength] are the variable-width read/writeUIntLE family
 * (kind "ube"/"ule"/"ibe"/"ile"). All four THROW Node's RangeErrors on
 * bad values/offsets/byteLengths (may-throw seeds); writes return
 * offset + width. Receivers and args are BORROWED; refcounted
 * results are owned (+1).
 *
 * The DataView surface rides the same node (DataView maps to bytes<u8> —
 * at runtime a borrowed VIEW aliasing its owner's storage, so no aliasing
 * divergence exists): `byteOffset` is a property read → f64 (0 for owners,
 * the view's offset for a DataView); `dataViewNew` (`new
 * DataView(x.buffer, byteOffset?, byteLength?)`) takes the BYTES value x
 * as the receiver (the frontend peels the syntactic `.buffer`) and 0–2
 * f64 args (omitted args OMITTED, like slice) → a fresh bytes<u8> view
 * retaining x's owner, THROWS Node's RangeErrors on bad indices; the
 * `dvGet*` getters take one f64 byte offset plus, on the multi-byte kinds,
 * an optional bool littleEndian (omitted = big-endian, the JS default) →
 * f64, THROWING Node's constant "Offset is outside the bounds of the
 * DataView" RangeError on any bad offset. `dvGetBigUint64Number`/
 * `dvGetBigInt64Number` are the COMPOSED `Number(view.getBigUint64(...))`
 * lowerings — the bare bigint-returning calls are fenced, the wrapped
 * form converts the 8-byte integer to double exactly as Number(bigint).
 * The `dvSet*` setters mirror the getters: [offset, value] plus the
 * optional bool littleEndian on the multi-byte kinds → void, the same
 * constant RangeError on any bad offset; values coerce JS-exactly
 * (integer kinds by modular truncation, Float32 by double→float
 * rounding). No BIG setters exist — bigint arguments never lower. */
export type IrBytesIntrinsicMethod =
  /** `view.buffer` — the WHOLE storage the view (any elem kind, a DataView
   * included) shares, as an ArrayBuffer value (WasmGC lanes). */
  | "buffer"
  | "length"
  | "byteLength"
  | "get"
  | "slice"
  | "subarray"
  /** Fresh Uint8Array copying methods. `with` takes [index, value] and
   * throws a catchable RangeError for an invalid relative index. */
  | "toReversed"
  | "with"
  /** Uint8Array.prototype.join(separator), with the omitted separator
   * completed to "," by the frontend. */
  | "join"
  /** Drain numeric typed-array elements into a fresh number[]. Used by
   * array spread and typed-array destructuring rest. */
  | "toArray"
  | "setFrom"
  /** `dst.set(src, offset?)` from a plain `number[]` (tuples and array
   * literals arrive as one): [array<f64> src, f64 offset?] → void; each
   * element coerces per the receiver's kind, and Node's RangeError is
   * thrown for a negative or overflowing offset (may-throw seed). */
  | "setFromArray"
  | "toString"
  | "readNum"
  | "writeNum"
  | "readNumVar"
  | "writeNumVar"
  /** The comparison/search/mutation surface (u8 receivers only; see the
   * runtime contract): `equals` [bytes] → bool (never throws);
   * `compareBuf` [bytes, 0-4 f64 index args — omitted args OMITTED,
   * Node skips their validation] → f64, THROWS; `indexOf`/`lastIndexOf`
   * [bytes needle, f64 align (2 = utf16le's even-offset stride), f64
   * byteOffset?] → f64 and `includes` → bool, never throw (byteOffset
   * coerces; omitted = Node's search-everything default); the *Num
   * flavors take [f64 value, f64 byteOffset?] (the value wraps & 0xFF);
   * `fill` [bytes pattern, 0-2 f64s] / `fillNum`
   * [f64, 0-2 f64s] / `fillStr` [string, strLit enc, 0-2 f64s] → the
   * RECEIVER (+1, chaining), THROW; `copy` [bytes target, 0-3 f64s] →
   * f64 copied count, THROWS; `swap16/32/64` [] → the receiver (+1,
   * in-place), THROW; `writeStr` [string, strLit enc, f64 offset, f64
   * length?] → f64 bytes written, THROWS. */
  | "equals"
  | "compareBuf"
  | "indexOf"
  | "lastIndexOf"
  | "includes"
  | "indexOfNum"
  | "lastIndexOfNum"
  | "includesNum"
  | "fill"
  | "fillNum"
  | "fillStr"
  /** TypedArray.prototype.fill on NON-u8 receivers: [f64 value, 0-2 f64
   * relative indices] → the RECEIVER (+1, chaining); the value coerces
   * per element kind (the scr_bytes_set discipline), indices clamp like
   * slice, never throws. u8 receivers keep the Buffer fill family above
   * (same observable number-fill result; Buffer's throwing offset
   * validation). */
  | "fillElem"
  | "copy"
  | "swap16"
  | "swap32"
  | "swap64"
  | "writeStr"
  | "byteOffset"
  /** Is this bytes<u8> value a DataView at run time? → bool. A DataView and
   * a Uint8Array share the type, but only one of them iterates. */
  | "isDataView"
  | "dataViewNew"
  | "dvGetUint8"
  | "dvGetInt8"
  | "dvGetUint16"
  | "dvGetInt16"
  | "dvGetUint32"
  | "dvGetInt32"
  | "dvGetFloat32"
  | "dvGetFloat64"
  | "dvGetBigUint64Number"
  | "dvGetBigInt64Number"
  | "dvSetUint8"
  | "dvSetInt8"
  | "dvSetUint16"
  | "dvSetInt16"
  | "dvSetUint32"
  | "dvSetInt32"
  | "dvSetFloat32"
  | "dvSetFloat64";

/** The bytesIntrinsic methods that can raise a catchable error — backends'
 * may-throw analyses seed on these exactly like a throwing
 * runtime call (backend/shared/runtime-throws.ts). */
export const MAY_THROW_BYTES_METHODS: ReadonlySet<IrBytesIntrinsicMethod> = new Set([
  "with",
  "setFrom",
  "setFromArray",
  "readNum",
  "writeNum",
  "readNumVar",
  "writeNumVar",
  "compareBuf",
  "fill",
  "fillNum",
  "fillStr",
  "copy",
  "swap16",
  "swap32",
  "swap64",
  "writeStr",
  "dataViewNew",
  "dvGetUint8",
  "dvGetInt8",
  "dvGetUint16",
  "dvGetInt16",
  "dvGetUint32",
  "dvGetInt32",
  "dvGetFloat32",
  "dvGetFloat64",
  "dvGetBigUint64Number",
  "dvGetBigInt64Number",
  "dvSetUint8",
  "dvSetInt8",
  "dvSetUint16",
  "dvSetInt16",
  "dvSetUint32",
  "dvSetInt32",
  "dvSetFloat32",
  "dvSetFloat64",
]);

/** The regex operation surface. Receiver/arg conventions (validated):
 * `test` takes a regex receiver and one string arg (bool result); `source`
 * and `flags` are property reads on a regex receiver (owned string result);
 * `replace`/`replaceAll`/`split` take a STRING receiver with args[0] the
 * regex and (for the replaces) args[1] the replacement template. A
 * FUNCTION replacement lowers through `collect`/`collectAll` plus a lifted
 * loop the frontend builds (lowering/regex/replace.ts), so no backend calls user
 * code from inside a match. `replaceAll` THROWS Node's TypeError when the
 * regex lacks /g (catchable, every lane). `split` SPLICES capture groups'
 * values into the result on every lane (S066). Backends' may-throw
 * analyses seed on `replaceAll`, `split`/`splitLimit`, `matchAll`/
 * `matchAllInto` and `collectAll` like a `throw` (split no longer throws —
 * a harmless over-approximation). */
/** `match` takes a STRING receiver with args[0] the regex and produces the
 * PROGRAM-DEPENDENT `string[] | null` union: Symbol.match — for a
 * non-global regex the matched slice [whole, ...captures] (RegExpBuiltinExec,
 * lastIndex-aware when sticky), for a global one every whole match — wrapped
 * into the array arm, or the interned null-arm instance for no match. A
 * NONPARTICIPATING capture holds Node's undefined in an undefSlots module
 * (the WasmGC lanes) and "" elsewhere (SEMANTICS.md S064). Never throws. */
export type IrRegexIntrinsicMethod =
  | "test"
  | "match"
  /** `s.matchAll(re)` — every match as its honest string[] slice (match's
   * rule), drained EAGERLY into a fresh string[][]: the lazy iterator is
   * unobservable across the lowered surface (strings are immutable; the
   * spec clones the regex at the call, so lastIndex games can't reach the
   * drain either). Non-global regexes THROW Node's exact TypeError
   * (catchable — replaceAll's stance). */
  | "matchAll"
  /** matchAll's companion-index form (the for-of-over-matchAll desugar):
   * args[1] is a number[] the drain ALSO fills with each match's UTF-16
   * start index — the row's `.index`, always present (every drained row
   * matched). Same result and throw contract as matchAll. */
  | "matchAllInto"
  /** GH #656: the regex's capture names, one per capture group after the
   * whole match (entry k names capture k+1; "" for an unnamed one), or an
   * empty array when the pattern has no named group — what a match's
   * `groups` object is built from when the pattern is not known at compile
   * time (regex/match-extras.ts). Receiver the regex, no args. Never
   * throws. */
  | "groupNames"
  /** `s.search(re)` — the first match's UTF-16 index, or -1. Symbol.search
   * neither reads nor writes lastIndex (a fresh exec from position 0), so
   * no g/y fence applies: /g is irrelevant and /y anchors at 0 — exactly
   * Node. Never throws. */
  | "search"
  | "source"
  | "flags"
  | "replace"
  | "replaceAll"
  | "split"
  /* ── Board #301: the regex value carries lastIndex (mutable state). ──
   * Every method above now follows the spec's lastIndex rules on every
   * lane: test/match/exec read ToLength(lastIndex) on a global or sticky
   * regex and store the match end (or 0); match on a GLOBAL regex returns
   * every whole match (string[] | null — the same IR shape); replace and
   * replaceAll reset a global regex's lastIndex to 0; matchAll starts at
   * the regex's lastIndex without writing it; split and search leave it
   * alone. */
  /** `s.match(re)` that also fills args[1] (a number[], cleared first)
   * with the match's capture positions — 2 per capture (start, end), -1
   * for a capture that did not participate; left EMPTY for a global
   * regex's every-match form. The `.index` companion of a match result
   * bound to a local. Same result as match. */
  | "matchInto"
  /** `re.exec(s)`: receiver the regex, args[0] the subject; the
   * `string[] | null` union like match (never the every-match form). */
  | "exec"
  /** exec + args[1] the positions companion (matchInto's rule). */
  | "execInto"
  /** `re.lastIndex` (the stored number, unconverted). */
  | "lastIndex"
  /** `re.lastIndex = v`: args[0] the number; void. */
  | "setLastIndex"
  /** The collection phase of `s.replace(re, fn)` (Symbol.replace): every
   * result as its honest row with the GAP before it appended ([whole,
   * ...captures, gap], nonparticipating captures ""), then a final [tail]
   * row (so the caller never slices the subject),
   * args[1] (a number[], cleared first) receiving each row's capture
   * positions (matchInto's layout). The frontend calls the replacer over
   * the rows afterwards. Never throws. */
  | "collect"
  /** collect for `replaceAll`: throws Node's TypeError on a non-global
   * regex first (catchable). */
  | "collectAll"
  /** `s.split(re, limit)`: args[1] is the RAW limit number (backends apply
   * ToUint32, and pick V8's fast or slow split path from the raw value). */
  | "splitLimit"
  /** `s.replace(pat, tpl)` / `s.replaceAll(pat, tpl)` with a STRING
   * pattern: receiver the subject, args [pattern, template]; the template
   * runs GetSubstitution ($$, $&, $`, $' — a string pattern has no
   * captures). No regex involved; they live with the regex runtime for its
   * GetSubstitution. Never throw. */
  | "strReplace"
  | "strReplaceAll"
  /** A STRING pattern's collection for a function replacer (replace /
   * replaceAll): receiver the subject, args [pattern, positions]; rows
   * [match, gap] per occurrence, then a final [tail] row (collect's
   * layout). Never throw. */
  | "strCollect"
  | "strCollectAll";

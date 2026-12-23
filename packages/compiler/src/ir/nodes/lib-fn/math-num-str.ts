/* Math, number formatting and parsing, and string helpers: the IrLibFn
 * members from "math.maxArr" to "num.sameValue". One family of the IrLibFn
 * union (../lib-fn.ts), which is the union of its families, each a contiguous
 * run of the members in their original order. Internal: the ir barrel does
 * not re-export this module, so the family's name is not part of the public
 * `ir` namespace. Member prefixes, in order of first appearance: math, fs,
 * dyn, num, str, regexp. */

export type IrLibFnMathNumStr =
  /** `Math.max(...xs)` / `Math.min(...xs)` over one spread number[]:
   * the JS fold exactly — any NaN element poisons the result, ±0 order by
   * the JS comparison (max prefers +0, min prefers -0), and the empty
   * array yields -Infinity / +Infinity like the zero-argument calls.
   * Borrows the array; never throws. */
  | "math.maxArr"
  | "math.minArr"
  /** `fs.readdirSync(path, { withFileTypes: true })` — Dirent rows over
   * one readdir pass (a scandir snapshot; DT_UNKNOWN falls back
   * to lstat, Node's getDirents rule). The result type is the call site's
   * interned Dirent record array (name, parentPath, hidden %dtype in
   * libuv's UV_DIRENT encoding) — verified by the frontend; the emitter
   * assembles the rows from the snapshot. OS order, no "."/"..". Throws
   * Node's scandir errno error (may-throw seed set); fresh +1 array. */
  | "fs.readdirTypesSync"
  /** `Math.floor(x)` — C floor() IS the JS operation (NaN/±0/±Infinity
   * pass through bit-exactly). Never throws. */
  | "math.floor"
  /** `Math.min(a, b)` / `Math.max(a, b)` — the two-argument scalar forms,
   * JS-exact like the Arr folds: NaN poisons, max prefers +0 over -0
   * (min the reverse). C fmin/fmax are NOT these (they drop NaN).
   * Never throw. */
  | "math.min"
  | "math.max"
  /** `Math.random()` — a uniform double in [0,1) with the spec's 53-bit
   * granularity, Node's distribution with a deliberately different
   * SEQUENCE (SEMANTICS.md S068): the module seeds V8's xorshift128+ once
   * from a host import and steps it in-module, so a sequence CAN be
   * pinned against `node --random-seed=N`. (The c and llvm lanes, deleted
   * at N4, drew from arc4random_buf per call.) Never throws. */
  | "math.random"
  /** Math.abs (C fabs — IS the JS operation) and Math.round
   * (ECMA half-toward-+Infinity via floor and a fraction comparison that is
   * exact except on (-0.5, 0), where the rounded fraction stays at or above
   * 0.5 and so cannot cross the `< 0.5` branch — C round() is
   * half-away-from-zero and floor(x+0.5) drifts at the epsilon boundary).
   * Borrow nothing; never throw. */
  | "math.abs"
  | "math.round"
  /** Math.trunc / Math.ceil — C trunc()/ceil() ARE the JS operations
   * (NaN/±0/±Infinity pass through bit-exactly; ceil(-0.5) is -0 in IEEE
   * round-toward-+Infinity exactly as ECMA says). Static like floor —
   * they are ask-4's wholeness-discharge operators, so the library
   * inference needs them compiled, not island-served. Never throw. */
  | "math.trunc"
  | "math.ceil"
  /** The rest of Math, static on every lane (SEMANTICS.md S100), each the
   * JS operation over already-ToNumber'd arguments, bit for bit as Node
   * computes it:
   *  - the twenty transcendentals (math.atan2 takes y, x) are V8 13.6's
   *    src/base/ieee754.cc, vendored once (packages/runtime/vendor/
   *    v8-ieee754): the WasmGC tier compiles it with csubset.ts
   *    (ieee754.ts);
   *  - math.pow is `**` (V8's math::pow: scr_js_pow / %w.jsPow, S079);
   *  - math.hypot takes ANY number of f64 arguments (V8's math.tq
   *    MathHypot; zero answers 0);
   *  - sqrt, sign, fround, f16round, clz32 (over ToUint32) and imul (over
   *    ToInt32) are V8's one-operation builtins.
   * Never throw. */
  | "math.acos" | "math.acosh" | "math.asin" | "math.asinh" | "math.atan" | "math.atanh"
  | "math.atan2" | "math.cbrt" | "math.cos" | "math.cosh" | "math.exp" | "math.expm1"
  | "math.log" | "math.log1p" | "math.log2" | "math.log10" | "math.sin" | "math.sinh"
  | "math.tan" | "math.tanh"
  | "math.pow" | "math.hypot" | "math.sqrt" | "math.sign" | "math.fround" | "math.f16round"
  | "math.clz32" | "math.imul"
  /** ECMA-262 ToNumber over a checked-dynamic value (a Math member's `any`
   * argument, board #263): primitives convert directly, an object runs
   * OrdinaryToPrimitive (number hint) over its OWN valueOf/toString
   * members -- calling them, so it MAY THROW (their throw, or Node's
   * "Cannot convert object to primitive value") -- and every other kind
   * converts its string form (S015). Borrows. */
  | "dyn.toNumber"
  /** `Number(value)` over a checked-dynamic value (ECMA-262 21.1.1.1):
   * ToNumeric -- the number-hint ToPrimitive, so it MAY THROW like
   * dyn.toNumber -- then a BigInt answer (the value itself or an object's
   * valueOf/toString result) is its nearest double, where ToNumber throws.
   * A symbol is ToNumber's TypeError. Borrows. */
  | "dyn.numberCall"
  /** dyn.argNumber(d, own): dyn.toNumber over a `() => void` function's
   * result, an argument of a library method (SEMANTICS.md S083). A value
   * with no dynamic form converts as its view says (jsView `number`), and a
   * function is NaN unless `own`, true where the program defines a
   * conversion a function may have. MAY THROW. Borrows. */
  | "dyn.argNumber"
  /** dyn.textless(d): whether ToString of `d` stops by name because this
   * build has no text for it: a function whose source is not kept (S019), or
   * a value with no dynamic form (jsView `opaque`). Borrows. */
  | "dyn.textless"
  /** The static global parsers/tests. num.parseInt is
   * ECMA-262 19.2.5 exactly — JS whitespace, sign, ToInt32 radix (the
   * frontend completes an omitted radix to 0 = the spec's "undefined":
   * base 10 with the 0x hex escape), longest digit prefix, and the exact
   * mathematical value correctly rounded (u64 fast path, bignum beyond —
   * overflow is ±Infinity). num.isNaN is the NaN self-test on an
   * already-number argument (tsc pins the argument to number, so no
   * ToNumber coercion exists to model). Borrow; never throw. */
  | "num.parseInt"
  | "num.isNaN"
  /** ES parseFloat: the longest StrDecimalLiteral prefix
   * of the trimmed input (no hex, "Infinity" exact-case), NaN when none —
   * ECMA-262 19.2.4 over a string argument (non-string arguments keep the
   * fence: Node would ToNumber-coerce). Borrows; never throws. */
  | "num.parseFloat"
  /* ToNumber(string) — ECMA-262 7.1.4.1 StringToNumber:
   * trim the JS StrWhiteSpace set, empty/whitespace-only → +0, then the
   * whole span must be one StrNumericLiteral — signed decimal (Infinity
   * included, strtod-over-validated-span correct rounding) or unsigned
   * 0x/0o/0b (exact value, nearest-even; signed forms are NaN) — with
   * any trailing garbage answering NaN. Number(aString), unary + on
   * strings, and util.format %d over strings lower here. Borrows; never
   * throws. */
  | "num.fromString"
  /** The static URI component codecs, ECMA-262 Encode/
   * Decode with the component sets over the runtime's UTF-8 strings.
   * str.encodeUriComponent percent-encodes every byte outside the
   * unreserved component set (ALPHA/DIGIT/- _ . ! ~ * ' ( )) as uppercase
   * %XX — the spec's per-code-point UTF-8 encoding IS a byte scan here —
   * and never throws (the spec's URIError case is an unpaired surrogate,
   * which cannot exist in well-formed UTF-8). str.decodeUriComponent
   * decodes %XX escapes bytewise (raw non-escape bytes copy through) and
   * requires the escaped bytes to form strictly valid UTF-8 (overlong
   * forms, surrogate code points, and >U+10FFFF refused, per UTF8-decode
   * without replacement); bad hex or an invalid sequence THROWS the
   * spec's URIError ("URI malformed"), catchable. Borrow; results +1. */
  | "str.encodeUriComponent"
  | "str.decodeUriComponent"
  /** RegExp.escape (ES2025): per-code-point EncodeForRegExpEscape —
   * leading ASCII alphanumeric hex-escapes, syntax characters and '/'
   * take a backslash, other punctuators/whitespace/line terminators
   * hex-escape, the rest passes through. Total; borrows; result +1. */
  | "regexp.escape"
  /** encodeURI: the same Encode() keeping the reserved set and '#'
   * unescaped — total like the component encoder. Borrow; result +1. */
  | "str.encodeUri"
  /** The WHATWG base64 globals, Node-global since v16.
   * Arguments are borrowed dyn values — WebIDL ToString runs in the
   * runtime over the dyn kind (String(null) is "null": the html spec's
   * coercion, which Node's atob(null) exercises). str.atob decodes
   * forgiving-base64 (ASCII whitespace stripped, %4==0 strips up to two
   * '=', %4==1 refuses, leftover bits discarded) into the latin1 code
   * points as a string; a malformed input THROWS the catchable
   * DOMException InvalidCharacterError ("The string to be decoded is not
   * correctly encoded."). str.btoa encodes the string's code points as
   * base64; any code point over U+00FF THROWS InvalidCharacterError
   * ("Invalid character"). str.b64Missing is the zero-argument call of
   * either: always throws Node's TypeError [ERR_MISSING_ARGS] "The
   * \"input\" argument must be specified". Results +1. */
  | "str.atob"
  | "str.btoa"
  | "str.b64Missing"
  /** Number.prototype formatters, JS-exact:
   * num.toExponential is toExponential() with the spec's "as many digits
   * as necessary"; num.toFixed0 is the non-throwing omitted-argument
   * toFixed() fast path; num.toFixed implements an explicit fractionDigits
   * with exact binary-value rounding and THROWS RangeError outside 0..100.
   * Successful results +1. */
  | "num.toExponential"
  /** Number.prototype.toString(radix) of a finite nonzero number for an
   * integral radix in [2, 36] (the frontend handles the rest): V8's
   * DoubleToRadixStringView, digit for digit. */
  | "num.toRadix"
  | "num.toFixed0"
  | "num.toFixed"
  /** Object.is over two numbers — the spec's SameValue on doubles: NaN
   * equals NaN, +0 differs from -0, everything else is `===`. Plain bool
   * result; never throws. (Union-armed operands take unionEq's sameValue
   * flag instead — this is the both-f64 fast path.) */
  | "num.sameValue";

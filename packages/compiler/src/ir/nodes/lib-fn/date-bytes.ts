/* Number statics, Date, ArrayBuffer, tty, String statics and TextDecoder: the
 * IrLibFn members from "number.isFinite" to "text.decode". One family of the
 * IrLibFn union (../lib-fn.ts), which is the union of its families, each a
 * contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. Member prefixes, in order of first appearance:
 * number, date, ab, fs, process, undef, string, text. */

export type IrLibFnDateBytes =
  /** The Number statics with a static implementation: one
   * f64 arg → bool, JS-exact BY CONSTRUCTION — Number.isFinite/isNaN/
   * isInteger/isSafeInteger never coerce, and the frontend routes only
   * f64-typed arguments here (other static types fence). None throws. */
  | "number.isFinite"
  | "number.isNaN"
  | "number.isInteger"
  | "number.isSafeInteger"
  /** Date, the composed slice. Date VALUES have no
   * representation — exactly `Date.now()` and the composed
   * `new Date(ms?).toISOString()` forms lower. date.now is Node's integer
   * milliseconds since epoch (never throws); date.toISOString formats one
   * f64 millisecond time value with Node's exact rules (UTC,
   * YYYY-MM-DDTHH:mm:ss.sssZ, expanded ±YYYYYY years outside 0–9999,
   * ToInteger truncation of fractional ms) and THROWS Node's "Invalid
   * time value" RangeError on NaN / out-of-range input (may-throw seed).
   * Results: f64 / owned (+1) string. */
  | "date.now"
  | "date.toISOString"
  /** The composed `new Date(dateString).getTime()` read: one borrowed
   * string, f64 milliseconds since epoch. The parsed grammar is BOUNDED
   * (documented divergence — V8's parser accepts far more): the ASN.1
   * validity shape X509Certificate.validFrom/validTo answer ("Jul  1
   * 00:00:00 2026 GMT" — the portless cert-expiry read), and ECMA's own
   * date-time string format (YYYY-MM-DD[THH:mm[:ss[.sss]]][Z|±HH:MM] —
   * date-only forms are UTC, exactly the spec). Anything else is NaN,
   * Node's invalid-date getTime. Never throws. */
  | "date.parseGetTime"
  /** `new Date(x).getTimezoneOffset()` composed: the f64 instant's host
   * zone offset in minutes west of UTC (V8's integer truncation, never
   * -0); NaN for an invalid date. Never throws. */
  | "date.tzOffsetMin"
  /** ArrayBuffer values (docs/design/arraybuffer.md; WasmGC lanes):
   * `ab.new` [f64 n] -> arraybuffer — ToIndex(n) zeroed bytes, THROWS
   * Node's "Invalid array buffer length" RangeError; `ab.byteLength`
   * [arraybuffer] -> f64; `ab.slice` [arraybuffer, f64 start, f64 end] ->
   * arraybuffer, a fresh copy over relative/clamped indices (an omitted
   * start is 0, an omitted end +Infinity). `ab.view` [arraybuffer, f64
   * byteOffset, bool hasLength, f64 length] -> bytes<elem of the result
   * type> — `new T(ab, byteOffset?, length?)`, a view sharing ab's
   * storage, V8's RangeErrors; `ab.bufferFrom` [same] -> bytes<u8> —
   * `Buffer.from(ab, byteOffset?, length?)`, Node's fromArrayBuffer;
   * `ab.asView` [arraybuffer] -> bytes<u8> — the whole buffer as a u8 view
   * (the DataView construction's receiver). */
  | "ab.new"
  | "ab.byteLength"
  | "ab.slice"
  | "ab.view"
  | "ab.bufferFrom"
  | "ab.asView"
  /** Census item 10, PR 2 (WasmGC lanes; backend/wasm/dyn-typed-ctor.ts):
   * `typed.ctor` [strLit name] -> dyn — Uint8Array, Uint32Array,
   * Int32Array, Float32Array or Float64Array read as a VALUE: the one interned
   * constructor box a typed array's `constructor` reads as, so the two
   * compare `===`. Never throws. `typed.newFromDyn` [dyn] -> bytes<elem
   * of the result type> — `new Float32Array(x)` over a dynamic `x`:
   * Node's typed-array construction from a length (ToIndex, THROWS the
   * "Invalid typed array length" RangeError), a primitive, an Array or a
   * typed array; any other source stops by name (SEMANTICS.md S043). */
  | "typed.ctor"
  | "typed.newFromDyn"
  /** Census item 10, PR 2 (WasmGC lanes; backend/wasm/bytes-mark.ts):
   * `bytes.mark` [bytes<u8>, strLit "Buffer" | "DataView"] -> bytes<u8>
   * — the value just made, marked as that kind on the value itself
   * (same storage, offset and length), so every boxing into a dynamic
   * value reads it, however nested (frontend/lowering/bytes-view-mark.ts).
   * Never throws. */
  | "bytes.mark"
  /** A Readable.from stream's string in a slot typed Buffer (WasmGC lanes;
   * backend/wasm/bytes-text.ts): `bytes.isText` [bytes<u8>] -> bool — is
   * the value one; `bytes.text` [bytes<u8>] -> string — the string of a
   * value `bytes.isText` answered true for. Neither throws. */
  | "bytes.isText"
  | "bytes.text"
  /** `Date.UTC(...)` — seven f64 arguments (the frontend completes the
   * spec's defaults for omitted trailing parts: month 0, date 1, time
   * parts 0), the spec's MakeDay/MakeTime/TimeClip exactly: 0–99 years
   * map to 1900+year, out-of-range months/dates roll over, non-finite
   * parts and out-of-range results answer NaN. Never throws. */
  | "date.utc"
  /** The fs option forms and friends, all throwing catchably
   * like the rest of sync fs. mkdirRecursiveSync is Node's recursive
   * algorithm (try mkdir, EEXIST-dir is fine, ENOENT creates the parent
   * first — errors report Node's errno at Node's path, EEXIST at a file
   * target, ENOTDIR at the full path past a file); the first-created-dir
   * return value has no lowering (statement position only, frontend-
   * fenced). rmOptsSync is rmSync with (recursive, force) bools: force
   * swallows ENOENT, recursive removes trees post-order, a directory
   * without recursive throws Node's SystemError ERR_FS_EISDIR wording,
   * a class Node throws that no non-Node lane models (S073's second
   * sentence — retires the dead "divergence 13" cited here). mkdtempSync
   * appends the six X's and returns the
   * created path (+1). accessSync takes the F_OK/R_OK/W_OK/X_OK bits as
   * one f64 (the frontend bakes fs.constants.* as literals and completes
   * an omitted mode to 0). readFdSync/readFdSyncBytes are the
   * readFileSync(fd[, "utf8"]) forms — a read(2) loop to EOF on the fd
   * (the stdin path); errors carry Node's no-path message shape. */
  | "fs.mkdirRecursiveSync"
  | "fs.rmOptsSync"
  /** rmOptsSync's maxRetries/retryDelay form (path, recursive, force,
   * maxRetries, retryDelay): Node's linear-backoff retry on
   * EBUSY/EMFILE/ENFILE/ENOTEMPTY/EPERM — the tmpdir-harness shape
   * rmSync(p, { maxRetries: 3, recursive: true, force: true }). */
  | "fs.rmRetrySync"
  | "fs.mkdtempSync"
  | "fs.accessSync"
  | "fs.readFdSync"
  | "fs.readFdSyncBytes"
  /** isatty(3) over an fd literal (0/1/2 — process.stdin/stdout/stderr
   * .isTTY reads). A real boolean: false where Node's non-TTY streams
   * expose undefined (documented divergence). Never throws. */
  | "process.isTTY"
  /** Unit U (WasmGC lanes, SEMANTICS.md S119 (i)): is a plain record field
   * whose read holds undefined (the arg) a MISSING key rather than an
   * explicit undefined? False when no checked value lacked a key; true
   * when one did and nothing wrote a may-be-undefined field; a named fence
   * when both happened. */
  | "undef.fieldAbsent"
  /** process.stdin.destroy(): a deliberate no-op (no stream machinery
   * exists to tear down; documented in SEMANTICS.md). */
  | "process.stdinDestroy"
  /** process.stdin.setRawMode(mode) — one borrowed bool arg, void. On a
   * TTY stdin: termios raw mode on/off (libuv's UV_TTY_MODE_RAW flag set,
   * the mode Node's setRawMode(true) applies; false restores the entry
   * state). On a NON-TTY stdin Node's process.stdin has no such method at
   * all, so the call throws Node's exact catchable TypeError
   * ("process.stdin.setRawMode is not a function") — the may-throw seed
   * carries it. */
  | "process.stdinSetRawMode"
  /** Terminal width over an fd literal (1/2 — process.stdout/stderr
   * .columns): ioctl(TIOCGWINSZ). The result is the module's interned
   * `number | undefined` union — a non-TTY stream (or an ioctl refusal)
   * yields the undefined arm, exactly Node's missing `.columns`. Never
   * throws. */
  | "process.columns"
  /** String surface with library implementations. fromCharCode takes
   * ONE f64[] arg (the frontend packs plain arguments into an array
   * literal, or forwards a whole-array spread — the path.join
   * convention) and builds the string from UTF-16 code units: each code
   * goes through ToUint16, adjacent surrogate pairs combine into one
   * code point, and LONE surrogates become U+FFFD (divergence 1's
   * storage policy — printed output still matches Node byte-for-byte).
   * lastIndexOf is the one-argument form: the LAST occurrence as a
   * UTF-16 index (-1 when absent; the empty needle finds the length,
   * per spec). Borrowed args; +1 string / plain f64; neither throws. */
  | "string.fromCharCode"
  | "string.lastIndexOf"
  /** String.raw(template, ...subs): the raw literals array (a string[]
   * read off the template record) interleaved with the PRE-STRINGIFIED
   * substitutions (the frontend applies the static ToString and packs
   * them into one string[] literal) — extra substitutions drop, missing
   * ones skip, the spec's loop exactly. Borrowed args;
   * +1 string; never throws. */
  | "string.raw"
  /** WHATWG TextDecoder.decode over u8 bytes: utf-8 with
   * default options — the same maximal-subpart replacement decode as
   * Buffer.toString("utf8"), with the leading BOM stripped (the one
   * behavioral difference; ignoreBOM defaults to false). Only the
   * COMPOSED `new TextDecoder().decode(bytes)` form lowers — decoder
   * values have no representation. TextEncoder.encode needs no libFn:
   * `new TextEncoder().encode(s)` lowers to buffer.fromStr(s, "utf8")
   * (identical bytes: both encode the string as well-formed UTF-8). Borrowed
   * arg; owned (+1) string; never throws. */
  | "text.decode";

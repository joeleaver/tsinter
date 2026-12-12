/* Intl number formatting, URL, URLSearchParams, querystring and Symbol: the
 * IrLibFn members from "intl.numFormatEnUs" to "sym.toString". One family of
 * the IrLibFn union (../lib-fn.ts), which is the union of its families, each
 * a contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. Member prefixes, in order of first appearance:
 * intl, process, url, sp, qs, sym. */

export type IrLibFnUrlSymbol =
  /** `new Intl.NumberFormat("en-US").format(x)` and
   * `x.toLocaleString("en-US")` with DEFAULT options — the one locale
   * whose data the runtime embeds (Node's default-build locale): decimal
   * notation, 0–3 fraction digits rounded half-up on the SHORTEST
   * round-tripping decimal (ICU's rounding input, probed vs Node —
   * format(1.0005) is "1.001" though toFixed(3) answers "1.000"), ","
   * grouping every three integer digits, "∞"/"NaN" texts, and "-0" for
   * negative inputs rounding to zero. Result +1; never throws. */
  | "intl.numFormatEnUs"
  /** `delete process.env[NAME]` — unsetenv(3): the mutation is visible to
   * every later read (process.envGet asks getenv fresh) and inherited by
   * spawned children, exactly Node. Statement position only (JS's boolean
   * result is constant true there). Borrows the name; never throws. */
  | "process.envUnset"
  /** node:url + the URL class (scr_url.c). url.new parses one absolute
   * URL string into an immutable URL value (+1) — invalid input THROWS a
   * catchable TypeError ("Invalid URL"), like Node's constructor. The
   * getters (borrowed receiver, +1 string) never throw; url.href doubles
   * as toString(). fileURLToPath has one libFn per receiver form (URL
   * value / string) — both THROW Node's TypeErrors on non-file schemes,
   * encoded slashes, and non-empty hosts. url.pathToFileURL resolves the
   * path (getcwd) and never throws. */
  | "url.new"
  /** `new URL(input, base)` with a defined base — both borrowed strings
   * (a URL base arrives as its href). Node parses the base first: either
   * failing THROWS the catchable "Invalid URL" TypeError. The wasm tier
   * resolves; the native lanes check the base, then THROW a named
   * catchable Error (SEMANTICS.md S096). url.parse / url.parseBase are
   * `URL.parse(input, base?)`: the interned `URL | null` union, null on
   * failure. url.canParse / url.canParseBase are `URL.canParse`: a bool.
   * The statics never throw on wasm; the native lanes throw S096's named
   * Error for every one of them, so all five seed may-throw. */
  | "url.newBase"
  | "url.parse"
  | "url.parseBase"
  | "url.canParse"
  | "url.canParseBase"
  | "url.protocol"
  | "url.host"
  | "url.hostname"
  | "url.username"
  | "url.password"
  /** url.port ("" or the digits) and url.origin (WHATWG's, "null" for
   * opaque origins): WasmGC lanes (url-whatwg.ts). */
  | "url.port"
  | "url.origin"
  | "url.pathname"
  | "url.href"
  | "url.fileURLToPathUrl"
  | "url.fileURLToPathStr"
  | "url.pathToFileURL"
  /** pathToFileURL under a win32 TARGET: the same scr_url_from_path call
   * (the runtime selects the win32 arm by _WIN32), but a distinct IR name
   * because that arm THROWS for malformed UNC inputs — may-throw seeds on
   * it while posix pathToFileURL emission stays byte-identical. */
  | "url.pathToFileURLWin32"
  /** S118: the WasmGC tier's pathToFileURL — the posix or the win32
   * flavor by the host's platform at run time. */
  | "url.pathToFileURLHost"
  /** URLSearchParams (scr_url.c — always linked with the url unit).
   * Construction: sp.new (empty), sp.parse (one borrowed init string —
   * a single leading '?' strips, Node's constructor), sp.copy (snapshot
   * of another list), sp.fromPairs (a string[][] value — THROWS Node's
   * ERR_INVALID_TUPLE TypeError on a non-[name, value] row; the one
   * throwing entry in the family), sp.with (the record-literal init
   * desugar: append one pair, answer the same list +1 — chains fold
   * `new URLSearchParams({...})` into nested calls). url.searchParams
   * answers the URL's LIVE cached view (+1, one identity per URL);
   * url.search is the WHATWG search getter ("" for no/empty query).
   * Methods mirror the WHATWG surface: sp.get answers +1-or-NULL (the
   * sym.desc union pattern, null arm), sp.getAll a fresh string[];
   * sp.append/sp.set/sp.delete/sp.deleteValue/sp.sort mutate and
   * re-serialize a live view's URL query; sp.has/sp.hasValue answer
   * bools; sp.size/sp.toString are pure reads. sp.keyAt/sp.valAt are
   * the for-of/forEach desugar's index reads (live — the loop re-reads
   * sp.size each pass). */
  | "sp.new"
  | "sp.parse"
  | "sp.copy"
  | "sp.fromPairs"
  | "sp.with"
  | "url.searchParams"
  | "url.search"
  | "url.hash"
  | "sp.get"
  | "sp.getAll"
  | "sp.append"
  | "sp.set"
  | "sp.delete"
  | "sp.deleteValue"
  | "sp.has"
  | "sp.hasValue"
  | "sp.sort"
  | "sp.size"
  | "sp.toString"
  | "sp.keyAt"
  | "sp.valAt"
  /** node:querystring (the C runtime's counterpart: scr_qs.c; NOT
   * URLSearchParams: the legacy codec's escaping and '+' rules differ).
   * qs.escape is Node's qsEscape, which encodes exactly the component
   * unreserved set — it emits the always-linked
   * scr_str_encode_uri_component, so escape-only programs never pull the
   * unit. qs.unescape is Node's qsUnescape: strict decodeURIComponent
   * first, the lenient legacy unescapeBuffer fallback on failure (never
   * throws). qs.parse takes (str, sep, eq, maxKeys) — the frontend
   * completes omitted/null sep/eq to "&"/"=" and the omitted maxKeys
   * option to Node's 1000 (0 and negatives mean unlimited, Node's rule) —
   * and its result type is the CALL SITE's mapped ParsedUrlQuery shape (a
   * pure index-signature record over `string | string[]`, an undefined
   * arm tolerated — @types/node's Dict), verified structurally by the
   * frontend (lowerQuerystringParseCall); the emitters construct the
   * record and hand its overflow map to scr_qs_parse_into with the two
   * union tags. qs.stringify takes (obj, sep, eq) with obj a dyn value
   * (the frontend dynFroms the typed record; JS-world dyn values pass
   * through) — Node's encodeStringified rules run in the runtime, so
   * arrays expand to repeated keys and null/undefined/nested objects are
   * empty values. Custom encoder/decoder options fence at compile time.
   * All borrow; string results +1; none throw. */
  | "qs.parse"
  | "qs.stringify"
  | "qs.escape"
  | "qs.unescape"
  /** ES Symbol values (the C runtime's counterpart: scr_symbol.c; the
   * WasmGC backend's symbol switch is moduleUsesSymbol).
   * sym.new: `Symbol(desc)` — a fresh runtime-unique identity (+1) whose
   * one arg is the description string (borrowed); sym.newAnon is the
   * description-less `Symbol()` form. sym.for: the Symbol.for global
   * registry — one interned symbol per key (borrowed), +1 on every call.
   * sym.toString: "Symbol(desc)" (+1 string; "Symbol()" when absent).
   * sym.desc / sym.keyFor answer the interned `string | undefined` union
   * (the runtime returns +1-or-NULL; the backend builds the union arms —
   * the child.stdout pattern). None of these throw. */
  | "sym.new"
  | "sym.newAnon"
  | "sym.for"
  | "sym.keyFor"
  | "sym.desc"
  | "sym.toString";

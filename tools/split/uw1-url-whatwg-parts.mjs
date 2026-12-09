/* Unit UW1's parts of UrlEngine (urlw/) and its comment repoints;
 * tools/split/uw1-url-whatwg.mjs runs them. */

const W = "packages/compiler/src/backend/wasm";

export const PARTS = {
  plumbing: {
    header:
      "UrlEngine part: the plumbing every builder uses: declare-then-build\n" +
      " * (fn), the ref type, the $url and $sp struct types, string literals,\n" +
      " * the TypeError and the pending check, the $ob byte buffer (a growable\n" +
      " * byte array) and the UTF-8 encoder (V8's Utf8Value).",
    exportName: "urlwPlumbingPart",
    methods: [
      "fn", "ref", "urlType", "urlRef", "spType", "spRef", "lit", "u8", "throwType", "pending", "obNew", "obPushFn",
      "push", "pushLit", "obAppendFn", "obAppendStrFn", "obToStrFn", "obToBytesFn", "obStr", "obAt", "obLen",
      "rangeStrFn", "findFn", "find", "utf8Fn",
    ],
  },
  "type-accessors": {
    header:
      "UrlEngine part: what is read as a property: the byte and i32 array\n" +
      " * types, the emitter's string type, the string list's backing array,\n" +
      " * and the lazily defined $ob and UTF-16 buffer types and their refs.",
    exportName: "urlwTypeAccessorsPart",
    accessors: ["B8", "I32A", "S", "sRef", "bRef", "listT", "OB", "obRef", "UB", "ubRef"],
  },
  scan: {
    header:
      "UrlEngine part: the byte-level helpers the parser scans with:\n" +
      " * percent-encoding and decoding (ada::character_sets, ada::unicode),\n" +
      " * the small character checkers, tab and newline stripping, the scheme\n" +
      " * type, the authority and host delimiters and the lowercase copy.",
    exportName: "urlwScanPart",
    methods: [
      "setsGlobal", "setsFn", "inSet", "hexUpper", "pctEncFn", "pctEnc", "isHexDigit", "hexVal", "pctDecodeFn",
      "isAlpha", "isDigit", "isSlash", "isAlnumPlus", "isAny", "forbiddenHost", "forbiddenDomain", "winDriveFn",
      "stripTabsFn", "schemeTypeFn", "authorityFn", "authDelimFn", "hostDelimFn", "lowerCopyFn",
    ],
  },
  host: {
    header:
      "UrlEngine part: hosts (ada::parse_host): the IPv4 fast path and\n" +
      " * check, ada's parse_ipv4 (std::from_chars) and parse_ipv6, their\n" +
      " * serializers (itoa, lowercase hex, the IPv6 longest-zero-run form),\n" +
      " * the xn-- check and parse_host itself.",
    exportName: "urlwHostPart",
    methods: [
      "ipv4FastFn", "isIpv4Fn", "div", "rem", "itoaFn", "hexLowerFn", "fromCharsFn", "parseIpv4Fn", "parseIpv6Fn",
      "ipv6SerFn", "hasXnFn", "anyByteFn", "parseHostFn",
    ],
  },
  parser: {
    header:
      "UrlEngine part: the parser (ada::parser::parse_url_impl): path\n" +
      " * shortening and dot segments, parse_prepared_path, the base-less and\n" +
      " * base parsers, and the state machine both are built from.",
    exportName: "urlwParserPart",
    methods: ["shortenFn", "dotKindFn", "parsePathFn", "parseFn", "parseBaseFn", "obFromStrFn", "parseBody"],
  },
  api: {
    header:
      "UrlEngine part: the URL class's surface (lib/internal/url.js): the\n" +
      " * default ports, `new URL`, URL.parse and URL.canParse (with and\n" +
      " * without a base), and the getters over ada's href.",
    exportName: "urlwApiPart",
    methods: [
      "defaultPortFn", "strIsFn", "newFn", "newBaseFn", "parseOrNullFn", "parseBaseOrNullFn", "canParseFn",
      "canParseBaseFn", "hrefFn", "protocolFn", "hostFn", "hostnameFn", "usernameFn", "passwordFn", "portFn",
      "originFn", "pathnameFn", "searchFn", "hashFn",
    ],
  },
  utf16: {
    header:
      "UrlEngine part: the UTF-16 buffer (code units into a string), the\n" +
      " * well-formed check, UTF-8 decoding, the strict decodeURIComponent and\n" +
      " * querystring's unescape (qsUnescape).",
    exportName: "urlwUtf16Part",
    methods: [
      "ubNew", "ubLen", "ubPushFn", "upush", "ubAppendFn", "ubToStrFn", "ubPushCpFn", "wellFormedFn", "wfFix",
      "utf8DecodeFn", "isHex16", "strictDecodeFn", "qsUnescapeFn",
    ],
  },
  "search-params": {
    header:
      "UrlEngine part: URLSearchParams (lib/internal/url.js): the list, the\n" +
      " * urlencoded parser and serializer, the URL's live view, append / set\n" +
      " * / delete / get / getAll / has, the stable sort, size, iteration and\n" +
      " * construction from pairs.",
    exportName: "urlwSearchParamsPart",
    methods: [
      "spNewFn", "spPushFn", "item", "setItem", "spParseFn", "formEncodeFn", "spToStringFn", "spSyncFn",
      "searchParamsFn", "spCopyFn", "spAppendFn", "spSetFn", "spDeleteFn", "spFindFn", "spGetFn", "spGetAllFn",
      "strCmpFn", "spSortFn", "spMergeFn", "spSizeFn", "spAtFn", "spFromPairsFn",
    ],
  },
  "file-urls": {
    header: "UrlEngine part: file URLs (getPathFromURLPosix, fileURLToPath,\n * pathToFileURL).",
    exportName: "urlwFileUrlsPart",
    methods: ["fileToPathFn", "fileStrToPathFn", "pathToFileFn", "concat1Fn"],
  },
  "http-client": {
    header: "UrlEngine part: the http client's URL argument (_http_client.js):\n * its target, host, port, path and auth.",
    exportName: "urlwHttpClientPart",
    methods: ["httpTargetFn", "httpHostFn", "httpPortFn", "httpPathFn", "httpAuthFn"],
  },
};

export const REPOINTS = [
  // url-whatwg.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/url-whatwg.ts",\n', ""],
  // Comments naming url-whatwg.ts for a method that moved.
  [
    `${W}/querystring.ts`,
    " * built in the module with no host import. unescape is url-whatwg.ts's\n * qsUnescape, reused in place.\n",
    " * built in the module with no host import. unescape is the URL engine's\n * qsUnescape (urlw/utf16.ts), reused in place.\n",
  ],
  [
    `${W}/querystring.ts`,
    "  /** url-whatwg.ts: the UTF-16 buffer and qsUnescape. */\n",
    "  /** url-whatwg.ts's UrlEngine: the UTF-16 buffer and qsUnescape\n   * (urlw/utf16.ts). */\n",
  ],
  [
    `${W}/dynb/deps.ts`,
    "   * arm): `urlType` is url-whatwg.ts's URL struct, `getters` the\n",
    "   * arm): `urlType` is urlw/plumbing.ts's URL struct, `getters` the\n",
  ],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * pathb/), HttpBuilder (http.ts, parts under httpb/) and\n * RegexInterpreterBuilder (regex-interpreter.ts, parts under\n * reinterp/). */",
    " * pathb/), HttpBuilder (http.ts, parts under httpb/),\n * RegexInterpreterBuilder (regex-interpreter.ts, parts under\n * reinterp/) and UrlEngine (url-whatwg.ts, parts under urlw/). */",
  ],
  [
    "AGENTS.md",
    "`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`) and\n`RegexInterpreterBuilder` (`backend/wasm/regex-interpreter.ts`, parts under\n`backend/wasm/reinterp/`)\nare split the same way.\n",
    "`HttpBuilder` (`backend/wasm/http.ts`, parts under `backend/wasm/httpb/`),\n`RegexInterpreterBuilder` (`backend/wasm/regex-interpreter.ts`, parts under\n`backend/wasm/reinterp/`) and\n`UrlEngine` (`backend/wasm/url-whatwg.ts`, parts under `backend/wasm/urlw/`)\nare split the same way.\n",
  ],
];

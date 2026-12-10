/* Unit UR1's parts of UriBuilder (urib/) and its bookkeeping repoints;
 * tools/split/ur1-uri.mjs runs them. */
export const PARTS = {
  encode: {
    header:
      "UriBuilder part: the ENCODE direction: the two unreserved-set\n" +
      " * predicates, the uppercase hex digit, the shared percentEncode walk,\n" +
      " * and encodeURIComponent and encodeURI over it.",
    exportName: "uriEncodePart",
    methods: [
      "baseUnreservedHelper", "extraReservedHelper", "hexDigitHelper", "percentEncodeHelper", "encodeUriComponentHelper",
      "encodeUriHelper",
    ],
  },
  decode: {
    header: "UriBuilder part: decodeURIComponent, the STRICT percent-escape and\n * UTF-8 decode.",
    exportName: "uriDecodePart",
    methods: ["decodeUriComponentHelper"],
  },
  "base64-alphabet": {
    header:
      "UriBuilder part: the standard base64 alphabet both ways, a character's\n" +
      " * value (atob) and a value's character (btoa).",
    exportName: "uriBase64AlphabetPart",
    methods: ["b64ValHelper", "b64EncodeCharHelper"],
  },
  atob: {
    header: "UriBuilder part: the WHATWG atob global (forgiving-base64 decode) and\n * the ASCII whitespace set it strips.",
    exportName: "uriAtobPart",
    methods: ["isAtobWsHelper", "atobHelper"],
  },
  btoa: {
    header: "UriBuilder part: the WHATWG btoa global (Latin-1 check, then base64\n * encode).",
    exportName: "uriBtoaPart",
    methods: ["btoaHelper"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-uri.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the UriBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split URI-codec and base64 builder, as its file\n" +
  " * installs them, and a real instance, whose fields must not hide them:\n" +
  " * UriBuilder (uri.ts, parts under urib/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // uri.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/uri.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-strings.test.ts (the string-method builder) and\n * wasm-install-part-process.test.ts (the process builder). */",
    " * wasm-install-part-strings.test.ts (the string-method builder),\n * wasm-install-part-process.test.ts (the process builder) and\n * wasm-install-part-uri.test.ts (the URI-codec and base64 builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`StrBuilder` (`backend/wasm/strings.ts`, parts under `backend/wasm/stringsb/`) and\n`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`)\nare split the same way.\n",
    "`StrBuilder` (`backend/wasm/strings.ts`, parts under `backend/wasm/stringsb/`),\n`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`) and\n`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`)\nare split the same way.\n",
  ],
];

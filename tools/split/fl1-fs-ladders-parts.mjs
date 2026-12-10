/* Unit FL1's parts of FsLaddersBuilder (fsl/) and its bookkeeping
 * repoints; tools/split/fl1-fs-ladders.mjs runs them. */
export const PARTS = {
  timestamp: {
    header: "FsLaddersBuilder part: fs._toUnixTimestamp's ladder (numeric strings,\n * then finite numbers, else ERR_INVALID_ARG_TYPE).",
    exportName: "fslTimestampPart",
    methods: ["toUnixTimestamp"],
  },
  exists: {
    header:
      "FsLaddersBuilder part: fs.exists's callback check and the 0ms-timer\n" +
      " * probe it schedules (the two-capture fire closure, existsFire).",
    exportName: "fslExistsPart",
    methods: ["existsFire", "existsChk"],
  },
  encoding: {
    header:
      "FsLaddersBuilder part: the options.encoding check (assertEncoding)\n" +
      " * shared by the mkdtempSync, readFile, opendir and stream-options ladders.",
    exportName: "fslEncodingPart",
    methods: ["assertEncoding"],
  },
  mkdtemp: {
    header: "FsLaddersBuilder part: the fs.mkdtemp and fs.mkdtempSync ladders.",
    exportName: "fslMkdtempPart",
    methods: ["mkdtempChk", "mkdtempSyncChk"],
  },
  "path-opts": {
    header:
      "FsLaddersBuilder part: the path, options and callback/listener ladders\n" +
      " * of fs.readFile, fs.opendir and fs.watchFile.",
    exportName: "fslPathOptsPart",
    methods: ["readFileChk", "opendirChk", "watchFileChk"],
  },
  "stream-opts": {
    header:
      "FsLaddersBuilder part: the createReadStream/createWriteStream options\n" +
      " * ladder (options shape, encoding, options.fd, path).",
    exportName: "fslStreamOptsPart",
    methods: ["streamOptsChk"],
  },
  read: {
    header: "FsLaddersBuilder part: fs.read's argument ladder and the int-range\n * check it runs on its numeric arguments (rangeChkNum).",
    exportName: "fslReadPart",
    methods: ["readChk", "rangeChkNum"],
  },
  lchmod: {
    header: "FsLaddersBuilder part: fs.lchmod and fs.lchmodSync (the Linux arm:\n * the not-a-function refusal).",
    exportName: "fslLchmodPart",
    methods: ["lchmodChk", "lchmodSyncChk"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-fs-ladders.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the FsLaddersBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split fs argument-validation ladders' builder, as its\n" +
  " * file installs them, and a real instance, whose fields must not hide\n" +
  " * them: FsLaddersBuilder (fs-ladders.ts, parts under fsl/). installPart\n" +
  " * itself: wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // fs-ladders.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/fs-ladders.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-process.test.ts (the process builder) and\n * wasm-install-part-uri.test.ts (the URI-codec and base64 builder). */",
    " * wasm-install-part-process.test.ts (the process builder),\n * wasm-install-part-uri.test.ts (the URI-codec and base64 builder) and\n * wasm-install-part-fs-ladders.test.ts (the fs argument-validation\n * ladders' builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`) and\n`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`)\nare split the same way.\n",
    "`ProcessBuilder` (`backend/wasm/process.ts`, parts under `backend/wasm/processb/`),\n`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`) and\n`FsLaddersBuilder` (`backend/wasm/fs-ladders.ts`, parts under `backend/wasm/fsl/`)\nare split the same way.\n",
  ],
];

/* Unit FS1's module of FsBuilder's tables (fsb/tables.ts), its parts
 * (fsb/) and its comment and bookkeeping repoints; tools/split/fs1-fs.mjs
 * runs them. */
export const DECLS = {
  tables: {
    header:
      "The fs core's tables: the error codes (CODES, EISDIR_CODE), the per-op\n" +
      " * (syscall, shape) table with its per-code overrides (OP_TABLE,\n" +
      " * FsOpTableEntry, FsCodeOverrides), and op 24's stat record layout\n" +
      " * (STAT_RAW). FsBuilder's parts (fsb/) read them; fs-errno-rows.test.ts\n" +
      " * cross-checks CODES and OP_TABLE against the measured rows.",
    names: ["CODES", "EISDIR_CODE", "FsCodeOverrides", "FsOpTableEntry", "OP_TABLE", "STAT_RAW"],
  },
};

export const PARTS = {
  staging: {
    header:
      "FsBuilder part: Node's NUL-byte path guard and the two-slot staging\n" +
      " * primitive: writing a string into the staging region, and reading\n" +
      " * strings, raw bytes and op 4's length-prefixed path back out of it.",
    exportName: "fsStagingPart",
    methods: [
      "emitNulGuard", "stageStrUtf16AtHelper", "emitRoundUp2", "emitReadStrAt", "emitReadBytesAt", "emitWriteBytesAt",
      "emitReadLengthPrefixedStrAt",
    ],
  },
  "throw-status": {
    header: "FsBuilder part: the error table, rendered at runtime from a numeric\n * status (emitThrowFromStatus).",
    exportName: "fsThrowStatusPart",
    methods: ["emitThrowFromStatus"],
  },
  "read-ops": {
    header:
      "FsBuilder part: the read-length ops: readFileSync (op 1, as a string\n" +
      " * and as bytes), readdirSync (op 2), mkdtempSync (op 3) and\n" +
      " * readlinkSync (op 34).",
    exportName: "fsReadOpsPart",
    methods: [
      "buildReadLengthOp", "readFileSyncHelper", "readFileSyncBytesHelper", "readdirSyncRawHelper",
      "readdirTypesSyncRawHelper", "mkdtempSyncHelper", "readlinkSyncHelper",
    ],
  },
  watch: {
    header: "FsBuilder part: fs.watch's start and its Error (unit G3).",
    exportName: "fsWatchPart",
    methods: ["watchStartHelper", "watchErrorHelper"],
  },
  "write-ops": {
    header:
      "FsBuilder part: the write-shaped ops: writeFileSync (op 9, with a mode,\n" +
      " * exclusive, as bytes) and appendFileSync (op 10).",
    exportName: "fsWriteOpsPart",
    methods: [
      "buildWriteOp", "writeFileSyncHelper", "writeFileModeSyncHelper", "writeFileExclModeSyncHelper",
      "writeFileSyncBytesHelper", "appendFileSyncHelper",
    ],
  },
  "simple-ops": {
    header:
      "FsBuilder part: the simple ops (one path, up to two i32 options, no\n" +
      " * result): their builder, mkdirSync's four forms (op 11), rmdirSync\n" +
      " * and unlinkSync.",
    exportName: "fsSimpleOpsPart",
    methods: [
      "buildSimpleOp", "mkdirSyncHelper", "mkdirRecursiveSyncHelper", "mkdirModeSyncHelper",
      "mkdirRecursiveModeSyncHelper", "rmdirSyncHelper", "unlinkSyncHelper",
    ],
  },
  rm: {
    header: "FsBuilder part: rmSync (op 14) and its options, retry and promise\n * forms.",
    exportName: "fsRmPart",
    methods: ["rmSyncHelper", "rmOptsSyncHelper", "rmPromiseHelper", "rmRetrySyncHelper"],
  },
  "access-mode": {
    header:
      "FsBuilder part: accessSync (op 20) and its checked form, chmodSync\n" +
      " * (op 16), chownSync (op 17), and existsSync (op 19, the probe that\n" +
      " * never builds an error).",
    exportName: "fsAccessModePart",
    methods: ["accessSyncHelper", "accessCheckedHelper", "chmodSyncHelper", "chownSyncHelper", "existsSyncHelper"],
  },
  "two-path": {
    header:
      "FsBuilder part: the two-path ops: their error message and builder,\n" +
      " * copyFileSync (op 15, plain and exclusive), renameSync, linkSync and\n" +
      " * symlinkSync.",
    exportName: "fsTwoPathPart",
    methods: [
      "emitThrowFromStatusTwoPath", "copyFileSyncHelper", "renameSyncHelper", "linkSyncHelper", "symlinkSyncHelper",
      "copyFileExclSyncHelper", "buildTwoPathOp",
    ],
  },
  "fd-sync": {
    header:
      "FsBuilder part: the synchronous fd ops: fsyncSync (op 28), openSync\n" +
      " * (op 21), closeSync (op 18), readSync (op 6), readFdSync (op 5) and\n" +
      " * readFdSyncBytes.",
    exportName: "fsFdSyncPart",
    methods: [
      "fsyncSyncHelper", "openSyncHelper", "closeSyncHelper", "readSyncHelper", "readFdSyncHelper",
      "readFdSyncBytesHelper",
    ],
  },
  filehandle: {
    header:
      "FsBuilder part: fs/promises' FileHandle (abi.ts ops 21, 25-30): its\n" +
      " * struct, open, liveness and close, and the fd ops it reads and\n" +
      " * writes through.",
    exportName: "fsFileHandlePart",
    methods: [
      "fhType", "fhRef", "fhOpenHelper", "fhLiveHelper", "fhCloseHelper", "fdOpHelper", "fdReadAtHelper",
      "fdReadAllHelper", "fdWriteAtHelper",
    ],
  },
  stat: {
    header:
      "FsBuilder part: the stats object: its struct, statSync and lstatSync\n" +
      " * (ops 7/8), the full stat record (op 24) and the stats accessors.",
    exportName: "fsStatPart",
    methods: [
      "statsType", "rawStatType", "statsRef", "buildStatOp", "statSyncHelper", "statFullHelper", "nsSecHelper",
      "statsRawHelper", "lstatSyncHelper", "statsIsFileHelper", "statsIsDirectoryHelper", "statsIsSymbolicLinkHelper",
      "statsSizeHelper", "statsMtimeMsHelper",
    ],
  },
  realpath: {
    header: "FsBuilder part: realpathSync and realpathSync.native (op 4).",
    exportName: "fsRealpathPart",
    methods: ["realpathSyncHelper", "realpathNativeHelper", "buildRealpath"],
  },
};

export const REPOINTS = [
  // fs.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/fs.ts",\n', ""],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * reinterp/), UrlEngine (url-whatwg.ts, parts under urlw/) and\n * FunctionLowering (smb/function-lowering.ts, parts under smb/). */",
    " * reinterp/), UrlEngine (url-whatwg.ts, parts under urlw/),\n * FunctionLowering (smb/function-lowering.ts, parts under smb/) and\n * FsBuilder (fs.ts, parts under fsb/). */",
  ],
  [
    "AGENTS.md",
    "`UrlEngine` (`backend/wasm/url-whatwg.ts`, parts under `backend/wasm/urlw/`) and\n`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`)\nare split the same way.\n",
    "`UrlEngine` (`backend/wasm/url-whatwg.ts`, parts under `backend/wasm/urlw/`),\n`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`) and\n`FsBuilder` (`backend/wasm/fs.ts`, parts under `backend/wasm/fsb/`)\nare split the same way.\n",
  ],
];

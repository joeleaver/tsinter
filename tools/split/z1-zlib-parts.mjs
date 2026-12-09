/* Unit Z1's modules of zlib.ts's top-level declarations (zlibb/deps.ts,
 * zlibb/errors.ts, zlibb/constants.ts, zlibb/static-trees.ts,
 * zlibb/area.ts, zlibb/kernel.ts), ZlibBuilder's parts (zlibb/) and its
 * bookkeeping repoints; tools/split/z1-zlib.mjs runs them. */
export const DECLS = {
  deps: {
    header:
      "What zlib.ts's ZlibBuilder needs from the module it builds into:\n" +
      " * ZlibDeps (the Buffer and bytes types, and the staging cursor and the\n" +
      " * memory growth the work area sits on).",
    names: ["ZlibDeps"],
  },
  errors: {
    header:
      "inflateSync's failures: ZLIB_ERRORS (id, Node's message, code), read\n" +
      " * by the emitter when inflate answers null, and E, their ids by name.",
    names: ["ZLIB_ERRORS", "E"],
  },
  constants: {
    header:
      "deflate.h's constants under Node's defaults (windowBits 15, memLevel\n" +
      " * 8), zlib.h's flush and return codes, deflate()'s states and block\n" +
      " * states, and processChunkSync's chunk size.",
    names: [
      "W_SIZE", "W_MASK", "WINDOW_SIZE", "WINDOW_PADDING", "HASH_SIZE", "HASH_MASK", "LIT_BUFSIZE", "PENDING_BUF_SIZE",
      "SYM_END", "MIN_MATCH", "MAX_MATCH", "MIN_LOOKAHEAD", "MAX_DIST", "WIN_INIT", "TOO_FAR", "L_CODES", "D_CODES",
      "BL_CODES", "HEAP_SIZE", "END_BLOCK", "LITERALS", "MAX_BL_BITS", "MAX_BITS", "Z_NO_FLUSH", "Z_FINISH", "Z_OK",
      "Z_STREAM_END", "Z_BUF_ERROR", "Z_FIXED", "INIT_STATE", "BUSY_STATE", "FINISH_STATE", "NEED_MORE",
      "FINISH_STARTED", "FINISH_DONE", "CHUNK",
    ],
  },
  "static-trees": {
    header:
      "trees.c's static tables (the extra-bits tables, the bit-length code\n" +
      " * order, deflate's configuration table) and the static trees as\n" +
      " * tr_static_init computes them.",
    names: ["EXTRA_LBITS", "EXTRA_DBITS", "EXTRA_BLBITS", "BL_ORDER", "CONFIG", "biReverse", "TreeTables", "treeTables"],
  },
  area: {
    header:
      "The linear-memory work area: deflate's and inflate's region layouts,\n" +
      " * inftrees.c's base and extra tables, the area's size, and the blobs\n" +
      " * that initialize its static tables.",
    names: [
      "layout", "DL", "D", "D_BUF", "L_BUF", "IL", "I", "LBASE", "LEXT", "DBASE", "DEXT", "ENOUGH_LENS", "ENOUGH_DISTS",
      "CODES", "LENS", "DISTS", "AREA", "deflateBlob", "inflateBlob",
    ],
  },
  kernel: {
    header:
      "K, a zlib function under construction: the expression DSL, labelled\n" +
      " * control flow, the module globals and the work area's loads and\n" +
      " * stores.",
    names: ["Label", "K"],
  },
};

export const PARTS = {
  io: {
    header:
      "ZlibBuilder part: adler32, the pending buffer's byte, short and bit\n" +
      " * output (put_byte, put_short, send_bits, bi_flush, bi_windup),\n" +
      " * flush_pending, and read_buf.",
    exportName: "zlIoPart",
    methods: [
      "adler32Fn", "putByteFn", "putShortFn", "sendBitsFn", "biFlushFn", "biWindupFn", "flushPendingFn", "readBufFn",
      "readBufOutFn",
    ],
  },
  window: {
    header:
      "ZlibBuilder part: deflate's sliding window: insert_string,\n" +
      " * slide_hash, fill_window and longest_match.",
    exportName: "zlWindowPart",
    methods: ["insertStringFn", "slideHashFn", "fillWindowFn", "longestMatchFn"],
  },
  "trees-build": {
    header:
      "ZlibBuilder part: trees.c's tree construction: init_block, the heap\n" +
      " * (smaller, pqdownheap), gen_bitlen, gen_codes and build_tree.",
    exportName: "zlTreesBuildPart",
    methods: ["initBlockFn", "smallerFn", "pqdownheapFn", "genBitlenFn", "genCodesFn", "buildTreeFn"],
  },
  "trees-send": {
    header:
      "ZlibBuilder part: trees.c's output: scan_tree, send_tree,\n" +
      " * build_bl_tree, send_all_trees, compress_block, _tr_stored_block,\n" +
      " * _tr_flush_block and the symbol tallies.",
    exportName: "zlTreesSendPart",
    methods: [
      "scanTreeFn", "sendTreeFn", "treeRunsWithMin", "buildBlTreeFn", "sendAllTreesFn", "dCode", "compressBlockFn",
      "storedBlockFn", "flushBlockFn", "tallyLitFn", "tallyDistFn",
    ],
  },
  "deflate-strategies": {
    header:
      "ZlibBuilder part: deflate.c's FLUSH_BLOCK and its compression\n" +
      " * functions: deflate_stored, deflate_fast and deflate_slow.",
    exportName: "zlDeflateStrategiesPart",
    methods: ["flushBlockOnly", "flushBlock", "deflateStoredFn", "deflateFastFn", "deflateSlowFn"],
  },
  deflate: {
    header:
      "ZlibBuilder part: deflate() (its zlib header, the configuration\n" +
      " * table's dispatch, the adler32 trailer, putShortMSB) and\n" +
      " * deflateSync, Node's processChunkSync driver.",
    exportName: "zlDeflatePart",
    methods: ["putShortMsb", "deflateCallFn", "deflateSyncFn"],
  },
  "inflate-table": {
    header: "ZlibBuilder part: inftrees.c's inflate_table.",
    exportName: "zlInflateTablePart",
    methods: ["inflateTableFn"],
  },
  inflate: {
    header: "ZlibBuilder part: inflateSync, inflate.c's state machine for a zlib\n * stream.",
    exportName: "zlInflatePart",
    methods: ["inflateSyncFn"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-zlib.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the ZlibBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split node:zlib builder, as its file installs them,\n" +
  " * and a real instance, whose fields must not hide them: ZlibBuilder\n" +
  " * (zlib.ts, parts under zlibb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // zlib.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/zlib.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage) and\n * wasm-install-part-child.test.ts (the child_process builders). */",
    " * node:events registry), wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage),\n * wasm-install-part-child.test.ts (the child_process builders) and\n * wasm-install-part-zlib.test.ts (the node:zlib builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`) and\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`)\nare split the same way.\n",
    "`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`),\n`ChildAsyncBuilder` (`backend/wasm/childasync.ts`, parts under `backend/wasm/childasyncb/`) and\n`ZlibBuilder` (`backend/wasm/zlib.ts`, parts under `backend/wasm/zlibb/`)\nare split the same way.\n",
  ],
];

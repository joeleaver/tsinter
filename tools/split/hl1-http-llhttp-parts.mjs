/* Unit HL1's modules of http-llhttp.ts's top-level declarations
 * (llhttpb/deps.ts, llhttpb/constants.ts), LlhttpBuilder's parts
 * (llhttpb/) and its bookkeeping repoints; tools/split/hl1-http-llhttp.mjs
 * runs them. */
export const DECLS = {
  deps: {
    header:
      "What http-llhttp.ts's LlhttpBuilder needs from http.ts: the parser\n" +
      " * struct's llhttp fields (LlFields) and LlDeps.",
    names: ["LlFields", "LlDeps"],
  },
  constants: {
    header:
      "llhttp's constants: the C field widths, the span callback ids,\n" +
      " * llhttp.h's errnos, flags, types, lenient flags and finish states, and\n" +
      " * llhttp_errno_name's table.",
    names: [
      "FIELD_BITS",
      "SPAN_CB",
      "HPE_OK",
      "HPE_INVALID_EOF_STATE",
      "HPE_PAUSED",
      "HPE_PAUSED_UPGRADE",
      "HPE_USER",
      "F_CONNECTION_KEEP_ALIVE",
      "F_CONNECTION_CLOSE",
      "F_CONNECTION_UPGRADE",
      "F_CHUNKED",
      "F_UPGRADE",
      "F_CONTENT_LENGTH",
      "F_SKIPBODY",
      "F_TRANSFER_ENCODING",
      "HTTP_REQUEST",
      "HTTP_RESPONSE",
      "HTTP_CONNECT",
      "LENIENT_CHUNKED_LENGTH",
      "LENIENT_TRANSFER_ENCODING",
      "HTTP_FINISH_SAFE",
      "HTTP_FINISH_SAFE_WITH_CB",
      "HTTP_FINISH_UNSAFE",
      "HPE_NAMES",
    ],
  },
};

export const PARTS = {
  exprs: {
    header:
      "LlhttpBuilder part: the C-subset interpreter's expressions: the 64-bit\n" +
      " * test, an expression as i32 or i64, the calls (llparse's and the c_*\n" +
      " * helpers'), a match blob's offset and the right side of an assignment.",
    exportName: "llExprsPart",
    methods: ["is64", "ex", "callExpr", "blobOff", "rvalue"],
  },
  states: {
    header:
      "LlhttpBuilder part: the C-subset interpreter's statements and the\n" +
      " * generated parser: the c_* helpers, llparse's match_sequence and\n" +
      " * llhttp__internal__run, its states behind a br_table dispatch.",
    exportName: "llStatesPart",
    methods: ["stmts", "stmt", "exprStmt", "helper", "matchSeqFn", "run"],
  },
  hooks: {
    header:
      "LlhttpBuilder part: src/http.c: llhttp_message_needs_eof,\n" +
      " * llhttp_should_keep_alive and the before / after headers-complete and\n" +
      " * after message-complete hooks.",
    exportName: "llHooksPart",
    methods: [
      "g$",
      "messageNeedsEofFn",
      "shouldKeepAliveFn",
      "beforeHeadersCompleteFn",
      "afterHeadersCompleteFn",
      "afterMessageCompleteFn",
    ],
  },
  api: {
    header:
      "LlhttpBuilder part: src/api.c: llhttp_init, llhttp_execute (with the\n" +
      " * span callback by id), llhttp_finish, pause, resume and\n" +
      " * resume_after_upgrade.",
    exportName: "llApiPart",
    methods: ["initFn", "callSpanById", "executeFn", "finishFn", "pauseFn", "resumeFn", "resumeAfterUpgradeFn"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-llhttp.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the LlhttpBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split llhttp builder, as its file installs them, and\n" +
  " * a real instance, whose fields must not hide them: LlhttpBuilder\n" +
  " * (http-llhttp.ts, parts under llhttpb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n' +
  'import { ModuleBuilder } from "../src/backend/wasm/module.js";\n';

export const REPOINTS = [
  // http-llhttp.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/http-llhttp.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-bigint.test.ts (the BigInt builder) and\n * wasm-install-part-dgram.test.ts (the node:dgram builder). */",
    " * wasm-install-part-bigint.test.ts (the BigInt builder),\n * wasm-install-part-dgram.test.ts (the node:dgram builder) and\n * wasm-install-part-llhttp.test.ts (the llhttp parser's builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`) and\n`DgramBuilder` (`backend/wasm/dgram.ts`, parts under `backend/wasm/dgramb/`)\nare split the same way.\n",
    "`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`),\n`DgramBuilder` (`backend/wasm/dgram.ts`, parts under `backend/wasm/dgramb/`) and\n`LlhttpBuilder` (`backend/wasm/http-llhttp.ts`, parts under `backend/wasm/llhttpb/`)\nare split the same way.\n",
  ],
];

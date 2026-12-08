#!/usr/bin/env node
/* Unit E7 of the oversize-file split: the node networking sections of
 * backend/wasm/emitter.ts, and the process helpers no earlier unit owned,
 * move out of the Assembler class into part files.
 *
 *   - INC-29 U1, node:net (net.ts), and its checked-dynamic HANDLE
 *     surface → assembler/net/.
 *   - INC-29 U4, node:tls / node:https (tls.ts) and node:dgram (dgram.ts),
 *     the socket builders beside net that share its host hooks →
 *     assembler/net/.
 *   - INC-29 U2, node:http (http.ts over net.ts), and its checked-dynamic
 *     HANDLE surface → assembler/http/.
 *   - The process output streams as dynamic values (the section between
 *     net's and http's), and the process helpers that had landed in the
 *     object-keys section (kill's pid check and result render,
 *     process.emitWarning and its default report, the cpuUsage prev check)
 *     → assembler/process/.
 *   - The pooled string literals (perf unit P1) next to those helpers →
 *     assembler/strings/.
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs (its
 * header lists the edits and refusals). The fields the moved methods use
 * (their caches and globals) stay in the class, under their section
 * comments. No method here is over 700 lines, so nothing is segmented and
 * nothing is oversize.
 *
 * What stays in emitter.ts, and why:
 *   - The builder getters (`net`, `tls`, `x509`, `crypto`, `zlib`, `dgram`,
 *     `http`, `hev`, `cpa`): accessors, which a part cannot carry.
 *   - In the net section, node:crypto's and node:zlib's libCalls and the
 *     X509Certificate parse error (emitCryptoLibCall, emitZlibLibCall,
 *     emitX509Error): not networking.
 *   - emitChdirErrorRender: it reads the Assembler.CHDIR_CODES static,
 *     which a part cannot import (a runtime import cycle).
 *   - emitBufferDynBox (GH #138's dynamic Buffer box), which sits among
 *     the process helpers: a dyn boxing helper, not a process one.
 *   - After http's HANDLE surface, the child-process adapters
 *     (exitAdapterFor, errorAdapterFor, streamAdapterFor, dynVecInfo) and
 *     evPollFuncOrThrow before net's section: the child_process region.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/e7-emitter-node-net-http.mjs
 * On a tree where it has already run it does nothing. */
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "net/host-hooks": {
    header:
      "Assembler part: the hooks the net, tls and dgram builders (net.ts,\n" +
      " * tls.ts, dgram.ts) call back into: the netCall host import, the\n" +
      " * throw of the error on the stack (throwStack) and its temporary, and\n" +
      " * the dyn-to-bytes check.",
    exportName: "netHostHooksPart",
    methods: ["netCallFuncOrThrow", "emitThrowStackTop", "tlsDynBytesFn", "netThrowTmpGlobal"],
  },
  "net/listeners": {
    header:
      "Assembler part: INC-29 U1, node:net's listeners. The adapters that\n" +
      " * put a user callback on a 'data' or 'connection' list, once\n" +
      " * listeners, the optional void callbacks, and the bound close and\n" +
      " * override closures.",
    exportName: "netListenersPart",
    methods: [
      "netAdapterFor", "emitNetListener", "netOnce", "emitNetOptionalVoidCb", "netCloseBindFor", "netOverrideFor",
    ],
  },
  "net/lib-call": {
    header:
      "Assembler part: INC-29 U1, node:net's libCalls (net.ts; abi.ts\n" +
      " * netCall), the argument checks they make (int32 ranges, the connect\n" +
      " * attempt timeout and the connect option bag), and the fence.",
    exportName: "netLibCallPart",
    methods: ["emitNetLibCall", "emitNetInt32Check", "emitNetAttemptCheckFn", "netConnectOptsChkFn", "emitNetFence", "netFenceTmp"],
  },
  "net/dyn-values": {
    header:
      "Assembler part: INC-29 U1, the checked-dynamic HANDLE surface of\n" +
      " * node:net. A socket's chunk and a Buffer crossing into dyn, the bytes\n" +
      " * payload check, the dyn listener adapters, and the key reads of a\n" +
      " * boxed Socket or Server.",
    exportName: "netDynValuesPart",
    methods: [
      "netDynChunkFn", "dynBytesPayloadFn", "netDynEnvT", "dynFieldT", "netDynAdapter", "emitNetDynListener",
      "netBoxBufferFn", "netHandleKeyGetFn",
    ],
  },
  "net/dyn-invoke": {
    header:
      "Assembler part: INC-29 U1, the method calls on a boxed node:net\n" +
      " * Socket or Server (the checked-dynamic HANDLE surface).",
    exportName: "netDynInvokePart",
    methods: ["netHandleInvokeFn"],
  },
  "net/tls": {
    header:
      "Assembler part: INC-29 U4, node:tls and node:https servers and the\n" +
      " * CA store (tls.ts): an https request's TLS options, and the tls\n" +
      " * libCalls.",
    exportName: "netTlsPart",
    methods: ["emitTlsoNew", "emitTlsLibCall"],
  },
  "net/dgram": {
    header:
      "Assembler part: INC-29 U4, node:dgram (dgram.ts): the 'message'\n" +
      " * listener adapters and the dgram libCalls.",
    exportName: "netDgramPart",
    methods: ["dgramMsgAdapterFor", "emitDgramLibCall"],
  },
  "http/listeners": {
    header:
      "Assembler part: INC-29 U2, node:http's listeners (http.ts over\n" +
      " * net.ts): the callback adapters, and the optional string and number\n" +
      " * arguments they pass.",
    exportName: "httpListenersPart",
    methods: ["strVecInfo", "httpAdapterFor", "emitHttpListener", "emitStrOrUndefined", "emitNumOrUndefined"],
  },
  "http/lib-call": {
    header: "Assembler part: INC-29 U2, node:http's libCalls (http.ts), https's\n * request rows included.",
    exportName: "httpLibCallPart",
    methods: ["emitHttpLibCall"],
  },
  "http/dyn-helpers": {
    header:
      "Assembler part: INC-29 U2, the helpers of node:http's checked-dynamic\n" +
      " * HANDLE surface: the dyn boxing shorthands, header values and names,\n" +
      " * writeHead, chunks, the agent option, timeouts, and the header and\n" +
      " * agent tables a handle exposes.",
    exportName: "httpDynHelpersPart",
    methods: [
      "httpFn", "httpFence", "dk", "dynTag", "dynStr", "boxStrX", "boxNumX", "boxBoolX", "boxHandleX", "httpHvToDynFn",
      "httpDynToHvFn", "httpLit", "httpNameArgFn", "httpNameStrictFn", "httpHdrGlobals", "httpDynHeadersFn",
      "httpDynWriteHeadFn", "httpInspectStrArrFn", "httpWriteHeadDynFn", "httpChunkGlobals", "httpDynChunkArgFn",
      "httpDynChunkFn", "httpAgentArgFn", "httpTimeoutGivenFn", "httpTimeoutErrFn", "httpAgentIsFalseFn",
      "httpAgentTableFn", "httpIncHeadersFn", "streqX", "httpGetHeadersFn", "httpAgentGetNameFn",
    ],
  },
  "http/dyn-handle": {
    header:
      "Assembler part: INC-29 U2, the checked-dynamic HANDLE surface of\n" +
      " * node:http: key reads, writes and method calls on a boxed\n" +
      " * IncomingMessage, ServerResponse, ClientRequest, Server or Agent, its\n" +
      " * dyn listeners, and the module object's own keys.",
    exportName: "httpDynHandlePart",
    methods: [
      "httpHandleKeyGetFn", "httpHandleKeySetFn", "emitHttpDynListener", "httpHandleInvokeFn", "httpTopKeyGetFn",
      "httpTopKeySetFn", "httpTopInvokeFn",
    ],
  },
  "process/output-streams": {
    header:
      "Assembler part: process.stdout / process.stderr as dynamic values (a\n" +
      " * HANDLE tagged by fd): their handle arms composed in front of a\n" +
      " * module's own handle family, and their key reads, `in` and calls.",
    exportName: "processOutputStreamsPart",
    methods: ["composeProcStreamHandle", "psIsStream", "psFd", "psFence", "psKeyGetFn", "psInFn", "psInvokeFn"],
  },
  "process/kill": {
    header:
      "Assembler part: process.kill's checks (INC-26 P3): the pid check\n" +
      " * before any kill(2), and the result render with its named errors.\n" +
      " * Also process.cpuUsage's check of its `prev` argument.",
    exportName: "processKillPart",
    methods: ["emitKillPidCheck", "emitKillResultRender", "emitCpuPrevFieldCheck", "emitKillNamedErrorCheck"],
  },
  "process/emit-warning": {
    header:
      "Assembler part: process.emitWarning (INC-26 P3): the warning built\n" +
      " * and dispatched, the plain Error value it builds, and Node's default\n" +
      " * report with its once-per-process trace-warnings hint.",
    exportName: "processEmitWarningPart",
    methods: ["warnHintPrintedG", "emitProcessEmitWarning", "emitBuildPlainError", "defaultWarningReportHelper"],
  },
  "strings/pooled-literals": {
    header:
      "Assembler part: pooled string literals (perf unit P1): one lazily\n" +
      " * built array per distinct literal value, held in a module global,\n" +
      " * and the SCRIPTC_WASM_LIT_CHECK=1 re-check of a pooled literal.",
    exportName: "stringsPooledLiteralsPart",
    methods: ["pushStrLit", "pushStrLitInto", "litCheckHelper"],
  },
};

/* emitHttpLibCall's doc comment sits above tls's section comment, in
 * emitTlsoNew's leading comments (the tls section was inserted between
 * them): it moves to emitHttpLibCall. */
const DETACHED_DOCS = [{ in: "emitTlsoNew", startsWith: "/** node:http's libCalls (http.ts).", to: "emitHttpLibCall" }];

/* Text that names a moved method's file: [file, exact text, replacement]. */
const LITERALS = "assembler/strings/pooled-literals.ts";
const REPOINTS = [
  [
    "packages/compiler/test/wasm-p1-perf.test.ts",
    " *   1. pooled string literals (emitter.ts pushStrLitInto),",
    ` *   1. pooled string literals (${LITERALS} pushStrLitInto),`,
  ],
  [
    "packages/compiler/src/backend/wasm/fs.ts",
    "  /** Push a compile-time STRING LITERAL (emitter.ts's `pushStrLitInto`). */",
    `  /** Push a compile-time STRING LITERAL (${LITERALS}'s \`pushStrLitInto\`). */`,
  ],
  [
    "packages/compiler/src/backend/wasm/fs-ladders.ts",
    "  /** Push a compile-time string literal onto `c` (emitter.ts's\n   * `pushStrLitInto`). */",
    `  /** Push a compile-time string literal onto \`c\` (${LITERALS}'s\n   * \`pushStrLitInto\`). */`,
  ],
  [
    "packages/compiler/src/backend/wasm/process.ts",
    "  /** Push a UTF-16 string LITERAL onto `c`'s stack (emitter.ts's own\n   * `pushStrLitInto`, threaded through",
    `  /** Push a UTF-16 string LITERAL onto \`c\`'s stack (${LITERALS}'s\n   * \`pushStrLitInto\`, threaded through`,
  ],
  [
    "packages/compiler/src/backend/wasm/regex-value.ts",
    " * plus array.new_data. Unlike emitter.ts's own pushStrLitInto (which",
    ` * plus array.new_data. Unlike ${LITERALS}'s pushStrLitInto (which`,
  ],
  [
    "packages/compiler/src/backend/wasm/regex-value.ts",
    "  /** pushStrLitInto's own array.new_data shape (emitter.ts:14846-14860),",
    `  /** pushStrLitInto's own array.new_data shape (${LITERALS}),`,
  ],
];

runMethodMoveUnit({ tag: "e7", parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });

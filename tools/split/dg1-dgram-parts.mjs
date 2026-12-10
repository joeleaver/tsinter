/* Unit DG1's modules of dgram.ts's top-level declarations
 * (dgramb/codes.ts, dgramb/layout.ts, dgramb/deps.ts), DgramBuilder's
 * parts (dgramb/) and its bookkeeping repoints; tools/split/dg1-dgram.mjs
 * runs them. */
export const DECLS = {
  codes: {
    header:
      "The codes dgram.ts's DgramBuilder speaks: netCall's UDP ops (abi.ts),\n" +
      " * evPoll's UDP kinds (source 2), the host-failure trap's text, and the\n" +
      " * checked-dynamic kinds (dyn.ts DK).",
    names: [
      "OP_CLOSE", "OP_UDP_BIND", "OP_UDP_CONNECT", "OP_UDP_SEND", "OP_UDP_RECV_START", "EV_UDP_MESSAGE", "EV_UDP_ERROR",
      "HOST_FAILURE", "K_NULL", "K_BOOL", "K_NUM", "K_STR", "K_ARR", "K_UNDEF", "K_BYTES", "K_FUNC",
    ],
  },
  layout: {
    header:
      "The layout of dgram.ts's structs: eqref, the $udp socket's field\n" +
      " * indices, its listener lists (UList, DGRAM_LISTS), and the closure\n" +
      " * environment's fields (Env).",
    names: [
      "EQ_HEAP", "EQ_REF", "U_H", "U_BIND", "U_CONN", "U_REUSE", "U_UNREF", "U_RECV", "U_CLOSED", "U_LADDR", "U_LPORT",
      "U_QUEUE", "U_QN", "U_QSET", "U_LSUCC", "U_LMSG", "U_LERR", "U_LLISTEN", "U_LCLOSE", "U_LCONNECT", "UList",
      "DGRAM_LISTS", "E_A", "E_B", "E_C", "E_N", "E_X", "Env",
    ],
  },
  deps: {
    header: "What dgram.ts's DgramBuilder needs from the emitter that owns it:\n * DgramDeps.",
    names: ["DgramDeps"],
  },
};

export const PARTS = {
  listeners: {
    header:
      "DgramBuilder part: a socket's listener lists (lib/events.js's on,\n" +
      " * once, emit and remove) and the 'error' emit.",
    exportName: "dgramListenersPart",
    methods: ["pairOf", "argTypes", "addFn", "removeFn", "emitFn", "on", "emitErrorFn"],
  },
  closures: {
    header:
      "DgramBuilder part: the closures the state machines defer work in:\n" +
      " * their environments, a tick's body, building one, process.nextTick\n" +
      " * and calling a void closure.",
    exportName: "dgramClosuresPart",
    methods: ["envT", "errEnvT", "tick", "clos", "nextTick", "callVoid"],
  },
  memory: {
    header:
      "DgramBuilder part: linear memory: the staging base, u32 loads and\n" +
      " * stores, staging an address for the host and reading back the\n" +
      " * bound address.",
    exportName: "dgramMemoryPart",
    methods: ["base", "loadU32", "storeU32", "stageAddrFn", "readLocalFn"],
  },
  bind: {
    header:
      "DgramBuilder part: the socket and its bind: createSocket, the health\n" +
      " * check, bind's state machine (the lookup, 'listening', the queue of\n" +
      " * work deferred until it) and port validation.",
    exportName: "dgramBindPart",
    methods: [
      "newFn", "healthFn", "lookupCheckFn", "bindFn", "pairT", "removeBoth", "onListeningFn", "removeListenersFn",
      "afterBindLookupFn", "enqueueFn", "onListenSuccessFn", "portFn",
    ],
  },
  connect: {
    header:
      "DgramBuilder part: Socket.prototype.connect: its state machine, the\n" +
      " * implicit bind before it, 'connect' and its errors.",
    exportName: "dgramConnectPart",
    methods: ["connectFn", "connectNowFn", "connectInnerFn", "doConnectFn", "emitConnectFn", "connectErrorFn"],
  },
  send: {
    header:
      "DgramBuilder part: Socket.prototype.send once its arguments are\n" +
      " * checked: deferred until bound, then one datagram to the host.",
    exportName: "dgramSendPart",
    methods: ["sendFn", "sendTypedFn", "sendLaterFn", "sendBoundFn", "doSendTickFn", "doSendFn"],
  },
  "send-check": {
    header:
      "DgramBuilder part: send's checked-dynamic ladder (Socket.prototype.send's\n" +
      " * signature shuffle and validation over dynamic arguments).",
    exportName: "dgramSendCheckPart",
    methods: ["toU32Fn", "truthy", "truthyFn", "kind", "byteLenFn", "sendChkFn"],
  },
  handle: {
    header:
      "DgramBuilder part: the rest of a socket handle's life: close,\n" +
      " * address(), ref/unref, and netb/'s alive and event hooks.",
    exportName: "dgramHandlePart",
    methods: [
      "closeFn", "closeLaterFn", "closeTickFn", "addressCheckFn", "addrStrFn", "addrPortFn", "refFn", "aliveFn", "eventFn",
    ],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-dgram.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the DgramBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split node:dgram builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * DgramBuilder (dgram.ts, parts under dgramb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // dgram.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/dgram.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-promises.test.ts (the promise runtime's builder) and\n * wasm-install-part-bigint.test.ts (the BigInt builder). */",
    " * wasm-install-part-promises.test.ts (the promise runtime's builder),\n * wasm-install-part-bigint.test.ts (the BigInt builder) and\n * wasm-install-part-dgram.test.ts (the node:dgram builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`PromiseBuilder` (`backend/wasm/promises.ts`, parts under `backend/wasm/promisesb/`) and\n`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`)\nare split the same way.\n",
    "`PromiseBuilder` (`backend/wasm/promises.ts`, parts under `backend/wasm/promisesb/`),\n`BigBuilder` (`backend/wasm/bigint.ts`, parts under `backend/wasm/bigintb/`) and\n`DgramBuilder` (`backend/wasm/dgram.ts`, parts under `backend/wasm/dgramb/`)\nare split the same way.\n",
  ],
];

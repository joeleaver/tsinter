/* Unit PM1's declaration modules and parts of promises.ts's PromiseBuilder
 * (promisesb/), and its bookkeeping repoints; tools/split/pm1-promises.mjs
 * runs them. */
export const DECLS = {
  deps: {
    header: "What promises.ts's PromiseBuilder needs from the emitter that owns\n * it: PromiseDeps.",
    names: ["PromiseDeps"],
  },
  fields: {
    header:
      "The field indices of the promise runtime's structs: the promise\n" +
      " * (promT), the waiter node, and the combinators' reaction nodes\n" +
      " * (Promise.all's shared countdown and entry, Promise.race's entry).",
    names: [
      "PROM_STATE", "PROM_KIND", "PROM_F64", "PROM_REF", "P_WAIT_HEAD", "P_WAIT_TAIL", "PROM_OBSERVED", "P_NEXT",
      "PROM_PRE", "PROM_REPORTED_UNHANDLED", "PROM_DYNVIEW", "PROM_CONV", "W_CLOS", "W_FRAME", "W_NEXT", "W_CTX",
      "ALL_REMAINING", "ALL_RESULT", "ALL_VALUES", "ALLE_STATE", "ALLE_INDEX", "ALLE_SRC", "RACEE_DST", "RACEE_SRC",
    ],
  },
};

export const PARTS = {
  waiters: {
    header:
      "PromiseBuilder part: minting a promise, parking a waiter on one\n" +
      " * (the bare await's turn, subscribe and subscribeHandled), and the\n" +
      " * microtask queue's drain loop.",
    exportName: "promiseWaitersPart",
    methods: ["mint", "hop", "subscribe", "subscribeHandled", "drain"],
  },
  handled: {
    header:
      "PromiseBuilder part: the rejectionHandled FIFO (RULING P1-R5): its\n" +
      " * globals, the enqueue a late handler's attach makes, and the two\n" +
      ' * drains that fire process.on("rejectionHandled") once per promise.',
    exportName: "promiseHandledPart",
    methods: [
      "pendingHandledRef", "pendingHandledHeadG", "pendingHandledTailG", "enqueuePendingHandled",
      "drainPendingHandled", "drainPendingHandledInvoked",
    ],
  },
  settle: {
    header:
      "PromiseBuilder part: settling a promise (first settle wins, the\n" +
      " * waiters move to the queue, a rejection joins the ledger), copying\n" +
      " * one promise's outcome into another, and the prologue and epilogue\n" +
      " * hooks the emitter's finalization puts around settle and subscribe.",
    exportName: "promiseSettlePart",
    methods: [
      "settleFrom", "settle", "settleBuilt", "prependSettleProlog", "appendSettleEpilog", "subscribeBuilt",
      "prependSubscribeProlog", "recomposeSettle",
    ],
  },
  report: {
    header:
      "PromiseBuilder part: the unhandled-rejection report: the rendered\n" +
      " * line and its trap (S010), the top-level-await root's own stop, the\n" +
      " * quiescent ledger walk, and its listener-dispatching twin.",
    exportName: "promiseReportPart",
    methods: ["emitReport", "rootReport", "report", "reportInvoked"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-promises.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the PromiseBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split promise-runtime builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * PromiseBuilder (promises.ts, parts under promisesb/). installPart\n" +
  " * itself: wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // promises.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/promises.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-fetch.test.ts (the fetch() builder) and\n * wasm-install-part-fs-ladders.test.ts (the fs argument-validation\n * ladders' builder). */",
    " * wasm-install-part-fetch.test.ts (the fetch() builder),\n * wasm-install-part-fs-ladders.test.ts (the fs argument-validation\n * ladders' builder) and\n * wasm-install-part-promises.test.ts (the promise runtime's builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`FetchBuilder` (`backend/wasm/fetch.ts`, parts under `backend/wasm/fetchb/`) and\n`FsLaddersBuilder` (`backend/wasm/fs-ladders.ts`, parts under `backend/wasm/fsl/`)\nare split the same way.\n",
    "`FetchBuilder` (`backend/wasm/fetch.ts`, parts under `backend/wasm/fetchb/`),\n`FsLaddersBuilder` (`backend/wasm/fs-ladders.ts`, parts under `backend/wasm/fsl/`) and\n`PromiseBuilder` (`backend/wasm/promises.ts`, parts under `backend/wasm/promisesb/`)\nare split the same way.\n",
  ],
];

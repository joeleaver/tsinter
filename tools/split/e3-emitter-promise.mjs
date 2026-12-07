#!/usr/bin/env node
/* Unit E3 of the oversize-file split: the promise region of
 * backend/wasm/emitter.ts (an awaited promise read back, fs/promises,
 * new Promise and Promise.withResolvers, a typed destination adopting an
 * any-held promise, Promise.all / allSettled / race, the import bridge's
 * `then` reaction, the dyn promise side and the island promise bridges)
 * moves out of the Assembler class into part files under
 * backend/wasm/assembler/promise/.
 *
 * A PURE MOVE of methods, run by tools/split/lib/method-move-unit.mjs
 * (its header lists the edits and refusals). The fields the moved methods
 * use (their caches, the dyn promise gate's flags) stay in the class,
 * under their section comments; a section comment that heads a method
 * moves with it.
 *
 * Left in place: the queueMicrotask machinery (mtFrameInfo, mtResumeHelper,
 * mtEnqueueHelper, mtEnqueueDynHelper), whose methods read Assembler's
 * static fields (a part would import emitter.ts at run time, a cycle), and
 * the promise helpers scattered elsewhere in the class (the top-level-await
 * root, boxPromiseReasonToDyn, tpPromiseHelper), which later units move
 * with their neighbours.
 *
 * Run from the repo root, on a fresh origin/develop checkout:
 *   node tools/split/e3-emitter-promise.mjs
 * On a tree where it has already run it does nothing. */
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

/* Part (path under assembler/, no extension) → its header comment, its
 * export, and the Assembler methods it holds. */
const PARTS = {
  "promise/awaited": {
    header:
      "Assembler part: an awaited promise, read back. The re-entry rejection\n" +
      " * check, a settled promise's payload read by a static type, and the\n" +
      " * union-armed await's value (`%async.settledUnion`).",
    exportName: "promiseAwaitedPart",
    methods: ["emitRejectCheckOn", "emitSettledPayload", "awaitUnionArm", "emitSettledUnion"],
  },
  "promise/fs-promises": {
    header:
      "Assembler part: fs/promises open and the FileHandle methods, each an\n" +
      " * already-settled promise (SEMANTICS.md S074), with Node's integer and\n" +
      " * range validation of their arguments.",
    exportName: "fsPromisesPart",
    methods: ["emitNotInteger", "emitRangeErrorInto", "emitFileHandleCall", "emitFspSettled"],
  },
  "promise/constructor": {
    header:
      "Assembler part: `new Promise(executor)` and `Promise.withResolvers()`.\n" +
      " * The settler closures over a minted promise, and the executor's call,\n" +
      " * whose throw rejects the promise.",
    exportName: "promiseConstructorPart",
    methods: ["settlerEnvFor", "settlerFor", "pushSettler", "emitNewPromise", "emitWithResolvers"],
  },
  "promise/typed-adopt": {
    header:
      "Assembler part: a typed destination adopting an any-held promise\n" +
      " * (board #234). `%w.async.adoptAs:<T>`, the island-exit casts its\n" +
      " * reaction reads a fulfilment through, and the typed `%async.settle`\n" +
      " * of a `dynCheck` resolution.",
    exportName: "promiseTypedAdoptPart",
    methods: ["typedResolverKeys", "isTypedDynResolution", "jsExitScalarFn", "jsExitArrFn", "adoptAsFn", "emitTypedDynSettle"],
  },
  "promise/all": {
    header:
      "Assembler part: Promise.all and Promise.allSettled. The reactions\n" +
      " * each entry subscribes (the spec's resolveElement and its settled\n" +
      " * twin), the interned combinator bodies, and island Promise.all.",
    exportName: "promiseAllPart",
    methods: [
      "pushReactionClosure", "pushAllFulfilment", "allReactionFor", "promiseAllFor", "emitIslandPromiseAll",
      "allSettledReactionFor", "emitPromiseAllSettled", "emitPromiseAll",
    ],
  },
  "promise/race": {
    header:
      "Assembler part: Promise.race. Its reaction (first settle wins), the\n" +
      " * retag plan for an entry whose payload type differs from the result's,\n" +
      " * and the combinator itself.",
    exportName: "promiseRacePart",
    methods: ["raceReactionFor", "raceRetagPlan", "emitRaceRetag", "emitPromiseRace"],
  },
  "promise/then-bridge": {
    header:
      "Assembler part: the import bridge's promise machinery (increment 21,\n" +
      " * stage C). The `then` reaction's frame and function (run a handler,\n" +
      " * then settle a destination promise with its result), and the forced\n" +
      " * \"copy\" race reaction it reuses.",
    exportName: "promiseThenBridgePart",
    methods: ["thenEntryType", "thenReactionFn", "buildThenRxBody", "raceReactionForCopy"],
  },
  "promise/dyn-view": {
    header:
      "Assembler part: the dyn promise side (INC-27 U4). The gate sampled\n" +
      " * once after every function is walked (finalizeDynProm), a typed\n" +
      " * promise's payload converted to dyn once and cached\n" +
      " * (%w.dynprom.view), and the readers and copy reaction built over it.",
    exportName: "promiseDynViewPart",
    methods: [
      "markDynPromGate", "deferDynPromBody", "dynPromConvFor", "finalizeDynProm", "dynPromViewFn", "emitPromPayloadToDyn",
      "buildDynPromView", "dynPromConvFn", "buildCopyRxGated", "emitSettleFromView", "emitRejectFromCellAndReturn",
      "pushBoxedPromise",
    ],
  },
  "promise/dyn-adopt": {
    header:
      "Assembler part: adopting a promise held in dyn (boards #176 #177 #182\n" +
      " * #184). Settle's adoption prologue, the import spine it holds fixed,\n" +
      " * the dyn copy reaction, %w.dynprom.resolve (PromiseResolve) and\n" +
      " * %w.prom.readDyn.",
    exportName: "promiseDynAdoptPart",
    methods: [
      "needSettleAdopt", "isImportSpineThen", "isImportSpineResolve", "adoptInSettle", "dynCopyRxFn", "dynPromResolveFn",
      "promReadDynFn",
    ],
  },
  "promise/dyn-then": {
    header:
      "Assembler part: then/catch/finally on a PROMISE box (%w.dynthen.*).\n" +
      " * The derived promise, the reaction, its resolve function and\n" +
      " * adoption job, and `.finally`'s wait on its handler's result.",
    exportName: "promiseDynThenPart",
    methods: ["dynThenEntryType", "dynThenFinEntryType", "dynThenGoFn", "dynThenRxFn", "dynThenResolveFn", "dynThenAdoptFn", "dynThenFinFn"],
  },
  "promise/island-bridge": {
    header:
      "Assembler part: island promises bridged to static ones. The\n" +
      " * `Promise<any[]>` bridge (its settle, attach, root and settled\n" +
      " * epilogue), the `any[]` exit's refusal, and `jsBridgePromise`.",
    exportName: "promiseIslandBridgePart",
    methods: [
      "emitArrExitFail", "bridgeArrSettleFn", "bridgeList", "bridgeAttachFn", "bridgeRootFn", "finalizeBridgeRoot",
      "bridgeSettledFn", "emitJsBridgePromise",
    ],
  },
};

/* Doc comments that sat above the wrong member (others were inserted
 * between a comment and the method it documents): the comment in member
 * `in`'s leading comments that starts with `startsWith` moves to the
 * front of moved method `to`'s. */
const DETACHED_DOCS = [{ in: "emitNotInteger", startsWith: "/** INC-26 P5 (design §6.5, S074", to: "emitFspSettled" }];

runMethodMoveUnit({ tag: "e3", parts: PARTS, detachedDocs: DETACHED_DOCS });

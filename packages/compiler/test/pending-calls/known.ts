/* GH #1051: what is known of the runtime's calls and stands neither in the
 * table (src/backend/shared/runtime-throws.ts) nor in the modules.
 * pending-calls.test.ts holds the modules to these lists: they get shorter,
 * and a line that nothing needs any more fails there too. */
import type { Harmless } from "./module.js";

/** Calls that the analysis must not follow: the function called can raise,
 * but not from this place, which only reading the code shows. With them every
 * entry of the table that says "cannot" is shown for programs.ts; whoever
 * changes one of these functions has to read it again. */
export const HARMLESS: readonly Harmless[] = [
  { from: "%w.json.toFixed0", to: "%w.json.toFixed", why: "it passes 0 digits, inside the range that toFixed checks" },
  { from: "%w.om.builtin:*", to: "%w.dyn.om.defineOn", why: "it defines new keys on an object it has just made, which is neither frozen nor has them" },
  { from: "dyn.packPush", to: "%w.dyn.arrOf", why: "the pack is an array the compiler has just made, never a view with accessors" },
  // On a stream that is just being made nobody listens for 'newListener' yet.
  { from: "transform.new", to: "%w.ee.entryAppend", why: "a new stream has no 'newListener' listener to call" },
  { from: "transform.init", to: "%w.ee.entryAppend", why: "a new stream has no 'newListener' listener to call" },
  { from: "passthrough.new", to: "%w.ee.entryAppend", why: "a new stream has no 'newListener' listener to call" },
  // write() and end() call no callback of a socket themselves. wSync is set
  // around the write, so onwrite leaves the callbacks to a later tick.
  { from: "%w.net.writeOrBuffer", to: "%w.net._writeGeneric", why: "wSync is set, and the stream is not ending" },
  { from: "%w.net.doWrite", to: "%w.net._writeGeneric", why: "wSync is set, and the stream is not ending" },
  { from: "%w.net.doWrite", to: "%w.net.onwrite", why: "wSync is set, and the stream is not ending" },
  { from: "%w.net.end", to: "%w.net.finishMaybe", why: "sync = 1 leaves the finish to a later tick, and a shutdown that fails at once finds no end() callback: they are listed only after this call" },
];

/** What makes a call that can raise and on some path doesn't test for it
 * before the program goes on (or before its own next call that can raise). */
export interface Unchecked { declared: string[]; throws: string[]; nodes: string[] }

export const UNCHECKED: Unchecked = {
  /** Declared not yet checked in the table. */
  declared: [
    "insp.error", "process.emitWarning", "buffer.concat", "stream.pipeline", "stream.pipelineDyn", "sp.pipeline",
    "sc.text", "sc.json", "sc.buffer", "readable.push", "readable.pushStr", "readable.pushNull", "readable.pushU",
    "readable.unshift", "readable.unshiftStr", "readable.read", "readable.pause", "readable.setEncoding",
    "readable.pushStrEnc", "readable.nextChunkDyn", "readable.pipe", "readable.unpipe", "writable.write",
    "writable.writeStr", "writable.end", "stream.destroy", "stream.destroyErr", "error.toString", "dyn.errInstanceof",
    "dyn.ownSymbols", "console.swapped", "console.receiver", "dyn.arrAt",
  ],
  /** Declared throwing, and checked, but not on every path. */
  throws: [
    "assert.eqDyn", "insp.dynS", "dyn.keySet", "dyn.arrLen", "http.request", "http.requestCb", "http.requestAgent",
    "http.requestAgentCb", "https.requestCb", "https.requestUrlCb", "http.requestUrlCb",
  ],
  /** Expressions and statements that are no libCall, by kind. */
  nodes: [
    "bytesNew", "call", "callValue", "caughtToDyn", "dynFrom", "dynHasKey", "dynInvoke", "dynTest", "fieldSet",
    "jsExit", "jsFits", "jsOp add", "jsOp callFn", "jsOp callMethod", "jsOp div", "jsOp ge", "jsOp getIdx", "jsOp gt",
    "jsOp le", "jsOp lt", "jsOp mod", "jsOp mul", "jsOp neg", "jsOp pow", "jsOp setIdx", "jsOp sub", "jsonStringify",
    "new", "typedIntegrity", "virtualCall",
  ],
};

/** The same with the shared checks on (SHARED_CHECKS). */
export const UNCHECKED_SHARED: Unchecked = {
  /** Declared not yet checked in the table. */
  declared: [
    "process.emitWarning", "console.receiver", "dyn.arrAt",
  ],
  /** Declared throwing, and checked, but not on every path. */
  throws: [
    "assert.eqDyn", "insp.dynS", "dyn.keySet", "http.request", "http.requestCb", "http.requestAgent",
    "http.requestAgentCb", "https.requestCb", "https.requestUrlCb", "http.requestUrlCb",
  ],
  /** Expressions and statements that are no libCall, by kind. */
  nodes: [
    "bytesNew", "call", "caughtToDyn", "dynFrom", "dynHasKey", "dynInvoke", "dynTest", "fieldSet", "jsExit", "jsFits",
    "jsOp add", "jsOp callFn", "jsOp callMethod", "jsOp div", "jsOp ge", "jsOp getIdx", "jsOp gt", "jsOp le",
    "jsOp lt", "jsOp mod", "jsOp mul", "jsOp neg", "jsOp pow", "jsOp setIdx", "jsOp sub", "jsonStringify", "new",
    "typedIntegrity",
  ],
};

/* GH #1051: calls that the analysis of pending-calls.test.ts must not follow:
 * the function called can raise, but not from this place, which only reading
 * the code shows. With them every entry of the table (src/backend/shared/
 * runtime-throws.ts) that says "cannot" holds for programs.ts.
 *
 * `raises` names what the place was read for. A function that begins to raise
 * behind it fails the test until somebody has read it again. */
import type { Harmless } from "./module.js";

const LISTENERS = ["ee.emitDispatch > (through a reference)"];
/** What runs a socket's callbacks and listeners once a write is done. */
const WRITTEN = [
  "net.onwriteError > (through a reference)", "net.errorBuffer > (through a reference)",
  "net.callFinished > (through a reference)", "net.emit.sock* > (through a reference)",
  "net.afterWrite > (through a reference)",
];

export const HARMLESS: readonly Harmless[] = [
  { from: "bytesNew of nothing", to: "%w.bytes.new:*", raises: ["bytes.new:u8"], why: "it passes the length 0, which is never refused" },
  { from: "%w.json.toFixed0", to: "%w.json.toFixed", raises: ["json.toFixed"], why: "it passes 0 digits, inside the range that toFixed checks" },
  {
    from: "%w.om.builtin:*", to: "%w.dyn.om.defineOn",
    raises: [
      // A definition that is refused.
      "dyn.om.defineOn", "dyn.om.defineOn > dyn.om.define",
      // The target is a function, a view, an error or a Buffer.
      "dyn.om.fnSeed > dyn.keyGet", "dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)",
      "dyn.viewKeyGet > dyn.keyGet", "dyn.errLiveMember > %errv.get", "dyn.keyGetV > dyn.keyGet",
      "dyn.bytesMember > dyn.om.getProto", "dyn.bytesMember > dyn.hasKey", "dyn.bytesProtoHas > dyn.om.getProto",
      "dyn.bytesProtoHas > dyn.hasKey", "dyn.fnHas > dyn.hasOwn", "dyn.inheritsStatic > dyn.hasOwn",
      "dyn.hasKey > dyn.hasOwn",
      // A getter on it.
      "dyn.callGetter > dyn.call", "dyn.call > json.toFixed", "dyn.call > json.toPrecision", "dyn.call > (through a reference)",
    ],
    why: "it defines new keys on a plain object it has just made, which is neither frozen nor has them",
  },
  {
    from: "dyn.packPush", to: "%w.dyn.arrOf",
    raises: ["dyn.viewCall0 > (through a reference)", "dyn.viewCall1 > (through a reference)"],
    why: "the pack is an array the compiler has just made, never a view with accessors",
  },
  { from: "transform.new", to: "%w.ee.entryAppend", raises: LISTENERS, why: "a new stream has no 'newListener' listener to call" },
  { from: "transform.init", to: "%w.ee.entryAppend", raises: LISTENERS, why: "a new stream has no 'newListener' listener to call" },
  { from: "passthrough.new", to: "%w.ee.entryAppend", raises: LISTENERS, why: "a new stream has no 'newListener' listener to call" },
  // write() and end() call no callback of a socket themselves. wSync is set
  // around the write, so onwrite leaves the callbacks to a later tick.
  { from: "%w.net.writeOrBuffer", to: "%w.net._writeGeneric", raises: WRITTEN, why: "wSync is set, and the stream is not ending" },
  { from: "%w.net.doWrite", to: "%w.net._writeGeneric", raises: WRITTEN, why: "wSync is set, and the stream is not ending" },
  { from: "%w.net.doWrite", to: "%w.net.onwrite", raises: WRITTEN, why: "wSync is set, and the stream is not ending" },
  {
    from: "%w.net.end", to: "%w.net.finishMaybe",
    raises: ["net.callFinished > (through a reference)", "net.emit.sock* > (through a reference)"],
    why: "sync = 1 leaves the finish to a later tick, and a shutdown that fails at once finds no end() callback: they are listed only after this call",
  },
];

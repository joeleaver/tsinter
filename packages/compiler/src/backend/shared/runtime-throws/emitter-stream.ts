/* The runtime calls of IrLibFnEmitterStream (ir/nodes/lib-fn/emitter-stream.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnEmitterStream } from "../../../ir/nodes/lib-fn/emitter-stream.js";
import { THROWS, cannot, type RuntimeThrow } from "./entry.js";

/** Declared throwing because nobody has read it: no program of the corpus uses it. */
const UNREAD = THROWS;

export const EMITTER_STREAM_THROWS = {
  // new RegExp compiles the pattern eagerly: an invalid pattern or flag throws Node's catchable
  // SyntaxError at construction.
  "regex.new": THROWS,
  "dyn.cloneTransferFail": THROWS,
  "emitter.new": cannot("allocates an emitter with no listeners"),
  "emitter.ctor": cannot("only evaluates the receiver, there is nothing to set up"),
  "emitter.on": THROWS,
  "emitter.off": THROWS,
  "emitter.checkListener": THROWS,
  "emitter.onDyn": THROWS,
  "emitter.offDyn": THROWS,
  "emitter.removeAll": THROWS,
  // EventEmitter dispatch runs user listeners synchronously (emit), and the mutation forms fire
  // the newListener/removeListener meta events — any of them can throw. emitError additionally
  // THROWS its payload when 'error' has no listener, Node's unhandled-'error' contract.
  "emitter.emit": THROWS,
  "emitter.emitError": THROWS,
  "emitter.count": cannot("reads the number of listeners stored under the name"),
  "emitter.countFn": cannot("counts stored listeners by comparing function references"),
  "emitter.onGen": THROWS,
  "emitter.offGen": THROWS,
  "emitter.emitGen": THROWS,
  "emitter.countGen": UNREAD,
  "emitter.countFnGen": UNREAD,
  "emitter.removeAllGen": THROWS,
  "emitter.names": cannot("copies the stored event names into a new array"),
  "emitter.listeners": cannot("copies the stored listeners into a new array without calling them"),
  // setMaxListeners(n) throws Node's ERR_OUT_OF_RANGE RangeError for negative/NaN arguments; the
  // static form's default-max write validates identically (Node's validateNumber(n,
  // "setMaxListeners", 0)).
  "emitter.setMax": THROWS,
  "emitter.getMax": cannot("reads the emitter's stored listener limit"),
  "emitter.onData": THROWS,
  "emitter.onDataDyn": THROWS,
  "emitter.emitData": THROWS,
  "emitter.setDefaultMax": THROWS,
  "emitter.getDefaultMax": cannot("reads the default listener limit from a global"),
  "readable.new": cannot("allocates a stream and stores its options and callbacks"),
  "writable.new": cannot("allocates a stream and stores its options and callbacks"),
  "duplex.new": cannot("allocates a stream and stores its options and callbacks"),
  "transform.new": cannot("sets up a new stream, which has no listeners to call yet"),
  "passthrough.new": cannot("sets up a new stream, which has no listeners to call yet"),
  "readable.init": cannot("stores the options and callbacks in the new stream's state"),
  "writable.init": cannot("stores the options and callbacks in the new stream's state"),
  "duplex.init": cannot("stores the options and callbacks in the new stream's state"),
  "transform.init": cannot("sets up a new stream, which has no listeners to call yet"),
  "passthrough.init": UNREAD,
  // stream operations run user code synchronously (option callbacks, listeners), like emit; the
  // dynamic options constructors refuse a wrong option at run time
  "stream.finished": THROWS,
  "stream.finishedDyn": THROWS,
  "stream.pipeline": THROWS, // a 'pipe' or 'newListener' listener runs inside the call
  "stream.pipelineDyn": THROWS, // a 'pipe' or 'newListener' listener runs inside the call
  "sp.finished": THROWS,
  "sp.pipeline": THROWS, // a 'pipe' or 'newListener' listener runs inside the call
  "sc.text": THROWS, // a failure rejects the promise
  "sc.json": THROWS, // a failure rejects the promise
  "sc.buffer": THROWS, // a failure rejects the promise
  "readable.newDyn": THROWS,
  "writable.newDyn": THROWS,
  "duplex.newDyn": THROWS,
  "transform.newDyn": THROWS,
  "passthrough.newDyn": THROWS,
  // GH #86: an invalid highWaterMark or an unknown readable encoding in a runtime options
  // record: Node's TypeError
  "readable.initDyn": THROWS,
  "writable.initDyn": THROWS,
  "duplex.initDyn": THROWS,
  "transform.initDyn": THROWS,
  "passthrough.initDyn": THROWS,
  "readable.push": THROWS, // a 'data' listener runs inside the call
  "readable.pushStr": THROWS, // a 'data' listener runs inside the call
  "readable.pushNull": THROWS, // a 'readable' or 'data' listener runs inside the call
  "readable.pushU": THROWS, // a 'data' or 'readable' listener runs inside the call
  "readable.pushDyn": THROWS,
  "readable.unshift": THROWS, // a 'data' listener runs inside the call
  "readable.unshiftStr": THROWS, // a 'data' listener runs inside the call
  "readable.read": THROWS, // a 'data' listener runs inside the call; what the read callback throws waits for the 'error' tick (streamb/held-throw.ts)
  "readable.pause": THROWS, // a 'pause' listener runs inside the call
  "readable.resume": THROWS, // it sets flags and schedules a tick
  "readable.setEncoding": THROWS, // it decodes the buffered bytes into a new array, whose length check can raise a RangeError
  "readable.pushStrEnc": THROWS, // a 'data' listener runs inside the call
  "readable.pushEncoding": cannot("stores the encoding's number in the stream's state"),
  "readable.nextChunk": THROWS,
  "readable.nextChunkDyn": THROWS, // it reads at once: a 'data' listener runs inside the call
  "readable.fromArr": cannot("allocates a stream that keeps the array for later reads"),
  "readable.isPaused": cannot("reads the flowing field of the stream's state"),
  "readable.pipe": THROWS, // a 'pipe' or 'newListener' listener runs inside the call
  "readable.unpipe": THROWS, // an 'unpipe' or 'removeListener' listener runs inside the call
  "readable.flowing": cannot("reads the flowing field of the stream's state"),
  "writable.write": THROWS, // the write callback, or a 'data' listener of a Transform, runs inside the call
  "writable.writeStr": THROWS, // the write callback, or a 'data' listener of a Transform, runs inside the call
  "writable.writeU": THROWS,
  "writable.writeDyn": THROWS,
  "writable.end": THROWS, // the write callback, or a listener, runs inside the call; what the final callback throws waits for the 'error' tick
  "writable.cork": cannot("adds one to the cork count in the stream's state"),
  "writable.uncork": THROWS, // a throw in the write callback is reported as uncaught at once
  "stream.destroy": THROWS, // a listener that runs inside the call; what the destroy callback throws waits for the 'error' tick (streamb/held-throw.ts)
  "stream.destroyAborted": THROWS, // a listener that runs inside the call; what the destroy callback throws waits for the 'error' tick (streamb/held-throw.ts)
  "stream.destroyErr": THROWS, // a listener that runs inside the call; what the destroy callback throws waits for the 'error' tick (streamb/held-throw.ts)
  "stream.prop": cannot("answers from the fields and buffered bytes of the stream's state"),
  "stream.errored": cannot("reads the error field of the stream's state"),
  "stream.setRead": cannot("only stores the read callback in the stream's state"),
  "stream.setWrite": cannot("only stores the write callback in the stream's state"),
  "stream.setFinal": cannot("only stores the final callback in the stream's state"),
  "stream.setDestroy": UNREAD,
  "stream.setTransform": UNREAD,
  "stream.setFlush": UNREAD,
  "error.code": cannot("reads the code field of a typed error"),
  "error.syscall": cannot("reads the system call name stored in a typed error"),
  "error.errno": cannot("reads the error number stored in a typed error"),
} satisfies Readonly<Record<IrLibFnEmitterStream, RuntimeThrow>>;

/* LIB_FN_SIGS, part 3: buffers, fs promises, errors, object model, console,
 * emitters, streams, assert, inspect, diagnostics channels and typed data. */
import {
  type IrLibFn,
  type IrType,
  ARRAYBUFFER_T,
  arrayOf,
  BOOL,
  BYTES_U8,
  DYN,
  F64,
  JSVAL,
  REGEX,
  STATS_T,
  STRING,
  SYMBOL_T,
  VOID,
} from "../nodes.js";

/** LIB_FN_SIGS's entries "crypto.randomUUID" … "string.raw", in order (ir/validate/sigs.ts
 * spreads the parts in order). */
export const LIB_FN_SIGS_OBJECTS = {
  "crypto.randomUUID": { argTypes: [], result: STRING },
  "crypto.randomBytesToString": { argTypes: [F64, STRING], result: STRING },
  "crypto.randomBytes": { argTypes: [F64], result: BYTES_U8 },
  "crypto.hashDigestStr": { argTypes: [STRING, STRING, STRING], result: STRING },
  "crypto.hashDigestBytes": { argTypes: [STRING, BYTES_U8, STRING], result: STRING },
  // The Buffer statics and the fs/zlib Buffer forms: fixed always-u8
  // signatures (Buffer IS a Uint8Array — one bytes kind).
  "buffer.fromStr": { argTypes: [STRING, STRING], result: BYTES_U8 },
  "buffer.concat": { argTypes: [arrayOf(BYTES_U8)], result: BYTES_U8 },
  "buffer.byteLenStr": { argTypes: [STRING, STRING], result: F64 },
  "buffer.isEncoding": { argTypes: [STRING], result: BOOL },
  "buffer.concatLen": { argTypes: [arrayOf(BYTES_U8), F64], result: BYTES_U8 },
  // The checked-dynamic compare/equals validators (Node's argument
  // ladders over dyn-boxed invalid-input probes).
  "buffer.compareChk": { argTypes: [DYN, DYN], result: F64 },
  "bytes.equalsChk": { argTypes: [BYTES_U8, DYN], result: BOOL },
  "bytes.compareChk": { argTypes: [BYTES_U8, DYN, DYN, DYN, DYN, DYN], result: F64 },
  "buffer.newStringFail": { argTypes: [DYN], result: BYTES_U8 },
  "fs.toUnixTimestamp": { argTypes: [DYN], result: F64 },
  "fs.existsChk": { argTypes: [DYN, DYN], result: DYN },
  "fs.mkdtempChk": { argTypes: [DYN, DYN, STRING], result: VOID },
  "fs.mkdtempSyncChk": { argTypes: [DYN, DYN, STRING], result: STRING },
  "fs.readFileChk": { argTypes: [DYN, DYN, DYN, STRING], result: VOID },
  "fs.opendirChk": { argTypes: [DYN, DYN, STRING], result: VOID },
  "fs.watchFileChk": { argTypes: [DYN, DYN, STRING], result: VOID },
  "fs.lchmodChk": { argTypes: [DYN, DYN, DYN, STRING], result: VOID },
  "fs.lchmodSyncChk": { argTypes: [DYN, DYN], result: DYN },
  "fsp.lchmodChk": { argTypes: [DYN, DYN], result: { kind: "promise", inner: VOID } },
  "fs.readChk": { argTypes: [DYN, DYN, DYN, DYN, DYN, STRING], result: VOID },
  "fs.streamOptsChk": { argTypes: [DYN, DYN, STRING], result: VOID },
  "error.argTypeThrow": { argTypes: [STRING, STRING, DYN], result: VOID },
  "error.propTypeThrow": { argTypes: [STRING, STRING, DYN], result: VOID },
  "emitter.setMaxChk": { argTypes: [null, DYN], result: VOID },
  "emitter.setDefaultMaxChk": { argTypes: [DYN, STRING], result: VOID },
  "fs.readFileSyncBytes": { argTypes: [STRING], result: BYTES_U8 },
  "fs.writeFileSyncBytes": { argTypes: [STRING, BYTES_U8], result: VOID },
  "fsp.readFileBytes": { argTypes: [STRING], result: { kind: "promise", inner: BYTES_U8 } },
  "zlib.deflateSync": { argTypes: [BYTES_U8], result: BYTES_U8 },
  "zlib.inflateSync": { argTypes: [BYTES_U8], result: BYTES_U8 },
  "process.stdoutWriteBytes": { argTypes: [BYTES_U8], result: BOOL },
  "process.stderrWriteBytes": { argTypes: [BYTES_U8], result: BOOL },
  "fsp.readFile": { argTypes: [STRING, STRING], result: { kind: "promise", inner: STRING } },
  "fsp.writeFile": { argTypes: [STRING, STRING], result: { kind: "promise", inner: VOID } },
  "fsp.mkdir": { argTypes: [STRING], result: { kind: "promise", inner: VOID } },
  "fsp.mkdirMode": { argTypes: [STRING, F64], result: { kind: "promise", inner: VOID } },
  "fsp.mkdirRecursive": { argTypes: [STRING], result: { kind: "promise", inner: VOID } },
  "fsp.mkdirRecursiveMode": { argTypes: [STRING, F64], result: { kind: "promise", inner: VOID } },
  "fsp.writeFileMode": { argTypes: [STRING, STRING, F64], result: { kind: "promise", inner: VOID } },
  "fsp.writeFileExclMode": { argTypes: [STRING, STRING, F64], result: { kind: "promise", inner: VOID } },
  "fsp.unlink": { argTypes: [STRING], result: { kind: "promise", inner: VOID } },
  "fsp.realpath": { argTypes: [STRING], result: { kind: "promise", inner: STRING } },
  "fsp.mkdtemp": { argTypes: [STRING], result: { kind: "promise", inner: STRING } },
  "fsp.copyFile": { argTypes: [STRING, STRING], result: { kind: "promise", inner: VOID } },
  "fsp.access": { argTypes: [STRING, F64], result: { kind: "promise", inner: VOID } },
  "fsp.rmOpts": { argTypes: [STRING, BOOL, BOOL], result: { kind: "promise", inner: VOID } },
  "fsp.chmod": { argTypes: [STRING, F64], result: { kind: "promise", inner: VOID } },
  "fsp.readdir": { argTypes: [STRING], result: { kind: "promise", inner: arrayOf(STRING) } },
  "fsp.rm": { argTypes: [STRING], result: { kind: "promise", inner: VOID } },
  "fsp.stat": { argTypes: [STRING], result: { kind: "promise", inner: STATS_T } },
  "process.argv": { argTypes: [], result: arrayOf(STRING) },
  "process.platform": { argTypes: [], result: STRING },
  // The one libCall whose result type is program-dependent (union ids are
  // per-module): the `result` here is a placeholder — the libCall case
  // checks the union's ARMS ([string, undefinedT] in canonical order)
  // against the module's registry instead.
  "process.envGet": { argTypes: [STRING], result: VOID },
  "process.envSet": { argTypes: [STRING, STRING], result: VOID },
  "process.envUnset": { argTypes: [STRING], result: VOID },
  "process.envPairs": { argTypes: [], result: arrayOf(STRING) },
  "process.exit": { argTypes: [F64], result: VOID },
  "process.cwd": { argTypes: [], result: STRING },
  "process.pid": { argTypes: [], result: F64 },
  "dyn.this": { argTypes: [], result: DYN },
  "process.getuid": { argTypes: [], result: F64 },
  "process.getgid": { argTypes: [], result: F64 },
  "process.execPath": { argTypes: [], result: STRING },
  "process.arch": { argTypes: [], result: STRING },
  "process.versionsNode": { argTypes: [], result: STRING },
  "process.versionsOpenssl": { argTypes: [], result: STRING },
  "process.kill": { argTypes: [F64, STRING], result: BOOL },
  "process.killNum": { argTypes: [F64, F64], result: BOOL },
  "process.stdoutWrite": { argTypes: [STRING], result: BOOL },
  "process.stderrWrite": { argTypes: [STRING], result: BOOL },
  // error.new's result and the receiver slots are builtin-error classes —
  // program-dependent object types, checked in the libCall case.
  "error.new": { argTypes: [STRING], result: VOID },
  "error.newCoded": { argTypes: [STRING, STRING], result: VOID },
  "error.nodeThrow": { argTypes: [F64, STRING, STRING], result: VOID },
  "dyn.toStringCoerce": { argTypes: [DYN], result: STRING },
  // Always throws; the result is the READ's declared type (a typed dummy
  // the unwind abandons) — the libCall case skips the result check.
  "global.undefRead": { argTypes: [STRING], result: VOID },
  // The module TDZ guard: the binding's init flag + its name literal.
  "global.tdzCheck": { argTypes: [BOOL, STRING], result: VOID },
  // `X.name` through a class value: the arg is a program-dependent
  // classval (a null slot; the libCall case checks the kind).
  "class.name": { argTypes: [null], result: STRING },
  "error.ctor": { argTypes: [null, STRING], result: VOID },
  "error.toString": { argTypes: [null], result: STRING },
  // Receiver (any error-hierarchy object) and the program-dependent
  // `string | undefined` result are checked in the libCall case.
  "error.code": { argTypes: [null], result: VOID },
  "error.syscall": { argTypes: [null], result: VOID },
  "error.errno": { argTypes: [null], result: VOID },
  // DOMException: construction takes the two dyn args (WebIDL's
  // resolution runs in the runtime); the %DOMException result is a
  // program-dependent object type, checked in the libCall case. The
  // read surface takes the %DOMException receiver (a null slot — the
  // libCall case checks the class name).
  "error.newDom": { argTypes: [DYN, DYN], result: VOID },
  "error.domCode": { argTypes: [null], result: F64 },
  "error.domHasCause": { argTypes: [null], result: BOOL },
  "error.domCause": { argTypes: [null], result: DYN },
  "error.domClone": { argTypes: [null, DYN], result: VOID },
  "dyn.errInstanceof": { argTypes: [DYN, F64], result: BOOL },
  "dyn.errInstanceofClass": { argTypes: [DYN, STRING], result: BOOL },
  "sym.keyStr": { argTypes: [SYMBOL_T], result: STRING },
  "dyn.keyGuard": { argTypes: [STRING], result: STRING },
  "dyn.keyText": { argTypes: [STRING], result: STRING },
  "dyn.ownSymbols": { argTypes: [DYN], result: DYN },
  "error.stackReset": { argTypes: [null], result: VOID },
  "dyn.objKeys": { argTypes: [DYN], result: DYN },
  "dyn.objEntriesSym": { argTypes: [DYN], result: DYN },
  "dyn.hasOwn": { argTypes: [DYN, STRING], result: BOOL },
  "dyn.assign": { argTypes: [DYN, DYN], result: DYN },
  "dyn.assignExcept": { argTypes: [DYN, DYN, DYN], result: DYN },
  "dyn.propKey": { argTypes: [DYN], result: DYN },
  "dyn.packPush": { argTypes: [DYN, DYN], result: VOID },
  "dyn.packPushSpread": { argTypes: [DYN, DYN, STRING], result: VOID },
  "dyn.packPushSpreadIter": { argTypes: [DYN, DYN], result: VOID },
  "dyn.assignAll": { argTypes: [DYN, DYN], result: DYN },
  "dyn.objCreateNullProto": { argTypes: [], result: DYN },
  "om.defineProperty": { argTypes: [JSVAL, JSVAL, JSVAL], result: JSVAL },
  "om.defineProperties": { argTypes: [JSVAL, JSVAL], result: JSVAL },
  "om.getOwnPropertyDescriptor": { argTypes: [JSVAL, JSVAL], result: JSVAL },
  "om.getOwnPropertyDescriptors": { argTypes: [JSVAL], result: JSVAL },
  "om.getOwnPropertyNames": { argTypes: [JSVAL], result: JSVAL },
  "om.getPrototypeOf": { argTypes: [JSVAL], result: JSVAL },
  "om.setPrototypeOf": { argTypes: [JSVAL, JSVAL], result: JSVAL },
  "om.create": { argTypes: [JSVAL, JSVAL], result: JSVAL },
  "om.integrity": { argTypes: [JSVAL, F64], result: JSVAL },
  "om.isIntegrity": { argTypes: [JSVAL, F64], result: BOOL },
  "om.delete": { argTypes: [JSVAL, STRING], result: BOOL },
  "om.deleteDyn": { argTypes: [JSVAL, JSVAL], result: BOOL },
  "om.forInKeys": { argTypes: [JSVAL], result: JSVAL },
  "om.objectProto": { argTypes: [], result: JSVAL },
  "om.codegenFn": { argTypes: [], result: JSVAL },
  "om.instanceOf": { argTypes: [JSVAL, JSVAL], result: BOOL },
  "om.bind": { argTypes: [JSVAL, JSVAL, JSVAL], result: JSVAL },
  "om.sloppy": { argTypes: [F64], result: VOID },
  "om.builtinValue": { argTypes: [STRING, STRING], result: JSVAL },
  // console.call is variadic: (receiver, member, spelling) then the
  // arguments, each a jsval.
  "console.swapped": { argTypes: [], result: BOOL },
  "console.receiver": { argTypes: [], result: JSVAL },
  "console.call": { argTypes: [JSVAL, JSVAL, STRING], result: JSVAL },
  "console.builtin": { argTypes: [BOOL, VOID], result: VOID },
  "console.stop": { argTypes: [STRING], result: VOID },
  "console.voidResult": { argTypes: [JSVAL, STRING], result: VOID },
  "om.dynClass": { argTypes: [JSVAL, STRING], result: JSVAL },
  "dyn.objValues": { argTypes: [DYN], result: DYN },
  "dyn.objEntries": { argTypes: [DYN], result: DYN },
  "dyn.structuredClone": { argTypes: [DYN, DYN], result: DYN },
  "dyn.cloneMissing": { argTypes: [], result: DYN },
  "dyn.cloneTransferFail": { argTypes: [], result: DYN },
  "regex.new": { argTypes: [STRING, STRING], result: REGEX },
  // node:events EventEmitter: receivers are emitter-hierarchy objects and
  // the chaining forms (on/off/removeAll/setMax) return the receiver's
  // own class — program-dependent object types, checked in the libCall
  // case. emitter.emit is the one VARIADIC libCall: args beyond
  // (recv, name) are the event's frontend-unified tuple, any borrowable
  // kind — the count check admits a longer list for it alone.
  "emitter.new": { argTypes: [], result: VOID },
  "emitter.ctor": { argTypes: [null], result: VOID },
  "emitter.on": { argTypes: [null, STRING, null, BOOL, BOOL], result: VOID },
  "emitter.off": { argTypes: [null, STRING, null], result: VOID },
  // The dyn-adapted registration family (JS-lane checked-dynamic
  // listeners): checkListener has NO receiver (it validates the listener
  // argument alone); onDyn carries (recv, name, cb dyn, adapter func,
  // once, prepend), offDyn (recv, name, cb dyn).
  "emitter.checkListener": { argTypes: [DYN], result: VOID },
  "emitter.onDyn": { argTypes: [null, STRING, DYN, null, BOOL, BOOL], result: VOID },
  "emitter.offDyn": { argTypes: [null, STRING, DYN], result: VOID },
  "emitter.onGen": { argTypes: [null, STRING, DYN, DYN, BOOL, BOOL], result: VOID },
  "emitter.offGen": { argTypes: [null, STRING, DYN], result: VOID },
  "emitter.emitGen": { argTypes: [null, STRING], result: BOOL },
  "emitter.countGen": { argTypes: [null, STRING], result: F64 },
  "emitter.countFnGen": { argTypes: [null, STRING, DYN], result: F64 },
  "emitter.removeAllGen": { argTypes: [null, STRING, BOOL], result: VOID },
  "emitter.removeAll": { argTypes: [null, STRING, BOOL], result: VOID },
  "emitter.emit": { argTypes: [null, STRING], result: BOOL },
  "emitter.emitError": { argTypes: [null, STRING, null], result: BOOL },
  "emitter.count": { argTypes: [null, STRING], result: F64 },
  "emitter.countFn": { argTypes: [null, STRING, null], result: F64 },
  "emitter.names": { argTypes: [null], result: VOID },
  "emitter.listeners": { argTypes: [null, STRING], result: VOID },
  "emitter.onData": { argTypes: [null, STRING, null, BOOL, BOOL], result: VOID },
  "emitter.onDataDyn": { argTypes: [null, STRING, DYN, null, BOOL, BOOL], result: VOID },
  "emitter.emitData": { argTypes: [null, STRING, null], result: BOOL },
  "emitter.setMax": { argTypes: [null, F64], result: VOID },
  "emitter.getMax": { argTypes: [null], result: F64 },
  "emitter.setDefaultMax": { argTypes: [F64], result: VOID },
  "emitter.getDefaultMax": { argTypes: [], result: F64 },
  // node:stream: receivers are stream-hierarchy objects and several
  // results are program-dependent (the receiver's class, unions) — the
  // libCall case owns those checks. The constructors and a few methods
  // are VARIADIC (trailing option callbacks / the optional chunk+cb tail):
  // argTypes here is the fixed prefix, VARIADIC_LIB_FNS admits the rest.
  "readable.new": { argTypes: [F64, BOOL, BOOL, F64], result: VOID },
  "writable.new": { argTypes: [F64, BOOL, BOOL, F64], result: VOID },
  "duplex.new": { argTypes: [F64, F64, BOOL, BOOL, BOOL, BOOL, BOOL, F64], result: VOID },
  "transform.new": { argTypes: [F64, F64, BOOL, BOOL, BOOL, BOOL, BOOL, F64], result: VOID },
  "passthrough.new": { argTypes: [F64, F64, BOOL, BOOL, BOOL, BOOL, BOOL, F64], result: VOID },
  // The subclass-initialization twins: the borrowed receiver leads, then
  // the .new tail (variadic callbacks likewise).
  // The dyn-options twins: newDyn takes the record, initDyn the borrowed
  // receiver + record + fallback flags (trailing wrapper closures ride
  // the variadic tail like the static forms).
  "stream.setRead": { argTypes: [null, null], result: VOID },
  "stream.setWrite": { argTypes: [null, null], result: VOID },
  "stream.setFinal": { argTypes: [null, null], result: VOID },
  "stream.setDestroy": { argTypes: [null, null], result: VOID },
  "stream.setTransform": { argTypes: [null, null], result: VOID },
  "stream.setFlush": { argTypes: [null, null], result: VOID },
  "stream.finished": { argTypes: [null, null], result: VOID },
  "stream.finishedDyn": { argTypes: [null, DYN], result: VOID },
  "stream.pipeline": { argTypes: [F64], result: VOID },
  "stream.pipelineDyn": { argTypes: [F64], result: VOID },
  "sp.finished": { argTypes: [null], result: { kind: "promise", inner: VOID } },
  "sp.pipeline": { argTypes: [F64], result: { kind: "promise", inner: VOID } },
  "sc.text": { argTypes: [null], result: { kind: "promise", inner: STRING } },
  "sc.json": { argTypes: [null], result: { kind: "promise", inner: DYN } },
  "sc.buffer": { argTypes: [null], result: { kind: "promise", inner: BYTES_U8 } },
  "readable.newDyn": { argTypes: [DYN], result: VOID },
  "writable.newDyn": { argTypes: [DYN], result: VOID },
  "duplex.newDyn": { argTypes: [DYN], result: VOID },
  "transform.newDyn": { argTypes: [DYN], result: VOID },
  "passthrough.newDyn": { argTypes: [DYN], result: VOID },
  "readable.initDyn": { argTypes: [null, DYN, F64], result: VOID },
  "writable.initDyn": { argTypes: [null, DYN, F64], result: VOID },
  "duplex.initDyn": { argTypes: [null, DYN, F64], result: VOID },
  "transform.initDyn": { argTypes: [null, DYN, F64], result: VOID },
  "passthrough.initDyn": { argTypes: [null, DYN, F64], result: VOID },
  "readable.init": { argTypes: [null, F64, BOOL, BOOL, F64], result: VOID },
  "writable.init": { argTypes: [null, F64, BOOL, BOOL, F64], result: VOID },
  "duplex.init": { argTypes: [null, F64, F64, BOOL, BOOL, BOOL, BOOL, BOOL, F64], result: VOID },
  "transform.init": { argTypes: [null, F64, F64, BOOL, BOOL, BOOL, BOOL, BOOL, F64], result: VOID },
  "passthrough.init": { argTypes: [null, F64, F64, BOOL, BOOL, BOOL, BOOL, BOOL, F64], result: VOID },
  "readable.push": { argTypes: [null, BYTES_U8], result: BOOL },
  "readable.pushStr": { argTypes: [null, STRING], result: BOOL },
  "readable.pushNull": { argTypes: [null], result: BOOL },
  "readable.pushU": { argTypes: [null, null], result: BOOL },
  "readable.pushDyn": { argTypes: [null, DYN], result: BOOL },
  "readable.unshift": { argTypes: [null, BYTES_U8], result: VOID },
  "readable.unshiftStr": { argTypes: [null, STRING], result: VOID },
  "readable.read": { argTypes: [null, F64], result: VOID },
  "readable.pause": { argTypes: [null], result: VOID },
  "readable.setEncoding": { argTypes: [null, STRING], result: VOID },
  "readable.pushStrEnc": { argTypes: [null, STRING, STRING], result: BOOL },
  "readable.pushEncoding": { argTypes: [null, STRING], result: VOID },
  "readable.nextChunk": { argTypes: [null], result: VOID },
  "readable.nextChunkDyn": { argTypes: [null], result: VOID },
  "readable.fromArr": { argTypes: [null, BOOL], result: VOID },
  "readable.resume": { argTypes: [null], result: VOID },
  "readable.isPaused": { argTypes: [null], result: BOOL },
  "readable.pipe": { argTypes: [null, null, BOOL], result: VOID },
  "readable.unpipe": { argTypes: [null], result: VOID },
  "readable.flowing": { argTypes: [null], result: VOID },
  "writable.write": { argTypes: [null, BYTES_U8], result: BOOL },
  "writable.writeStr": { argTypes: [null, STRING], result: BOOL },
  "writable.writeU": { argTypes: [null, null], result: BOOL },
  "writable.writeDyn": { argTypes: [null, DYN], result: BOOL },
  "writable.end": { argTypes: [null, F64], result: VOID },
  "writable.cork": { argTypes: [null], result: VOID },
  "writable.uncork": { argTypes: [null], result: VOID },
  "stream.destroy": { argTypes: [null], result: VOID },
  // STAGE D P4 (rider #72): the synthetic for-await-abort destroy the
  // finally block in lowerForAwaitReadable emits — a for-await-only
  // sibling of stream.destroy with the SAME (receiver)->receiver
  // shape, distinguished at the wasm backend only (destroyAbortedCore
  // stores a synthesized AbortError and suppresses opError's unhandled-
  // crash fallback for it; C/LLVM alias it to plain stream.destroy,
  // out of scope for this rider — see SEMANTICS.md S048's amendment).
  "stream.destroyAborted": { argTypes: [null], result: VOID },
  "stream.destroyErr": { argTypes: [null, null], result: VOID },
  "stream.prop": { argTypes: [null, STRING], result: VOID },
  "stream.errored": { argTypes: [null], result: VOID },
  // node:assert: pass/negated/deep/hasMsg are frontend-computed bools; the
  // message slot always carries a string ("" when hasMsg is false).
  "assert.ok": { argTypes: [BOOL, STRING], result: VOID },
  "assert.eqF64": { argTypes: [F64, F64, BOOL, BOOL, STRING, BOOL], result: VOID },
  "assert.eqStr": { argTypes: [STRING, STRING, BOOL, BOOL, STRING, BOOL], result: VOID },
  "assert.eqBool": { argTypes: [BOOL, BOOL, BOOL, BOOL, STRING, BOOL], result: VOID },
  "assert.deepResult": { argTypes: [BOOL, BOOL, STRING, BOOL], result: VOID },
  "assert.sameValue": { argTypes: [F64, F64], result: BOOL },
  // The deep-equality cycle memo: both slots are program-dependent
  // (any cycle-capable record/array/map type). Result is a 3-way F64
  // verdict (0=WALK/1=EQUAL/2=UNEQUAL), not a bool — see nodes.ts's own
  // doc comment on "assert.deqEnter" for why a plain bool undershoots
  // Node's real set-of-values memo.
  "assert.deqEnter": { argTypes: [null, null], result: F64 },
  "assert.deqLeave": { argTypes: [], result: VOID },
  "assert.pathEnter": { argTypes: [null], result: BOOL },
  "assert.pathLeave": { argTypes: [], result: VOID },
  "assert.pathOpen": { argTypes: [], result: F64 },
  "assert.pathClose": { argTypes: [F64], result: VOID },
  "assert.compareOpen": { argTypes: [BOOL], result: BOOL },
  "assert.compareOverflowed": { argTypes: [], result: BOOL },
  "assert.compareRetry": { argTypes: [], result: VOID },
  "assert.compareClose": { argTypes: [], result: VOID },
  "assert.match": { argTypes: [STRING, REGEX, BOOL, STRING, BOOL], result: VOID },
  "assert.throwsNone": { argTypes: [BOOL, STRING, BOOL, STRING, BOOL], result: VOID },
  "assert.throwsMismatch": { argTypes: [STRING, { kind: "object", className: "%Error" }, STRING, BOOL], result: VOID },
  // The trailing BOOL is isLiteral (INC-24 P6) — was this call's own
  // regex spelled as a literal at ITS OWN call site? The generated
  // %assert.throws.N helper is deduped/shared across call sites with
  // the same signature, so this can't be recovered from the regex
  // argument's own IrExpr kind inside the helper body (a wrapper
  // parameter ref there always, regardless of what the caller passed) —
  // it must be threaded through as an explicit extra argument, computed
  // per call site by assert/throws-expected.ts's own classifyThrowsExpected.
  "assert.throwsRegex": {
    argTypes: [REGEX, { kind: "object", className: "%Error" }, STRING, BOOL, BOOL],
    result: VOID,
  },
  // Symbol strict equality (pointer identity).
  "assert.eqSym": { argTypes: [{ kind: "symbol" }, { kind: "symbol" }, BOOL, BOOL, STRING, BOOL], result: VOID },
  // The equality quartet over checked-dynamic operands (the frontend
  // boxes a static side into the checked-dynamic tree first).
  "assert.eqDyn": { argTypes: [DYN, DYN, BOOL, BOOL, STRING, BOOL], result: VOID },
  // The throws(fn, {shape}) accumulator: begin/slot calls never throw;
  // shapeEnd throws the Comparison diff. The error slot is the
  // %Error-narrowed caught value.
  "assert.shapeBegin": { argTypes: [{ kind: "object", className: "%Error" }], result: VOID },
  "assert.shapeStr": { argTypes: [F64, STRING], result: VOID },
  // Trailing BOOL is isLiteral, same rationale as assert.throwsRegex's
  // own comment above.
  "assert.shapeRe": { argTypes: [F64, REGEX, BOOL], result: VOID },
  "assert.shapeEnd": { argTypes: [STRING, BOOL], result: VOID },
  "assert.regexErrTest": {
    argTypes: [REGEX, { kind: "object", className: "%Error" }, BOOL],
    result: BOOL,
  },
  "assert.unwantedRejection": { argTypes: [{ kind: "object", className: "%Error" }, STRING, BOOL], result: VOID },
  "assert.expectsErrDyn": { argTypes: [DYN, DYN, STRING, BOOL], result: VOID },
  // assert.ifError's typed entries (always throw; unit args never
  // lower). The error slot is program-dependent — any %Error-hierarchy
  // class, root or subclass (the insp.error precedent, null slot).
  "assert.ifErrorErr": { argTypes: [null], result: VOID },
  "assert.ifErrorF64": { argTypes: [F64], result: VOID },
  "assert.ifErrorStr": { argTypes: [STRING], result: VOID },
  "assert.ifErrorBool": { argTypes: [BOOL], result: VOID },
  "assert.ifErrorDyn": { argTypes: [DYN], result: VOID },
  // Bytes equality: the two value slots are any bytes kind (the frontend
  // gates both sides to ONE static bytes type; the libCall case checks
  // the kind and the pair below).
  "assert.refEqBytes": { argTypes: [null, null, BOOL, BOOL, STRING, BOOL], result: VOID },
  "assert.refEqFn": { argTypes: [null, null, BOOL, STRING, BOOL], result: VOID },
  "assert.bytesDeepEq": { argTypes: [null, null, BOOL], result: BOOL },
  // util.inspect: the error receiver is program-dependent (a builtin or
  // user error class — the error.toString precedent, null slot).
  "insp.f64": { argTypes: [F64], result: STRING },
  "insp.jsonDyn": { argTypes: [DYN], result: STRING },
  "insp.str": { argTypes: [STRING], result: STRING },
  "insp.regex": { argTypes: [REGEX], result: STRING },
  "insp.buffer": { argTypes: [BYTES_U8], result: STRING },
  "insp.error": { argTypes: [null, F64, F64], result: STRING },
  "insp.dyn": { argTypes: [DYN, F64, F64], result: STRING },
  "insp.dynS": { argTypes: [DYN, F64], result: STRING },
  "insp.dynHidden": { argTypes: [DYN, F64], result: STRING },
  "insp.jsval": { argTypes: [JSVAL, F64, F64], result: STRING },
  "insp.begin": { argTypes: [F64], result: VOID },
  "insp.entry": { argTypes: [STRING, BOOL], result: VOID },
  // Circular references: the receiver slot is program-dependent (any
  // cycle-capable record/array/map/class type — the insp.error precedent).
  "insp.circCheck": { argTypes: [null], result: F64 },
  "insp.seenPush": { argTypes: [null], result: VOID },
  "insp.refWrap": { argTypes: [null, STRING], result: STRING },
  "insp.circular": { argTypes: [F64], result: STRING },
  "insp.key": { argTypes: [STRING], result: STRING },
  "insp.moreItems": { argTypes: [F64], result: STRING },
  "insp.end": { argTypes: [STRING, STRING, STRING, F64, BOOL, BOOL], result: STRING },
  "strdec.write": { argTypes: [STRING, F64, BYTES_U8], result: STRING },
  "strdec.next": { argTypes: [STRING, F64, BYTES_U8], result: F64 },
  "strdec.end": { argTypes: [STRING, F64], result: STRING },
  // node:readline: the interface handle is f64; the callbacks' func types
  // are program-dependent (zero-param or (answer: string) — the emitter
  // picks the adapter), so those slots are null like child.onExit's.
  "rl.create": { argTypes: [BOOL, F64], result: F64 },
  "rl.question": { argTypes: [F64, STRING, null], result: VOID },
  "rl.close": { argTypes: [F64], result: VOID },
  "rl.onClose": { argTypes: [F64, null], result: VOID },
  "tp.setTimeout": { argTypes: [F64], result: { kind: "promise", inner: VOID } },
  "tp.setImmediate": { argTypes: [], result: { kind: "promise", inner: VOID } },
  "dc.channel": { argTypes: [STRING], result: F64 },
  "dc.subscribe": { argTypes: [STRING, DYN], result: VOID },
  "dc.unsubscribe": { argTypes: [STRING, DYN], result: BOOL },
  "dc.hasSubscribers": { argTypes: [STRING], result: BOOL },
  "dc.publish": { argTypes: [F64, DYN], result: VOID },
  "dc.chanSubscribe": { argTypes: [F64, DYN], result: VOID },
  "dc.chanUnsubscribe": { argTypes: [F64, DYN], result: BOOL },
  "dc.chanHasSubscribers": { argTypes: [F64], result: BOOL },
  "dc.chanName": { argTypes: [F64], result: STRING },
  "timers.setImmediateFnValue": { argTypes: [], result: DYN },
  "timers.immediatePromise": { argTypes: [], result: { kind: "promise", inner: DYN } },
  "dc.tracingChannel": { argTypes: [STRING], result: F64 },
  "dc.tracingChannelOf": { argTypes: [F64, F64, F64, F64, F64], result: F64 },
  "dc.tcChannel": { argTypes: [F64, F64], result: F64 },
  "dc.tcHasSubscribers": { argTypes: [F64], result: BOOL },
  "dc.tcSubscribe": { argTypes: [F64, DYN], result: VOID },
  "dc.tcUnsubscribe": { argTypes: [F64, DYN], result: BOOL },
  "dc.tcTraceSync": { argTypes: [F64, DYN, DYN, DYN, DYN], result: DYN },
  "dc.tcTraceCallback": { argTypes: [F64, DYN, F64, DYN, DYN, DYN], result: DYN },
  "dc.tcTracePromise": { argTypes: [F64, DYN, DYN, DYN, DYN], result: { kind: "promise", inner: DYN } },
  "process.onUnhandledRejection": { argTypes: [DYN, BOOL], result: VOID },
  "process.offUnhandledRejection": { argTypes: [DYN], result: VOID },
  "process.onRejectionHandled": { argTypes: [DYN, BOOL], result: VOID },
  "process.offRejectionHandled": { argTypes: [DYN], result: VOID },
  "process.onWarning": { argTypes: [DYN], result: VOID },
  "process.offWarning": { argTypes: [DYN], result: VOID },
  "process.emitWarning": { argTypes: [DYN], result: VOID },
  "async.awaitDyn": { argTypes: [DYN], result: DYN },
  "async.hop": { argTypes: [], result: VOID },
  "als.new": { argTypes: [], result: F64 },
  "als.get": { argTypes: [F64], result: DYN },
  "als.run": { argTypes: [F64, DYN, DYN, DYN], result: DYN },
  "als.exitRun": { argTypes: [F64, DYN, DYN], result: DYN },
  "als.enterWith": { argTypes: [F64, DYN], result: VOID },
  "als.disable": { argTypes: [F64], result: VOID },
  "dc.chanBindStore": { argTypes: [F64, F64, DYN], result: VOID },
  "dc.chanUnbindStore": { argTypes: [F64, F64], result: BOOL },
  "dc.chanRunStores": { argTypes: [F64, DYN, DYN, DYN, DYN], result: DYN },
  "number.isFinite": { argTypes: [F64], result: BOOL },
  "number.isNaN": { argTypes: [F64], result: BOOL },
  "number.isInteger": { argTypes: [F64], result: BOOL },
  "number.isSafeInteger": { argTypes: [F64], result: BOOL },
  "date.now": { argTypes: [], result: F64 },
  "date.toISOString": { argTypes: [F64], result: STRING },
  "date.parseGetTime": { argTypes: [STRING], result: F64 },
  "date.tzOffsetMin": { argTypes: [F64], result: F64 },
  "ab.new": { argTypes: [F64], result: ARRAYBUFFER_T },
  "ab.byteLength": { argTypes: [ARRAYBUFFER_T], result: F64 },
  "ab.slice": { argTypes: [ARRAYBUFFER_T, F64, F64], result: ARRAYBUFFER_T },
  // ab.view's result is bytes of any element kind (checked in the libCall case).
  "ab.view": { argTypes: [ARRAYBUFFER_T, F64, BOOL, F64], result: BYTES_U8 },
  "ab.bufferFrom": { argTypes: [ARRAYBUFFER_T, F64, BOOL, F64], result: BYTES_U8 },
  "ab.asView": { argTypes: [ARRAYBUFFER_T], result: BYTES_U8 },
  "typed.ctor": { argTypes: [STRING], result: DYN },
  // typed.newFromDyn's result is bytes of any element kind (checked in the libCall case).
  "typed.newFromDyn": { argTypes: [DYN], result: BYTES_U8 },
  "bytes.mark": { argTypes: [BYTES_U8, STRING], result: BYTES_U8 },
  "date.utc": { argTypes: [F64, F64, F64, F64, F64, F64, F64], result: F64 },
  "text.decode": { argTypes: [BYTES_U8], result: STRING },
  "fs.mkdirRecursiveSync": { argTypes: [STRING], result: VOID },
  "fs.rmOptsSync": { argTypes: [STRING, BOOL, BOOL], result: VOID },
  "fs.rmRetrySync": { argTypes: [STRING, BOOL, BOOL, F64, F64], result: VOID },
  "fs.mkdtempSync": { argTypes: [STRING], result: STRING },
  "fs.accessSync": { argTypes: [STRING, F64], result: VOID },
  "fs.readFdSync": { argTypes: [F64, STRING], result: STRING },
  "fs.readFdSyncBytes": { argTypes: [F64], result: BYTES_U8 },
  "process.isTTY": { argTypes: [F64], result: BOOL },
  "undef.fieldAbsent": { argTypes: [BOOL], result: BOOL },
  // Like process.envGet: the result is the module's interned
  // `number | undefined` union — checked by arms in the libCall case.
  "process.columns": { argTypes: [F64], result: VOID },
  "process.stdinDestroy": { argTypes: [], result: VOID },
  "process.stdinSetRawMode": { argTypes: [BOOL], result: VOID },
  // Arg 0 is a packed f64[] OR a bytes value (the spread-typed-array
  // form) — checked in the libCall case.
  "string.fromCharCode": { argTypes: [null], result: STRING },
  "string.lastIndexOf": { argTypes: [STRING, STRING], result: F64 },
  "string.raw": { argTypes: [arrayOf(STRING), arrayOf(STRING)], result: STRING },
} satisfies Partial<Record<IrLibFn, { argTypes: (IrType | null)[]; result: IrType }>>;

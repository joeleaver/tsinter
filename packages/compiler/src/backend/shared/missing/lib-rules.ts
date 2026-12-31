/* The rule for each reference operand of the library functions, over the
 * closed list IrLibFn: a new function in none of the three lists does not
 * compile. A function's one rule stands for all its reference operands; a
 * list gives one for each argument. */
import { NUMBER_STOP, type IrLibFn } from "../../../ir/nodes.js";
import { every, type Rule } from "./rule.js";
import { argOf, BUFFER_FROM, ITERATING, NAMED_BY_THE_CALL } from "./texts.js";

/** Functions with no operand of a reference kind. */
export const NO_REFERENCE = [
  "island.caughtToJsval", "dyn.iterClose", "dyn.arrLen", "dyn.arrAt", "dyn.iterHole", "dyn.iterDone", "dyn.defineProps", "dyn.typeof",
  "timers.clearInterval", "timers.clearTimeout", "timers.unref", "timers.ref", "timers.hasRef", "timers.refresh", "timers.queueMicrotaskDyn",
  "timers.clearImmediate", "process.uptime", "perf.now", "process.availableMemory", "process.constrainedMemory", "process.cpuUser",
  "process.cpuSystem", "process.cpuUserDiff", "process.cpuSystemDiff", "process.threadCpuUser", "process.threadCpuSystem",
  "process.threadCpuUserDiff", "process.threadCpuSystemDiff", "process.cpuPrevValidate", "process.rusage", "process.activeResources",
  "timers.immediateUnref", "timers.immediateRef", "timers.immediateHasRef", "timers.clearNoop", "stdin.nextChunk", "fs.oFlag",
  "stream.hostDefaultHwm", "os.homedir", "os.release", "os.type", "os.totalmem", "process.umask", "process.umaskRead", "process.exiting",
  "process.setExitCode", "process.clearExitCode", "process.exitCodeOr0", "net.getAutoSelTimeout", "net.setAutoSelTimeout", "os.userName",
  "os.userShell", "os.userHomedir", "os.tmpdir", "os.networkInterfaces", "math.floor", "math.abs", "math.round", "math.trunc", "math.ceil",
  "math.min", "math.max", "math.random", "math.acos", "math.acosh", "math.asin", "math.asinh", "math.atan", "math.atanh", "math.cbrt", "math.cos",
  "math.cosh", "math.exp", "math.expm1", "math.log", "math.log1p", "math.log2", "math.log10", "math.sin", "math.sinh", "math.tan", "math.tanh",
  "math.sqrt", "math.sign", "math.fround", "math.f16round", "math.clz32", "math.atan2", "math.pow", "math.imul", "math.hypot", "dyn.toNumber",
  "dyn.numberCall", "num.isNaN", "str.atob", "str.btoa", "str.b64Missing", "num.toExponential", "num.toRadix", "num.toFixed0", "num.toFixed",
  "num.sameValue", "intl.numFormatEnUs", "fs.fstatBig", "sp.new", "fs.closeSync", "fs.fsyncSync", "net.createServer", "dgram.createSocket",
  "http.createServerEmpty", "tls.createServerDyn", "https.createServerDyn", "http2.createSecureServerDyn", "tls.createSecureContextDyn",
  "tlsca.root", "http2.streamNoop", "http2.createServer", "http2.getDefaultSettings", "crypto.randomUUID", "crypto.randomBytes", "buffer.compareChk",
  "buffer.newStringFail", "fs.toUnixTimestamp", "fs.existsChk", "fs.lchmodSyncChk", "fsp.lchmodChk", "process.argv", "process.platform",
  "process.envPairs", "process.exit", "process.cwd", "process.pid", "dyn.this", "process.getuid", "process.getgid", "process.execPath",
  "process.arch", "process.versionsNode", "process.versionsOpenssl", "process.killNum", "dyn.toStringCoerce", "error.newDom", "dyn.errInstanceof",
  "dyn.ownSymbols", "dyn.objKeys", "dyn.objEntriesSym", "dyn.assign", "dyn.assignExcept", "dyn.propKey", "dyn.earlyKey", "dyn.inKey", "dyn.packPush",
  "dyn.packPushSpreadIter", "dyn.deepEqual",
  "dyn.assignAll", "dyn.objCreateNullProto", "om.defineProperty", "om.defineProperties", "om.getOwnPropertyDescriptor",
  "om.getOwnPropertyDescriptors", "om.getOwnPropertyNames", "om.getPrototypeOf", "om.setPrototypeOf", "om.create", "om.integrity", "om.isIntegrity",
  "om.deleteDyn", "om.forInKeys", "om.objectProto", "om.codegenFn", "om.instanceOf", "om.bind", "om.sloppy", "console.swapped", "console.receiver",
  "console.builtin", "dyn.objValues", "dyn.objEntries", "dyn.structuredClone", "dyn.cloneMissing", "dyn.cloneTransferFail", "emitter.new",
  "emitter.checkListener", "emitter.setDefaultMax", "emitter.getDefaultMax", "readable.new", "writable.new", "duplex.new", "transform.new",
  "passthrough.new", "stream.pipeline", "stream.pipelineDyn", "sp.pipeline", "readable.newDyn", "writable.newDyn", "duplex.newDyn",
  "transform.newDyn", "passthrough.newDyn", "assert.sameValue", "assert.deqLeave", "assert.ifErrorF64", "assert.ifErrorBool", "assert.ifErrorDyn",
  "insp.f64", "insp.jsonDyn", "insp.dyn", "insp.dynS", "insp.dynHidden", "insp.jsval", "insp.begin", "insp.circular", "insp.moreItems", "rl.create",
  "rl.close", "tp.setTimeout", "tp.setImmediate", "dc.publish", "dc.chanSubscribe", "dc.chanUnsubscribe", "dc.chanHasSubscribers", "dc.chanName",
  "timers.setImmediateFnValue", "timers.immediatePromise", "dc.tracingChannelOf", "dc.tcChannel", "dc.tcHasSubscribers", "dc.tcSubscribe",
  "dc.tcUnsubscribe", "dc.tcTraceSync", "dc.tcTraceCallback", "dc.tcTracePromise", "process.onUnhandledRejection", "process.offUnhandledRejection",
  "process.onRejectionHandled", "process.offRejectionHandled", "process.onWarning", "process.offWarning", "process.emitWarning", "async.awaitDyn",
  "async.hop", "als.new", "als.get", "als.run", "als.exitRun", "als.enterWith", "als.disable", "dc.chanBindStore", "dc.chanUnbindStore",
  "dc.chanRunStores", "number.isFinite", "number.isNaN", "number.isInteger", "number.isSafeInteger", "date.now", "date.toISOString",
  "date.tzOffsetMin", "ab.new", "typed.newFromDyn", "date.utc", "fs.readFdSyncBytes", "process.isTTY", "undef.fieldAbsent", "process.columns",
  "process.stdinDestroy", "process.stdinSetRawMode", "sym.newAnon", "big.fromNum",
] as const satisfies readonly IrLibFn[];

/** Functions nobody has read for a missing operand: they do as before.
 * Read one, and move it to REVIEWED. Some thirty of them take a typed array
 * (files, sockets, streams, zlib, crypto, `text.decode`, `atomics.wait`):
 * each checks its other arguments and names its own in Node's error, so they
 * are read with the handles they belong to (GH #1199). */
export const UNREVIEWED = [
  "island.eval", "island.import", "island.importDyn", "island.castFail", "json.parse", "dyn.keySet", "dyn.iterPack", "dyn.iterLive",
  "dyn.iterLiveStop", "dyn.delegateSrc", "dyn.iterOpen", "dyn.hasKey", "dyn.argStr", "dyn.toString", "timers.setTimeout", "timers.setInterval",
  "timers.setTimeoutHandle", "timers.setImmediate", "timers.queueMicrotask", "process.nextTick", "process.onSignal", "process.offSignal",
  "process.onExit", "process.offExit", "stdin.onData", "stdin.onEnd", "stdin.onError", "fs.readFileSync", "fs.readFileSyncBuf", "fs.readFileSyncDyn",
  "fs.writeFileSync", "fs.appendFileSync", "fs.existsSync", "fs.mkdirSync", "fs.rmSync", "fs.rmdirSync", "fs.readdirSync", "fs.readdirTypesSync",
  "path.join", "path.resolve", "path.normalize", "path.dirname", "path.basename", "path.extname", "path.isAbsolute", "path.relative",
  "path.toNamespacedPath", "path.win32Join", "path.win32Resolve", "path.win32Normalize", "path.win32Dirname", "path.win32Basename",
  "path.win32Extname", "path.win32IsAbsolute", "path.win32Relative", "path.win32ToNamespacedPath", "path.hostJoin", "path.hostResolve",
  "path.hostNormalize", "path.hostDirname", "path.hostBasename", "path.hostExtname", "path.hostIsAbsolute", "path.hostRelative",
  "path.hostToNamespacedPath", "os.hostChoice", "process.chdir", "fs.realpathSync", "math.maxArr", "math.minArr", "math.hypotArr", "num.parseInt",
  "num.parseFloat", "num.fromString", "str.encodeUriComponent", "str.decodeUriComponent", "str.encodeUri", "regexp.escape", "fs.statBig",
  "fsp.statBig", "fsp.open", "fsp.openNum", "fh.fd", "fh.close", "fh.stat", "fh.read", "fh.write", "fh.writeStr", "fh.writeFile", "fh.readFile",
  "fh.readFileStr", "fh.sync", "fh.chmod", "fh.truncate", "stats.big", "stats.isKind", "stats.num",
  "qs.parse", "qs.stringify", "qs.escape",
  "qs.unescape", "fs.statSync", "fs.lstatSync", "fs.openSync", "fs.readSync", "fs.watch", "fs.watchCb", "watcher.close", "crypto.x509Fingerprint",
  "crypto.x509FingerprintStr", "crypto.x509ValidFrom", "crypto.x509ValidFromStr", "crypto.x509ValidTo", "crypto.x509ValidToStr", "stats.isFile",
  "stats.isDirectory", "stats.isSymbolicLink", "stats.size", "stats.mtimeMs", "fs.unlinkSync", "fs.chmodSync", "fs.chownSync", "fs.copyFileSync",
  "fs.renameSync", "fs.linkSync", "fs.symlinkSync", "fs.readlinkSync", "fs.openSyncMode", "fs.copyFileExclSync", "fs.writeFileModeSync",
  "fs.writeFileExclModeSync", "fs.mkdirModeSync", "fs.mkdirRecursiveModeSync", "atomics.wait", "cp.spawnSync", "cp.spawnSyncOpts",
  "cp.spawnSyncStdioStr", "net.createServerCb", "net.listen", "net.listenCb", "net.listenOpts", "net.listenOptsCb", "net.serverPort",
  "net.serverAddress", "net.serverClose", "net.serverCloseCb", "net.serverOnError", "net.serverOnClose", "net.serverOnConnection",
  "net.serverOnSecureConnection", "net.connect", "net.connectAttempt", "net.connectOptsChk", "net.connectCb", "net.connectLookup", "net.sockWrite",
  "net.sockWriteBytes", "net.sockEnd", "net.sockEndStr", "net.sockEndBytes", "net.sockWriteDyn", "net.sockEndDyn", "net.sockDestroy", "net.sockPipe",
  "net.sockPipeRes", "net.sockOnData", "net.sockOnEnd", "net.sockOnClose", "net.sockOnError", "net.sockOnConnect", "dgram.bind", "dgram.bindCb",
  "dgram.connect", "dgram.connectCb", "dgram.sendStr", "dgram.sendBytes", "dgram.sendChk", "dgram.address", "dgram.close", "dgram.closeCb",
  "dgram.unref", "dgram.ref", "dgram.onMessage", "dgram.onError", "dgram.onListening", "dgram.onClose", "dgram.onConnect", "dns.lookup",
  "test.register", "test.registerEmpty", "test.suite", "test.hook", "test.sub", "test.subEmpty", "test.ctxSkip", "test.ctxTodo",
  "test.ctxDiagnostic", "test.ctxName", "http.createServer", "http.serverJoinDupHeaders", "http.serverRequireHost", "net.serverOnListening",
  "http.resStatusGet", "http.resStatusSet", "http.resStatusMsgGet", "http.resStatusMsgSet", "http.resWriteHeadReason", "http.resGetHeader",
  "http.resHasHeader", "http.resRemoveHeader", "http.resOnFinish", "http.reqUrl", "http.reqMethod", "http.reqHeader", "http.reqOnData",
  "http.reqOnEnd", "http.resSetHeader", "http.resSetHeaderNum", "http.resWriteHead", "http.resWriteHeadN", "http.resWrite", "http.resWriteBytes",
  "http.resEnd", "http.resEndStr", "http.resEndBytes", "http.resWriteDyn", "http.resEndDyn", "http.resHeadersSent", "http.reqStatusCode",
  "http.reqStatusMessage", "http.reqRawHeaders", "http.reqHeaderPairs", "net.sockDestroyed", "net.sockWritable", "http.serverOnUpgrade",
  "http.serverOnConnect", "http.clientOnUpgrade", "http.reqSocket", "http.reqPipeRes", "http.reqPipeClient", "http.reqPipeSock", "http.reqResume",
  "http.reqDestroy", "http.reqOnError", "http.reqOnClose", "http.reqOnAborted", "http.reqHttpVersion", "http.reqHttpVersionMajor",
  "http.reqHttpVersionMinor", "http.reqAborted", "http.reqComplete", "http.resDestroy", "http.resOnClose", "http.resWriteHeadPairs",
  "http.resWriteHeadDyn", "net.sockSetTimeout", "net.sockSetEncoding", "http.reqSetEncoding", "net.sockOnTimeout", "net.sockRemoteAddress",
  "net.sockEncrypted", "http.request", "http.requestCb", "http.agentNew", "http.requestAgent", "http.requestAgentCb", "http.requestUrl",
  "http.requestUrlCb", "net.sockOnReadable", "net.sockRead", "net.sockUnshift", "net.sockPause", "net.sockResume", "net.sockSetNoDelay",
  "net.sockDestroySoon", "net.sockBytesWritten", "net.sockReadable", "net.sockOnFinish", "net.serverEmitConnection", "tls.createServer",
  "tls.createServerCb", "tls.pemDyn", "tls.createServerDynCb", "https.createServerDynCb", "http2.createSecureServerReq",
  "http2.createSecureServerH2Req", "http2.createSecureServerDynCb", "tls.connect", "tls.connectCb", "tls.sockAuthorized", "tls.sockAuthError",
  "tls.sockOnSecureConnect", "tls.sockOnSession", "tls.createSecureContext", "tls.caCertsChk", "tlsca.get", "tlsca.set", "https.createServer",
  "http2.createSecureServer", "http2.createSecureServerSni", "http2.createSecureServerH2", "http.serverOnRequest", "http2.serverOnSessionError",
  "http2.streamUndefCall", "http2.createServerReq", "http2.serverOnStream", "http2.serverOnSession", "http2.connect", "http2.connectCb",
  "http2.sessionRequest", "http2.sessionClose", "http2.sessionCloseCb", "http2.sessionDestroy", "http2.sessionOnClose", "http2.sessionOnError",
  "http2.sessionOnConnect", "http2.sessionOnStream", "http2.sessionOnGoaway", "http2.sessionClosed", "http2.sessionDestroyed",
  "http2.sessionEncrypted", "http2.sessionType", "http2.sessionAlpn", "http2.sessionSocket", "http2.streamRespond", "http2.streamWrite",
  "http2.streamWriteBytes", "http2.streamEnd", "http2.streamEndStr", "http2.streamEndBytes", "http2.streamClose", "http2.streamCloseCb",
  "http2.streamDestroy", "http2.sessionSettings0", "http2.sessionSettings", "http2.sessionSettingsDynCb", "http2.sessionSettingsCb0",
  "http2.sessionOnSettingsDyn", "http2.sessionOnSettings0", "http2.sessionSettingsGet", "http2.sessionPendingSettingsAck", "http2.streamSetEncoding",
  "http2.streamSetEncodingRet", "http2.streamResume", "http2.streamPause", "http2.streamOnData", "http2.streamOnEnd", "http2.streamOnClose",
  "http2.streamOnAborted", "http2.streamOnError", "http2.streamOnResponse", "http2.streamId", "http2.streamRstCode", "http2.streamDestroyed",
  "http2.streamClosed", "http2.streamAborted", "http2.streamPending", "http2.streamSession", "http.requestConn", "http.requestConnCb",
  "https.request", "https.requestCb", "https.requestUrl", "https.requestUrlCb", "https.requestAgent", "https.requestAgentCb", "https.requestFn",
  "https.requestFnCb", "http.clientWrite", "http.clientWriteBytes", "http.clientEnd", "http.clientEndStr", "http.clientEndBytes",
  "http.clientWriteDyn", "http.clientEndDyn", "http.clientDestroy", "http.clientDestroyed", "http.clientOnResponse", "http.clientOnError",
  "http.clientOnTimeout", "http.clientOnClose", "cp.execSync", "cp.execCapture", "cp.execFileRun", "spawnRes.errName", "spawnRes.errno", "cp.spawn",
  "cp.spawnOpts", "cp.spawnOptsRt", "child.onExit", "child.onError", "spawnRes.status", "spawnRes.error", "spawnRes.signal", "child.pid",
  "child.exitCode", "child.signalCode", "net.serverCloseBind", "net.serverSetCloseOverride", "child.stdout", "child.stderr", "stream.onData",
  "stream.onEnd", "procStream.write", "child.killed", "child.kill", "child.killNum", "child.unref", "spawnRes.stdout", "spawnRes.stderr",
  "crypto.randomBytesToString", "crypto.hashDigestStr", "crypto.hashDigestBytes", "buffer.fromStr",
  "fs.mkdtempChk", "fs.mkdtempSyncChk", "fs.readFileChk",
  "fs.opendirChk", "fs.watchFileChk", "fs.lchmodChk", "fs.readChk", "fs.streamOptsChk", "error.argTypeThrow", "error.propTypeThrow",
  "emitter.setMaxChk", "emitter.setDefaultMaxChk", "fs.readFileSyncBytes", "fs.writeFileSyncBytes", "fsp.readFileBytes", "zlib.deflateSync",
  "zlib.inflateSync", "process.stdoutWriteBytes", "process.stderrWriteBytes", "fsp.readFile", "fsp.writeFile", "fsp.mkdir", "fsp.mkdirMode",
  "fsp.mkdirRecursive", "fsp.mkdirRecursiveMode", "fsp.writeFileMode", "fsp.writeFileExclMode", "fsp.unlink", "fsp.realpath", "fsp.mkdtemp",
  "fsp.copyFile", "fsp.access", "fsp.rmOpts", "fsp.chmod", "fsp.readdir", "fsp.rm", "fsp.stat", "process.envGet", "process.envSet",
  "process.envUnset", "process.kill", "process.stdoutWrite", "process.stderrWrite", "error.new", "error.newCoded", "error.nodeThrow",
  "global.undefRead", "global.tdzCheck", "error.toString",
  "error.domClone", "dyn.errInstanceofClass", "dyn.keyGuard", "dyn.keyText", "error.stackReset", "dyn.hasOwn",
  "dyn.packPushSpread", "om.delete", "om.builtinValue", "console.call", "console.stop", "console.voidResult", "om.dynClass", "regex.new",
  "emitter.ctor", "emitter.on", "emitter.off", "emitter.onDyn", "emitter.offDyn", "emitter.onGen", "emitter.offGen", "emitter.emitGen",
  "emitter.countGen", "emitter.countFnGen", "emitter.removeAllGen", "emitter.removeAll", "emitter.emit", "emitter.emitError", "emitter.count",
  "emitter.countFn", "emitter.names", "emitter.listeners", "emitter.onData", "emitter.onDataDyn", "emitter.emitData", "emitter.setMax",
  "emitter.getMax", "stream.setRead", "stream.setWrite", "stream.setFinal", "stream.setDestroy", "stream.setTransform", "stream.setFlush",
  "stream.finished", "stream.finishedDyn", "sp.finished", "sc.text", "sc.json", "sc.buffer", "readable.initDyn", "writable.initDyn",
  "duplex.initDyn", "transform.initDyn", "passthrough.initDyn", "readable.init", "writable.init", "duplex.init", "transform.init",
  "passthrough.init", "readable.push", "readable.pushStr", "readable.pushNull", "readable.pushU", "readable.pushDyn", "readable.unshift",
  "readable.unshiftStr", "readable.read", "readable.pause", "readable.setEncoding", "readable.pushStrEnc", "readable.pushEncoding",
  "readable.nextChunk", "readable.nextChunkDyn", "readable.fromArr", "readable.resume", "readable.isPaused", "readable.pipe", "readable.unpipe",
  "readable.flowing", "writable.write", "writable.writeStr", "writable.writeU", "writable.writeDyn", "writable.end", "writable.cork",
  "writable.uncork", "stream.destroy", "stream.destroyAborted", "stream.destroyErr", "stream.prop", "stream.errored", "assert.ok", "assert.eqF64",
  "assert.eqStr", "assert.eqBool", "assert.deepResult", "assert.deqEnter", "assert.match", "assert.throwsNone", "assert.throwsMismatch",
  "assert.throwsRegex", "assert.eqSym", "assert.eqDyn", "assert.shapeBegin", "assert.shapeStr", "assert.shapeRe", "assert.shapeEnd",
  "assert.regexErrTest", "assert.unwantedRejection", "assert.expectsErrDyn", "assert.ifErrorErr", "assert.ifErrorStr", "assert.refEqBytes",
  "assert.refEqFn", "assert.bytesDeepEq", "insp.str", "insp.buffer", "insp.entry", "insp.circCheck", "insp.seenPush",
  "insp.refWrap", "insp.key", "insp.end", "strdec.write", "strdec.next", "strdec.end", "rl.question", "rl.onClose", "dc.channel", "dc.subscribe",
  "dc.unsubscribe", "dc.hasSubscribers", "dc.tracingChannel", "async.queueJob", "date.parseGetTime",
  "text.decode", "fs.mkdirRecursiveSync", "fs.rmOptsSync", "fs.rmRetrySync",
  "fs.mkdtempSync", "fs.accessSync", "fs.readFdSync", "string.fromCharCode", "string.raw", "sym.new", "sym.for", "big.fromStr", "big.truthy",
] as const satisfies readonly IrLibFn[];

type Reviewed = Exclude<IrLibFn, (typeof NO_REFERENCE)[number] | (typeof UNREVIEWED)[number]>;

const NUMBER_ANSWER: Rule = { stop: NUMBER_STOP };
/** What a missing name or value of a URLSearchParams reads as. */
const TEXT: Rule = { str: "undefined" };

/** Members that take a receiver of one of the kinds, then `rest`. */
const members = <const K extends string>(names: readonly K[], ...rest: Rule[]): Record<K, readonly Rule[]> =>
  Object.fromEntries(names.map((k): [K, readonly Rule[]] => [k, [{ read: k.slice(k.indexOf(".") + 1) }, ...rest]])) as Record<K, readonly Rule[]>;

export const REVIEWED: Record<Reviewed, Rule | readonly Rule[]> = {
  ...every("mixed", [
    "big.add", "big.sub", "big.mul", "big.div", "big.rem", "big.pow", "big.and", "big.or", "big.xor", "big.shl", "big.sar", "big.ushr",
  ]),
  ...every(NUMBER_ANSWER, ["big.neg", "big.not"]),
  ...every("answers", [
    "big.eq", "big.cmp", "big.cmpNum", "big.numCmp", "big.eqNum", "big.inspect", "big.toNum", "big.asIntN", "big.asUintN",
  ]),
  "big.toStr": { read: "toString" },
  "big.toStrRadix": { read: "toString" },
  "big.toLocale": { read: "toLocaleString" },
  "big.lit": "made",
  "big.bufWrite": [NAMED_BY_THE_CALL, "answers", "scalar", "made"],
  "big.dvSet": [NAMED_BY_THE_CALL, "scalar", "answers", "scalar"],
  "big.bufRead": [NAMED_BY_THE_CALL, "scalar", "made"],
  "big.dvGet": [NAMED_BY_THE_CALL, "scalar", "scalar", "made"],
  "class.name": { read: "name" },
  "sym.desc": { read: "description" },
  "sym.keyFor": { text: "undefined is not a symbol" },
  // (`x.toString()` in the program is tested by the lowering; inspection
  // prints "undefined".)
  "sym.toString": "answers",
  "sym.keyStr": "answers",
  "error.code": { read: "code" },
  "error.syscall": { read: "syscall" },
  "error.errno": { read: "errno" },
  "error.domCode": { read: "code" },
  "error.domCause": { read: "cause" },
  "error.domHasCause": { text: "Cannot use 'in' operator to search for 'cause' in undefined" },
  // `super()`'s receiver is `this`.
  "error.ctor": "made",
  // The lowering gives a missing input as the text "undefined"; a missing
  // base is none (`noBase`).
  ...every("made", ["url.new", "url.newBase", "url.parse", "url.parseBase", "url.canParse", "url.canParseBase"]),
  ...members([
    "url.protocol", "url.host", "url.hostname", "url.username", "url.password", "url.port", "url.origin", "url.pathname", "url.href",
    "url.search", "url.hash", "url.searchParams", "sp.sort", "sp.size", "sp.toString", "ab.byteLength",
  ]),
  "ab.slice": [{ read: "slice" }, "scalar", "scalar"],
  ...every(argOf("path", "of type string or an instance of URL"), ["url.fileURLToPathUrl", "url.fileURLToPathStr"]),
  "url.pathToFileURL": argOf("path", "of type string"),
  "url.pathToFileURLHost": argOf("path", "of type string"),
  ...members(["sp.get", "sp.getAll", "sp.delete", "sp.has"], TEXT),
  ...members(["sp.append", "sp.set"], TEXT, TEXT),
  // No value is the form without one.
  "sp.deleteValue": [{ read: "delete" }, TEXT, "answers"],
  "sp.hasValue": [{ read: "has" }, TEXT, "answers"],
  // The loops of the lowering, which tests the receiver before them.
  ...every(ITERATING, ["sp.keyAt", "sp.valAt"]),
  "string.lastIndexOf": [{ read: "lastIndexOf" }, TEXT],
  "sp.parse": { str: "" },
  "sp.copy": { empty: true },
  "sp.fromPairs": "pairs",
  "sp.with": ["made", "made", TEXT],
  "ab.view": ["view", "scalar", "scalar", "scalar"],
  "ab.bufferFrom": [BUFFER_FROM, "scalar", "scalar", "scalar"],
  // TextDecoder reads nothing; `new DataView` gives its own text.
  "ab.asView": { empty: true },
  "buffer.concat": "list",
  "buffer.concatLen": ["list", "scalar"],
  "buffer.isEncoding": { str: "" },
  // The lowering throws Node's error for a missing string.
  "buffer.byteLenStr": "made",
  "bytes.equalsChk": [{ read: "equals" }, "scalar"],
  "bytes.compareChk": [{ read: "compare" }, "scalar", "scalar", "scalar", "scalar", "scalar"],
  "typed.ctor": "made",
  // Put around the value where it is made.
  "bytes.proven": "made",
  // The lowering prints a missing one as "undefined".
  "insp.error": "made",
  "insp.regex": "made",
};

const NONE: ReadonlySet<string> = new Set(NO_REFERENCE);
const UNREAD: ReadonlySet<string> = new Set(UNREVIEWED);

/** The rule for argument `i` of `fn`. */
export function libRule(fn: IrLibFn, i: number): Rule {
  if (UNREAD.has(fn)) return "unreviewed";
  if (NONE.has(fn)) return "scalar";
  const rule = REVIEWED[fn as Reviewed];
  return Array.isArray(rule) ? (rule as readonly Rule[])[i]! : (rule as Rule);
}

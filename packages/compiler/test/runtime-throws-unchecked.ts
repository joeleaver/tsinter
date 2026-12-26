/* What the may-throw analysis counts in a module without the shared checks
 * (SEMANTICS.md S175), as it stood before those checks existed (#1051, commit
 * 0bcf60a62). Such a module must stay the one that was built then, so these
 * lists don't change: a call added to the table later belongs in none of
 * them. runtime-throws.test.ts holds the table to them. */

/** Calls that can throw, or might, and that no caller learns of. */
export const NOT_COUNTED: readonly string[] = [
  "ab.slice", "als.disable", "als.enterWith", "async.hop", "big.cmpNum", "big.eqNum", "big.neg", "big.not",
  "big.numCmp", "big.or", "big.toLocale", "big.toStr", "big.truthy", "big.xor", "buffer.concat", "child.signalCode",
  "console.call", "console.receiver", "console.stop", "console.swapped", "date.tzOffsetMin", "dns.lookup",
  "dyn.arrAt", "dyn.errInstanceof", "dyn.errInstanceofClass", "dyn.keyGuard", "dyn.ownSymbols", "emitter.countFnGen",
  "emitter.countGen", "error.newDom", "error.stackReset", "error.toString", "fsp.access", "fsp.copyFile",
  "fsp.mkdirMode", "fsp.mkdirRecursive", "fsp.mkdtemp", "fsp.realpath", "fsp.rmOpts", "fsp.writeFileExclMode",
  "fsp.writeFileMode", "http2.createSecureServer", "http2.createSecureServerH2", "http2.createSecureServerH2Req",
  "http2.createSecureServerReq", "http2.createSecureServerSni", "http2.createServer", "http2.createServerReq",
  "http2.getDefaultSettings", "http2.serverOnSession", "http2.serverOnSessionError", "http2.serverOnStream",
  "http2.sessionAlpn", "http2.sessionClose", "http2.sessionCloseCb", "http2.sessionClosed", "http2.sessionDestroy",
  "http2.sessionDestroyed", "http2.sessionEncrypted", "http2.sessionOnClose", "http2.sessionOnConnect",
  "http2.sessionOnError", "http2.sessionOnGoaway", "http2.sessionOnSettings0", "http2.sessionOnSettingsDyn",
  "http2.sessionOnStream", "http2.sessionPendingSettingsAck", "http2.sessionSettings", "http2.sessionSettings0",
  "http2.sessionSettingsCb0", "http2.sessionSettingsDynCb", "http2.sessionSettingsGet", "http2.sessionSocket",
  "http2.sessionType", "http2.streamAborted", "http2.streamClose", "http2.streamCloseCb", "http2.streamClosed",
  "http2.streamDestroy", "http2.streamDestroyed", "http2.streamId", "http2.streamNoop", "http2.streamOnAborted",
  "http2.streamOnClose", "http2.streamOnData", "http2.streamOnEnd", "http2.streamOnError", "http2.streamOnResponse",
  "http2.streamPause", "http2.streamPending", "http2.streamResume", "http2.streamRstCode", "http2.streamSession",
  "http2.streamSetEncodingRet", "insp.error", "island.importDyn", "net.serverAddress", "net.serverClose",
  "net.serverEmitConnection", "net.serverOnConnection", "net.serverOnError", "net.sockBytesWritten",
  "net.sockEncrypted", "net.sockEndBytes", "net.sockEndStr", "net.sockOnConnect", "net.sockOnError",
  "net.sockOnFinish", "net.sockOnReadable", "net.sockOnTimeout", "net.sockPipe", "net.sockPipeRes", "net.sockRead",
  "net.sockRemoteAddress", "net.sockSetNoDelay", "net.sockSetTimeout", "net.sockUnshift", "net.sockWritable",
  "net.sockWriteBytes", "om.sloppy", "os.networkInterfaces", "passthrough.init", "path.basename", "path.dirname",
  "path.extname", "path.isAbsolute", "path.normalize", "path.relative", "path.resolve", "procStream.write",
  "process.clearExitCode", "process.emitWarning", "process.exitCodeOr0", "process.exiting",
  "process.offRejectionHandled", "process.stderrWriteBytes", "process.umaskRead", "readable.pause",
  "readable.setEncoding", "stats.num", "stream.setDestroy", "stream.setFlush", "stream.setTransform",
  "test.ctxDiagnostic", "test.ctxName", "test.ctxSkip", "test.ctxTodo", "test.hook", "test.register",
  "test.registerEmpty", "test.sub", "test.subEmpty", "test.suite", "timers.clearNoop", "url.hash", "url.origin",
  "url.password", "url.pathToFileURL", "url.port", "url.username",
];

/** Calls counted only in a module read as a copy (mayThrowView). */
export const COUNTED_IN_A_COPY: readonly string[] = [
  "dgram.createSocket", "dgram.onClose", "dgram.onConnect", "dgram.onError", "dgram.onListening", "dgram.onMessage",
  "dgram.ref", "dgram.unref", "http.clientDestroy", "http.clientDestroyed", "http.clientEnd", "http.clientEndBytes",
  "http.clientEndStr", "http.clientOnClose", "http.clientOnError", "http.clientOnResponse", "http.clientOnTimeout",
  "http.clientOnUpgrade", "http.clientWrite", "http.clientWriteBytes", "http.createServer", "http.createServerEmpty",
  "http.reqAborted", "http.reqComplete", "http.reqDestroy", "http.reqHeader", "http.reqHeaderPairs",
  "http.reqHttpVersion", "http.reqHttpVersionMajor", "http.reqHttpVersionMinor", "http.reqMethod",
  "http.reqOnAborted", "http.reqOnClose", "http.reqOnData", "http.reqOnEnd", "http.reqOnError", "http.reqPipeClient",
  "http.reqPipeRes", "http.reqPipeSock", "http.reqRawHeaders", "http.reqResume", "http.reqSocket",
  "http.reqStatusCode", "http.reqStatusMessage", "http.reqUrl", "http.resDestroy", "http.resEnd", "http.resEndBytes",
  "http.resEndStr", "http.resGetHeader", "http.resHasHeader", "http.resHeadersSent", "http.resOnClose",
  "http.resOnFinish", "http.resRemoveHeader", "http.resSetHeader", "http.resSetHeaderNum", "http.resStatusGet",
  "http.resStatusMsgGet", "http.resStatusMsgSet", "http.resStatusSet", "http.resWrite", "http.resWriteBytes",
  "http.resWriteHead", "http.resWriteHeadN", "http.resWriteHeadPairs", "http.serverJoinDupHeaders",
  "http.serverOnConnect", "http.serverOnRequest", "http.serverOnUpgrade", "http.serverRequireHost",
  "https.createServer", "net.serverOnSecureConnection", "tls.createSecureContext", "tls.createServer",
  "tls.createServerCb", "tls.sockAuthError", "tls.sockAuthorized", "tls.sockOnSecureConnect", "tls.sockOnSession",
  "tlsca.root",
];

/** Calls that make their module be read as a copy. */
export const COPIES: readonly string[] = [
  "atomics.wait", "child.killNum", "cp.spawn", "cp.spawnOpts", "cp.spawnOptsRt", "cp.spawnSync", "cp.spawnSyncOpts",
  "cp.spawnSyncStdioStr", "date.parseGetTime", "dyn.argStr", "dyn.hasKey", "net.connect", "net.connectCb",
  "net.listen", "net.listenCb", "net.listenOpts", "net.listenOptsCb", "net.serverPort", "path.hostJoin",
  "path.hostResolve", "qs.escape", "qs.stringify", "readable.initDyn", "rl.close", "str.encodeUri",
  "str.encodeUriComponent", "writable.initDyn",
];

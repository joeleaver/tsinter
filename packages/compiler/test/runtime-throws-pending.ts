/* The runtime calls that are declared throwing and not yet checked, by issue
 * (src/backend/shared/runtime-throws/entry.ts, NotYetChecked), in the table's
 * order. The `faults` lose an exception today; the `unsure` ones have to be
 * looked at. runtime-throws.test.ts holds the table to this list. */
export const NOT_YET_CHECKED = {
  "#1051": {
    faults: [
      "insp.error", "process.emitWarning", "stream.pipeline", "stream.pipelineDyn", "sp.pipeline", "readable.push",
      "readable.pushStr", "readable.pushNull", "readable.pushU", "readable.unshift", "readable.unshiftStr",
      "readable.read", "readable.pause", "readable.pushStrEnc", "readable.nextChunkDyn", "readable.pipe",
      "readable.unpipe", "writable.write", "writable.writeStr", "writable.end", "stream.destroy",
      "stream.destroyAborted", "stream.destroyErr", "dyn.ownSymbols", "console.receiver", "console.call",
      "net.serverClose",
    ],
    unsure: [
      "dc.publish", "async.hop", "als.enterWith", "als.disable", "process.offRejectionHandled", "big.or", "big.xor",
      "big.neg", "big.not", "big.cmpNum", "big.numCmp", "big.eqNum", "big.truthy", "big.toStr", "big.toLocale",
      "buffer.concat", "process.stderrWriteBytes", "fsp.mkdirMode", "fsp.mkdirRecursive", "fsp.writeFileMode",
      "fsp.writeFileExclMode", "fsp.realpath", "fsp.mkdtemp", "fsp.copyFile", "fsp.access", "fsp.rmOpts",
      "process.umaskRead", "process.exiting", "process.clearExitCode", "process.exitCodeOr0", "date.tzOffsetMin",
      "ab.slice", "emitter.countGen", "emitter.countFnGen", "passthrough.init", "sc.text", "sc.json", "sc.buffer",
      "readable.resume", "readable.setEncoding", "writable.uncork", "stream.setDestroy", "stream.setTransform",
      "stream.setFlush", "error.toString", "error.newDom", "dyn.errInstanceof", "dyn.errInstanceofClass",
      "dyn.keyGuard", "error.stackReset", "om.sloppy", "console.swapped", "console.stop", "stats.num",
      "child.signalCode", "procStream.write", "path.resolve", "path.normalize", "path.dirname", "path.basename",
      "path.extname", "path.isAbsolute", "path.relative", "os.networkInterfaces", "island.importDyn", "dyn.arrAt",
      "net.serverAddress", "net.serverOnError", "net.serverOnConnection", "net.sockWriteBytes", "net.sockEndStr",
      "net.sockEndBytes", "net.sockPipe", "net.sockPipeRes", "net.sockOnError", "net.sockOnConnect", "dns.lookup",
      "test.register", "test.registerEmpty", "test.suite", "test.hook", "test.sub", "test.subEmpty", "test.ctxSkip",
      "test.ctxTodo", "test.ctxDiagnostic", "test.ctxName", "net.sockWritable", "net.sockSetTimeout",
      "net.sockOnTimeout", "net.sockRemoteAddress", "net.sockOnReadable", "net.sockRead", "net.sockUnshift",
      "net.sockSetNoDelay", "net.sockBytesWritten", "net.sockOnFinish", "net.serverEmitConnection",
      "timers.clearNoop", "http2.createSecureServer", "http2.createSecureServerReq",
      "http2.createSecureServerH2Req", "http2.createSecureServerSni", "http2.createSecureServerH2",
      "http2.serverOnSessionError", "http2.streamNoop", "http2.createServer", "http2.createServerReq",
      "http2.serverOnStream", "http2.serverOnSession", "http2.sessionClose", "http2.sessionCloseCb",
      "http2.sessionDestroy", "http2.sessionOnClose", "http2.sessionOnError", "http2.sessionOnConnect",
      "http2.sessionOnStream", "http2.sessionOnGoaway", "http2.sessionSettings0", "http2.sessionSettings",
      "http2.sessionSettingsDynCb", "http2.sessionSettingsCb0", "http2.sessionOnSettingsDyn",
      "http2.sessionOnSettings0", "http2.sessionSettingsGet", "http2.sessionPendingSettingsAck",
      "http2.getDefaultSettings", "http2.sessionClosed", "http2.sessionDestroyed", "http2.sessionEncrypted",
      "http2.sessionType", "http2.sessionAlpn", "http2.sessionSocket", "http2.streamClose", "http2.streamCloseCb",
      "http2.streamDestroy", "http2.streamSetEncodingRet", "http2.streamResume", "http2.streamPause",
      "http2.streamOnData", "http2.streamOnEnd", "http2.streamOnClose", "http2.streamOnAborted",
      "http2.streamOnError", "http2.streamOnResponse", "http2.streamId", "http2.streamRstCode",
      "http2.streamDestroyed", "http2.streamClosed", "http2.streamAborted", "http2.streamPending",
      "http2.streamSession", "net.sockEncrypted", "url.username", "url.password", "url.port", "url.origin",
      "url.pathToFileURL", "url.hash",
    ],
  },
};

/** Those of the faults whose exception Node does not raise: the switch needs
 * the raise removed, not a check. */
export const NODE_RAISES_NONE = [
  "insp.error", "stream.destroy", "stream.destroyAborted", "stream.destroyErr",
];

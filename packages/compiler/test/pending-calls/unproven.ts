/* GH #1051: the places in the compiler that write a check which no program
 * here needs: leaving it out would fail nothing, so pending-calls.test.ts
 * proves nothing about it. The test works them out itself (checks.ts,
 * notHeld) and fails if this list is not the same. It may only get shorter: a
 * new place needs a program (programs.ts) in which its call raises. If a
 * place is here because a known gap looks the same, tell the two apart in the
 * gap's name (follow.ts, nodes.ts). */

/** By the reason, which comes from reading the code. */
const BY_REASON: Record<string, readonly string[]> = {
  "its only failure is a named \"not supported yet\", which ends the program": [
    "assembler/http/lib-call.ts: http.reqHeader", "assembler/http/lib-call.ts: http.reqStatusCode",
    "assembler/http/lib-call.ts: http.reqStatusMessage", "assembler/http/lib-call.ts: http.resGetHeader",
    "assembler/http/lib-call.ts: http.resStatusMsgGet", "assembler/net/tls.ts: tls.pemDyn",
  ],
  "a value that does not fit ends the program, and opening a tuple only copies its elements": [
    "assembler/expr/js-exit-undef.ts: jsUnview",
  ],
  "it passes 0 digits, inside the range that toFixed checks (known.ts, HARMLESS)": [
    "assembler/expr/libcall/math-string.ts: num.toFixed0",
  ],
  // Written by hand before there was the shared place (runtime-calls.ts), whose
  // check follows on the same path: a cleanup can take them out (GH #1051).
  "the shared check behind it covers the same call": [
    "assembler/expr/libcall/dyn.ts: dyn.toString, place 4 of 4",
    "assembler/expr/libcall/fs-stat-io.ts: fs.readSync",
    "assembler/expr/libcall/fs-stat-io.ts: fs.readdirTypesSync, place 2 of 2",
    "assembler/expr/libcall/fs-sync.ts: fs.readdirSync, place 2 of 2",
    "assembler/expr/libcall/os.ts: os.networkInterfaces",
    "assembler/expr/libcall/path-host.ts: path.hostJoin",
    "assembler/expr/libcall/path-host.ts: path.hostResolve",
    "assembler/http/lib-call.ts: http.requestAgentCb, place 1 of 2",
    "assembler/http/lib-call.ts: http.requestUrlCb, place 1 of 3",
    "assembler/http/lib-call.ts: https.requestUrlCb, place 1 of 3",
    "assembler/libcall-node/events-lib-call.ts: emitter.onData",
    "assembler/net/tls.ts: tls.createSecureContextDyn",
    "assembler/net/tls.ts: tls.createServer",
    "assembler/net/tls.ts: tls.createServerDyn",
    "assembler/stream/init-dyn.ts: readable.initDyn, place 2 of 2",
    "assembler/stream/init-dyn.ts: writable.initDyn, place 2 of 2",
  ],
};

export const UNPROVEN_CHECKS: readonly string[] = Object.values(BY_REASON).flat().sort();

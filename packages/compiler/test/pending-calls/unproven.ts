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
};

export const UNPROVEN_CHECKS: readonly string[] = Object.values(BY_REASON).flat().sort();

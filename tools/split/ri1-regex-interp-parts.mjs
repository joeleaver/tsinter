/* Unit RI1's parts of RegexInterpreterBuilder (reinterp/);
 * tools/split/ri1-regex-interp.mjs runs them. */

export const PARTS = {
  support: {
    header:
      "RegexInterpreterBuilder part: its support — the fixed \\s / \\S range\n" +
      " * tables (buildFixedRangeTable), the cache of built functions\n" +
      " * (cached), the ref types of the capture array, the bytecode and the\n" +
      " * subject, and the little-endian bytecode operand reads (readU8,\n" +
      " * readU16, readU32).",
    exportName: "reInterpSupportPart",
    methods: ["buildFixedRangeTable", "cached", "capRefType", "bcRefType", "strRefType", "readU8", "readU16", "readU32"],
  },
  captures: {
    header:
      "RegexInterpreterBuilder part: the capture array (newCaptureArray), the\n" +
      " * growable backtrack stack (ensureStackSpace) and the capture save\n" +
      " * check (saveCaptureCheck).",
    exportName: "reInterpCapturesPart",
    methods: ["newCaptureArray", "ensureStackSpace", "saveCaptureCheck"],
  },
  chars: {
    header:
      "RegexInterpreterBuilder part: reading the subject a character at a\n" +
      " * time (libregexp.c's GET_CHAR, PEEK_CHAR, PEEK_PREV_CHAR, PREV_CHAR)\n" +
      " * and the surrogate-pair midpoint test (isMidPair).",
    exportName: "reInterpCharsPart",
    methods: ["getChar", "peekChar", "peekPrevChar", "prevChar", "isMidPair"],
  },
  backtrack: {
    header:
      "RegexInterpreterBuilder part: backtracking — popping a backtrack\n" +
      " * entry (popBacktrackEntry), the backtrack-pop loop (noMatch) and a\n" +
      " * lookahead's success (lookaheadMatch).",
    exportName: "reInterpBacktrackPart",
    methods: ["popBacktrackEntry", "noMatch", "lookaheadMatch"],
  },
  "backref-classes": {
    header:
      "RegexInterpreterBuilder part: back-reference compare\n" +
      " * (backRefCompare), ignoreCase canonicalization (regexCanonicalize)\n" +
      " * and the character-class range search (rangeSearch).",
    exportName: "reInterpBackrefClassesPart",
    methods: ["backRefCompare", "regexCanonicalize", "rangeSearch"],
  },
  dispatch: {
    header:
      "RegexInterpreterBuilder part: the br_table opcode dispatch (emitSwitch)\n" +
      " * and its test harness (testDispatchLoop).",
    exportName: "reInterpDispatchPart",
    methods: ["emitSwitch", "testDispatchLoop"],
  },
  exec: {
    header:
      "RegexInterpreterBuilder part: the matcher's entry points (exec, execW,\n" +
      " * emitExecBody), its scratch globals and the subject window\n" +
      " * (scratchGlobal, windowGlobal, emitBegin, emitIsBegin, emitEnd).",
    exportName: "reInterpExecPart",
    methods: ["scratchGlobal", "windowGlobal", "emitBegin", "emitIsBegin", "emitEnd", "exec", "execW", "emitExecBody"],
  },
  "exec-at": {
    header: "RegexInterpreterBuilder part: the matcher itself (execAt, the lre_exec port proper).",
    exportName: "reInterpExecAtPart",
    methods: ["execAt"],
  },
};

// Comments elsewhere that name regex-interpreter.ts for a moved method.
export const REPOINTS = [];

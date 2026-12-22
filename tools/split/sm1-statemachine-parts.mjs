/* Unit SM1's declarations modules (smb/, out of statemachine.ts) and
 * FunctionLowering's parts (smb/, out of smb/function-lowering.ts);
 * tools/split/sm1-statemachine.mjs runs them. */

export const DECLS = {
  wir: {
    header:
      "The resumable lowering's output IR (statemachine.ts): the shallow\n" +
      " * superset of the IR its frames, resumes and wrappers are built in (the\n" +
      " * frame base type and the backend-private `%async.*` / `%gen.*` nodes),\n" +
      " * and the casts back to the plain IR types.",
    names: [
      "FRAME_BASE", "WType", "widenType", "AsyncExpr", "AsyncStmt", "WStmt", "WExpr", "WFunction", "WModule", "asIrModule",
      "widenBody", "widenExpr",
    ],
  },
  predicates: {
    header:
      "The resumable lowering's generic IR predicates (statemachine.ts):\n" +
      " * whether a node or a body holds a suspension, a module wait, an\n" +
      " * await on a dyn value, a self reference or a return, and the\n" +
      " * statement kinds that end a dispatch state.",
    names: [
      "isSuspensionNode", "isModuleAwaitNode", "anyNode", "hasSuspension", "hasModuleAwait", "hasAwaitDyn", "hasSelfRef",
      "hasReturn", "isTerminator",
    ],
  },
  "box-sites": {
    header:
      "Where a body box is declared (statemachine.ts's BOXES THE BODY OWNS):\n" +
      " * the box sites of a body, the declarations a statement makes, and\n" +
      " * the break / continue scopes that decide which jumps escape a\n" +
      " * construct.",
    names: ["BoxSite", "boxSites", "declCount", "JumpScope", "resolvesWithin", "scopeFor", "escapes"],
  },
  suspensions: {
    header:
      "The suspension shapes the resumable lowering accepts (statemachine.ts):\n" +
      " * await, await-union and yield nodes, their classification, and the\n" +
      " * value slot a suspension sits in.",
    names: ["AwaitNode", "AwaitUnionNode", "YieldNode", "Suspension", "isHopCall", "classifySuspension", "rootOf"],
  },
  "hoist-slots": {
    header:
      "The hoistable positions (statemachine.ts's hoisting rewrite): which\n" +
      " * operand slots of each expression and statement kind a suspension may\n" +
      " * be hoisted out of, which kinds evaluate an operand conditionally, and\n" +
      " * which expressions are stable to read twice.",
    // The base's names: CONDITIONAL_KINDS has since gone (smb/conditional.ts
    // rewrites those operators), but the base this unit runs on declares it.
    names: ["HoistSlot", "HOIST_SLOTS", "STMT_HOIST_SLOTS", "CONDITIONAL_KINDS", "isStable"],
  },
  bail: {
    header: "How FunctionLowering (smb/function-lowering.ts) abandons one function\n * after naming its refusal; lowerResumableFunctions catches it.",
    names: ["AsyncBail"],
  },
  "frame-names": {
    header:
      "The resumable lowering's own names (statemachine.ts): the void hoist's\n" +
      " * marker, the frame's and resume's locals, the hoist temps' prefix, the\n" +
      " * dispatch label, the frame's fields, the pending completion's kinds,\n" +
      " * and a source local's frame slot.",
    names: [
      "VOID_DONE", "FRAME_LOCAL", "FRAME_ANY_LOCAL", "EXC_LOCAL", "GEN_LOCAL", "HOIST_PREFIX", "DISPATCH_LABEL",
      "STATE_FIELD", "PROMISE_FIELD", "GEN_FIELD", "PENDING_KIND_FIELD", "PENDING_VALUE_FIELD", "PENDING_EXC_FIELD",
      "PENDING_NORMAL", "PENDING_RETURN", "PENDING_THROW", "PENDING_GENRET", "slotOf",
    ],
  },
};

export const PARTS = {
  entry: {
    header:
      "FunctionLowering part: the entry: run (and the refusal that abandons\n" +
      " * the function), the state split, the test-only entry points, and the\n" +
      " * eligibility check.",
    exportName: "smbEntryPart",
    methods: ["decline", "run", "splitStates", "runFrameAndStatesForTest", "buildWrapperForTest", "buildResumeForTest", "checkEligible"],
  },
  hoist: {
    header:
      "FunctionLowering part: the body's boxes (planning them and rewriting\n" +
      " * their declarations) and the hoisting rewrite that moves every\n" +
      " * suspension to a statement's root.",
    exportName: "smbHoistPart",
    methods: [
      "planBoxes", "rewriteBoxDecls", "hoistList", "hoistStmt", "desugarArrayForOf", "hoistRoot", "hoistValue", "hoistParts",
      "toTemp",
    ],
  },
  positions: {
    header:
      "FunctionLowering part: the position check after hoisting (every\n" +
      " * suspension at a statement's root, nowhere else) and the refusal\n" +
      " * names it gives.",
    exportName: "smbPositionsPart",
    methods: ["checkPositions", "checkRoot", "checkClean", "positionRefusal", "linearizationRefusal"],
  },
  frame: {
    header:
      "FunctionLowering part: the frame shape (its fields, the pending\n" +
      " * completion's, the await slots) and the IR construction helpers over\n" +
      " * it (frame and generator refs, field reads and writes, the resume\n" +
      " * closure, the saves and restores around a suspension).",
    exportName: "smbFramePart",
    methods: [
      "buildFrameFields", "pendingFields", "awaitSlot", "frameRef", "genRef", "get", "set", "num", "ret", "resumeCaptures",
      "resumeClosure", "saves", "restores",
    ],
  },
  completion: {
    header:
      "FunctionLowering part: completions: settling or parking the frame, a\n" +
      " * generator's return exit and its routing through finally blocks, the\n" +
      " * parked throw and normal completions, the handler dispatch, the\n" +
      " * finally's re-raise, and the fall-through.",
    exportName: "smbCompletionPart",
    methods: [
      "completion", "completeOrPark", "genretExit", "genretRouting", "parkThrow", "dispatchToHandler", "parkNormal",
      "throwFinalExit", "reraisePending", "fellThrough",
    ],
  },
  states: {
    header:
      "FunctionLowering part: state linearization: new states, the nearest\n" +
      " * protection, emitting into and jumping between states, lowering a\n" +
      " * statement list, and the return and jump rewrites.",
    exportName: "smbStatesPart",
    methods: ["newState", "nearestOf", "emit", "goto", "lowerList", "lowerStmt", "returnCrossesFinally", "resolveJump", "rewriteReturns"],
  },
  suspension: {
    header: "FunctionLowering part: the suspension split: one await or yield\n * becomes a park, a state boundary and a resumption.",
    exportName: "smbSuspensionPart",
    methods: ["lowerSuspension"],
  },
  "control-flow": {
    header:
      "FunctionLowering part: exploded control flow: if, while, do-while,\n" +
      " * for, switch, try and block statements that hold a suspension,\n" +
      " * lowered into states.",
    exportName: "smbControlFlowPart",
    methods: ["lowerIf", "lowerWhile", "lowerDoWhile", "lowerFor", "lowerSwitch", "lowerTry", "lowerBlock"],
  },
  emitted: {
    header:
      "FunctionLowering part: the two emitted functions: the resume (its\n" +
      " * state loop and its catch arm) and the wrapper that allocates the\n" +
      " * frame and starts it.",
    exportName: "smbEmittedPart",
    methods: ["catchArm", "buildResume", "buildWrapper"],
  },
};

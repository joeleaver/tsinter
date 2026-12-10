/* Unit TM1's modules of timers.ts's top-level declarations
 * (timersb/deps.ts, timersb/layout.ts), TimerBuilder's parts (timersb/)
 * and its bookkeeping repoints; tools/split/tm1-timers.mjs runs them. */
export const DECLS = {
  deps: {
    header: "What timers.ts's TimerBuilder needs from the emitter that owns it:\n * TimerDeps.",
    names: ["TimerDeps"],
  },
  layout: {
    header:
      "The field indices of %w.timer (timerT) and %w.immediate (immT),\n" +
      " * Node's TIMEOUT_MAX, and the constant initializers of the timer\n" +
      " * runtime's globals.",
    names: [
      "T_DEADLINE", "T_SEQ", "T_CB", "T_REPEAT", "T_ID", "T_REFFED", "T_DELAY", "I_CB", "I_ID", "I_REFFED", "I_NEXT",
      "TIMEOUT_MAX", "initI32", "initF64", "initNull",
    ],
  },
};

export const PARTS = {
  heap: {
    header:
      "TimerBuilder part: the heap primitives: the (deadline, seq) order,\n" +
      " * sift up and down, push, pop, removal and lookup by id, the delay\n" +
      " * coercion, arming an entry and minting a handle id.",
    exportName: "timersHeapPart",
    methods: [
      "slot", "before", "emitSwap", "siftUp", "siftDown", "push", "emitUnreff", "pop", "removeAt", "find", "coerce",
      "arm", "emitMintId",
    ],
  },
  timeouts: {
    header:
      "TimerBuilder part: the libCall surface of Timeouts: setTimeout (bare\n" +
      " * and with a handle), setInterval, clearTimeout, ref/unref, hasRef\n" +
      " * and refresh.",
    exportName: "timersTimeoutsPart",
    methods: [
      "setTimeout", "handleArm", "setTimeoutHandle", "setInterval", "emitHandleGuard", "clear", "refOp", "hasRef",
      "refresh",
    ],
  },
  immediates: {
    header:
      "TimerBuilder part: immediates (Node's check phase): setImmediate,\n" +
      " * clearImmediate, ref/unref and hasRef on an Immediate.",
    exportName: "timersImmediatesPart",
    methods: ["immFind", "setImmediate", "clearImmediate", "immRefOp", "immHasRef"],
  },
  pump: {
    header:
      "TimerBuilder part: the pump: a callback's call and death check, the\n" +
      " * timers and check phases, %w.tick (one turn, the host sleeping\n" +
      " * between) and %w.loop (an event module's uv_run).",
    exportName: "timersPumpPart",
    methods: ["emitCall", "emitDeathCheck", "emitTimersPhase", "emitCheckPhase", "tick", "loop"],
  },
};

export const TEST_FILE = "packages/compiler/test/wasm-install-part-timers.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the TimerBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split timer runtime builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * TimerBuilder (timers.ts, parts under timersb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // timers.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/timers.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * wasm-install-part-uri.test.ts (the URI-codec and base64 builder) and\n * wasm-install-part-casing.test.ts (the case-conversion builder). */",
    " * wasm-install-part-uri.test.ts (the URI-codec and base64 builder),\n * wasm-install-part-casing.test.ts (the case-conversion builder) and\n * wasm-install-part-timers.test.ts (the timer runtime builder). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`) and\n`CasingBuilder` (`backend/wasm/casing.ts`, parts under `backend/wasm/casingb/`)\nare split the same way.\n",
    "`UriBuilder` (`backend/wasm/uri.ts`, parts under `backend/wasm/urib/`),\n`CasingBuilder` (`backend/wasm/casing.ts`, parts under `backend/wasm/casingb/`) and\n`TimerBuilder` (`backend/wasm/timers.ts`, parts under `backend/wasm/timersb/`)\nare split the same way.\n",
  ],
];

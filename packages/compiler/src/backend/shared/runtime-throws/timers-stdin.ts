/* The runtime calls of IrLibFnTimersStdin (ir/nodes/lib-fn/timers-stdin.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnTimersStdin } from "../../../ir/nodes/lib-fn/timers-stdin.js";
import { THROWS, cannot, type RuntimeThrow } from "./entry.js";

/** Declared throwing because nobody has read it: no program of the corpus uses it. */
const UNREAD = THROWS;

export const TIMERS_STDIN_THROWS = {
  "timers.setTimeout": cannot("puts the callback in a queue, and the event loop runs it later"),
  "timers.setInterval": cannot("puts the callback in a queue, and the event loop runs it later"),
  "timers.clearInterval": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.setTimeoutHandle": cannot("puts the callback in a queue, and the event loop runs it later"),
  "timers.clearTimeout": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.unref": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.ref": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.hasRef": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.refresh": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.setImmediate": cannot("puts the callback in a queue, and the event loop runs it later"),
  "timers.clearImmediate": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.immediateUnref": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.immediateRef": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.immediateHasRef": cannot("looks the handle up in the queue, and an unknown handle is ignored"),
  "timers.queueMicrotask": cannot("puts the callback in a queue, and the event loop runs it later"),
  // a non-function argument: ERR_INVALID_ARG_TYPE at the call
  "timers.queueMicrotaskDyn": THROWS,
  "timers.clearNoop": UNREAD,
  "process.nextTick": cannot("puts the callback in a queue, and the event loop runs it later"),
  "process.uptime": cannot("reads one number from the host"),
  "perf.now": cannot("subtracts the start time from the host clock"),
  "process.availableMemory": cannot("reads one number from the host"),
  "process.constrainedMemory": cannot("reads one number from the host"),
  "process.cpuUser": cannot("reads one number from the host"),
  "process.cpuSystem": cannot("reads one number from the host"),
  "process.cpuUserDiff": cannot("subtracts an earlier number from one the host gives"),
  "process.cpuSystemDiff": cannot("subtracts an earlier number from one the host gives"),
  "process.threadCpuUser": cannot("reads one number from the host"),
  "process.threadCpuSystem": cannot("reads one number from the host"),
  "process.threadCpuUserDiff": cannot("subtracts an earlier number from one the host gives"),
  "process.threadCpuSystemDiff": cannot("subtracts an earlier number from one the host gives"),
  // cpuUsage(prev)'s field validation: negative/non-finite prev fields throw Node's
  // ERR_INVALID_ARG_VALUE RangeError, catchably.
  "process.cpuPrevValidate": THROWS,
  "process.rusage": cannot("reads one number from the host"),
  "process.activeResources": cannot("builds an array of fixed names from the timer counts"),
  "process.onSignal": cannot("changes the listener list, and a host failure is reported as uncaught at once"),
  "process.offSignal": cannot("changes the listener list, and a host failure is reported as uncaught at once"),
  "process.onExit": cannot("adds the listener to a list that runs at exit"),
  "process.offExit": cannot("takes the listener out of the list by identity"),
  "stdin.onData": cannot("stores the listener, and a failed read start is reported as uncaught at once"),
  "stdin.onEnd": cannot("stores the listener, which the event loop calls later"),
  "stdin.onError": cannot("drops its arguments and registers nothing"),
  "stdin.nextChunk": cannot("answers a promise, and a failed read start is reported as uncaught at once"),
} satisfies Readonly<Record<IrLibFnTimersStdin, RuntimeThrow>>;

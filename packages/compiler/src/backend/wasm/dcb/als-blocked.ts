/* The libCall families a module that reaches AsyncLocalStorage refuses
 * by name (alsBlockedFamily): their callbacks would not carry the
 * AsyncContextFrame. */

/** The libCall families whose callbacks this tier's event loop delivers
 * from somewhere other than the four queues that carry an
 * AsyncContextFrame (promise jobs, nextTick, timers, immediates): sockets,
 * servers, streams, child processes, readline/stdin, fs.watch/exists, the
 * process listener events, node:test. A module that reaches
 * AsyncLocalStorage refuses them by name (`libCall:als:context-through-
 * <family>`) rather than run their callbacks in the wrong context. */
export const ALS_BLOCKED_FAMILIES: readonly string[] = [
  "http.", "http2.", "https.", "net.", "tls.", "dgram.", "dns.",
  "readable.", "writable.", "duplex.", "transform.", "passthrough.", "stream.",
  "child.", "cp.", "stdin.", "rl.", "watcher.", "procStream.", "test.",
  "fs.watch", "fs.existsChk", "sp.finished", "sp.pipeline",
  "process.onSignal", "process.offSignal", "process.onExit", "process.onWarning",
  "process.emitWarning", "process.onUnhandledRejection", "process.onRejectionHandled",
];

export function alsBlockedFamily(fn: string): string | null {
  for (const f of ALS_BLOCKED_FAMILIES) {
    if (fn.startsWith(f)) return f.endsWith(".") ? f.slice(0, -1) : f;
  }
  return null;
}

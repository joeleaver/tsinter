/* Units G1-G3 — the host-event surfaces on the WasmGC tier: process signal
 * listeners (G1, `sigCall`), and the shared foreign-source dispatcher every
 * event module's poll phase calls for an evPoll source it does not own
 * itself (abi.ts, evPoll sources 3-5). One builder with its own `fn()` memo
 * and its own `%w.hev.*` name prefix (net.ts's shape).
 *
 * SIGNALS (G1). The host only subscribes and unsubscribes a signal number
 * (libuv's uv_signal_start / uv_signal_stop, abi.ts `sigCall`) and queues one
 * SIGNAL record per delivery; everything a program observes is Node's
 * lib/internal/process/per_thread.js startListeningIfSignal /
 * stopListeningIfSignal and lib/events.js, built here:
 *   - on / once append to the signal's listener array; the FIRST listener
 *     starts the subscription (Node's 'newListener' hook), removing the LAST
 *     one stops it, which gives the default disposition back.
 *   - off / removeListener remove the LAST registration of the listener
 *     (EventEmitter.removeListener scans from the end; a once registration
 *     matches its listener).
 *   - a delivery is process.emit(signal): the array is COPIED first, so a
 *     listener added during the emission is not called for it and one
 *     removed during it still is; a once registration removes itself when
 *     the emission reaches it (onceWrapper's fired flag guards a nested
 *     emission); each listener is followed by the death check (an uncaught
 *     throw ends the program) and the whole emission by ONE checkpoint —
 *     one MakeCallback into Node.
 *   - signals add nothing to the loop's liveness: Node unrefs the wrap
 *     (measured: a program that signals itself with nothing else alive
 *     exits without the listener running).
 *
 * FS.WATCH (G3). The host starts and stops a file-system event watch on a
 * path (libuv's uv_fs_event_start / uv_fs_event_stop, abi.ts `watchCall`)
 * and queues one EVENT record per notification; the FSWatcher is Node's
 * lib/internal/fs/watchers.js, built here: start's failure throws the
 * UVException text synchronously (fs.ts watchStart); an event is the
 * handle's onchange — "rename" when the libuv bitmask has UV_RENAME, else
 * "change" (fs_event_wrap.cc's precedence) — emitted to the one listener
 * fs.watch registered, followed by the death check and one checkpoint; a
 * watcher error closes the handle and emits 'error', which no lowered
 * program listens for, so it is the uncaught death with Node's message.
 * close() stops the watch once (idempotent: Node's `if (!this._handle)
 * return`), and an open watcher holds the loop (persistent: true, the only
 * lowered option — the front end fences the rest).
 *
 * STDIN AND READLINE (G2). The host reads fd 0 (libuv's uv_read_start /
 * uv_read_stop, abi.ts `stdinCall`) and queues DATA / EOF records; the
 * module is the part of Node's Readable (lib/internal/streams/readable.js)
 * and readline Interface (lib/internal/readline/interface.js) a lowered
 * program observes:
 *   - flowing is Node's tri-state: a 'data' listener resumes a stream not
 *     explicitly paused, createInterface resumes it whatever its state, and
 *     an interface's close() pauses it. The module reads while not ended
 *     and (flowing, or a for-await chunk promise is parked) — and that is
 *     the liveness term (a reading pipe is a ref'd handle).
 *   - ONE ordered 'data' list and ONE 'end' list, shared by the program's
 *     listeners and each interface's own (registration order, as Node's
 *     emitter has it); an emission runs over a copy, a once listener
 *     removes itself when reached; each listener is followed by the death
 *     check and each record by one checkpoint. A chunk while not flowing
 *     settles the parked chunk promise; EOF emits 'end' (a listener added
 *     during or after it never runs), settles a parked promise with the
 *     empty done sentinel, and drops every listener.
 *   - readline: kNormalWrite's splitter over a utf8 StringDecoder — lines
 *     end at /\r?\n|\r(?!\n)/ and a chunk ending in \r drops a leading \n of
 *     the next chunk when it arrives within the crlfDelay (Node's
 *     kSawReturnAt timestamp: `crlfDelay ? max(100, crlfDelay) : 100` ms
 *     on the monotonic clock), every line of
 *     a chunk found before any is dispatched; a line answers the pending
 *     question (the callback is taken first and the prompt restored) or is
 *     dropped. question() writes its prompt to stdout when the interface
 *     has an output stream (kWriteToOutput); with a question
 *     already pending it re-writes the CURRENT prompt and drops the new
 *     callback; after close() it throws Error "readline was closed"
 *     (ERR_USE_AFTER_CLOSE). close() pauses stdin, then emits 'close':
 *     first the interface's own listener removing its 'data' / 'end'
 *     entries, then the program's, synchronously (a throw reaches close()'s
 *     caller); a pending question survives it. EOF closes every interface
 *     still listening — the partial line is dropped, as Node's onend emits
 *     it as a 'line' nothing hears. An interface created once stdin has
 *     ended registers nothing: its prompts are written, it never closes by
 *     itself. */
import { ModuleBuilder } from "./module.js";
import type { HostEvDeps } from "./hostevb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { hevPlumbingPart } from "./hostevb/plumbing.js";
import { hevTypeAccessorsPart } from "./hostevb/type-accessors.js";
import { hevSignalsPart } from "./hostevb/signals.js";
import { hevWatchPart } from "./hostevb/watch.js";
import { hevStdinListsPart } from "./hostevb/stdin-lists.js";
import { hevStdinFlowPart } from "./hostevb/stdin-flow.js";
import { hevReadlinePart } from "./hostevb/readline.js";
import { hevReadlineLinesPart } from "./hostevb/readline-lines.js";
import { hevStdinEventsPart } from "./hostevb/stdin-events.js";
import { hevLoopPart } from "./hostevb/loop.js";

export class HostEvBuilder {
  readonly fns = new Map<string, number>();
  entTField: number | null = null;
  entArrTField: number | null = null;
  sigTField: number | null = null;
  sigTabTField: number | null = null;
  globalsField: { cap: number; sigTab: number } | null = null;
  watchTField: number | null = null;
  watchTabTField: number | null = null;
  watchGField: { tab: number; open: number } | null = null;
  rlTField: number | null = null;
  voidArrTField: number | null = null;
  dEntTField: number | null = null;
  eEntTField: number | null = null;
  dArrTField: number | null = null;
  eArrTField: number | null = null;
  rlTabTField: number | null = null;
  strArrTField: number | null = null;
  inGField: {
    flowing: number;
    ended: number;
    reading: number;
    waiter: number;
    dl: number;
    dn: number;
    el: number;
    en: number;
    rlTab: number;
    rlNext: number;
  } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: HostEvDeps,
  ) {}
}

/* HostEvBuilder's methods that live in part files (hostevb/, partial-class/install-part.ts). */
installPart(HostEvBuilder, hevPlumbingPart);
installPart(HostEvBuilder, hevTypeAccessorsPart);
installPart(HostEvBuilder, hevSignalsPart);
installPart(HostEvBuilder, hevWatchPart);
installPart(HostEvBuilder, hevStdinListsPart);
installPart(HostEvBuilder, hevStdinFlowPart);
installPart(HostEvBuilder, hevReadlinePart);
installPart(HostEvBuilder, hevReadlineLinesPart);
installPart(HostEvBuilder, hevStdinEventsPart);
installPart(HostEvBuilder, hevLoopPart);

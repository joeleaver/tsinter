/* Reachability prescans of the process surface: host facts (argv, env,
 * cwd, platform, counts), the output streams, emitWarning, kill, chdir,
 * umask, exit, and the exit and rejection listeners. */
import type { WModule } from "../../statemachine.js";
import { reachableFunctionNames } from "./core.js";

/** Does any reachable function reach an argv/env/cwd/platform HOST-FACT
 * key? INC-26 P1 (design-host-v7.txt §3B): `hostStr`'s minting condition.
 * A prefix match on "process.argv"/"process.env" (envGet/envSet/envUnset/
 * envPairs all share the prefix) plus an exact match on "process.cwd" and
 * "process.platform" — the same over-approximating shape as every prescan
 * above (an unused import in a refusing module costs nothing; missing one
 * would be an emitter bug). INC-26 P2 adds "path.resolve"/"path.
 * win32Resolve" AND "path.relative"/"path.win32Relative" — the FOUR path
 * keys that read the cwd, through PathBuilder's own `cwdSnapshot()` memo
 * (D2 ERRATUM 1): `relative`/`win32Relative` call `resolve`/`win32Resolve`
 * internally on BOTH arguments (scr_path.c's own scr_path_relative/
 * scr_path_win32_relative), so a program calling ONLY `path.relative`
 * (never `path.resolve` directly) still reaches the cwd snapshot — caught
 * by the 3D three-way oracle as a real "tsinter.hostStr was never
 * imported" crash on `path.posix.relative("a","ab")` before this fix.
 * Every OTHER path key needs no host fact at all.
 *
 * INC-26 P3 (design-host-v7.txt §3.2, brief-p3-v2.md §3A(i), delta D-1)
 * adds FIVE more exact matches: "process.arch", "process.execPath",
 * "process.versionsNode", "process.versionsOpenssl" — four genuine
 * HOST-FACT reads — AND "process.chdir", which is NOT itself a host-fact
 * key but whose OWN error arm reads readHostStr(HOST_STR_KIND_CWD, 0) for
 * the Node-shaped two-path message's "before" half (process.ts's own
 * accessor, the same one process.cwd's arm calls). THE RULE THIS PRESCAN
 * FOLLOWS (rev-26 CP1 pre-read D-1, generalizing P1's own "argv/env/cwd/
 * platform" list): a key joins this prescan when its ARM TOUCHES THE
 * IMPORT, never merely because the key "is a host fact" by name — the same
 * reasoning `hostNumReachable` below already applies to `stdinSetRawMode`
 * (whose gate reads `isTTY`) and to `emitWarning`/`onWarning` (whose
 * default report reads `pid`). Omitting chdir here is a null-import crash
 * on EVERY forced-host chdir row (the whole of design §0.5 W5) — caught by
 * this rule before any arm existed to crash. */
export function hostStrReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (
        node.startsWith("process.argv") ||
        node.startsWith("process.env") ||
        node === "process.cwd" ||
        node === "process.platform" ||
        node === "path.resolve" ||
        node === "path.win32Resolve" ||
        node === "path.relative" ||
        node === "path.win32Relative" ||
        node === "process.arch" ||
        node === "process.execPath" ||
        node === "process.versionsNode" ||
        node === "process.versionsOpenssl" ||
        node === "process.chdir" ||
        // INC-29 U3: pathToFileURL resolves against the cwd snapshot.
        node === "url.pathToFileURL" ||
        // S118: the host-dispatched pathToFileURL and bare path members
        // (resolve/relative read the cwd on either arm)
        node === "url.pathToFileURLHost" ||
        node === "path.hostResolve" ||
        node === "path.hostRelative" ||
        // INC-26 P4 (design-host-v7.txt §3.5, abi.ts kinds 8/9): os.tmpdir
        // and os.homedir are the pass's ONLY hostStr consumers — none of
        // the 13 fs.* keys touches hostStr at all (fsCall stages paths
        // OUTBOUND via its own stageStrUtf16-shaped writes, never through
        // readHostStr; the UNKNOWN arm's text is a MODULE CONSTANT, A-11 —
        // no hostStr kind 17 round trip). Confirmed by reading every P4 arm
        // (fs.ts's own builder), not assumed from this table alone.
        node === "os.tmpdir" ||
        node === "os.homedir" ||
        // INC-26 P5 (brief-p5-v3.md §3A, abi.ts kinds 10/11/13/14/15/16):
        // six more os.* hostStr consumers, same idiom as P4's tmpdir/
        // homedir pair above — every one a bare host-fact string read,
        // never touching fsCall. os.totalmem is NOT here (it is a
        // hostNum kind, added to hostNumReachable below instead).
        node === "os.type" ||
        node === "os.release" ||
        node === "os.userName" ||
        node === "os.userHomedir" ||
        node === "os.userShell" ||
        node === "os.networkInterfaces" ||
        // INC-28 U1: every child the module starts is given an environment
        // BY THE MODULE (abi.ts, cpCall) — its own map when the call has
        // no env option — so each child_process key's arm reads the env
        // snapshot (ensureEnv: hostNum kind 1, hostStr kinds 1/2), whether
        // or not the program itself ever touches process.env.
        node === "cp.spawnSync" ||
        node === "cp.spawnSyncOpts" ||
        node === "cp.spawnSyncStdioStr" ||
        node === "cp.execSync" ||
        node === "cp.execCapture" ||
        node === "cp.execFileRun" ||
        // INC-28 U2: an asynchronous child's environment comes from the
        // same map (exact names; the cp.spawnSync* keys are listed above).
        node === "cp.spawn" ||
        node === "cp.spawnOpts" ||
        node === "cp.spawnOptsRt"
      ) {
        found = true;
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** `hostNum`'s minting condition. Through INC-26 P2 this was an ALIAS of
 * `hostStrReachable` — argc and the env pair count ride the SAME
 * first-touch snapshot every argv/env key needs, so P1's own four-key set
 * (argv/env/cwd/platform, plus P2's four cwd-reading path keys) needed
 * both imports together and the alias was exact. INC-26 P3
 * (brief-p3-v2.md §3A(ii), rev-26 pre-read B-1 — "the largest defect the
 * pre-read found") BREAKS THE ALIAS: P3 adds thirteen hostNum-only keys
 * that never touch hostStr at all (a program reaching ONLY
 * `process.columns`, for instance, must mint hostNum WITHOUT hostStr, and
 * a program reaching only `process.execPath` must mint hostStr WITHOUT
 * hostNum — six programs in two groups are the Module.imports evidence:
 * 1468/1639 hostStr-only, 1448/1461/1571-optional-call/2314 hostNum-only).
 * THIS FUNCTION NOW HAS ITS OWN BODY, in `hostStrReachable`'s own idiom
 * (spelled the SAME WAY — `startsWith` for the argv/env prefixes, matching
 * `hostStrReachable` exactly, a lockstep rev-26 flagged (CP1 pre-read
 * E-4): the two lists must stay diffable against each other, so a later
 * pass adding an argv/env sibling is caught by both or neither, never
 * split). The union is: P1's own argv/env/cwd/platform set (the snapshot
 * both imports share) UNION P3's thirteen hostNum-only kinds UNION the two
 * keys whose ARM touches hostNum without being a host-fact themselves
 * (`stdinSetRawMode`'s gate reads `isTTY`; `emitWarning`/`onWarning`'s
 * default report reads `pid`) — the same "arm touches the import" rule
 * `hostStrReachable`'s own P3 addition states above. */
export function hostNumReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (
        node.startsWith("process.argv") ||
        node.startsWith("process.env") ||
        node === "process.cwd" ||
        node === "process.platform" ||
        node === "process.pid" ||
        node === "process.getuid" ||
        node === "process.getgid" ||
        node === "process.isTTY" ||
        node === "process.columns" ||
        node === "process.stdinSetRawMode" ||
        node === "process.uptime" ||
        node === "process.cpuUser" ||
        node === "process.cpuSystem" ||
        node === "process.cpuUserDiff" ||
        node === "process.cpuSystemDiff" ||
        node === "process.threadCpuUser" ||
        node === "process.threadCpuSystem" ||
        node === "process.threadCpuUserDiff" ||
        node === "process.threadCpuSystemDiff" ||
        node === "process.availableMemory" ||
        node === "process.constrainedMemory" ||
        node === "process.rusage" ||
        node === "process.emitWarning" ||
        node === "process.onWarning" ||
        // INC-26 P5 (brief-p5-v3.md §3A, abi.ts hostNum kind 15): the
        // sole new hostNum-only os.* key this pass adds.
        node === "os.totalmem" ||
        // INC-28 U1: the same five child_process keys as hostStrReachable,
        // for the same reason (ensureEnv reads the env pair count).
        node === "cp.spawnSync" ||
        node === "cp.spawnSyncOpts" ||
        node === "cp.spawnSyncStdioStr" ||
        node === "cp.execSync" ||
        node === "cp.execCapture" ||
        node === "cp.execFileRun" ||
        // INC-28 U2: and the two asynchronous keys, as hostStrReachable.
        node === "cp.spawn" ||
        node === "cp.spawnOpts" ||
        node === "cp.spawnOptsRt" ||
        // SEMANTICS.md S118: the run-time OS choices (hostNum kind 18) —
        // the bare path module, path.sep/delimiter/os.EOL, the url win32
        // arms, and every stream's default highWaterMark
        node.startsWith("path.host") ||
        node === "os.hostChoice" ||
        node === "fs.oFlag" ||
        node === "stream.hostDefaultHwm" ||
        node.startsWith("url.fileURLToPath") ||
        node === "url.pathToFileURLHost" ||
        node.startsWith("readable.") ||
        node.startsWith("writable.") ||
        node.startsWith("duplex.") ||
        node.startsWith("transform.") ||
        node.startsWith("passthrough.") ||
        // A process stream held as a value: a dynamic one answers isTTY
        // and columns through hostNum (procStreamReachable).
        node === "procStream"
      ) {
        found = true;
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function hold a process output stream as a value
 * (the procStream type or its write)? Such a module boxes the streams as
 * dynamic HANDLEs (PS_TAG_STDOUT / PS_TAG_STDERR) when they cross into a
 * dynamic value, so its HANDLE surface carries the process-stream arms. */
export function procStreamReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "procStream" || node === "procStream.write") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn);
  }
  for (const g of mod.globals ?? []) scan(g);
  return found;
}

/** Does any reachable function reach `process.emitWarning` specifically?
 * INC-26 P3 (brief-p3-v2.md §3D, rev-26 CP1 pre-read D-3/E-1) — a DEDICATED,
 * NARROWER prescan than `hostNumReachable`'s own emitWarning disjunct
 * above (that one guards MINTING THE hostNum IMPORT for the default
 * report's pid; this one guards INTERNING THE NEXTTICK QUEUE early enough
 * that no checkpoint is ever emitted before it exists — the two are
 * different hazards that happen to share a triggering key, and conflating
 * them was CP1's own M-15 defect, corrected here before it was built).
 * `emitCheckpointCore` (this file, `hasTicks` read) checks
 * `this.nextTickField !== null` — the PRIVATE FIELD, not the lazily-
 * interning `this.nextTick` GETTER — at the moment EACH checkpoint is
 * BUILT. The hazard is narrower than user-function walk order: it is that
 * `emitCheckpointCore` itself, while building a checkpoint, calls
 * `this.proms.report()` (cached — built on first use, right there), and
 * IF that generated dispatch arm is the first thing in the whole module to
 * touch `this.nextTick`, the touch lands one step after `hasTicks` was
 * already read at this function's own top. The fix is to force
 * `this.nextTick` (the GETTER, interning eagerly) from THIS prescan's
 * result, in the constructor, before any checkpoint can be built. (INC-26
 * B1 tried widening this to three more triggers — user-level
 * `unhandledRejectionReachable`/`rejectionHandledReachable`/a direct
 * `process.nextTick` scan — on the theory that ORDINARY walk order could
 * cause the same lateness. Proven unreachable and WITHDRAWN, B1:
 * `emitFirstCheckpoint` and `tick()` are each requested from exactly one
 * call site, both strictly after the whole module's function-walk loop
 * completes, so `hasTicks` is already final — from ordinary walked code,
 * not just from `process.emitWarning` — before any checkpoint is ever
 * built, timer-ful module or not. rev-27's proof:
 * inc26-work/inc26/rev27/findings-rev27-r139g-b1.txt; this pass's own
 * measurement: R139-g in wasm-host-boards-b1.test.ts, both stayed green
 * without the widening.) */
export function emitWarningReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.emitWarning") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.kill` OR `process.killNum`?
 * INC-26 P3 (design-host-v7.txt §2.7, brief-p3-v2.md §3A(iii)) — `kill`'s
 * minting condition; BOTH libCall names share the one import (the
 * frontend splits string-vs-number signal at LOWERING time, never at the
 * emitter), so a program reaching either needs it. `exitReachable`'s exact
 * shape. */
export function killReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.kill" || node === "process.killNum") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.chdir`? INC-26 P3 (design-host
 * -v7.txt §0.5 W5) — `chdir`'s minting condition, an exact match,
 * `exitReachable`'s shape. (Note: `process.chdir`'s own error arm ALSO
 * requires `hostStr` — see `hostStrReachable`'s own P3 addition above;
 * this predicate governs the `chdir` import specifically.) */
export function chdirReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.chdir") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.umask` OR `process.umaskRead`?
 * INC-26 P3 (design-host-v7.txt §0.5 W4); INC-26 P4 (board #142) ADDS
 * `process.umaskRead` — the SAME import serves the SET and READ forms
 * (both arms call `tsinter.umask`, differing only in the `isRead`
 * argument), so a program reaching EITHER key needs it, exactly the
 * `killReachable` precedent (`process.kill` OR `process.killNum`, one
 * import). BUG FOUND BY THE P3 FORCED-HOST SUITE (wasm-host-process-p3.
 * test.ts's own umask read-form row): the prescan matched only the SET
 * key's name after R-C split the 0-ary form into its own IrLibFn, so a
 * 0-ary-only program never minted the import and crashed at
 * `umaskFuncOrThrow`. */
export function umaskReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.umask" || node === "process.umaskRead") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.exit`? INC-26 P1's `exit`
 * minting condition — exact match, the same shape `mathRandomReachable`
 * and `dateNowReachable` use. */
export function exitReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.exit") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.onExit` or `process.offExit`?
 * INC-26 P1 — a STATIC, ORDER-INDEPENDENT fact computed once in the
 * constructor, deliberately NOT `this.proc.hasExitListenerSurface()` (a
 * runtime flag that only reflects the walk's progress SO FAR). The four
 * drain-gate call sites (reportUncaughtHelper, emitReport via
 * `drainAtQuiescence`-shaped deps, `_start`'s tail) are each reached the
 * FIRST time some construct anywhere in the program needs them — which
 * can be BEFORE a LATER `process.onExit` call is ever walked (an early
 * throw-check building `reportUncaughtHelper` while a later statement
 * still hasn't registered a listener is not hypothetical: nothing about
 * source order guarantees otherwise). Gating on this prescan instead of
 * the mutable flag means the gate is correct regardless of which
 * construct happens to trigger a lazy builder first. */
export function exitListenerSurfaceReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.onExit" || node === "process.offExit") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.onUnhandledRejection`? INC-26
 * P1 — the SAME static-prescan reasoning as exitListenerSurfaceReachable:
 * the ledger walk's own report() function (promises.ts) is memoized and
 * can be built from any construct in the program, so the "does a listener
 * exist" gate must be an order-independent fact, not the mutable list
 * state. `offUnhandledRejection`'s own reach does NOT gate this — removing
 * a listener presupposes registering one first, so `onUnhandledRejection`
 * alone is the complete condition. */
export function unhandledRejectionReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.onUnhandledRejection") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** Does any reachable function call `process.onRejectionHandled`? RULING
 * P1-R3: the SAME static-prescan reasoning as unhandledRejectionReachable
 * — the two promise-subscription entry points (`subscribe`, `subscribeHandled`
 * in promises.ts) that must check for a fire are memoized/shared machinery,
 * so "does a rejectionHandled listener exist" must be an order-independent
 * fact. `offRejectionHandled` does not exist in this increment's key set
 * (survey, CP1 §2) so there is no removal reach to fold in. */
export function rejectionHandledReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "process.onRejectionHandled") found = true;
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const value of Object.values(node)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

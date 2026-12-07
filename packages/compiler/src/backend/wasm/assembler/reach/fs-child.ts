/* Reachability prescans of node:fs and node:child_process: the fsCall
 * keys, the spawnSync may-throw view, the cpCall keys, event modules and
 * piped child output. */
import { moduleUsesBigint } from "../../../../ir/nodes.js";
import { asIrModule, type WModule } from "../../statemachine.js";
import { reachableFunctionNames } from "./core.js";
import { netModuleReachable, libCallWhere, isTlsKey } from "./net.js";
import { hasStrConcat } from "../string-prescan.js";

/** Does any reachable function call one of the 13 fs.* keys behind
 * `fsCall`? INC-26 P4 (design-host-v7.txt §2.6, brief-p4-v2.md §3A) —
 * `fsCall`'s minting condition. UNLIKE kill/chdir/umask (each ONE key, one
 * arm), THIRTEEN keys share this ONE import — enumerated BY ARM, matching
 * the prescan-is-a-liability-list lesson (P3's own chdir-missed-at-CP1
 * precedent, repeated here on purpose rather than assumed safe): every arm
 * below was read at CP1 (cp1-plan-p4.txt §3) and none of the 13 touches
 * hostStr/hostNum, so this predicate governs `fsCall` alone. */
export function fsCallReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (
        node === "fs.readFileSync" ||
        node === "fs.writeFileSync" ||
        node === "fs.appendFileSync" ||
        node === "fs.existsSync" ||
        node === "fs.mkdirSync" ||
        node === "fs.mkdirRecursiveSync" ||
        node === "fs.mkdtempSync" ||
        node === "fs.rmSync" ||
        node === "fs.rmOptsSync" ||
        node === "fs.rmdirSync" ||
        node === "fs.readdirSync" ||
        node === "fs.unlinkSync" ||
        node === "fs.accessSync" ||
        // INC-26 P5 (brief-p5-v3.md §3A + the CP1 delta 29286fa4 ruling
        // (2)/C-2): the eighteen fs-tail keys. rmRetrySync REUSES op 14's
        // row (a third key alongside rmSync/rmOptsSync above) but still
        // needs its OWN string here — the prescan gates on the KEY the
        // program actually calls, not the op number it happens to share.
        // readdirTypesSync likewise reuses op 2's row (D-8) but is its own
        // key. statSync/lstatSync mint fsCall even though their RESULT
        // (STATS_T) is consumed by the stats.* accessors, which do not
        // themselves touch fsCall.
        node === "fs.openSync" ||
        node === "fs.closeSync" ||
        node === "fs.readSync" ||
        node === "fs.readFdSync" ||
        node === "fs.readFdSyncBytes" ||
        node === "fs.readFileSyncBytes" ||
        node === "fs.writeFileSyncBytes" ||
        node === "fs.readdirTypesSync" ||
        node === "fs.chmodSync" ||
        node === "fs.chownSync" ||
        node === "fs.copyFileSync" ||
        node === "fs.writeFileModeSync" ||
        node === "fs.writeFileExclModeSync" ||
        node === "fs.mkdirModeSync" ||
        node === "fs.mkdirRecursiveModeSync" ||
        node === "fs.rmRetrySync" ||
        node === "fs.statSync" ||
        node === "fs.lstatSync" ||
        node === "fs.statBig" ||
        node === "fs.fstatBig" ||
        node === "fsp.statBig" ||
        node === "fsp.open" ||
        node === "fsp.openNum" ||
        node.startsWith("fh.") ||
        node === "fs.realpathSync" ||
        // paperclip's stdlib batch 3
        node === "fs.renameSync" ||
        node === "fs.linkSync" ||
        node === "fs.symlinkSync" ||
        node === "fs.readlinkSync" ||
        node === "fs.fsyncSync" ||
        node === "fs.openSyncMode" ||
        node === "fs.copyFileExclSync" ||
        // The ten fsp promise twins (design §6.5): SYNCHRONOUS syscall +
        // an already-settled promise, so they mint fsCall exactly like
        // their sync siblings — no new import kind, no async machinery.
        node === "fsp.readFile" ||
        node === "fsp.readFileBytes" ||
        node === "fsp.writeFile" ||
        node === "fsp.rm" ||
        node === "fsp.stat" ||
        node === "fsp.mkdir" ||
        node === "fsp.mkdirRecursive" ||
        node === "fsp.mkdirRecursiveMode" ||
        node === "fsp.writeFileMode" ||
        node === "fsp.writeFileExclMode" ||
        node === "fsp.readdir" ||
        node === "fsp.unlink" ||
        node === "fsp.chmod" ||
        node === "fsp.realpath" ||
        node === "fsp.mkdtemp" ||
        node === "fsp.copyFile" ||
        node === "fsp.access" ||
        node === "fsp.rmOpts" ||
        // INC-26 P6 delta-02 (eba33a02484f182e): fs.existsChk's real-
        // answer arm reuses P4's existsSyncHelper (fs.ts:1754), which
        // calls fsCall internally — the SAME failure class as the other
        // two additions in this file, added here rather than assumed
        // safe because 2595 happens to ALSO call fs.existsSync directly
        // (already on this list) and would otherwise mask the gap by
        // coincidence, not correctness.
        node === "fs.existsChk" ||
        // CHECKPOINT-2 (as predicted by the CHECKPOINT-1 comment above):
        // fs.mkdtempSyncChk's REAL-op arm reuses P4's mkdtempSyncHelper
        // (fs.ts's own buildReadLengthOp, op 3), which calls fsCall
        // internally — the identical failure class, found by a build-
        // time "emitter bug: an fs key (op 3) was reached but tsinter.
        // fsCall was never imported" on a program using ONLY this key.
        node === "fs.mkdtempSyncChk"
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

/** INC-28 U1: the module the may-throw analysis reads. On this tier the
 * three spawnSync keys THROW (Node's own argument validation —
 * ERR_INVALID_ARG_VALUE, ERR_OUT_OF_RANGE, ERR_UNKNOWN_SIGNAL — before the
 * child runs), where the native lanes never do (board #209 owns their
 * cells), so the shared may-throw list (ir/nodes.ts MAY_THROW_LIB_FNS)
 * deliberately does not carry them. Without a pending check after every
 * call that can reach one, a caller would never see the throw. So when the
 * module contains one of the three, the analysis runs over a COPY in which
 * exactly those libCall names read as cp.execSync (already on the list);
 * the copy is used for nothing else and never emitted. A module with none
 * of them gets the ORIGINAL object back — its analysis, and its bytes, are
 * exactly what they were. INC-28 U2 adds the asynchronous keys that throw
 * here and not on the native lanes: spawn and spawn with options (the same
 * argument validation, and the synchronously thrown spawn failures), and
 * kill with a number (Node's ERR_UNKNOWN_SIGNAL for a number naming no
 * signal; child.kill with a name is already on the shared list). */
export function spawnSyncMayThrowView(mod: WModule): WModule {
  // INC-29 U1: node:net's synchronous throws on this tier — listen's
  // ERR_SERVER_ALREADY_LISTEN and port check, connect's host and port
  // checks, and server.address().port before a listen (null.port).
  // Board #233: parseGetTime's S069 fence throws on this tier only (the
  // native lanes answer a value), so a caller must check after the call;
  // without it the fence was swallowed inside a function and an uncaught
  // one at top level exited 0 with no output.
  // Board #235: encodeURI / encodeURIComponent throw URIError on a lone
  // surrogate on this tier (UTF-16 strings); the native lanes' UTF-8
  // strings cannot hold one, so the shared list says they never throw.
  const keys = new Set([
    "date.parseGetTime",
    "str.encodeUri",
    "str.encodeUriComponent",
    "cp.spawnSync", "cp.spawnSyncOpts", "cp.spawnSyncStdioStr", "cp.spawn", "cp.spawnOpts", "cp.spawnOptsRt", "child.killNum",
    "net.listen", "net.listenCb", "net.listenOpts", "net.listenOptsCb", "net.connect", "net.connectCb", "net.serverPort",
    // node:querystring: escape and stringify throw URIError
    // [ERR_INVALID_URI] for a string ending in a surrogate (encodeStr);
    // the native lanes never throw there (board #232).
    "qs.escape", "qs.stringify",
    // Unit H: Atomics.wait's index check throws Node's RangeError on this
    // tier; the native lanes trap on an out-of-range index instead.
    "atomics.wait",
    // Unit G2: an interface's 'close' listeners run inside close(), and a
    // throw from one reaches close()'s caller.
    "rl.close",
    // GH #91: `k in obj` with a runtime key throws here (Node's TypeError
    // on a primitive receiver, the named refusals); the native lanes'
    // scr_dyn_has_key never throws.
    "dyn.hasKey",
    // Unit U: the packed argument list's own check (a slot's undefined).
    "path.hostJoin", "path.hostResolve",
    // GH #86 review: Node's ERR_INVALID_ARG_TYPE at a builtin's parameter.
    "dyn.argStr",
    // GH #86 review: a runtime options record's invalid highWaterMark or
    // unknown readable encoding throws Node's TypeError on this tier.
    "readable.initDyn", "writable.initDyn",
  ]);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" && keys.has(rec["fn"])) {
        found = true;
        return;
      }
      // GH #93: repeat's RangeErrors are catchable on this tier.
      if (rec["kind"] === "strIntrinsic" && rec["method"] === "repeat") {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  scan(mod.functions);
  // INC-29 U4: the socketless TLS keys (createSecureContext, the CA store) throw too.
  const netKeys = netModuleReachable(mod) || libCallWhere(mod, isTlsKey);
  // Strings unit S2: a concatenation past V8's string length limit throws
  // Node's RangeError on this tier (the native lanes abort), so each one
  // reads as a throwing call.
  const concats = hasStrConcat(mod);
  // a BigInt module: `in` over a dynamic BigInt throws V8's TypeError
  const bigKeys = moduleUsesBigint(asIrModule(mod));
  if (!found && !netKeys && !concats && !bigKeys) return mod;
  const copy = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(copy);
    if (node !== null && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = copy(v);
      if (out["kind"] === "libCall" && typeof out["fn"] === "string" && keys.has(out["fn"])) out["fn"] = "cp.execSync";
      // INC-29 U2: every node:http key can throw here (Node's validation
      // ladders, the named fences), so each reads as a throwing call.
      if (out["kind"] === "libCall" && typeof out["fn"] === "string" && out["fn"].startsWith("http.")) out["fn"] = "cp.execSync";
      // INC-29 U4: every node:tls / node:https / CA-store / node:dgram key
      // can throw here (Node's ladders, the host's material errors, the
      // named fences).
      if (out["kind"] === "libCall" && typeof out["fn"] === "string" && (isTlsKey(out["fn"]) || out["fn"].startsWith("dgram."))) out["fn"] = "cp.execSync";
      // INC-29 U1 (review): in a module that boxes net handles, `in` on a
      // checked-dynamic value can throw (the handle fence), so it reads as
      // a throwing call here.
      if (out["kind"] === "strConcat") {
        return { kind: "libCall", fn: "cp.execSync", args: [out["left"], out["right"]], type: out["type"], loc: out["loc"] };
      }
      if (out["kind"] === "strIntrinsic" && out["method"] === "repeat") {
        return { kind: "libCall", fn: "cp.execSync", args: [out["receiver"], ...(out["args"] as unknown[])], type: out["type"], loc: out["loc"] };
      }
      if (out["kind"] === "dynHasKey" && (netKeys || bigKeys)) {
        return { kind: "libCall", fn: "cp.execSync", args: [out["value"]], type: out["type"], loc: out["loc"] };
      }
      return out;
    }
    return node;
  };
  return { ...mod, functions: copy(mod.functions) as WModule["functions"] };
}

/** Does any reachable function call one of the five child_process keys
 * behind `cpCall`? INC-28 U1 (abi.ts) — `cpCall`'s minting condition, in
 * fsCallReachable's exact shape. Enumerated BY ARM: each of the five runs
 * a child through `%w.cp.run`; the spawnRes.* readers only read a struct
 * and never touch the import, so they are not here. */
export function cpCallReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (
        node === "cp.spawnSync" ||
        node === "cp.spawnSyncOpts" ||
        node === "cp.spawnSyncStdioStr" ||
        node === "cp.execSync" ||
        node === "cp.execCapture" ||
        node === "cp.execFileRun" ||
        // INC-28 U2: ops 5-8 (abi.ts) — spawn's SPAWN, and the KILL, UNREF
        // and RELEASE a ChildProcess's own members send.
        node === "cp.spawn" ||
        node === "cp.spawnOpts" ||
        node === "cp.spawnOptsRt" ||
        node === "child.kill" ||
        node === "child.killNum" ||
        node === "child.unref" ||
        // INC-28 U3: op 9, FLOW, sent by a stream's first 'data' listener.
        node === "stream.onData"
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

/** Is this an EVENT MODULE — does any reachable function call `cp.spawn`
 * or `cp.spawnOpts`? INC-28 U2 (abi.ts): such a module imports `evPoll`
 * and exports `_loop` instead of `_tick`. EXACT names: "cp.spawn" is a
 * prefix of the synchronous cp.spawnSync* keys, which must not make a
 * module an event module. */
export function eventModuleReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (typeof node === "string") {
      if (node === "cp.spawn" || node === "cp.spawnOpts" || node === "cp.spawnOptsRt") found = true;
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

/** INC-28 U3: does this module PIPE a child's output — a reachable
 * `cp.spawnOpts` with a "pipe" (mode 3) output slot, or a reachable
 * child.stdout / child.stderr read or stream listener? Only such a module's
 * ChildProcess carries its streams and its poll phase reads the stream
 * kinds (childasync.ts); every other module's bytes stay U2's. */
export function pipeModuleReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  const keys = new Set(["child.stdout", "child.stderr", "stream.onData", "stream.onEnd"]);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string") {
        if (keys.has(rec["fn"])) {
          found = true;
          return;
        }
        if (rec["fn"] === "cp.spawnOpts" && Array.isArray(rec["args"])) {
          const args = rec["args"] as { kind?: string; value?: unknown }[];
          if ([args[3], args[4]].some((a) => a?.kind === "numLit" && a.value === 3)) {
            found = true;
            return;
          }
        }
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

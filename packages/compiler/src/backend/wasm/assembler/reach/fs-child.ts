/* Reachability prescans of node:fs and node:child_process: the fsCall
 * keys, the may-throw view, the cpCall keys, event modules and
 * piped child output. */
import { moduleUsesBigint, type IrLibFn } from "../../../../ir/nodes.js";
import { RUNTIME_THROWS } from "../../../shared/runtime-throws.js";
import { THROWS_COPIED } from "../../../shared/runtime-throws/entry.js";
import { asIrModule, type WModule } from "../../smb/wir.js";
import { libCallWhere } from "./core.js";
import { netModuleReachable, isTlsKey } from "./net.js";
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
  return libCallWhere(
    mod,
    (fn) =>
      fn === "fs.readFileSync" ||
      fn === "fs.writeFileSync" ||
      fn === "fs.appendFileSync" ||
      fn === "fs.existsSync" ||
      fn === "fs.mkdirSync" ||
      fn === "fs.mkdirRecursiveSync" ||
      fn === "fs.mkdtempSync" ||
      fn === "fs.rmSync" ||
      fn === "fs.rmOptsSync" ||
      fn === "fs.rmdirSync" ||
      fn === "fs.readdirSync" ||
      fn === "fs.unlinkSync" ||
      fn === "fs.accessSync" ||
      // INC-26 P5 (brief-p5-v3.md §3A + the CP1 delta 29286fa4 ruling
      // (2)/C-2): the eighteen fs-tail keys. rmRetrySync REUSES op 14's
      // row (a third key alongside rmSync/rmOptsSync above) but still
      // needs its OWN string here — the prescan gates on the KEY the
      // program actually calls, not the op number it happens to share.
      // readdirTypesSync likewise reuses op 2's row (D-8) but is its own
      // key. statSync/lstatSync mint fsCall even though their RESULT
      // (STATS_T) is consumed by the stats.* accessors, which do not
      // themselves touch fsCall.
      fn === "fs.openSync" ||
      fn === "fs.closeSync" ||
      fn === "fs.readSync" ||
      fn === "fs.readFdSync" ||
      fn === "fs.readFdSyncBytes" ||
      fn === "fs.readFileSyncBytes" ||
      fn === "fs.writeFileSyncBytes" ||
      fn === "fs.readdirTypesSync" ||
      fn === "fs.chmodSync" ||
      fn === "fs.chownSync" ||
      fn === "fs.copyFileSync" ||
      fn === "fs.writeFileModeSync" ||
      fn === "fs.writeFileExclModeSync" ||
      fn === "fs.mkdirModeSync" ||
      fn === "fs.mkdirRecursiveModeSync" ||
      fn === "fs.rmRetrySync" ||
      fn === "fs.statSync" ||
      fn === "fs.lstatSync" ||
      fn === "fs.statBig" ||
      fn === "fs.fstatBig" ||
      fn === "fsp.statBig" ||
      fn === "fsp.open" ||
      fn === "fsp.openNum" ||
      fn.startsWith("fh.") ||
      fn === "fs.realpathSync" ||
      // paperclip's stdlib batch 3
      fn === "fs.renameSync" ||
      fn === "fs.linkSync" ||
      fn === "fs.symlinkSync" ||
      fn === "fs.readlinkSync" ||
      fn === "fs.fsyncSync" ||
      fn === "fs.openSyncMode" ||
      fn === "fs.copyFileExclSync" ||
      // The ten fsp promise twins (design §6.5): SYNCHRONOUS syscall +
      // an already-settled promise, so they mint fsCall exactly like
      // their sync siblings — no new import kind, no async machinery.
      fn === "fsp.readFile" ||
      fn === "fsp.readFileBytes" ||
      fn === "fsp.writeFile" ||
      fn === "fsp.rm" ||
      fn === "fsp.stat" ||
      fn === "fsp.mkdir" ||
      fn === "fsp.mkdirRecursive" ||
      fn === "fsp.mkdirRecursiveMode" ||
      fn === "fsp.writeFileMode" ||
      fn === "fsp.writeFileExclMode" ||
      fn === "fsp.readdir" ||
      fn === "fsp.unlink" ||
      fn === "fsp.chmod" ||
      fn === "fsp.realpath" ||
      fn === "fsp.mkdtemp" ||
      fn === "fsp.copyFile" ||
      fn === "fsp.access" ||
      fn === "fsp.rmOpts" ||
      // INC-26 P6 delta-02 (eba33a02484f182e): fs.existsChk's real-
      // answer arm reuses P4's existsSyncHelper (fs.ts:1754), which
      // calls fsCall internally — the SAME failure class as the other
      // two additions in this file, added here rather than assumed
      // safe because 2595 happens to ALSO call fs.existsSync directly
      // (already on this list) and would otherwise mask the gap by
      // coincidence, not correctness.
      fn === "fs.existsChk" ||
      // CHECKPOINT-2 (as predicted by the CHECKPOINT-1 comment above):
      // fs.mkdtempSyncChk's REAL-op arm reuses P4's mkdtempSyncHelper
      // (fs.ts's own buildReadLengthOp, op 3), which calls fsCall
      // internally — the identical failure class, found by a build-
      // time "emitter bug: an fs key (op 3) was reached but tsinter.
      // fsCall was never imported" on a program using ONLY this key.
      fn === "fs.mkdtempSyncChk",
  );
}

/** The module as the may-throw analysis reads it. Three kinds of node throw
 * that have no case of their own there, and read as a throwing runtime call
 * (cp.execSync) in a COPY, used for nothing else and never emitted:
 * - a concatenation, past V8's string length limit (Strings unit S2), and
 *   `repeat` (GH #93): Node's RangeErrors;
 * - `in` over a dynamic value, in a module that boxes net handles (the
 *   handle fence, INC-29 U1) or holds a BigInt (V8's TypeError).
 * A module with nothing to read otherwise gets the ORIGINAL object back.
 * `copied` is what THROWS_NET (shared/runtime-throws/entry.ts) asks. */
export function mayThrowView(mod: WModule): { mod: WModule; copied: boolean } {
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (
        (rec["kind"] === "libCall" && RUNTIME_THROWS[rec["fn"] as IrLibFn] === THROWS_COPIED) ||
        (rec["kind"] === "strIntrinsic" && rec["method"] === "repeat")
      ) {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  scan(mod.functions);
  // INC-29 U4: the socketless TLS keys (createSecureContext, the CA store) throw too.
  const netKeys = netModuleReachable(mod) || libCallWhere(mod, isTlsKey);
  const bigKeys = moduleUsesBigint(asIrModule(mod));
  if (!found && !netKeys && !hasStrConcat(mod) && !bigKeys) return { mod, copied: false };
  const copy = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(copy);
    if (node !== null && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = copy(v);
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
  return { mod: { ...mod, functions: copy(mod.functions) as WModule["functions"] }, copied: true };
}

/** Does any reachable function call one of the five child_process keys
 * behind `cpCall`? INC-28 U1 (abi.ts) — `cpCall`'s minting condition, in
 * fsCallReachable's exact shape. Enumerated BY ARM: each of the five runs
 * a child through `%w.cp.run`; the spawnRes.* readers only read a struct
 * and never touch the import, so they are not here. */
export function cpCallReachable(mod: WModule): boolean {
  return libCallWhere(
    mod,
    (fn) =>
      fn === "cp.spawnSync" ||
      fn === "cp.spawnSyncOpts" ||
      fn === "cp.spawnSyncStdioStr" ||
      fn === "cp.execSync" ||
      fn === "cp.execCapture" ||
      fn === "cp.execFileRun" ||
      // INC-28 U2: ops 5-8 (abi.ts) — spawn's SPAWN, and the KILL, UNREF
      // and RELEASE a ChildProcess's own members send.
      fn === "cp.spawn" ||
      fn === "cp.spawnOpts" ||
      fn === "cp.spawnOptsRt" ||
      fn === "child.kill" ||
      fn === "child.killNum" ||
      fn === "child.unref" ||
      // INC-28 U3: op 9, FLOW, sent by a stream's first 'data' listener.
      fn === "stream.onData",
  );
}

/** Is this an EVENT MODULE — does any reachable function call `cp.spawn`
 * or `cp.spawnOpts`? INC-28 U2 (abi.ts): such a module imports `evPoll`
 * and exports `_loop` instead of `_tick`. EXACT names: "cp.spawn" is a
 * prefix of the synchronous cp.spawnSync* keys, which must not make a
 * module an event module. */
export function eventModuleReachable(mod: WModule): boolean {
  return libCallWhere(mod, (fn) => fn === "cp.spawn" || fn === "cp.spawnOpts" || fn === "cp.spawnOptsRt");
}

/** INC-28 U3: does this module PIPE a child's output — a reachable
 * `cp.spawnOpts` with a "pipe" (mode 3) output slot, or a reachable
 * child.stdout / child.stderr read or stream listener? Only such a module's
 * ChildProcess carries its streams and its poll phase reads the stream
 * kinds (childasync.ts); every other module's bytes stay U2's. */
export function pipeModuleReachable(mod: WModule): boolean {
  const keys = new Set(["child.stdout", "child.stderr", "stream.onData", "stream.onEnd"]);
  return libCallWhere(mod, (fn, args) => {
    if (keys.has(fn)) return true;
    const [out, err] = [args[3], args[4]] as ({ kind?: string; value?: unknown } | undefined)[];
    return fn === "cp.spawnOpts" && [out, err].some((a) => a?.kind === "numLit" && a.value === 3);
  });
}

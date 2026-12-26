/* The runtime calls of IrLibFnFsSyncCp (ir/nodes/lib-fn/fs-sync-cp.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnFsSyncCp } from "../../../ir/nodes/lib-fn/fs-sync-cp.js";
import { THROWS, THROWS_COPIED, cannot, type RuntimeThrow } from "./entry.js";

export const FS_SYNC_CP_THROWS = {
  // The wider sync fs slice: same catchable errno throws as the rest.
  "fs.unlinkSync": THROWS,
  "fs.chmodSync": THROWS,
  "fs.chownSync": THROWS,
  "fs.copyFileSync": THROWS,
  "fs.renameSync": THROWS,
  "fs.linkSync": THROWS,
  "fs.symlinkSync": THROWS,
  "fs.readlinkSync": THROWS,
  "fs.fsyncSync": THROWS,
  "fs.openSyncMode": THROWS,
  "fs.copyFileExclSync": THROWS,
  "fs.lstatSync": THROWS,
  "fs.openSync": THROWS,
  "fs.readSync": THROWS,
  "fs.closeSync": THROWS,
  "fs.watch": THROWS,
  "fs.watchCb": THROWS,
  "watcher.close": cannot("tells the host to stop and clears the table entry; a host failure is a trap"),
  "crypto.x509Fingerprint": THROWS,
  "crypto.x509FingerprintStr": THROWS,
  "crypto.x509ValidFrom": THROWS,
  "crypto.x509ValidFromStr": THROWS,
  "crypto.x509ValidTo": THROWS,
  "crypto.x509ValidToStr": THROWS,
  "stats.isSymbolicLink": cannot("reads a field of the stats record"),
  "stats.mtimeMs": cannot("reads a field of the stats record"),
  "fs.writeFileModeSync": THROWS,
  "fs.writeFileExclModeSync": THROWS,
  "fs.mkdirModeSync": THROWS,
  "fs.mkdirRecursiveModeSync": THROWS,
  "cp.spawnSyncOpts": THROWS_COPIED,
  "cp.spawnSyncStdioStr": THROWS_COPIED,
  "spawnRes.signal": cannot("maps the result's signal number to its name, or gives null"),
  "cp.spawnOpts": THROWS_COPIED,
  "cp.spawnOptsRt": THROWS_COPIED,
  // the index check: Node's RangeError
  "atomics.wait": THROWS_COPIED,
} satisfies Readonly<Record<IrLibFnFsSyncCp, RuntimeThrow>>;

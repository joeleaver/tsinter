/* The fs core's tables: the error codes (CODES, EISDIR_CODE), the per-op
 * (syscall, shape) table with its per-code overrides (OP_TABLE,
 * FsOpTableEntry, FsCodeOverrides), and op 24's stat record layout
 * (STAT_RAW). FsBuilder's parts (fsb/) read them; fs-errno-rows.test.ts
 * cross-checks CODES and OP_TABLE against the measured rows. */

/** The fourteen codes (E-P4-3, delta-3e: appended 13 ELOOP/14
 * ENAMETOOLONG onto the original twelve, nothing renumbered), index i is
 * code number i+1 — the exact numbering the carrier `-(256+errno)` steps
 * around. Independently written from measurement (fserrno-implp4.out /
 * fs-errno-rows.json), never transcribed from design-host-v7.txt's own
 * table. */
/** EXPORTED for fs-errno-rows.test.ts's own cross-check (rev-26's 3B read
 * P-3): "the module's hand-written table checked against the generator's
 * OUTPUT alone, when the generator is checked against Node, is a CHAIN,
 * not two instruments — every link inherits the first link's error." This
 * table is written from measurement (fserrno-implp4.mjs / fs-errno-
 * rows.json / rev-26's own fserrno-p4.out — never derived from any ONE of
 * them programmatically) and the TEST diffs it against the rows file AND
 * (as a one-time verification, since rev's own probe is not a repo
 * artifact) rev's independent probe, so a disagreement says WHICH side is
 * wrong, never assumes this table is correct by construction. */
export const CODES: readonly (readonly [name: string, text: string])[] = [
  ["ENOENT", "no such file or directory"],
  ["EEXIST", "file already exists"],
  ["EACCES", "permission denied"],
  ["ENOTDIR", "not a directory"],
  ["EISDIR", "illegal operation on a directory"],
  ["ENOTEMPTY", "directory not empty"],
  ["EPERM", "operation not permitted"],
  ["EBADF", "bad file descriptor"],
  ["EMFILE", "too many open files"],
  ["ENOSPC", "no space left on device"],
  ["EINVAL", "invalid argument"],
  ["EROFS", "read-only file system"],
  ["ELOOP", "too many symbolic links encountered"],
  ["ENAMETOOLONG", "name too long"],
  // 15, appended for renameSync/linkSync (paperclip's stdlib batch 3)
  ["EXDEV", "cross-device link not permitted"],
];

/** EISDIR's own index (1-based) in `CODES` — op 1's read-stage override
 * and op 14's rm-on-directory special case both key on it. */
export const EISDIR_CODE = 5;

/** The per-op DEFAULT (syscall, shape) pair, and op 1's own EISDIR
 * exception — EXPORTED for the SAME cross-check P-3 asks for (this table
 * IS the compile-time data every `build*Op` call site below passes
 * inline; restated here as ONE named structure so a test can diff it
 * against fs-errno-rows.json's rows AND rev-26's own independent probe
 * without parsing wasm bytecode). Op 14's rm-on-directory SPECIAL CASE
 * (S073's second sentence) is NOT representable as an (op,code) row at
 * all — a SEPARATE error class and message shape entirely, checked on
 * its own in the forced-host file, never folded into this table. */
/** A per-code override of `syscall`/`shape` — keyed by the CODE's own
 * NAME (`CODES`'s own `[name, text]` tuples), never a numeric index,
 * since `CODES`'s array order is not part of this table's contract.
 * `shape` is optional per override: an override may change only the
 * syscall (op 4's `{ELOOP:{syscall:"stat"}}` keeps realpath's own
 * default "one" shape). */
export type FsCodeOverrides = Partial<Record<string, { syscall: string; shape?: "one" | "no" }>>;

export interface FsOpTableEntry {
  op: number;
  /** One (of possibly several) frontend-facing key names reaching this
   * op — informational, never load-bearing for the cross-check (several
   * keys share one op number: mkdirSync/mkdirRecursiveSync both use op
   * 11, rmSync/rmOptsSync/rmRetrySync all use op 14, readdirSync/
   * readdirTypesSync both use op 2 — INC-26 P5 CP1 delta 29286fa4 C-2/
   * D-8/ruling(3): a shared op gains a KEY, never a new row). */
  keys: readonly string[];
  syscall: string;
  /** "one" = ordinary single-path message (`CODE: text, syscall 'path'`);
   * "no" = no path at all (`CODE: text, syscall`, fd-shaped ops); "two" =
   * copyFile's own two-path message (`CODE: text, syscall 'src' -> 'dst'`)
   * — NOT rendered by `emitThrowFromStatus` (which only knows "one"/"no"),
   * built by its own dedicated wrapper (design §6.2/§6.3, brief §6c/3C). */
  shape: "one" | "no" | "two";
  codeOverrides: FsCodeOverrides;
}
export const OP_TABLE: readonly FsOpTableEntry[] = [
  { op: 1, keys: ["readFileSync", "readFileSyncBytes"], syscall: "open", shape: "one", codeOverrides: { EISDIR: { syscall: "read", shape: "no" } } },
  { op: 2, keys: ["readdirSync", "readdirTypesSync"], syscall: "scandir", shape: "one", codeOverrides: {} },
  { op: 3, keys: ["mkdtempSync"], syscall: "mkdtemp", shape: "one", codeOverrides: {} },
  { op: 9, keys: ["writeFileSync", "writeFileSyncBytes", "writeFileModeSync", "writeFileExclModeSync"], syscall: "open", shape: "one", codeOverrides: {} },
  { op: 10, keys: ["appendFileSync"], syscall: "open", shape: "one", codeOverrides: {} },
  { op: 11, keys: ["mkdirSync", "mkdirRecursiveSync", "mkdirModeSync", "mkdirRecursiveModeSync"], syscall: "mkdir", shape: "one", codeOverrides: {} },
  { op: 12, keys: ["rmdirSync"], syscall: "rmdir", shape: "one", codeOverrides: {} },
  { op: 13, keys: ["unlinkSync"], syscall: "unlink", shape: "one", codeOverrides: {} },
  { op: 14, keys: ["rmSync", "rmOptsSync", "rmRetrySync"], syscall: "lstat", shape: "one", codeOverrides: {} },
  { op: 20, keys: ["accessSync"], syscall: "access", shape: "one", codeOverrides: {} },
  // INC-26 P5 (brief-p5-v3.md §3B/§6, CP1 delta 29286fa4) — the twelve new
  // ops. Op numbers, syscalls and shapes measured against rev's
  // p5-ops-node.out/p5-ops-node2.out (753539fe/b6ba5601) and this session's
  // own re-read of both (cp1-plan-p5.txt §2). Op 4's syscall is PER-CODE
  // (B-4/M-21: `lstat` under ENOENT/ENOTDIR, `stat` under ELOOP — realpath
  // alone; every other op below keeps its own literal under ELOOP, the
  // ordinary default). Op 4's `shape:"one"` is METADATA for the generator's
  // template only — its ACTUAL error path is a host fact written into slot
  // B, never `pathALocal` (§6c; the op-4 wrapper is 3C's own work, not
  // built by this table's generic helpers).
  { op: 4, keys: ["realpathSync"], syscall: "lstat", shape: "one", codeOverrides: { ELOOP: { syscall: "stat" } } },
  { op: 5, keys: ["readFdSync"], syscall: "read", shape: "no", codeOverrides: {} },
  { op: 6, keys: ["readSync"], syscall: "read", shape: "no", codeOverrides: {} },
  { op: 7, keys: ["statSync"], syscall: "stat", shape: "one", codeOverrides: {} },
  { op: 8, keys: ["lstatSync"], syscall: "lstat", shape: "one", codeOverrides: {} },
  { op: 15, keys: ["copyFileSync"], syscall: "copyfile", shape: "two", codeOverrides: {} },
  { op: 16, keys: ["chmodSync"], syscall: "chmod", shape: "one", codeOverrides: {} },
  { op: 17, keys: ["chownSync"], syscall: "chown", shape: "one", codeOverrides: {} },
  { op: 18, keys: ["closeSync"], syscall: "close", shape: "no", codeOverrides: {} },
  { op: 21, keys: ["openSync"], syscall: "open", shape: "one", codeOverrides: {} },
  { op: 22, keys: ["readFdSyncBytes"], syscall: "fstat", shape: "no", codeOverrides: {} },
  { op: 23, keys: ["readFdSyncBytes"], syscall: "read", shape: "no", codeOverrides: {} },
];

/** op 24's full stat record, slot by slot (abi.ts). */
export const STAT_RAW: readonly string[] = [
  "dev", "ino", "mode", "nlink", "uid", "gid", "rdev", "size", "blksize", "blocks",
  "atimeNs", "mtimeNs", "ctimeNs", "birthtimeNs",
];

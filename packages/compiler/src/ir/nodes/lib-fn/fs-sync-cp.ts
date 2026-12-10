/* The remaining sync fs calls, fs.watch, X509 certificates, spawn options and
 * Atomics: the IrLibFn members from "fs.unlinkSync" to "atomics.wait". One
 * family of the IrLibFn union (../lib-fn.ts), which is the union of its
 * families, each a contiguous run of the members in their original order.
 * Internal: the ir barrel does not re-export this module, so the family's
 * name is not part of the public `ir` namespace. Member prefixes, in order of
 * first appearance: fs, watcher, crypto, stats, cp, spawnRes, atomics. */

export type IrLibFnFsSyncCp =
  /** The wider sync fs slice (scr_lib.c), all throwing catchably with
   * Node's errno message shapes and `.code` stamped like the rest of
   * sync fs. unlink/chmod/chown wrap the syscalls 1:1 (Node reports the
   * syscall's own name). copyFileSync copies contents into a fresh (or
   * truncated) destination carrying the SOURCE's mode (libuv's
   * uv_fs_copyfile behavior); its errors carry BOTH paths — Node's
   * "copyfile 'src' -> 'dest'". lstatSync is statSync without following
   * a trailing symlink (Node reports lstat); stats.isSymbolicLink /
   * stats.mtimeMs are pure reads on the widened snapshot (mtimeMs is
   * milliseconds with the nanosecond fraction, Node's arithmetic).
   * writeFileModeSync is writeFileSync(path, data, { mode }): the mode
   * applies at CREATION only (open(2) with O_CREAT, umask applying),
   * exactly Node — an existing file keeps its permissions. mkdirModeSync
   * / mkdirRecursiveModeSync are the mkdirSync option forms with an
   * explicit mode (the recursive walk passes it to every directory it
   * creates, like Node's). */
  | "fs.unlinkSync"
  | "fs.chmodSync"
  | "fs.chownSync"
  | "fs.copyFileSync"
  /** Paperclip's stdlib batch 3 (WasmGC lanes): renameSync/linkSync/
   * symlinkSync(target, path[, type]) — Node's two-path messages
   * ("ENOENT: …, rename 'a' -> 'b'"); readlinkSync(path) → the target
   * text; fsyncSync(fd) (an fd shape, no path in the message). All throw
   * Node's catchable fs errors. */
  | "fs.renameSync"
  | "fs.linkSync"
  | "fs.symlinkSync"
  | "fs.readlinkSync"
  | "fs.fsyncSync"
  /** openSync(path, flags, mode) — the mode a number (Node's
   * parseFileMode over an integer: the creation mode, umask applying);
   * copyFileExclSync is copyFileSync(src, dest, fs.constants.COPYFILE_EXCL)
   * — EEXIST when the destination exists. */
  | "fs.openSyncMode"
  | "fs.copyFileExclSync"
  | "fs.lstatSync"
  /** fs.openSync(path, flags) → the raw fd as f64, and fs.closeSync(fd)
   * — the pair behind spawn's fd-stdio form. flags is Node's string
   * grammar ("r", "w", "a" and the +/x variants; unknown flags throw
   * Node's ERR_INVALID_ARG_VALUE TypeError text). Both throw Node-shaped
   * fs errors (openSync ENOENT/EACCES..., closeSync EBADF). */
  | "fs.openSync"
  | "fs.readSync"
  | "fs.closeSync"
  /** fs.watch(path, listener?) → an FSWatcher handle (scr_watch.c —
   * linked, and scr_watch_install() emitted, only when these appear on
   * the IR; moduleUsesFsWatch is the switch). The path opens NOW —
   * failure throws Node's fs error synchronously ("ENOENT: ..., watch
   * 'x'", the polling-fallback catch shape) — and the unit's kqueue
   * (EVFILT_VNODE) delivers "rename"/"change" through the loop's watch
   * hook. The callback (nullable) MOVES in with an adapter per listener
   * shape (zero-param, or the (eventType: string) form — runtime-
   * provided); an open watcher keeps the loop alive until watcher.close()
   * (idempotent, receiver borrowed, statement position only). */
  | "fs.watch"
  | "fs.watchCb"
  | "watcher.close"
  /** The composed `new crypto.X509Certificate(data).fingerprint` read
   * (scr_lib.c — no certificate handle exists): the SHA-1 of the DER,
   * uppercase colon-separated, over PEM or raw-DER Buffer input; other
   * inputs throw Node's ERR_OSSL_PEM_NO_START_LINE Error (may-throw). */
  | "crypto.x509Fingerprint"
  | "crypto.x509FingerprintStr"
  /** The certificate's Validity window (validFrom / validTo reads —
   * scr_lib.c's minimal ASN.1 walk to the TBSCertificate validity
   * SEQUENCE): UTCTime and GeneralizedTime render in Node's exact
   * ASN1_TIME_print shape ("Jul  1 00:00:00 2026 GMT" — %2d space-padded
   * day). Same input contract and PEM error as the fingerprint pair
   * (may-throw). */
  | "crypto.x509ValidFrom"
  | "crypto.x509ValidFromStr"
  | "crypto.x509ValidTo"
  | "crypto.x509ValidToStr"
  | "stats.isSymbolicLink"
  | "stats.mtimeMs"
  | "fs.writeFileModeSync"
  | "fs.writeFileExclModeSync"
  | "fs.mkdirModeSync"
  | "fs.mkdirRecursiveModeSync"
  /** spawnSync with options (scr_child.c): the cp.spawnSync core plus the
   * option slice portless-class CLIs pass — timeout (killSignal fires at
   * the deadline and the result carries error: ETIMEDOUT + the signal,
   * Node's shape), killSignal (a signal NAME; "" = the SIGTERM default),
   * and per-fd stdio modes (in: 0 /dev/null, 1 ignore, 2 inherit; out/
   * err: 0 capture, 1 ignore → "", 2 inherit → ""). NEVER throws — spawn
   * failure and timeout are data on the result, like Node's error
   * property. spawnRes.signal is the result's termination signal as the
   * call site's `Signals | null` union (null = exited normally or spawn
   * failure), constructed type-directedly like spawnRes.status. */
  | "cp.spawnSyncOpts"
  /** cp.spawnSyncOpts with the stdio carried as a RUNTIME string —
   * "pipe" | "ignore" | "inherit", proven by the call site's TYPE (the
   * defaultRunner idiom `stdio: options?.stdio ?? "pipe"`); the runtime
   * maps the value to the three modes. Args (cmd, argv, timeout,
   * killSignal, stdio). Never throws, like the other spawnSync forms. */
  | "cp.spawnSyncStdioStr"
  | "spawnRes.signal"
  /** spawn with options (scr_child.c): the cp.spawn core plus PER-SLOT
   * stdio — args are (cmd, argv, inMode, outMode, errMode, outFd, errFd,
   * detached, hasEnv, envPairs, cwd); modes 0 ignore (/dev/null), 1
   * inherit, 2 fd (out/err only — the fd dup2s into the child's slot,
   * Node's stdio fd form; the daemon-log idiom ["ignore", logFd, logFd]).
   * detached is POSIX_SPAWN_SETSID (the child gets its own session and
   * process group, Node's semantics), env is a REPLACEMENT ([k,v,...]
   * pairs like cp.execSync's), cwd ""=inherit. Same event/loop story as
   * cp.spawn. */
  | "cp.spawnOpts"
  /** cp.spawnOpts over run-time stdio modes (each 0 ignore, 1 inherit or 2
   * fd — never "pipe", which the option-value reader fences): a spawn
   * whose options are a record VALUE (lowering/child-options/spawn.ts). */
  | "cp.spawnOptsRt"
  /** Atomics.wait(int32Array, idx, expected, timeoutMs) → "not-equal"
   * when the element differs from `expected`, else a real nanosleep for
   * the timeout and "timed-out" (scr_lib.c). scriptc has no threads —
   * no other agent can ever notify, so for every compilable program this
   * IS the spec's behavior, and "ok" is unreachable; the frontend
   * REQUIRES the timeout argument (an infinite wait here is a certain
   * deadlock, fenced). The SharedArrayBuffer the lib types demand exists
   * only syntactically (new Int32Array(new SharedArrayBuffer(n)) lowers
   * to a plain i32 typed array — sharing is unobservable without
   * threads; SEMANTICS.md documents the stance). Never throws; +1 string
   * result. */
  | "atomics.wait";

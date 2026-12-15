/* fs stats, fs/promises, file handles, and child processes: the IrLibFn
 * members from "fs.statSync" to "procStream.write". One family of the IrLibFn
 * union (../lib-fn.ts), which is the union of its families, each a contiguous
 * run of the members in their original order. Internal: the ir barrel does
 * not re-export this module, so the family's name is not part of the public
 * `ir` namespace. Member prefixes, in order of first appearance: fs, fsp, fh,
 * stats, cp, spawnRes, child, stream, procStream. */

export type IrLibFnFileChild =
  /** fs.statSync → a Stats value (may throw, like the other sync fs
   * calls); the stats.* getters are pure reads on it. */
  | "fs.statSync"
  /** The full stat record (fsCall op 24): fs.statBig(path, "stat" |
   * "lstat") and fs.fstatBig(fd) build a Stats whose every field reads
   * (statSync/lstatSync/fstatSync with `{ bigint: true }`, and plain
   * fstatSync); fsp.statBig is fs/promises' stat/lstat twin (a rejected
   * promise on failure). stats.big(stats, field) answers a BigIntStats
   * field as a bigint (dev ino mode nlink uid gid rdev size blksize
   * blocks atimeNs mtimeNs ctimeNs), stats.isKind(stats, "block" | "char"
   * | "fifo" | "socket") the remaining type predicates, both over a
   * full-record Stats only. */
  | "fs.statBig"
  | "fs.fstatBig"
  | "fsp.statBig"
  /** fs/promises FileHandle (WasmGC lanes; S074's already-settled
   * promises): fsp.open(path, flagsLiteral, mode) / fsp.openNum(path,
   * flags, mode) open; fh.fd the descriptor (-1 once closed); fh.close
   * (a second close resolves); fh.stat the full record; fh.read(fh,
   * buffer, offset, length, position) and fh.write(fh, buffer) /
   * fh.writeStr(fh, text) resolve to Node's { bytesRead | bytesWritten,
   * buffer } record (writeStr's args: the text, then its UTF-8 bytes);
   * fh.writeFile(fh, bytes) and fh.readFile(Str) from the current
   * position; fh.sync(fh, datasync), fh.chmod(fh, mode),
   * fh.truncate(fh, len). Every handle op on a closed handle rejects
   * Node's Error 'file closed' (code EBADF). */
  | "fsp.open"
  | "fsp.openNum"
  | "fh.fd"
  | "fh.close"
  | "fh.stat"
  | "fh.read"
  | "fh.write"
  | "fh.writeStr"
  | "fh.writeFile"
  | "fh.readFile"
  | "fh.readFileStr"
  | "fh.sync"
  | "fh.chmod"
  | "fh.truncate"
  | "stats.big"
  | "stats.isKind"
  /** A plain Stats numeric field (mode, uid, nlink, ...) off the full
   * record, as a number (stats.big's f64 twin; lower-bigint.ts
   * lowerPlainStatsNumber). */
  | "stats.num"
  | "stats.isFile"
  | "stats.isDirectory"
  | "stats.size"
  /** child_process.spawnSync (as the former C runtime did it;
   * wasm-native's host is wn_cp.c): posix_spawn + waitpid + piped
   * utf8 capture — cmd borrowed, args one borrowed string[] (the frontend
   * completes an omitted list to an empty literal), result an owned (+1)
   * spawnRes. NEVER throws: spawn failure (nonexistent binary, EACCES) is
   * data, like Node's error property — status null and empty outputs
   * (SEMANTICS.md documents the divergence from Node's null stdout).
   * The getters are pure reads: status is the interned `number | null`
   * union (null = spawn failure or signal death, type-directed
   * construction in the backend like process.envGet); stdout/stderr are
   * +1 strings. */
  | "cp.spawnSync"
  | "spawnRes.status"
  | "spawnRes.stdout"
  | "spawnRes.stderr"
  /** Node's spawn-failure carrier `error?: Error`: a fresh +1 %Error
   * ("spawnSync <file> ENOENT", `code` stamped) when the spawn itself
   * failed, the interned undefined arm otherwise — the result type is the
   * call site's `Error | undefined` union, constructed type-directedly in
   * the backend (the envGet convention). Never throws. */
  | "spawnRes.error"
  /** child_process.spawn (as the former C runtime and its loop did
   * it; wasm-native's host is wn_cp.c + wn_ev.c): posix_spawnp
   * with stdio "ignore" (all three fds on /dev/null — the only supported
   * stdio; "pipe"/"inherit" are frontend-fenced), the child registered
   * with the event loop, which polls waitpid(WNOHANG) at quiescence like
   * timers (kqueue is the follow-up; SEMANTICS.md documents the polling).
   * NEVER throws: spawn failure defers to the "error" event, Node-exact
   * (the error message is Node's "spawn <cmd> <ERRNO-NAME>"; an "error"
   * event with no listener prints it and exits 1 like an EventEmitter).
   * cmd/args borrowed; result an owned (+1) child handle. The loop will
   * not exhaust while any spawned child is unreaped — Node's keep-alive.
   *
   * child.onExit / child.onError — `child.on("exit"|"error", cb)`: the
   * receiver is borrowed, the CALLBACK MOVES into the child's listener
   * registry (released after the terminal event fires, or at reap for
   * the event that never fires). Both are void (chaining is fenced).
   * onExit's third emitted ingredient is an ADAPTER the backend interns
   * per callback shape: the runtime invokes adapter(cb, has_code, code)
   * and the adapter builds the `number | null` union (tags are program-
   * dependent) or ignores the code for a zero-param callback. onError's
   * adapters are runtime-provided (zero-param, or the %Error one-param
   * shape — scr_error_new needs no program types). "exit" fires once
   * with the code (f64 arm) or null (signal death); "error" fires only
   * for spawn failure, exactly Node's split. */
  | "cp.spawn"
  | "child.onExit"
  | "child.onError"
  /** The ChildProcess lifecycle members, Node's shapes
   * exactly (SEMANTICS.md has the pinned matrix). child.pid is the
   * checker's `number | undefined` (undefined = spawn failure) and
   * child.exitCode its `number | null` (null while running and after a
   * signal death; -errno once a spawn failure settled) — both unions are
   * type-directed constructions in the backend over a has/get runtime
   * pair, the spawnRes.status pattern. child.killed is Node's
   * sent-a-signal flag. child.kill sends while the child is un-reaped
   * (false after — Node's null-handle answer) and THROWS the
   * Unknown-signal TypeError on bad names (may-throw); killNum passes
   * numbers through (0 probes; never throws). child.unref drops the
   * child from the loop's keep-alive set — it is still reaped while the
   * loop runs for other reasons, and one the loop never reaps is left to
   * the OS at exit. All receivers borrowed. */
  | "child.pid"
  | "child.exitCode"
  | "child.signalCode"
  | "child.killed"
  | "child.kill"
  | "child.killNum"
  | "child.unref"
  /** The piped-output streams (stdio mode 3 — the child-process stream
   * slice). child.stdout/child.stderr answer the checker's
   * `Readable | null` union (type-directed construction in the backend
   * over the +1-or-NULL runtime pair — the child.pid pattern with a ref
   * arm). stream.onData/onEnd register 'data'/'end' listeners (receiver
   * borrowed, CALLBACK MOVES, trailing once-flag, void — chaining
   * fenced): 'data' fires one Buffer chunk per read (zero-param and
   * Buffer-param adapters are runtime-provided; a union-param listener —
   * ngrok's `Buffer | string` — gets a compiler-emitted adapter wrapping
   * the chunk at its Buffer arm), 'end' fires once at EOF, always BEFORE
   * the child's 'exit' (the pinned ordering). A flowing stream keeps the
   * loop alive: usesTimers. */
  | "child.stdout"
  | "child.stderr"
  | "stream.onData"
  | "stream.onEnd"
  /** The first-class WritableStream write (`output.write(line)` — the
   * prefixStream idiom): the receiver IS the fd scalar (process.stdout/
   * stderr reads mint 1/2), dispatched onto the exact stdoutWrite/
   * stderrWrite paths so buffering and ordering stay identical. Data
   * borrowed; the bool is Node's always-true backpressure signal. */
  | "procStream.write";

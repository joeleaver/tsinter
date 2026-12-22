/* crypto, Buffer, more fs and fs/promises, zlib, and process: the IrLibFn
 * members from "crypto.randomUUID" to "process.stderrWrite". One family of
 * the IrLibFn union (../lib-fn.ts), which is the union of its families, each
 * a contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. Member prefixes, in order of first appearance:
 * crypto, buffer, bytes, fs, fsp, error, emitter, zlib, process, dyn, os,
 * net, cp, spawnRes. */

export type IrLibFnBufferProcess =
  /** fs/promises (settled-promise minting over the sync calls): the SAME
   * sync syscalls, wrapped in an ALREADY-SETTLED promise — failure
   * REJECTS (catchable at the await) instead of throwing, so none of
   * these are in the may-throw seed. readFile is utf8-fenced like
   * readFileSync. The non-interleaving divergence is documented in
   * SEMANTICS.md. */
  /** node:crypto, the string-producing slice: randomUUID (never throws)
   * and the COMPOSED randomBytes(n).toString("hex"|"base64") — one
   * libCall, the Buffer never escapes (bare randomBytes is fenced).
   * randomBytesToString THROWS Node's RangeError on out-of-range sizes. */
  | "crypto.randomUUID"
  | "crypto.randomBytesToString"
  /** The COMPOSED hash chain createHash(alg).update(data).digest(enc)
   * fused into one call — the Hash handle never materializes. Args are
   * (alg, data, enc); alg is "sha256" | "sha1" and enc "hex" | "base64",
   * both compile-time literals (frontend-fenced). Strings hash their
   * UTF-8 bytes (Node's default input encoding); the bytes form hashes a
   * Buffer/typed array's bytes. Pure; never throw. */
  | "crypto.hashDigestStr"
  | "crypto.hashDigestBytes"
  /** crypto.randomBytes(n) → a real u8 Buffer (+1). THROWS Node's
   * RangeError on out-of-range sizes, exactly like the composed
   * randomBytesToString (which keeps its one-libCall lowering — the two
   * coexist: the composed form never materializes the Buffer). */
  | "crypto.randomBytes"
  /** The Buffer statics with fixed (always-u8) signatures. fromStr is
   * `Buffer.from(string, enc)` — the frontend completes an omitted
   * encoding to "utf8" and fences non-literal/unsupported ones; hex and
   * base64 decode Node-leniently, so it never throws. concat takes ONE
   * bytes<u8>[] arg (the list) and returns a fresh copy. `Buffer.from(u8)`
   * and `Buffer.alloc(n)` need no libFn — they lower to bytesNew. */
  | "buffer.fromStr"
  | "buffer.concat"
  /** Buffer.byteLength(string, enc) — enc a NORMALIZED literal like
   * fromStr's — and Buffer.isEncoding(name) over a runtime string
   * (case-insensitive against Node's alias set). Pure; never throw. */
  | "buffer.byteLenStr"
  | "buffer.isEncoding"
  /** Buffer.concat(list, totalLength): the concatenation truncated or
   * zero-padded to the total. THROWS Node's 'length' RangeError on a
   * negative/non-integer total (may-throw seed). */
  | "buffer.concatLen"
  /** The checked-dynamic compare/equals validators —
   * the lowered form when an argument is NOT statically bytes<u8> (the
   * invalid-input probes; a dyn from an untyped JS helper): Node's own
   * argument ladders run at runtime — ERR_INVALID_ARG_TYPE with the
   * API's argument name ("buf1"/"buf2", "otherBuffer", "target"; offsets
   * "of type number"), validateOffset's ERR_OUT_OF_RANGE for bad
   * numbers, undefined offsets taking their Node defaults — and a
   * well-typed value still computes the real answer. All args borrowed
   * dyn; compareChk's four offset slots pass the undefined dyn when
   * syntactically absent. May-throw seeds. */
  | "buffer.compareChk"
  | "bytes.equalsChk"
  | "bytes.compareChk"
  /** The deprecated `new Buffer(number, 'enc')` string-arm rejection:
   * always throws Node's ERR_INVALID_ARG_TYPE ("The \"string\" argument
   * must be of type string. Received ..."). Borrowed dyn; may-throw. */
  | "buffer.newStringFail"
  /** fs._toUnixTimestamp(time) over a dyn value: numeric strings and
   * finite numbers coerce (negatives answer now/1000, Node's shape);
   * everything else throws Node's ERR_INVALID_ARG_TYPE. May-throw. */
  | "fs.toUnixTimestamp"
  /** The fs argument-validation ladders (checked-dynamic lane): each Chk
   * replicates its API's Node-order validation over dyn values (Node's
   * exact typed errors — ERR_INVALID_ARG_TYPE/VALUE, ERR_OUT_OF_RANGE),
   * and a full pass meets the trailing compiler-rendered SC2020 fence
   * string — so the ALWAYS-THROW forms take the error.nodeThrow
   * polymorphic-result carve-out. mkdtempSyncChk and the lchmod sync/
   * promise pair run the REAL operation on a validated pass instead
   * (macOS lchmod(2); non-APPLE answers Node's not-a-function /
   * ERR_METHOD_NOT_IMPLEMENTED shapes). May-throw seeds, all of them. */
  | "fs.existsChk"
  | "fs.mkdtempChk"
  | "fs.mkdtempSyncChk"
  | "fs.readFileChk"
  | "fs.opendirChk"
  | "fs.watchFileChk"
  | "fs.lchmodChk"
  | "fs.lchmodSyncChk"
  | "fsp.lchmodChk"
  | "fs.readChk"
  | "fs.streamOptsChk"
  /** The compiler-resolved ERR_INVALID_ARG_TYPE throw with a RUNTIME-
   * rendered Received tail: args [argname, "of type ..." clause, the
   * offending dyn value]. ALWAYS THROWS; polymorphic result (the
   * error.nodeThrow pattern). May-throw seed. */
  | "error.argTypeThrow"
  /** The property flavor of argTypeThrow ("The \"options.x\" property
   * must be ..."): the option-bag ladders' provably-invalid arms. ALWAYS
   * THROWS; polymorphic result. May-throw seed. */
  | "error.propTypeThrow"
  /** The checked-dynamic max-listeners ladders: setMaxChk is the
   * instance form over a dyn n (non-numbers ERR_INVALID_ARG_TYPE,
   * negatives/NaN ERR_OUT_OF_RANGE; +1 receiver back — chaining);
   * setDefaultMaxChk is the static/property form, its second argument
   * naming the message slot ("setMaxListeners" for the static call,
   * "defaultMaxListeners" for the module-property assignment). */
  | "emitter.setMaxChk"
  | "emitter.setDefaultMaxChk"
  /** The Buffer forms of the fs quartet: readFileSync(path) with NO
   * encoding → bytes<u8> (+1), writeFileSync(path, bytes), and the
   * fs/promises readFile(path) no-encoding form (an already-settled
   * promise, rejecting on failure like the other fsp members). The sync
   * pair THROWS catchably on failure exactly like the utf8 forms. */
  | "fs.readFileSyncBytes"
  | "fs.writeFileSyncBytes"
  | "fsp.readFileBytes"
  /** node:zlib: deflateSync/inflateSync over u8 bytes with Node's default options. deflate never
   * throws (OOM aborts); inflate of corrupt input THROWS Node's error
   * catchably. */
  | "zlib.deflateSync"
  | "zlib.inflateSync"
  /** The Buffer overloads of the raw stream writes — same promptly
   * submitted streams as process.stdoutWrite/stderrWrite, constantly true. */
  | "process.stdoutWriteBytes"
  | "process.stderrWriteBytes"
  | "fsp.readFile"
  | "fsp.writeFile"
  | "fsp.mkdir"
  /** The fs/promises option/member tail the certs pipeline uses: mkdir's
   * literal { recursive?, mode? } options (the mkdirSync matrix behind
   * settled promises), unlink, chmod. Failures REJECT (catchable at the
   * await), like the rest of the fsp family. */
  | "fsp.mkdirMode"
  | "fsp.mkdirRecursive"
  | "fsp.mkdirRecursiveMode"
  /** fs.promises.writeFile(p, data, { mode?, flag?: "w" | "wx" }): the
   * writeFileSync options matrix behind a settled promise (WasmGC lanes).
   * Failures reject. */
  | "fsp.writeFileMode"
  | "fsp.writeFileExclMode"
  | "fsp.unlink"
  | "fsp.realpath"
  | "fsp.mkdtemp"
  | "fsp.copyFile"
  | "fsp.access"
  | "fsp.rmOpts"
  | "fsp.chmod"
  | "fsp.readdir"
  | "fsp.rm"
  | "fsp.stat"
  | "process.argv"
  | "process.platform"
  /** getenv(3): one string key arg → the interned `string | undefined`
   * union (present: +1 string wrapped into the string arm; absent: the
   * interned undefined-arm instance). BOTH source forms — `process.env.FOO`
   * and `process.env[expr]` — lower here. Purely static; never throws. */
  | "process.envGet"
  /** setenv(3): (name, value) string args → void. Later envGet reads and
   * spawned children observe the write, like Node (values are strings —
   * the frontend fences non-string RHS). Never throws. */
  | "process.envSet"
  /** The whole environment as alternating [k0, v0, k1, v1, ...] strings in
   * environ order — the raw material of the process.env SNAPSHOT record
   * (the frontend's interned %env.snapshot helper keyed-writes the pairs
   * into a fresh `{ [k: string]: string | undefined }` record). Fresh +1
   * array; never throws. */
  | "process.envPairs"
  /** (name) → the name as the environment holds it (through UTF-8, GH
   * #867), for a key asked of the snapshot record. The name itself, and no
   * code, in a module that never writes the environment. */
  | "process.envName"
  | "process.exit"
  | "process.cwd"
  /** getpid(2) / getuid(2): zero args → f64. POSIX-only target, so both
   * always answer (the checker's `getuid?` optionality covers Windows —
   * `process.getuid?.()` lowers as the plain call). Never throw. */
  | "process.pid"
  | "process.getuid"
  | "process.getgid"
  /** The ambient receiver — JS `this` in a plain (non-method) function
   * body: the innermost binding the current firing/dispatch window
   * pushed (Node's listener receiver, a dyn OBJ method's object, an
   * apply/call thisArg), or the undefined dyn singleton with none bound
   * (the strict-mode plain-call answer, the old constant). Zero args →
   * dyn (+1). Never throws. */
  | "dyn.this"
  /** process.execPath: the compiled binary's own resolved absolute path
   * (one interned string, +1 per read) — the honest answer where Node's
   * is the node executable's (SEMANTICS.md S071). Never throws. */
  | "process.execPath"
  /** process.arch: the compiled binary's OWN architecture ("arm64",
   * "x64") — Node's answer for its own build on the same machine.
   * Interned; +1 per read. Never throws. */
  | "process.arch"
  /** process.versions.node: the runtime's Node COMPATIBILITY TARGET —
   * there is no Node under the binary, so this reports the version whose
   * semantics the runtime implements (SEMANTICS.md S072, the
   * execPath stance). Interned; +1 per read. Never throws. */
  | "process.versionsNode"
  | "process.versionsOpenssl"
  /** umask(2), the SET form: sets `mask` and answers the PREVIOUS mask.
   * Never throws for an in-range integer mask. The READ form is a
   * SEPARATE IrLibFn (`process.umaskRead`, board #142) — a user-written
   * `process.umask(-1)` is now an ordinary SET call with an out-of-range
   * mask, matching Node's own ERR_OUT_OF_RANGE, on every lane. */
  | "process.umask"
  /** umask(2), the READ form: reads without setting (mask=-1 at the
   * C/wasm ABI level, isRead=1). Zero args. Never throws. Board #142: the
   * frontend's 0-ary completion used to collide with a user-written
   * `process.umask(-1)` on the SAME IR value; this key exists so the
   * collision cannot happen. */
  | "process.umaskRead"
  /** chdir(2) — throws Node's fs-shaped error (ENOENT/EACCES/ENOTDIR,
   * syscall "chdir") on failure. */
  | "process.chdir"
  /** process._exiting: true once the exit sequence began (exit listeners
   * running) — the runtime flag scr_run_exit_listeners/process.exit set.
   * Never throws. */
  | "process.exiting"
  | "process.setExitCode"
  | "process.clearExitCode"
  | "process.exitCodeOr0"
  /** os.type(): uname(2)'s sysname ("Darwin", "Linux"; "Windows_NT" on
   * win32) — Node's uv_os_uname answer. Interned per call; never throws. */
  | "os.type"
  /** os.totalmem(): total physical memory in bytes. Never throws. */
  | "os.totalmem"
  /** net's process-wide happy-eyeballs attempt budget (Node's default
   * 250ms): one runtime double in the core unit, so reading/writing it
   * never forces the net unit into the link. Never throw. */
  | "net.getAutoSelTimeout"
  | "net.setAutoSelTimeout"
  /** realpath(3) with Node's error shape (syscall "lstat" in the message,
   * Node's own spelling for realpathSync failures). +1 fresh string. */
  | "fs.realpathSync"
  /** kill(2) with Node's exact semantics and error shapes: the pid must be
   * an int32 (else the ERR_INVALID_ARG_TYPE TypeError text), the named
   * form resolves Node's signal-name table (unknown names throw the
   * ERR_UNKNOWN_SIGNAL TypeError), an omitted signal completes to
   * "SIGTERM" in the frontend, signal 0 probes, and a kill(2) failure
   * throws Node's `kill ESRCH`/`kill EPERM` Error. Result is Node's
   * constant true. */
  | "process.kill"
  | "process.killNum"
  /** execFileSync/execSync as ONE entry (args: cmd, argv, shell, input,
   * cwd, hasEnv, envPairs, timeoutMs, stdoutMode, stderrMode). Throws
   * Node's exact errors: "Command failed: <cmd>" (+ captured stderr)
   * on non-zero exit or signal death, "spawnSync <file> ENOENT" on spawn
   * failure, "spawnSync <file> ETIMEDOUT" after the SIGTERM timeout.
   * Result is the captured utf8 stdout (+1). */
  | "cp.execSync"
  /** The promisified-execFile capture (args: cmd, argv, cwd, hasEnv,
   * envPairs, timeoutMs): the same exec core in the async shape — both
   * streams captured, no echo, Node's ASYNC messages on the throw paths
   * ("Command failed: <cmd>\n<stderr>" with the unconditional newline,
   * "spawn <file> ENOENT" with .code, timeouts reporting as ordinary
   * SIGTERM command failures — never ETIMEDOUT). Result reuses the
   * ScrSpawnRes container (+1; stdout/stderr strings, status unused).
   * Called only from the frontend's interned %execFileAsync ASYNC helper,
   * whose fiber turns the throw into the rejection. */
  | "cp.execCapture"
  /** The promisified execFile over option VALUES (WasmGC lanes; args:
   * cmd, argv, cwd, hasEnv, envPairs, timeoutMs, killName, killNum —
   * NaN unless the option was a number —, raw): Node's synchronous
   * checks THROW (timeout, kill signal, file, args, cwd, env); after
   * them it never throws — the frontend's %execFileAsync helper reads
   * the result (spawnRes.errName/errno/status/signal) and builds Node's
   * rejection with its properties
   * (lowering/child-options/exec-file-async.ts). `raw`
   * captures stdout/stderr as latin1 strings, one code unit per byte. */
  | "cp.execFileRun"
  /** The result's errno as Node's code: "" when the child spawned,
   * "ETIMEDOUT" after a timeout kill, else the spawn failure's code. */
  | "spawnRes.errName"
  /** The result's errno as Node's negative number (0 when none). */
  | "spawnRes.errno"
  /** The raw byte writes: one borrowed string arg → bool (constantly true
   * — this synchronous runtime never queues backpressure). stdoutWrite
   * shares console.log's stream, each call is submitted promptly, and
   * interleaved output keeps source order. No newline, no formatting,
   * never throws. */
  | "process.stdoutWrite"
  | "process.stderrWrite";

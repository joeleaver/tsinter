/* The core fs calls, node:path and node:os: the IrLibFn members from
 * "fs.readFileSync" to "os.networkInterfaces". One family of the IrLibFn
 * union (../lib-fn.ts), which is the union of its families, each a contiguous
 * run of the members in their original order. Internal: the ir barrel does
 * not re-export this module, so the family's name is not part of the public
 * `ir` namespace. Member prefixes, in order of first appearance: fs, path,
 * os, stream. */

export type IrLibFnFsPathOs =
  | "fs.readFileSync"
  /** readFileSync(path) — the Buffer read (+1 bytes); throws catchably
   * like the utf8 form. */
  | "fs.readFileSyncBuf"
  /** readFileSync(path, enc) with a RUNTIME encoding (an untyped JS
   * parameter): undefined/null answer Buffers, utf8 a string, other real
   * encodings fence loudly, unknown names throw ERR_UNKNOWN_ENCODING. */
  | "fs.readFileSyncDyn"
  | "fs.writeFileSync"
  | "fs.appendFileSync"
  | "fs.existsSync"
  | "fs.mkdirSync"
  | "fs.rmSync"
  | "fs.rmdirSync"
  | "fs.readdirSync"
  /** node:path (scr_path.c ports BOTH of Node's implementations
   * function-by-function): the `path.*` family is posix, the
   * `path.win32*` family is Node v24's path.win32 byte-for-byte — the
   * frontend binds the bare module to the TARGET platform's family
   * (Node on Windows IS path.win32) and the path.posix / path.win32
   * namespaces to their own family everywhere. join and resolve take ONE
   * string[] arg — the frontend packs the variadic call's arguments into
   * an array literal. basename always receives its suffix (the frontend
   * completes an omitted one with "", a Node no-op). toNamespacedPath is
   * the posix identity and the win32 \\?\-prefixer. None of these throw;
   * the resolves consult the process cwd like Node's. */
  | "path.join"
  | "path.resolve"
  | "path.normalize"
  | "path.dirname"
  | "path.basename"
  | "path.extname"
  | "path.isAbsolute"
  | "path.relative"
  | "path.toNamespacedPath"
  | "path.win32Join"
  | "path.win32Resolve"
  | "path.win32Normalize"
  | "path.win32Dirname"
  | "path.win32Basename"
  | "path.win32Extname"
  | "path.win32IsAbsolute"
  | "path.win32Relative"
  | "path.win32ToNamespacedPath"
  /** SEMANTICS.md S118 — the WasmGC tier's bare `path` (one module for
   * every OS): each picks the posix or the win32 twin above by the
   * host's platform at run time (Node's bare `path` IS its OS's). */
  | "path.hostJoin"
  | "path.hostResolve"
  | "path.hostNormalize"
  | "path.hostDirname"
  | "path.hostBasename"
  | "path.hostExtname"
  | "path.hostIsAbsolute"
  | "path.hostRelative"
  | "path.hostToNamespacedPath"
  /** S118: args [posix literal, win32 literal] — path.sep, path.delimiter
   * and os.EOL in the WasmGC tier, the host platform's at run time. */
  | "os.hostChoice"
  /** fs.constants.O_<name> in the WasmGC tier: args [linux, darwin, win32
   * (-1: undefined there)] number literals, the host's own at run time
   * (S118); an O_ flag the host's OS lacks stops by name. */
  | "fs.oFlag"
  /** S118: stream.getDefaultHighWaterMark(false) in the WasmGC tier — the
   * host platform's (Node: 16 KiB on win32, 64 KiB elsewhere). */
  | "stream.hostDefaultHwm"
  /** node:os: homedir is $HOME else getpwuid(3); tmpdir is Node's env
   * cascade ($TMPDIR/$TMP/$TEMP else /tmp, one trailing slash trimmed).
   * os.platform() lowers to process.platform — one implementation. */
  | "os.homedir"
  /** os.release(): uname(2)'s release field — Node's own implementation
   * (the kernel version string, e.g. "24.6.0" on macOS 15). Interned; +1
   * per read. Never throws. */
  | "os.release"
  /** The os.userInfo() field trio (uv_os_get_passwd's slices): pw_name,
   * pw_shell, pw_dir — the PASSWD homedir, not os.homedir's $HOME-first
   * cascade (Node's own split). The frontend assembles the UserInfo
   * record from these plus getuid/getgid. +1 fresh strings; a passwd
   * lookup failure aborts (Node throws a system error there — no
   * compiled program path reaches it for the running uid). */
  | "os.userName"
  | "os.userShell"
  | "os.userHomedir"
  | "os.tmpdir"
  /** os.networkInterfaces(): getifaddrs(3) → the Dict<NetworkInterfaceInfo[]>
   * record, built inline by the emitter from a runtime snapshot (scr_lib.c).
   * The result type is the CALL SITE's mapped @types/node shape — a pure
   * index-signature record whose value is `Info[] | undefined`, Info a
   * two-record union (IPv4: scopeid `number | undefined` holding undefined;
   * IPv6: scopeid number) — verified structurally by the frontend. Rows
   * match libuv's filter (IFF_UP && IFF_RUNNING, AF_INET/AF_INET6; loopback
   * = internal; MACs from the interface's link-level sibling entry, zeros
   * when absent; cidr from the netmask's contiguous prefix, the null arm
   * when it is missing or non-contiguous). Key/row order follows the OS's
   * getifaddrs enumeration — Node itself does not guarantee an order.
   * Fresh +1 record; never throws (a getifaddrs failure yields {}). */
  | "os.networkInterfaces";

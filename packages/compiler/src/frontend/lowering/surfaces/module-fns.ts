/* The node builtin-module FUNCTION tables: the lowerable surface of each
 * supported module keyed by canonical module name (BUILTIN_MODULE_FNS,
 * with node:path's per-platform tables) and the alternate libCall
 * spellings of tabled members (BUILTIN_MODULE_FN_ALIASES). Bound per
 * target by module-lookup.ts. */
import {
  BOOL,
  BYTES_U8,
  CHILD_T,
  DYN,
  F64,
  FILEHANDLE_T,
  IrLibFn,
  IrType,
  SPAWNRES_T,
  STATS_T,
  STRING,
  URL_T,
  VOID,
  arrayOf,
} from "../../../ir/nodes.js";

/** One lowerable builtin-module FUNCTION: `fn`'s libCall with `params`
 * completed exactly. `variadicPack` marks Node's rest-parameter functions
 * (path.join/resolve): every argument lowers as a string and the frontend
 * packs them into ONE string[] array-literal argument, so the C ABI stays
 * fixed-arity. `defaults` completes omitted TRAILING arguments with string
 * literals (path.basename's suffix → "", a Node no-op). */
export interface BuiltinModuleFn {
  fn: IrLibFn;
  params: IrType[];
  result: IrType;
  variadicPack?: boolean;
  defaults?: string[];
}

/** The lowerable surface of the supported node builtin modules, keyed by
 * CANONICAL module name (both "fs" and "node:fs" land on "fs" — see
 * canonicalBuiltinModule). Like STR_METHODS, membership is only half the
 * check — the identifier must be an IMPORT BINDING from that module's
 * specifier (see builtinImportOf), so a user function named `readFileSync`
 * can never smuggle itself in. Members @types/node declares beyond these
 * tables typecheck and hit the SC2020-family fence at their use site. */
/** node:path's POSIX members — the bare-module table on posix targets and
 * "path/posix" everywhere (Node's own aliasing: bare `path` IS the
 * target platform's implementation, and each named namespace answers ITS
 * platform's rules on any host). toNamespacedPath is the posix identity
 * (Node: a non-op on posix systems). */
const PATH_MODULE_FNS: Record<string, BuiltinModuleFn | undefined> = {
  join: { fn: "path.join", params: [STRING], result: STRING, variadicPack: true },
  resolve: { fn: "path.resolve", params: [STRING], result: STRING, variadicPack: true },
  normalize: { fn: "path.normalize", params: [STRING], result: STRING },
  dirname: { fn: "path.dirname", params: [STRING], result: STRING },
  basename: { fn: "path.basename", params: [STRING, STRING], result: STRING, defaults: [""] },
  extname: { fn: "path.extname", params: [STRING], result: STRING },
  isAbsolute: { fn: "path.isAbsolute", params: [STRING], result: BOOL },
  relative: { fn: "path.relative", params: [STRING, STRING], result: STRING },
  toNamespacedPath: { fn: "path.toNamespacedPath", params: [STRING], result: STRING },
};

/** The win32 twins (scr_path.c's Node-v24 path.win32 port, byte-for-byte):
 * "path/win32" everywhere, and the bare-module table when the build
 * TARGETS win32 — Node on Windows is path.win32. */
const PATH_WIN32_MODULE_FNS: Record<string, BuiltinModuleFn | undefined> = {
  join: { fn: "path.win32Join", params: [STRING], result: STRING, variadicPack: true },
  resolve: { fn: "path.win32Resolve", params: [STRING], result: STRING, variadicPack: true },
  normalize: { fn: "path.win32Normalize", params: [STRING], result: STRING },
  dirname: { fn: "path.win32Dirname", params: [STRING], result: STRING },
  basename: { fn: "path.win32Basename", params: [STRING, STRING], result: STRING, defaults: [""] },
  extname: { fn: "path.win32Extname", params: [STRING], result: STRING },
  isAbsolute: { fn: "path.win32IsAbsolute", params: [STRING], result: BOOL },
  relative: { fn: "path.win32Relative", params: [STRING, STRING], result: STRING },
  toNamespacedPath: { fn: "path.win32ToNamespacedPath", params: [STRING], result: STRING },
};

/** SEMANTICS.md S118 — the bare module under a "host" build (the WasmGC
 * tier: one module for every OS): each member picks the posix or the win32
 * twin by the host's platform at run time, as Node's bare `path` IS its
 * OS's implementation. */
export const PATH_HOST_MODULE_FNS: Record<string, BuiltinModuleFn | undefined> = {
  join: { fn: "path.hostJoin", params: [STRING], result: STRING, variadicPack: true },
  resolve: { fn: "path.hostResolve", params: [STRING], result: STRING, variadicPack: true },
  normalize: { fn: "path.hostNormalize", params: [STRING], result: STRING },
  dirname: { fn: "path.hostDirname", params: [STRING], result: STRING },
  basename: { fn: "path.hostBasename", params: [STRING, STRING], result: STRING, defaults: [""] },
  extname: { fn: "path.hostExtname", params: [STRING], result: STRING },
  isAbsolute: { fn: "path.hostIsAbsolute", params: [STRING], result: BOOL },
  relative: { fn: "path.hostRelative", params: [STRING, STRING], result: STRING },
  toNamespacedPath: { fn: "path.hostToNamespacedPath", params: [STRING], result: STRING },
};

export const BUILTIN_MODULE_FNS: Record<string, Record<string, BuiltinModuleFn | undefined> | undefined> = {
  fs: {
    readFileSync: { fn: "fs.readFileSync", params: [STRING, STRING], result: STRING },
    writeFileSync: { fn: "fs.writeFileSync", params: [STRING, STRING], result: VOID },
    appendFileSync: { fn: "fs.appendFileSync", params: [STRING, STRING], result: VOID },
    existsSync: { fn: "fs.existsSync", params: [STRING], result: BOOL },
    mkdirSync: { fn: "fs.mkdirSync", params: [STRING], result: VOID },
    rmSync: { fn: "fs.rmSync", params: [STRING], result: VOID },
    rmdirSync: { fn: "fs.rmdirSync", params: [STRING], result: VOID },
    readdirSync: { fn: "fs.readdirSync", params: [STRING], result: arrayOf(STRING) },
    statSync: { fn: "fs.statSync", params: [STRING], result: STATS_T },
    mkdtempSync: { fn: "fs.mkdtempSync", params: [STRING], result: STRING },
    // accessSync's omitted mode completes to 0 (F_OK) in the special case
    // in lowerBuiltinModuleCall — string `defaults` can't spell a number.
    accessSync: { fn: "fs.accessSync", params: [STRING, F64], result: VOID },
    unlinkSync: { fn: "fs.unlinkSync", params: [STRING], result: VOID },
    chmodSync: { fn: "fs.chmodSync", params: [STRING, F64], result: VOID },
    chownSync: { fn: "fs.chownSync", params: [STRING, F64, F64], result: VOID },
    // The 2-argument form only: Node's mode flags (COPYFILE_EXCL, ...)
    // land on the arity fence.
    copyFileSync: { fn: "fs.copyFileSync", params: [STRING, STRING], result: VOID },
    // statSync's no-follow sibling; stats.isSymbolicLink answers what the
    // follow-free snapshot saw.
    lstatSync: { fn: "fs.lstatSync", params: [STRING], result: STATS_T },
    // Entirely special-cased (lower-bigint.ts lowerStatCall: the full
    // record, op 24); the entry only routes the dispatch.
    fstatSync: { fn: "fs.fstatBig", params: [F64], result: STATS_T },
    // realpath(3) — Node's realpathSync (failures spell syscall "lstat",
    // Node's own message shape).
    realpathSync: { fn: "fs.realpathSync", params: [STRING], result: STRING },
    // Paperclip's stdlib batch 3 (WasmGC lanes; the legacy lanes refuse
    // them, SC3003): the two-path ops, readlink and fsync. symlinkSync's
    // third (type) argument is special-cased (lowerBuiltinModuleCall).
    renameSync: { fn: "fs.renameSync", params: [STRING, STRING], result: VOID },
    linkSync: { fn: "fs.linkSync", params: [STRING, STRING], result: VOID },
    symlinkSync: { fn: "fs.symlinkSync", params: [STRING, STRING], result: VOID },
    readlinkSync: { fn: "fs.readlinkSync", params: [STRING], result: STRING },
    fsyncSync: { fn: "fs.fsyncSync", params: [F64], result: VOID },
    // The fd pair behind spawn's fd-stdio form (the daemon-log idiom:
    // openSync(logPath, "a") → spawn stdio ["ignore", fd, fd] →
    // closeSync). openSync takes Node's string flags ("r", "w", "a", the
    // +/x variants — unknown flags throw Node's TypeError text); the
    // numeric-mode third argument fences by arity.
    openSync: { fn: "fs.openSync", params: [STRING, STRING], result: F64 },
    // The 4-argument buffer form (fd, buffer, offset, length) — what the
    // Node test harness's parseTestMetadata uses; the position parameter
    // and options-object forms fence by arity/shape.
    readSync: { fn: "fs.readSync", params: [F64, BYTES_U8, F64, F64], result: F64 },
    closeSync: { fn: "fs.closeSync", params: [F64], result: VOID },
    // Entirely special-cased (lowerFsWatchCall — the callback needs an
    // adapter per listener shape); this entry only routes the dispatch.
    watch: { fn: "fs.watch", params: [], result: VOID },
  },
  "fs/promises": {
    // The sync operations behind already-settled promises: failures
    // REJECT (catchable at the await) instead of throwing. readFile is
    // utf8-fenced exactly like readFileSync (same special case below).
    readFile: { fn: "fsp.readFile", params: [STRING, STRING], result: { kind: "promise", inner: STRING } },
    writeFile: { fn: "fsp.writeFile", params: [STRING, STRING], result: { kind: "promise", inner: VOID } },
    mkdir: { fn: "fsp.mkdir", params: [STRING], result: { kind: "promise", inner: VOID } },
    readdir: { fn: "fsp.readdir", params: [STRING], result: { kind: "promise", inner: arrayOf(STRING) } },
    rm: { fn: "fsp.rm", params: [STRING], result: { kind: "promise", inner: VOID } },
    stat: { fn: "fsp.stat", params: [STRING], result: { kind: "promise", inner: STATS_T } },
    // Special-cased like fstatSync (lowerStatCall).
    lstat: { fn: "fsp.statBig", params: [STRING], result: { kind: "promise", inner: STATS_T } },
    // Special-cased (lower-filehandle.ts lowerFspOpenCall); the entry only routes.
    open: { fn: "fsp.open", params: [STRING], result: { kind: "promise", inner: FILEHANDLE_T } },
    unlink: { fn: "fsp.unlink", params: [STRING], result: { kind: "promise", inner: VOID } },
    chmod: { fn: "fsp.chmod", params: [STRING, F64], result: { kind: "promise", inner: VOID } },
    // paperclip's stdlib batch: the sync operations behind settled promises
    realpath: { fn: "fsp.realpath", params: [STRING], result: { kind: "promise", inner: STRING } },
    mkdtemp: { fn: "fsp.mkdtemp", params: [STRING], result: { kind: "promise", inner: STRING } },
    copyFile: { fn: "fsp.copyFile", params: [STRING, STRING], result: { kind: "promise", inner: VOID } },
    access: { fn: "fsp.access", params: [STRING, F64], result: { kind: "promise", inner: VOID } },
  },
  // The bare module's POSIX-target binding; a win32 target rebinds it to
  // the win32 table (builtinModuleFnsOf — Node on Windows IS path.win32).
  path: PATH_MODULE_FNS,
  // Real Node modules ("node:path/posix" resolves), and the receivers of
  // `path.posix.<member>` / `path.win32.<member>` through the namespace
  // chain (builtinNamespaceModuleOf composes "path" + ".posix" to these
  // keys). Both namespaces carry the FULL surface on every platform,
  // Node's own rule: each answers its own platform's semantics anywhere.
  "path/posix": PATH_MODULE_FNS,
  "path/win32": PATH_WIN32_MODULE_FNS,
  os: {
    // One platform implementation: os.platform() === process.platform.
    platform: { fn: "process.platform", params: [], result: STRING },
    homedir: { fn: "os.homedir", params: [], result: STRING },
    tmpdir: { fn: "os.tmpdir", params: [], result: STRING },
    // uname(2)'s release field — Node's own implementation.
    release: { fn: "os.release", params: [], result: STRING },
    // uname(2)'s sysname field ("Darwin", "Linux", "Windows_NT") — the
    // libFn/runtime pair predates this entry (the portless surface used
    // them); this row makes the MODULE call reach them (test/common's
    // isAIX/isIBMi getters are the canonical callers).
    type: { fn: "os.type", params: [], result: STRING },
    // Total physical memory in bytes — same predating-pair story.
    totalmem: { fn: "os.totalmem", params: [], result: F64 },
    // Entirely special-cased (lowerOsNetworkInterfacesCall): the result is
    // the call site's mapped Dict<NetworkInterfaceInfo[]> shape, verified
    // structurally there — this entry only routes the dispatch.
    networkInterfaces: { fn: "os.networkInterfaces", params: [], result: VOID },
    // Special-cased too (lowerOsUserInfoCall): the call site's mapped
    // UserInfo record assembles field-by-field from scalar libCalls.
    userInfo: { fn: "os.userName", params: [], result: VOID },
  },
  crypto: {
    randomUUID: { fn: "crypto.randomUUID", params: [], result: STRING },
    // A real Buffer result. The composed randomBytes(n).toString(enc)
    // form KEEPS its one-libCall lowering (lowerCryptoComposedCall runs
    // first and the Buffer never materializes there); this entry covers
    // the bare calls and non-composed uses.
    randomBytes: { fn: "crypto.randomBytes", params: [F64], result: BYTES_U8 },
  },
  zlib: {
    // Buffer in, Buffer out, Node's default options; string inputs fence
    // per site (see the zlib special case in lowerBuiltinModuleCall).
    // cc.ts links the vendored zlib only when these appear on the IR.
    deflateSync: { fn: "zlib.deflateSync", params: [BYTES_U8], result: BYTES_U8 },
    inflateSync: { fn: "zlib.inflateSync", params: [BYTES_U8], result: BYTES_U8 },
  },
  url: {
    // fileURLToPath accepts a URL value OR a string — the call lowering
    // picks the libFn by the ARGUMENT's static type (see the special case
    // in lowerBuiltinModuleCall); the table entry carries the string form.
    fileURLToPath: { fn: "url.fileURLToPathStr", params: [STRING], result: STRING },
    pathToFileURL: { fn: "url.pathToFileURL", params: [STRING], result: URL_T },
  },
  child_process: {
    // spawnSync's and spawn's call completions are entirely special-cased
    // (an omitted args list completes to an empty string[]; spawnSync
    // accepts exactly { encoding: "utf8" } as options, spawn requires
    // exactly { stdio: "ignore" } — see lowerBuiltinModuleCall); the
    // entries carry the canonical shapes.
    spawnSync: { fn: "cp.spawnSync", params: [STRING, arrayOf(STRING)], result: SPAWNRES_T },
    spawn: { fn: "cp.spawn", params: [STRING, arrayOf(STRING)], result: CHILD_T },
    // execFileSync(file, args?, options?) and execSync(command, options?)
    // share the cp.execSync runtime entry (execSync sets the shell flag);
    // both call completions are special-cased in lowerBuiltinModuleCall.
    // The entries carry canonical shapes for the coverage/fence machinery.
    execFileSync: { fn: "cp.execSync", params: [STRING, arrayOf(STRING)], result: STRING },
    execSync: { fn: "cp.execSync", params: [STRING], result: STRING },
  },
  // node:util lowers through TWO paths, neither tabled here: promisify
  // only in the const-binding-over-execFile shape — recognized in
  // lowerVarDecl / collectGlobals BEFORE any call lowering runs — and
  // inspect/format/formatWithOptions through the util spoke
  // (inspect/: per-type synthesized traversal helpers,
  // compile-time format strings), which both dispatch paths try before
  // the member fence below.
  util: {},
  // node:string_decoder's surface is the StringDecoder CLASS — new/write/
  // end are special-cased (lowerNew + lowerStringDecoderMethodCall); no
  // function members exist to table.
  string_decoder: {},
  // node:querystring — the legacy query-string codec (NOT URLSearchParams;
  // the escaping and '+' rules differ). escape/unescape ride the table
  // path directly; parse and stringify are special-cased in
  // lowerBuiltinModuleCall (parse's result is the call site's mapped
  // ParsedUrlQuery dictionary — the networkInterfaces verification stance
  // — and its sep/eq/options complete there; stringify's object argument
  // crosses as a dyn value). decode/encode are Node's own aliases of
  // parse/stringify (`const decode = parse` in lib/querystring.js) and
  // route to the same special cases; the entries carry canonical shapes.
  querystring: {
    parse: { fn: "qs.parse", params: [STRING], result: VOID },
    decode: { fn: "qs.parse", params: [STRING], result: VOID },
    stringify: { fn: "qs.stringify", params: [DYN], result: STRING },
    encode: { fn: "qs.stringify", params: [DYN], result: STRING },
    escape: { fn: "qs.escape", params: [STRING], result: STRING },
    unescape: { fn: "qs.unescape", params: [STRING], result: STRING },
  },
  // node:readline: createInterface's options are entirely special-cased
  // (exactly { input: process.stdin, output?: process.stdout } — see
  // lowerBuiltinModuleCall); the entry carries the canonical shape. The
  // interface's question/close/on lower through
  // lowerReadlineMethodCall.
  readline: {
    createInterface: { fn: "rl.create", params: [BOOL, F64], result: F64 },
  },
  // node:net and node:http lower ENTIRELY through the server spoke
  // (server/ — every call shape is special-cased: closures, the
  // optional connect host, writeHead's literal headers); the member list
  // is NET_MODULE_FNS there. The modules still need keys here so future
  // table entries have a home, and so the "recognized module, unlowered
  // member" fence wording applies.
  net: {
    // The process-wide happy-eyeballs attempt budget: one runtime double
    // in the core unit (never links scr_net.c by itself), default 250ms
    // like Node's.
    getDefaultAutoSelectFamilyAttemptTimeout: { fn: "net.getAutoSelTimeout", params: [], result: F64 },
    setDefaultAutoSelectFamilyAttemptTimeout: { fn: "net.setAutoSelTimeout", params: [F64], result: VOID },
  },
  http: {},
  // node:tls and node:https ride the same spoke (tls.createServer's
  // options + secureConnection handler, https.createServer, and the
  // https client's rejectUnauthorized/ca options are all special-cased
  // in server/).
  tls: {},
  https: {},
  // node:dgram and node:dns lower ENTIRELY through the dgram spoke
  // (lower-dgram.ts — createSocket's option literal, dns.lookup's
  // options + callback, and the Socket method surface are all
  // special-cased); the keys exist for the same reason net/http's do.
  dgram: {},
  dns: {},
  // node:assert lowers ENTIRELY through the assert spoke (lower-assert.ts
  // — every call shape is special-cased: optional messages complete, the
  // comparisons pick per-type libCalls, deep equality synthesizes
  // helpers); the keys exist so unlowered members fence module-qualified
  // with the hints below.
  assert: {},
  "assert/strict": {},
  // node:test lowers ENTIRELY through the test spoke (lower-test.ts —
  // registrations, suites, hooks, the TestContext surface); the key
  // exists so unlowered members fence module-qualified.
  test: {},
  // node:stream/promises lowers through the stream spoke too
  // (stream/module-calls.ts — finished/pipeline's promise forms special-case
  // their stream arguments exactly like the callback forms); the key
  // exists so unlowered members fence module-qualified.
  "stream/promises": {},
  // node:stream/consumers rides the stream spoke as well (text/json/
  // buffer special-case their stream argument); arrayBuffer and blob
  // fence module-qualified with the pointed hints below — neither value
  // has a representation in a compiled binary.
  "stream/consumers": {},
  // node:timers/promises — the delay-only setTimeout and bare setImmediate
  // (void promises the shared timer heap settles). The arity completion
  // (omitted delay = Node's 1ms) and the value/options fences are
  // special-cased in lowerBuiltinModuleCall; these entries carry the
  // canonical shapes and route the dispatch.
  "timers/promises": {
    setTimeout: { fn: "tp.setTimeout", params: [F64], result: { kind: "promise", inner: VOID } },
    setImmediate: { fn: "tp.setImmediate", params: [], result: { kind: "promise", inner: VOID } },
  },
  // node:diagnostics_channel — the pub/sub core. channel() answers an f64
  // handle (types.ts maps Channel to F64); the subscriber arguments box
  // into the checked-dynamic tree (special-cased in lowerBuiltinModuleCall — the entries
  // carry canonical shapes and route the dispatch). The Channel method
  // surface lowers through lowerDcChannelMethodCall/lowerDcChannelProperty.
  diagnostics_channel: {
    channel: { fn: "dc.channel", params: [STRING], result: F64 },
    subscribe: { fn: "dc.subscribe", params: [STRING, DYN], result: VOID },
    unsubscribe: { fn: "dc.unsubscribe", params: [STRING, DYN], result: BOOL },
    hasSubscribers: { fn: "dc.hasSubscribers", params: [STRING], result: BOOL },
    // The string form's canonical shape; the collection form (an object
    // literal of five Channels) is special-cased in lowerBuiltinModuleCall.
    tracingChannel: { fn: "dc.tracingChannel", params: [STRING], result: F64 },
  },
};

/** ALTERNATE libCall spellings of tabled builtin members: lowerings the
 * dispatch special-cases around the table row (Buffer/fd/options forms,
 * the JS checked-validation variants) still ARE the member's surface —
 * the sidecar's determinism attestation demotes on them by prefix, so the
 * member's fence detector must witness them too (fencing one spelling
 * fences the operation, the trimLeft/trimStart rule). Keyed like
 * BUILTIN_MODULE_FNS; consumed by the fence taxonomy
 * (library/fence-eval.ts) and the attestation-parity test. */
export const BUILTIN_MODULE_FN_ALIASES: Record<string, Record<string, readonly IrLibFn[] | undefined> | undefined> = {
  fs: {
    // The Buffer form (no encoding), the fd forms (readFileSync(fd[,
    // "utf8"])), and the checked-dynamic encoding form.
    readFileSync: ["fs.readFileSyncBuf", "fs.readFileSyncBytes", "fs.readFileSyncDyn", "fs.readFdSync", "fs.readFdSyncBytes"],
    // The bytes-data form and the { mode } options form.
    writeFileSync: ["fs.writeFileSyncBytes", "fs.writeFileModeSync", "fs.writeFileExclModeSync"],
    // The { recursive, mode } option lowerings.
    mkdirSync: ["fs.mkdirModeSync", "fs.mkdirRecursiveSync", "fs.mkdirRecursiveModeSync"],
    // The { recursive, force } and maxRetries/retryDelay option lowerings.
    rmSync: ["fs.rmOptsSync", "fs.rmRetrySync"],
    // The { withFileTypes: true } Dirent form.
    readdirSync: ["fs.readdirTypesSync"],
    // The mode-argument forms (paperclip's stdlib batch 3).
    openSync: ["fs.openSyncMode"],
    copyFileSync: ["fs.copyFileExclSync"],
    // The JS-source validation-ladder variant (lowerFsLadderCall): the
    // real mkdtemp runs when the options leave utf8 semantics.
    mkdtempSync: ["fs.mkdtempSyncChk"],
    // lchmodSync is chmod's no-follow spelling, JS-ladder only (TypeScript
    // callers fence per site); the ladder runs the REAL lchmod on APPLE,
    // so the chmod fence witnesses it — fencing one spelling fences the
    // operation.
    chmodSync: ["fs.lchmodSyncChk"],
    // The two-argument listener form.
    watch: ["fs.watchCb"],
    // The { bigint: true } forms (lowerStatCall): one spelling for both,
    // its kind an argument.
    statSync: ["fs.statBig"],
    lstatSync: ["fs.statBig"],
  },
  "fs/promises": {
    // stat's { bigint: true } form shares lstat's spelling (lowerStatCall).
    stat: ["fsp.statBig"],
    // The Buffer form (no encoding).
    readFile: ["fsp.readFileBytes"],
    // The options form ({ mode?, flag?: "w" | "wx", encoding?: "utf8" }).
    writeFile: ["fsp.writeFileMode", "fsp.writeFileExclMode"],
  },
  crypto: {
    // The composed randomBytes(n).toString(enc) chain keeps its one-libCall
    // lowering (lowerCryptoComposedCall) — same surface, no Buffer.
    randomBytes: ["crypto.randomBytesToString"],
  },
  os: {
    // lowerOsUserInfoCall assembles the record from scalar libCalls.
    userInfo: ["os.userHomedir", "os.userShell"],
  },
};

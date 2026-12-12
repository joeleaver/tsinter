/* The builtin-module lookups: the module constants (BUILTIN_MODULE_CONSTS
 * and their win32 values), url's run-time-dispatching table, the bindings
 * of the function and constant tables (builtinModuleFnsOf,
 * builtinModuleFnOf, builtinModuleConstOf, ...), the fence-hint lookup,
 * and node:module's builtinModules list. */
import { BOOL, F64, IrExpr, STRING, URL_T, arrayOf } from "../../../ir/nodes.js";
import { BUILTIN_MODULE_FENCE_HINTS } from "./fence-hints.js";
import { type BuiltinModuleFn, PATH_HOST_MODULE_FNS, BUILTIN_MODULE_FNS } from "./module-fns.js";

/** Builtin-module CONSTANTS (value reads of named imports): each lowers to
 * a literal of its value's kind. The bare-module values that differ per OS
 * are chosen at run time (builtinModuleConstExprOf — Node's own platform
 * conditionals); the named namespaces answer THEIR platform's constants
 * everywhere. worker_threads/cluster carry the
 * main-thread truths: a compiled binary IS the main thread (no JS-engine
 * thread machinery) and never runs as a cluster worker (cluster forks the
 * node binary itself) — Node's own answers for a directly-run script. */
export const BUILTIN_MODULE_CONSTS: Record<string, Record<string, string | number | boolean | undefined> | undefined> = {
  path: { sep: "/", delimiter: ":" },
  "path/posix": { sep: "/", delimiter: ":" },
  "path/win32": { sep: "\\", delimiter: ";" },
  os: { EOL: "\n" },
  worker_threads: { isMainThread: true, threadId: 0 },
  cluster: { isPrimary: true, isMaster: true, isWorker: false },
};

/** The win32 values of the bare modules' constants: path's
 * constants ARE the path/win32 namespace's, and os.EOL is CRLF (Node's
 * `isWindows ? '\r\n' : '\n'`). */
const WIN32_CONSTS: Record<string, Record<string, string | number | boolean | undefined> | undefined> = {
  path: BUILTIN_MODULE_CONSTS["path/win32"],
  os: { EOL: "\r\n" },
};

/** url's "host" table (S118): pathToFileURL picks its flavor at run time. */
const URL_HOST_MODULE_FNS: Record<string, BuiltinModuleFn | undefined> = {
  fileURLToPath: { fn: "url.fileURLToPathStr", params: [STRING], result: STRING },
  pathToFileURL: { fn: "url.pathToFileURLHost", params: [STRING], result: URL_T },
};

/** BUILTIN_MODULE_FNS with the platform-conditional modules bound to the
 * run-time-dispatching tables (SEMANTICS.md S118): the module learns its OS
 * from the host. Fence wording is unaffected — callers keep naming the
 * module the source spelled. */
export function builtinModuleFnsOf(module: string): Record<string, BuiltinModuleFn | undefined> | undefined {
  if (module === "path") return PATH_HOST_MODULE_FNS;
  if (module === "url") return URL_HOST_MODULE_FNS;
  return ownEntry(BUILTIN_MODULE_FNS, module);
}

/** A builtin-module constant as an IR expression: the baked literal, or —
 * for a constant whose value is the OS's (path.sep, path.delimiter, os.EOL;
 * S118) — the posix or win32 value chosen at run time. undefined when the
 * member is no constant. */
export function builtinModuleConstExprOf(module: string, member: string, loc: { file: string; start: number; end: number }): IrExpr | undefined {
  const w = ownEntry(WIN32_CONSTS, module);
  const win = w ? ownEntry(w, member) : undefined;
  const posix = ownEntry(BUILTIN_MODULE_CONSTS, module);
  const pv = posix ? ownEntry(posix, member) : undefined;
  if (typeof win === "string" && typeof pv === "string" && win !== pv) {
    return { kind: "libCall", fn: "os.hostChoice", args: [builtinConstLit(pv, loc), builtinConstLit(win, loc)], type: STRING, loc };
  }
  const c = builtinModuleConstOf(module, member);
  return c !== undefined ? builtinConstLit(c, loc) : undefined;
}

/** Own-property lookup — the same test as own() (own.ts), duplicated
 * here while own() lived in lowerer.ts, which imports surfaces.ts (a
 * value import back would have cycled). The tables here are plain object literals keyed by USER-written
 * module/member names, so a bare index would also find Object.prototype
 * members ("toString", "constructor", "__proto__"). */
function ownEntry<T>(table: Record<string, T | undefined>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** One MEMBER's table entry, own-property-safe (`path.toString` must not
 * answer Object.prototype.toString as a BuiltinModuleFn). */
export function builtinModuleFnOf(module: string, member: string): BuiltinModuleFn | undefined {
  const mod = builtinModuleFnsOf(module);
  return mod ? ownEntry(mod, member) : undefined;
}

/** One member's fence hint, own-property-safe (a collision would print an
 * inherited function into the diagnostic text). */
export function builtinFenceHintOf(module: string, member: string): string | undefined {
  const mod = ownEntry(BUILTIN_MODULE_FENCE_HINTS, module);
  return mod ? ownEntry(mod, member) : undefined;
}

/** One BUILTIN_MODULE_CONSTS entry, own-property-safe — the posix value of
 * an OS-keyed constant (builtinModuleConstExprOf picks per OS at run time). */
export function builtinModuleConstOf(module: string, member: string): string | number | boolean | undefined {
  const mod = ownEntry(BUILTIN_MODULE_CONSTS, module);
  return mod ? ownEntry(mod, member) : undefined;
}

/** The IR literal of a builtin-module constant — one place so both value
 * paths (named-import bindings and namespace member reads) emit the same
 * kinds. */
export function builtinConstLit(value: string | number | boolean, loc: { file: string; start: number; end: number }): IrExpr {
  if (typeof value === "string") return { kind: "strLit", value, type: STRING, loc };
  if (typeof value === "number") return { kind: "numLit", value, type: F64, loc };
  return { kind: "boolLit", value, type: BOOL, loc };
}

/** node:module's builtinModules, BAKED — Node v24's exact list (verbatim
 * order: the bare names, then the node:-prefix-only tails), pinned to
 * the compat target rather than read from the COMPILING host's Node so
 * emitted programs are host-independent (the cache-identity contract).
 * Node ships one frozen singleton; each read here mints a fresh string
 * array — a divergence only mutation could observe, and mutating Node's
 * frozen array throws anyway. */
export const NODE_BUILTIN_MODULES_V24: readonly string[] = [
  "_http_agent", "_http_client", "_http_common", "_http_incoming",
  "_http_outgoing", "_http_server", "_stream_duplex", "_stream_passthrough",
  "_stream_readable", "_stream_transform", "_stream_wrap", "_stream_writable",
  "_tls_common", "_tls_wrap", "assert", "assert/strict", "async_hooks",
  "buffer", "child_process", "cluster", "console", "constants", "crypto",
  "dgram", "diagnostics_channel", "dns", "dns/promises", "domain", "events",
  "fs", "fs/promises", "http", "http2", "https", "inspector",
  "inspector/promises", "module", "net", "os", "path", "path/posix",
  "path/win32", "perf_hooks", "process", "punycode", "querystring",
  "readline", "readline/promises", "repl", "stream", "stream/consumers",
  "stream/promises", "stream/web", "string_decoder", "sys", "timers",
  "timers/promises", "tls", "trace_events", "tty", "url", "util",
  "util/types", "v8", "vm", "wasi", "worker_threads", "zlib",
  "node:sea", "node:sqlite", "node:test", "node:test/reporters",
];

/** The array-literal read of module.builtinModules — both value paths
 * (the named-import binding and the namespace member read) mint the
 * same fresh string[]. */
export function builtinModulesArrayLit(loc: { file: string; start: number; end: number }): IrExpr {
  return {
    kind: "arrayLit",
    elems: NODE_BUILTIN_MODULES_V24.map(
      (m): IrExpr => ({ kind: "strLit", value: m, type: STRING, loc }),
    ),
    type: arrayOf(STRING),
    loc,
  };
}

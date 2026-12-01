/* The Node builtins the island knows, and the ones it provides. */

/** Builtins the island provides shims for (scr_island.c). Both spellings
 * resolve to the canonical "node:" key. Subpath forms ("fs/promises") are
 * NOT shimmed unless listed here explicitly. */
export const SHIMMED_BUILTINS = new Set([
  "events", "path", "process", "fs", "child_process", "os",
  "diagnostics_channel", "module", "url", "tty", "util", "util/types",
  "buffer", "string_decoder", "crypto", "stream", "stream/promises",
  "stream/consumers", "stream/web", "fs/promises", "async_hooks",
  "readline", "path/posix", "path/win32", "assert", "assert/strict",
  "punycode", "querystring", "constants", "console", "timers",
  "timers/promises", "zlib",
  // The deprecated legacy module, kept loadable because @sentry/node (the
  // a crash reporter) requires it at load on every path while
  // only driving it on Node < 14.
  "domain",
  // Loadable with Node's surface, answers fenced AT THE CALL (through the
  // callback/promise, dns's error channel): proxy-agent's pac-resolver
  // requires dns whenever proxy env vars exist and only calls lookup when
  // a PAC proxy resolves.
  "dns",
  // The main-thread worker_threads surface (real in-process MessageChannel
  // ports, Worker fences at construction) and perf_hooks' performance —
  // undici requires both UNGUARDED at load.
  "worker_threads", "perf_hooks",
  // The socket tier (scr_net_island.c + the bootstrap's shims): http/https
  // are working CLIENTS over the socket units; net/tls load and fence
  // their socket surfaces loudly at the call (isIP and friends are real).
  "http", "https", "net", "tls",
  // Loadable with Node's surface: startupSnapshot answers for real (never
  // a snapshot build; the mutators throw Node's ERR_NOT_BUILDING_SNAPSHOT),
  // heap statistics are inert-but-typed, and the V8 serialization format
  // fences at the call. Prettier's bundled error helpers call
  // startupSnapshot.isBuildingSnapshot() on every CLI start.
  "v8",
]);

/** Node builtins importable WITHOUT the "node:" prefix — used to tell
 * "missing builtin shim" apart from "missing package" for bare specifiers.
 * ("node:"-prefixed specifiers are always builtins: the prefix cannot name
 * an npm package.) */
const KNOWN_BUILTINS = new Set([
  ...SHIMMED_BUILTINS,
  "assert", "async_hooks", "buffer", "cluster", "console", "constants",
  "crypto", "dgram", "diagnostics_channel", "dns", "domain", "http",
  "https", "http2", "inspector", "module", "net", "os", "perf_hooks",
  "punycode", "querystring", "readline", "repl", "stream",
  "string_decoder", "sys", "timers", "tls", "trace_events", "tty", "url",
  "util", "v8", "vm", "wasi", "worker_threads", "zlib",
]);

export function builtinKeyOf(specifier: string): string | null {
  if (specifier.startsWith("node:")) return specifier; // forced builtin
  const root = specifier.split("/")[0]!; // fs/promises → fs
  if (!KNOWN_BUILTINS.has(root)) return null;
  return `node:${specifier}`;
}

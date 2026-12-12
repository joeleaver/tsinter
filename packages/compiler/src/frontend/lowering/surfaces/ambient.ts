/* The ambient-authority surface (AMBIENT_SURFACE_FNS): one row per
 * stdlib or node-builtin surface, each projecting one surface-manifest
 * entry. */

/** Ambient surfaces lowered through DEDICATED code paths (no lowering-table
 * row): the Date compositions, perf_hooks' performance.now, and the process
 * global's ambient reads and authority calls. Each row projects one
 * surface-manifest entry — a permanent id. (The rows' libCall spellings
 * fed the legacy library mode's fence detector and determinism
 * attestation; both were deleted at N4 (native), and the spellings with
 * them.) */
export interface AmbientSurfaceRow {
  /** The manifest entry id (stable diff key — permanent API). */
  id: string;
  kind: "stdlib" | "node-builtin";
  /** Human-readable surface name (the manifest's `name`). */
  name: string;
  note?: string;
}

export const AMBIENT_SURFACE_FNS: readonly AmbientSurfaceRow[] = [
  {
    id: "node-builtin.os.hostChoice",
    kind: "node-builtin",
    name: "host OS constants (os.EOL, path.sep, path.delimiter, fs.constants.O_*)",
    note: "the run-time choice of a constant's value by the host OS on the wasm and wasm-native lanes (SEMANTICS.md S118)",
  },
  // ── the Date slice (lowerDateCall): Date.now/Date.UTC and the composed
  // new Date(...).getTime()/.toISOString() forms — the worked-example
  // "stdlib.date." family of the ask-5 spec.
  {
    id: "stdlib.date.now",
    kind: "stdlib",
    name: "Date.now",
    note: "the live clock; the zero-argument new Date() compositions read it too",
  },
  {
    id: "stdlib.date.UTC",
    kind: "stdlib",
    name: "Date.UTC",
    note: "the lowered call form takes 1 to 7 number arguments",
  },
  {
    id: "stdlib.date.getTime",
    kind: "stdlib",
    name: "Date.prototype.getTime",
    note: "the composed new Date(dateString).getTime() form; new Date().getTime() is stdlib.date.now's surface",
  },
  {
    id: "stdlib.date.getTimezoneOffset",
    kind: "stdlib",
    name: "Date.prototype.getTimezoneOffset",
    note: "the composed new Date(ms? | dateString).getTimezoneOffset() form; the host zone's offset",
  },
  {
    id: "stdlib.date.toISOString",
    kind: "stdlib",
    name: "Date.prototype.toISOString",
    note: "the composed new Date(ms?).toISOString() form",
  },
  // ── perf_hooks (lowerPerfHooksCall): the monotonic clock.
  {
    id: "node-builtin.perf_hooks.performance.now",
    kind: "node-builtin",
    name: "perf_hooks.performance.now",
    note: "the global performance object and the performance.now.bind(performance) function value reach the same clock",
  },
  // ── the process global's ambient reads and authority calls
  // (lowerProcessProperty/lowerProcessMethodCall — process is a
  // provenance-checked global here, not an importable module).
  {
    id: "node-builtin.process.env",
    kind: "node-builtin",
    name: "process.env",
    note: "reads, writes, deletes, and enumeration of the process environment (the process global)",
  },
  { id: "node-builtin.process.argv", kind: "node-builtin", name: "process.argv" },
  { id: "node-builtin.process.cwd", kind: "node-builtin", name: "process.cwd" },
  { id: "node-builtin.process.chdir", kind: "node-builtin", name: "process.chdir" },
  { id: "node-builtin.process.pid", kind: "node-builtin", name: "process.pid" },
  { id: "node-builtin.process.getuid", kind: "node-builtin", name: "process.getuid" },
  { id: "node-builtin.process.getgid", kind: "node-builtin", name: "process.getgid" },
  { id: "node-builtin.process.execPath", kind: "node-builtin", name: "process.execPath" },
  { id: "node-builtin.process.uptime", kind: "node-builtin", name: "process.uptime" },
  {
    id: "node-builtin.process.availableMemory",
    kind: "node-builtin",
    name: "process.availableMemory",
  },
  {
    id: "node-builtin.process.constrainedMemory",
    kind: "node-builtin",
    name: "process.constrainedMemory",
  },
  {
    id: "node-builtin.process.resourceUsage",
    kind: "node-builtin",
    name: "process.resourceUsage",
    note: "getrusage's 16 fields — every field read samples live machine state",
  },
  {
    id: "node-builtin.process.cpuUsage",
    kind: "node-builtin",
    name: "process.cpuUsage",
    note: "the plain-sample and previous-value diff forms are one surface",
  },
  {
    id: "node-builtin.process.threadCpuUsage",
    kind: "node-builtin",
    name: "process.threadCpuUsage",
    note: "the plain-sample and previous-value diff forms are one surface",
  },
  {
    id: "node-builtin.process.isTTY",
    kind: "node-builtin",
    name: "process.isTTY",
    note: "the isTTY read on process.stdin/stdout/stderr — one surface across the three streams",
  },
  {
    id: "node-builtin.process.columns",
    kind: "node-builtin",
    name: "process.columns",
    note: "the columns read on the process stdio streams (terminal geometry)",
  },
  {
    id: "node-builtin.process.kill",
    kind: "node-builtin",
    name: "process.kill",
    note: "the signal-name and signal-number forms are one surface",
  },
  {
    id: "node-builtin.process.umask",
    kind: "node-builtin",
    name: "process.umask",
    note: "the set and read forms are one surface (board #142)",
  },
  {
    id: "node-builtin.process.exit",
    kind: "node-builtin",
    name: "process.exit",
    note: "process.exit, the process._exiting flag read and the process.exitCode writes are one surface",
  },
  // ── the tls CA store (lowerTlsCaCall / lowerTlsRootCertificates): the
  // host's trust anchors, read and replaced. Dedicated paths, and
  // rootCertificates is a VALUE read with no call form at all, so none of
  // the three can hang off a lowering-table row. Split three ways rather
  // than folded into one "CA store" surface: a library author who denies
  // REPLACING the trust anchors is making a different decision from one
  // who denies reading them, and each Node spelling is the name they will
  // reach for when writing the fence.
  {
    id: "node-builtin.tls.getCACertificates",
    kind: "node-builtin",
    name: "tls.getCACertificates",
    note: "the per-type cached PEM bundle: 'default' and 'extra' additionally read NODE_EXTRA_CA_CERTS, 'system' the platform store",
  },
  {
    id: "node-builtin.tls.rootCertificates",
    kind: "node-builtin",
    name: "tls.rootCertificates",
    note: "the value read; answers the same bundled array as getCACertificates('bundled'), but fenced under its own id — the spelling an author writes",
  },
  {
    id: "node-builtin.tls.setDefaultCACertificates",
    kind: "node-builtin",
    name: "tls.setDefaultCACertificates",
    note: "replaces the default set and the client trust anchors for the rest of the process",
  },
];

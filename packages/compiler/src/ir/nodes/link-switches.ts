/* Link switches for the language and core runtime units: which optional
 * pieces a module needs (regex, copying, the island engine, fetch, process
 * events, EventEmitter, streams, embedded builtins and compressed npm
 * text, zlib, ieee754, diagnostics_channel, assert, dyn invoke and async,
 * inspect). */
import { RUNTIME_EMITTER_CLASS, RUNTIME_STREAM_CLASSES } from "./classes.js";
import type { IrLibFn } from "./lib-fn.js";
import type { IrModule } from "./module.js";

/** True when the module contains any regex construct — a regexLit /
 * regexIntrinsic node or a regex-typed slot anywhere. This is the link
 * switch that pulls scr_regex.c + the vendored libregexp into the binary
 * (cc.ts); regex-free programs keep the historical command line. A generic
 * JSON walk: `kind` discriminants live only on IR objects, so user string
 * VALUES can never false-positive. */
export function moduleUsesRegex(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const kind = (v as { kind?: unknown }).kind;
    if (kind === "regex" || kind === "regexLit" || kind === "regexIntrinsic") {
      found = true;
      return;
    }
    // The lre-backed case conversions live in scr_regex.c (libunicode's
    // case tables): they ride the same link switch as regex nodes.
    if (kind === "strIntrinsic") {
      const method = (v as { method?: unknown }).method;
      if (method === "toLowerCase" || method === "toUpperCase") {
        found = true;
        return;
      }
    }
    // RegExp.escape lives in scr_regex.c too (needing no engine — it
    // keeps the always-linked string TU out of hello-world's size class).
    if (kind === "libCall" && (v as { fn?: unknown }).fn === "regexp.escape") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains an intrinsic whose implementation lives
 * in scr_copying.c. This is the link switch that keeps the optional
 * Array-copying and typed-array bridge TU out of unrelated binaries. */
export function moduleUsesCopying(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; method?: unknown };
    if (
      node.kind === "arrIntrinsic" &&
      (node.method === "toReversed" ||
        node.method === "toSpliced" ||
        node.method === "with")
    ) {
      found = true;
      return;
    }
    if (
      node.kind === "bytesIntrinsic" &&
      (node.method === "toReversed" ||
        node.method === "with" ||
        node.method === "join" ||
        node.method === "toArray")
    ) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** The program reaches the dynamic island's engine at all (an island op,
 * an `__island_eval`/import, an island-backed value): its main must run
 * the event loop so engine jobs queued by an eval drain — and engine
 * rejections report — at the exit checkpoint even when the static program
 * itself has no async work (board #272; the wasm lane drains at every
 * checkpoint). */
export function moduleUsesIslandEngine(mod: IrModule): boolean {
  if (mod.embedded && mod.embedded.modules.length > 0) return true;
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (
      node.kind === "jsOp" || node.kind === "jsExit" || node.kind === "jsBridgePromise" ||
      node.kind === "jsView" || node.kind === "jsUnview" || node.kind === "jsViewOfClass" ||
      (typeof node.fn === "string" && node.fn.startsWith("island."))
    ) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod.functions);
  return found;
}

/** True when the embedded npm graph references fetch — the link switch
 * that pulls scr_fetch.c + its socket/tls/zlib dependencies into the binary (cc.ts) and
 * has the emitted main call scr_fetch_install. A word-boundary scan over
 * the embedded SOURCES, erring toward linking: a false positive costs one
 * dylib reference; a false negative would leave embedded code without the
 * global at runtime. Static builds and fetch-free graphs keep their exact
 * historical link lines. */
export function moduleUsesFetch(mod: IrModule): boolean {
  const embedded = mod.embedded;
  if (embedded && embedded.modules.some((m) => /\bfetch\b/.test(m.source))) return true;
  // USER-code fetch (the island-backed ambient): its lowering reads the
  // engine's fetch global — the same jsOp walk shape as moduleUsesZlib.
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; op?: unknown; name?: unknown };
    if (node.kind === "jsOp" && node.op === "globalGet" && node.name === "fetch") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** The libCall fns served by the OPTIONAL events unit (scr_events.c):
 * process signal/exit listeners and the piped-stdin surface. */
const PROCESS_EVENT_LIB_FNS: ReadonlySet<string> = new Set([
  "process.onSignal",
  "process.offSignal",
  "process.onExit",
  "process.offExit",
  "stdin.onData",
  "stdin.onEnd",
  "stdin.onError",
  "stdin.nextChunk",
  // node:readline rides the stdin unit (scr_readline.c links beside
  // scr_events.c under the same gate).
  "rl.create",
  "rl.question",
  "rl.close",
  "rl.onClose",
]);

/** True when the module uses the process-events surface — the link switch
 * that pulls scr_events.c into the binary and has the emitted main call
 * scr_events_install (cc.ts + emitter; the scr_regex/scr_fetch/scr_zlib
 * gating precedent). Event-free programs pay zero bytes and keep their
 * exact link line. Same generic-walk shape as moduleUsesRegex. */
export function moduleUsesProcessEvents(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && PROCESS_EVENT_LIB_FNS.has(node.fn)) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module uses the node:events EventEmitter surface — the
 * link switch that pulls scr_events_emitter.c into the binary (cc.ts; the
 * scr_events.c gating precedent, but pure data structure: no install, no
 * loop hooks). Two signals: the `%EventEmitter` class def rides the
 * module (any emitter-typed value or `extends EventEmitter` subclass
 * references it, and the emitted RC/trace helpers call scr_emitter_*),
 * or an emitter.* libCall survived (the defaultMaxListeners statics carry
 * no emitter-typed value). Emitter-free programs pay zero bytes and keep
 * their exact link line. */
export function moduleUsesEmitter(mod: IrModule): boolean {
  if ((mod.classes ?? []).some((c) => c.name === RUNTIME_EMITTER_CLASS)) return true;
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("emitter.")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the program touches the node:stream surface (scr_stream.c —
 * the moduleUsesEmitter story: the class defs ride the module whenever a
 * stream-typed value exists, and every stream libCall names its unit).
 * Stream programs always use the emitter unit too — the stream class
 * defs pull `%EventEmitter` through their base chain, so
 * moduleUsesEmitter answers true whenever this does. Stream-free
 * programs pay zero bytes and keep their exact link line. */
export function moduleUsesStream(mod: IrModule): boolean {
  if ((mod.classes ?? []).some((c) => RUNTIME_STREAM_CLASSES.has(c.name))) return true;
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (
      node.kind === "libCall" &&
      typeof node.fn === "string" &&
      (node.fn.startsWith("readable.") || node.fn.startsWith("writable.") ||
        node.fn.startsWith("duplex.") || node.fn.startsWith("transform.") ||
        node.fn.startsWith("passthrough.") ||
        node.fn === "stream.destroy" || node.fn === "stream.destroyAborted" ||
        node.fn === "stream.destroyErr" ||
        node.fn === "stream.prop" || node.fn === "stream.errored" ||
        node.fn === "sp.finished" || node.fn === "sp.pipeline" ||
        node.fn.startsWith("sc.") ||
        node.fn.startsWith("stream.set"))
    ) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the embedded npm graph has an edge into `builtin` — the
 * island shim needs the corresponding native bridge linked (zlib's is
 * the first; the emitted main installs it before any island entry). */
export function moduleEmbedsBuiltin(mod: IrModule, builtin: string): boolean {
  return mod.embedded !== undefined && mod.embedded.edges.some((e) => e.to === builtin);
}

/** Embedded module texts at least this long are DEFLATE-compressed into
 * the emitted C (emit-island.ts; each stays plain when deflate does not
 * shrink it) and inflated lazily by the island's module loader at first
 * load. Below it the zlib round trip cannot pay for itself. */
export const NPM_COMPRESS_MIN = 1024;

/** True when the emitted npm tables will carry compressed module text —
 * the SAME candidate test emit-island.ts compresses by, so driver/compile.ts's
 * zlib link switch and emitter.ts's inflater installation stay in
 * lockstep with the emission (a candidate whose deflate happens not to
 * shrink stays plain; the installed inflater is then just unused). */
export function moduleEmbedsCompressedNpm(mod: IrModule): boolean {
  return (
    mod.embedded !== undefined &&
    mod.embedded.modules.some(
      (m) => m.source.length >= NPM_COMPRESS_MIN || (m.esm ?? "").length >= NPM_COMPRESS_MIN,
    )
  );
}

/** True when the module contains any zlib libCall (the static lowering)
 * OR the embedded npm graph imports node:zlib (the island shim) — the
 * link switch that pulls scr_zlib.c + the vendored zlib into the binary
 * (cc.ts); zlib-free programs keep their exact link line. Same
 * generic-walk shape as moduleUsesRegex: `kind`/`fn` discriminants live
 * only on IR objects. */
export function moduleUsesZlib(mod: IrModule): boolean {
  if (moduleEmbedsBuiltin(mod, "node:zlib")) return true;
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("zlib.")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** The libCalls computed by V8's ieee754.cc (the Math transcendentals): on
 * the native lanes each calls scr_ieee754_<fn>, from the object cc.ts
 * compiles out of packages/runtime/vendor/v8-ieee754 (ensureIeee754Object). */
export const IR_IEEE754_FNS: ReadonlySet<IrLibFn> = new Set<IrLibFn>([
  "math.acos", "math.acosh", "math.asin", "math.asinh", "math.atan", "math.atanh",
  "math.atan2", "math.cbrt", "math.cos", "math.cosh", "math.exp", "math.expm1",
  "math.log", "math.log1p", "math.log2", "math.log10", "math.sin", "math.sinh",
  "math.tan", "math.tanh",
]);

/** True when the module calls one of IR_IEEE754_FNS -- the link switch for
 * the ieee754 object (cc.ts). Math-free binaries keep their exact link
 * line. Same walk shape as moduleUsesZlib. */
export function moduleUsesIeee754(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && IR_IEEE754_FNS.has(node.fn as IrLibFn)) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any dc.* libCall — the link switch that
 * pulls scr_dc.c (the diagnostics_channel registry and pub/sub) into the
 * binary (cc.ts). Channel-free binaries keep their exact size class.
 * Same walk shape as moduleUsesZlib. */
export function moduleUsesDc(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("dc.")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any assert libCall — the link switch
 * that pulls scr_assert.c into the binary (cc.ts). scr_regex.c calls the
 * assert throw/inspect helpers (assert.match lives there), so the regex
 * switch also pulls scr_assert.c; assert-free, regex-free binaries keep
 * the historical command line and size. Same walk shape as
 * moduleUsesZlib. */
export function moduleUsesAssert(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("assert.")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any dynInvoke node or dyn.defineProps
 * libCall — the link switch that pulls scr_dyn_invoke.c (the prototype-
 * method dispatch on dyn receivers, plus scr_dyn_display and
 * scr_dyn_define_props) into the binary (cc.ts; the assert gating
 * precedent — dispatch-free binaries keep their exact size class). Same
 * walk shape as moduleUsesZlib. */
export function moduleUsesDynInvoke(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "dynInvoke" || (node.kind === "libCall" && node.fn === "dyn.defineProps")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any insp libCall — the link switch that
 * pulls scr_inspect.c into the binary (cc.ts; the assert gating
 * precedent — inspect-free binaries keep the historical command line and
 * size class). Same walk shape as moduleUsesZlib. */
/** True when the module needs scr_async_dyn.c — the checked-dynamic
 * async surfaces (dyn-promise then/catch/finally reactions, await of a
 * dyn value, `new Promise(setImmediate)`, AsyncLocalStorage, the
 * unhandledRejection/warning process events). Also pulled by the
 * dynInvoke and dc gates (their TUs call into this one) — cc.ts. Same
 * walk shape as moduleUsesZlib. */
export function moduleUsesDynAsync(mod: IrModule): boolean {
  const fns = new Set([
    "async.awaitDyn", "timers.immediatePromise",
    "process.onUnhandledRejection", "process.offUnhandledRejection",
    "process.onRejectionHandled", "process.offRejectionHandled",
    "process.onWarning", "process.offWarning", "process.emitWarning",
    "als.new", "als.get", "als.run", "als.exitRun", "als.enterWith", "als.disable",
    "dc.chanBindStore", "dc.chanUnbindStore", "dc.chanRunStores",
  ]);
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown; type?: { kind?: unknown } };
    if (node.kind === "libCall" && typeof node.fn === "string" && fns.has(node.fn)) {
      found = true;
      return;
    }
    // A DYN-typed await reads through scr_await_dyn (the checked-dynamic tree-crossing
    // await lives in the gated TU) — promise<dyn> receivers' awaits and
    // the lifted then/catch helpers alike.
    if (node.kind === "awaitExpr" && node.type !== undefined && node.type.kind === "dyn") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

export function moduleUsesInspect(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("insp.")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/* Link switches for the Node platform surfaces (net, URLSearchParams,
 * querystring, fs.watch, node:test, dgram, http, http2, tls and its CA
 * store) and for the value kinds that pull in runtime units (symbols,
 * bigints, dyn and jsval values). */
import type { IrModule } from "./module.js";
import type { SrcLoc } from "./types.js";

/** True when the module contains any net libCall — the link switch that
 * pulls scr_net.c into the binary and has the emitted main call
 * scr_net_install (cc.ts + emitter; the scr_events gating precedent).
 * Net-free programs pay zero bytes and keep their exact link line. Same
 * generic-walk shape as moduleUsesZlib. */
export function moduleUsesNet(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn.startsWith("net.") || node.fn.startsWith("http.") ||
         node.fn.startsWith("tls.") || node.fn.startsWith("https.") ||
         node.fn.startsWith("http2."))) {
      // http/tls/https/http2 all ride ON net: their libCalls need scr_net.c
      // linked and installed too, so the net switch answers for every
      // server-family prefix.
      found = true;
      return;
    }
    // A net-family HANDLE TYPE anywhere in the IR (a global or local whose
    // initializing statement compiled to a runtime fence still carries the
    // type): its emitted release call needs the unit linked even when no
    // libCall survived the fencing.
    if (node.kind === "netServer" || node.kind === "netSocket" ||
        node.kind === "http2Session" || node.kind === "http2Stream" ||
        node.kind === "httpReq" || node.kind === "httpRes" ||
        node.kind === "httpClientReq" || node.kind === "secureCtx") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any sym.* libCall or a symbol-kind type
 * anywhere in the IR — the link switch that pulls scr_symbol.c into the
 * binary (cc.ts; the scr_net gating precedent — no install call, the
 * Symbol.for registry initializes lazily). The TYPE check matters like
 * net's: a symbol-typed local whose initializer compiled to a runtime
 * fence still emits release calls that need the unit linked. Symbol-free
 * programs pay zero bytes and keep their exact link line. */
export function moduleUsesSymbol(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("sym.")) {
      found = true;
      return;
    }
    if (node.kind === "symbol") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** The full stat record's keys: WasmGC-only like BigInt, refused on the
 * legacy lanes with it (SC3003). */
const LEGACY_REFUSED_FNS: ReadonlySet<string> = new Set(["fs.statBig", "fs.fstatBig", "fsp.statBig", "stats.big", "stats.isKind", "error.syscall", "error.errno", "fsp.open", "fsp.openNum", "fh.fd", "fh.close", "fh.stat", "fh.read", "fh.write", "fh.writeStr", "fh.writeFile", "fh.readFile", "fh.readFileStr", "fh.sync", "fh.chmod", "fh.truncate", "fs.renameSync", "fs.linkSync", "fs.symlinkSync", "fs.readlinkSync", "fs.fsyncSync", "fs.openSyncMode", "fs.copyFileExclSync", "stats.num"]);

/** The source location of the first bigint-carrying node (a bigint-kind
 * type or a big.* libCall) — the legacy C/LLVM lanes' SC3003 refusal
 * anchor — or null when the module has none. */
export function firstBigintSite(mod: IrModule): SrcLoc | null {
  let found: SrcLoc | null = null;
  const visit = (v: unknown, loc: SrcLoc | null): boolean => {
    if (v === null || typeof v !== "object") return false;
    if (Array.isArray(v)) return v.some((item) => visit(item, loc));
    const node = v as { kind?: unknown; fn?: unknown; loc?: SrcLoc };
    const here = node.loc !== undefined && typeof node.loc === "object" ? node.loc : loc;
    if (node.kind === "bigint" || node.kind === "fileHandle" || (node.kind === "libCall" && typeof node.fn === "string" && (node.fn.startsWith("big.") || LEGACY_REFUSED_FNS.has(node.fn)))) {
      found = here;
      return true;
    }
    return Object.keys(v).some((key) => key !== "loc" && visit((v as Record<string, unknown>)[key], here));
  };
  return visit(mod, null) ? found : null;
}

/** True when the module carries a bigint anywhere — a bigint-kind type or
 * a big.* libCall — the switch that gives the WasmGC lanes' dynamic world
 * its BIGINT kind's arms (dyn.ts), so a bigint-free module stays byte for
 * byte what it was. */
export function moduleUsesBigint(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "bigint" || (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("big."))) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module uses the URLSearchParams surface — sp.* libCalls,
 * the url.searchParams getter, or a searchParams-kind type anywhere on
 * the IR (a fenced statement can leave a typed local whose release call
 * still needs the unit linked) — the link switch that pulls
 * scr_url_params.c into the binary (the moduleUsesSymbol precedent: pure
 * data structure, no loop hooks, cross-compiles everywhere). sp-free
 * programs keep their exact link line; scr_url.c itself stays
 * always-linked and never references the unit. */
export function moduleUsesSearchParams(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn.startsWith("sp.") || node.fn === "url.searchParams")) {
      found = true;
      return;
    }
    if (node.kind === "searchParams") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module uses the node:querystring surface — the qs.*
 * libCalls that live in scr_qs.c (parse/stringify/unescape; qs.escape
 * emits the always-linked component encoder and deliberately does NOT
 * flip this switch) — the link switch that pulls scr_qs.c into the
 * binary (the moduleUsesSearchParams precedent: pure data transforms, no
 * loop hooks, cross-compiles everywhere). qs-free programs keep their
 * exact link line. Same generic-walk shape as moduleUsesZlib. */
/** True when any IR node in the module carries the checked-dynamic type —
 * whether a dyn value can exist at all (board #195: the native lanes'
 * caught-value ToString routes a thrown dyn value only then, so dyn-free
 * programs keep their exact output). */
export function moduleHasDynValues(mod: IrModule): boolean {
  return moduleHasTypeKind(mod, "dyn");
}

/** True when any IR node carries the island `jsval` type — the native
 * lanes link the island runtime (scr_island.c) then (board #195's caught
 * ToString routes a thrown island value through it). */
export function moduleHasJsvalValues(mod: IrModule): boolean {
  return moduleHasTypeKind(mod, "jsval");
}

function moduleHasTypeKind(mod: IrModule, kind: "dyn" | "jsval"): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const t = (v as { type?: unknown }).type;
    if (t !== null && typeof t === "object" && (t as { kind?: unknown }).kind === kind) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  for (const fn of mod.functions) visit(fn.body);
  return found;
}

export function moduleUsesQs(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn === "qs.parse" || node.fn === "qs.stringify" || node.fn === "qs.unescape")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any fs.watch/watcher.* libCall — the
 * link switch that pulls scr_watch.c into the binary and has the emitted
 * main call scr_watch_install (cc.ts + emitter; the scr_net gating
 * precedent). Watch-free programs pay zero bytes and keep their exact
 * link line. Same generic-walk shape as moduleUsesZlib. */
export function moduleUsesFsWatch(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn.startsWith("fs.watch") || node.fn.startsWith("watcher."))) {
      found = true;
      return;
    }
    // A watcher HANDLE TYPE left behind by a fenced statement still emits
    // scr_watcher_release — the unit must link.
    if (node.kind === "fsWatcher") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any test.* libCall or a testCtx handle
 * type — the link switch that pulls scr_test.c into the binary and has
 * the emitted main return scr_test_exit_code() after the loop drains
 * (cc.ts + emitter; the moduleUsesDgram shape). Test-free programs pay
 * zero bytes and keep their exact link line. */
export function moduleUsesNodeTest(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("test.")) {
      found = true;
      return;
    }
    // A TestContext HANDLE TYPE left behind by a fenced statement still
    // emits a release call — the unit must link (the dgram type story).
    if (node.kind === "testCtx") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any dgram.* or dns.* libCall — the
 * link switch that pulls scr_dgram.c into the binary and has the emitted
 * main call scr_dgram_install (cc.ts + emitter; the scr_net gating
 * precedent — dns.lookup lives in the same unit, so either prefix
 * answers). Dgram-free programs pay zero bytes and keep their exact link
 * line. Same generic-walk shape as moduleUsesZlib. */
export function moduleUsesDgram(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn.startsWith("dgram.") || node.fn.startsWith("dns."))) {
      found = true;
      return;
    }
    // A dgram HANDLE TYPE left behind by a fenced statement still emits a
    // release call — the unit must link (the moduleUsesNet type story).
    if (node.kind === "dgramSocket") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any http.* libCall — the link switch
 * that pulls scr_http.c into the binary (cc.ts; moduleUsesNet already
 * answers true for these, so scr_net.c comes along). */
export function moduleUsesHttpServer(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn.startsWith("http.") || node.fn.startsWith("tls.") || node.fn.startsWith("https.") ||
         node.fn.startsWith("http2."))) {
      // scr_tls.c calls into scr_http.c unconditionally (the https server
      // and client are the http ones over a transport), so any tls/https
      // use pulls the http unit too.
      found = true;
      return;
    }
    // An http-family HANDLE TYPE left behind by a fenced statement still
    // emits its release call — the unit must link (the moduleUsesNet type
    // story; secureCtx rides here because scr_tls.c calls into scr_http.c).
    if (node.kind === "httpReq" || node.kind === "httpRes" ||
        node.kind === "httpClientReq" || node.kind === "secureCtx") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** The legacy http2.* libCalls implemented by scr_http.c/scr_tls.c (the
 * allowHTTP1 compatibility slice) — they must NOT pull scr_http2.c, so
 * divergence-57 binaries keep their exact link line. */
const HTTP2_LEGACY_FNS = new Set([
  "http2.createSecureServer", "http2.createSecureServerSni",
  "http2.serverOnSessionError", "http2.streamNoop", "http2.streamUndefCall",
]);

/** True when the module uses the REAL h2 surface (scr_http2.c): any core
 * http2.* libCall, or an h2 handle type left behind by a fenced statement
 * (its emitted release call needs the unit — the moduleUsesNet story). */
export function moduleUsesHttp2(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        node.fn.startsWith("http2.") && !HTTP2_LEGACY_FNS.has(node.fn)) {
      found = true;
      return;
    }
    if (node.kind === "http2Session" || node.kind === "http2Stream") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any tls.* or https.* libCall — the link
 * switch that pulls scr_tls.c and the vendored mbedTLS archive into the
 * binary (cc.ts; moduleUsesNet and moduleUsesHttpServer already answer
 * true for these, so scr_net.c and scr_http.c come along). TLS-free
 * programs keep their exact link line and never build mbedTLS. */
export function moduleUsesTls(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" &&
        (node.fn.startsWith("tls.") || node.fn.startsWith("https.") ||
         node.fn.startsWith("http2."))) {
      found = true;
      return;
    }
    // A secureCtx HANDLE TYPE left behind by a fenced statement still
    // emits scr_secure_ctx_release — the unit must link.
    if (node.kind === "secureCtx") {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

/** True when the module contains any tlsca.* libCall — the link switch
 * for scr_tls_ca.c, the CA-store introspection unit (getCACertificates /
 * rootCertificates / setDefaultCACertificates). Deliberately SEPARATE
 * from moduleUsesTls: the unit is plain PEM-block bookkeeping, so a
 * program that only inspects the CA store never pulls mbedTLS. cc.ts
 * also compiles the unit whenever TLS itself links — scr_tls.c consults
 * the unit's default-set override for its trust anchors. */
export function moduleUsesTlsCa(mod: IrModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const node = v as { kind?: unknown; fn?: unknown };
    if (node.kind === "libCall" && typeof node.fn === "string" && node.fn.startsWith("tlsca.")) {
      found = true;
      return;
    }
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(mod);
  return found;
}

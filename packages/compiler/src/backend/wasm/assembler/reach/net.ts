/* Reachability prescans of the network surface: fetch, node:net,
 * node:http, TLS and crypto keys, and a server's close override. */
import type { WModule } from "../../statemachine.js";
import { reachableFunctionNames } from "./core.js";

/** #227: what of the fetch surface a reachable function reaches (the
 * island ops the front end lowers it to: jsOp globalGet "fetch" /
 * "AbortSignal"): "fetch" when fetch() itself is called (an event module
 * importing tsinter.fetch), "signal" when only the AbortSignal statics
 * are (the values, no import), else "none". */
export function fetchModuleReachable(mod: WModule): "none" | "signal" | "fetch" {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  let signal = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "jsOp" && rec["op"] === "globalGet" && rec["name"] === "fetch") {
        found = true;
        return;
      }
      if (rec["kind"] === "jsOp" && rec["op"] === "globalGet" && rec["name"] === "AbortSignal") signal = true;
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found ? "fetch" : signal ? "signal" : "none";
}

/** INC-29 U1: is this a NET MODULE — does any reachable function call a
 * node:net libCall that can start host I/O? Such a module imports
 * `netCall` (and `evPoll`) and exports `_loop` (abi.ts). Keyed on libCall
 * NODES (never a string literal that happens to spell a key), and the
 * three keys that never reach the host are left out: the attempt-budget
 * pair (a module global) and the runtime option-bag check (it always
 * throws). */
export function netModuleReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  const pure = new Set(["net.getAutoSelTimeout", "net.setAutoSelTimeout", "net.connectOptsChk"]);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" && rec["fn"].startsWith("net.") && !pure.has(rec["fn"])) {
        found = true;
        return;
      }
      // INC-29 U2: node:http is built over node:net's sockets (http.ts).
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" && rec["fn"].startsWith("http.")) {
        found = true;
        return;
      }
      // INC-29 U4: TLS sockets and servers are net's (tls.ts); UDP
      // sockets share its handle table and event source (dgram.ts).
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" &&
          ((isTlsKey(rec["fn"]) && !TLS_SOCKETLESS_KEYS.has(rec["fn"])) || rec["fn"].startsWith("dgram."))) {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** INC-29 U2: is this an HTTP MODULE — does any reachable function call a
 * node:http libCall? Such a module is a net module (netModuleReachable
 * counts the same keys) whose sockets and servers carry http.ts's fields. */
export function httpModuleReachable(mod: WModule): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      // INC-29 U4: node:https is node:http over TLS (http.ts, tls.ts).
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" && (rec["fn"].startsWith("http.") || rec["fn"].startsWith("https."))) {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** INC-29 U4: a libCall node anywhere in a reachable function whose
 * name `pred` accepts. */
export function libCallWhere(mod: WModule, pred: (fn: string, args: readonly unknown[]) => boolean): boolean {
  const reachable = reachableFunctionNames(mod);
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" && pred(rec["fn"], Array.isArray(rec["args"]) ? (rec["args"] as unknown[]) : [])) {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  for (const fn of mod.functions) {
    if (reachable.has(fn.name)) scan(fn.body);
  }
  return found;
}

/** INC-29 U4: a TLS key that needs the host's engine or stores (imports
 * tlsCall). Reading the bundled roots, getCACertificates('bundled' /
 * 'default') by literal, and setDefaultCACertificates are the module's
 * own data and never reach the host. */
export function tlsHostKey(fn: string, args: readonly unknown[]): boolean {
  if (!isTlsKey(fn)) return false;
  if (fn === "tlsca.root" || fn === "tlsca.set") return false;
  if (fn === "tlsca.get") {
    const a = args[0] as Record<string, unknown> | undefined;
    return !(a !== undefined && a["kind"] === "strLit" && (a["value"] === "bundled" || a["value"] === "default"));
  }
  return true;
}

/** A node:crypto key that draws randomness (imports `random`). */
export function isCryptoRandomKey(fn: string): boolean {
  return fn === "crypto.randomUUID" || fn === "crypto.randomBytes" || fn === "crypto.randomBytesToString";
}

/** INC-29 U4: a node:tls / node:https / CA-store key (tls.ts). */
export function isTlsKey(fn: string): boolean {
  return fn.startsWith("tls.") || fn.startsWith("https.") || fn.startsWith("tlsca.") || fn === "net.serverOnSecureConnection";
}

/** INC-29 U4: the TLS keys that never open a socket or a server. */
const TLS_SOCKETLESS_KEYS: ReadonlySet<string> = new Set([
  "tls.caCertsChk", "tls.createSecureContext", "tls.createSecureContextDyn", "tls.pemDyn",
  "tlsca.get", "tlsca.root", "tlsca.set",
]);

/** INC-29 U1: does any function set a net.Server's close override
 * (`server.close = fn`)? */
export function closeOverrideReachable(mod: WModule): boolean {
  let found = false;
  const scan = (node: unknown): void => {
    if (found) return;
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "libCall" && rec["fn"] === "net.serverSetCloseOverride") {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    }
  };
  scan(mod.functions);
  return found;
}

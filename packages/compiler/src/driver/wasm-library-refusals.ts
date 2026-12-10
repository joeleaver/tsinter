/* What a WasmGC library module may not contain. */

import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { wasmLibCapabilityDiag } from "../diagnostics/registry/wasm-library.js";
import type { IrModule, SrcLoc } from "../ir/nodes.js";
import type { WasmLibProfile } from "../library/wasm-profile.js";

/* ── library mode on the WasmGC lane ───────────────────────────────────────
 * docs/design/wasm-library-mode.md. The module exports the entry's
 * `export function`s (the profile's, when it has one) and imports the host
 * modules the program calls; everything else a program could reach outside
 * the module (a clock, entropy, the console, process, node:*) refuses by
 * name (SC4026): the closed import world. */

/** The wasm-level capabilities the closed import world refuses, by the
 * runtime import the module would otherwise need. */
export const WASMLIB_IMPORT_CAPABILITY: Record<string, [string, string]> = {
  now: ["a clock (Date.now, new Date(), performance.now, timers)", "game time comes in as export parameters (tick, dt)"],
  wallClock: ["the wall clock (Date.now, new Date())", "game time comes in as export parameters (tick, dt)"],
  seed: ["Math.random", "the randomness is the host's: a profile import with role \"random\" supplies it"],
  tzCall: ["the local time zone (Date's local-time methods)", "a module's answers must not depend on the machine it runs on"],
  hostStr: ["process (argv, env, cwd, platform, ...)", "a library module has no process"],
  hostNum: ["process (argv, env, cwd, platform, ...)", "a library module has no process"],
  exit: ["process.exit", "a library module has no process"],
  kill: ["process.kill", "a library module has no process"],
  chdir: ["process.chdir", "a library module has no process"],
  umask: ["process.umask", "a library module has no process"],
  fsCall: ["the file system (node:fs)", "the host owns every resource"],
  cpCall: ["child processes", "the host owns every resource"],
  evPoll: ["the event loop", "the host drives the module through its exports"],
  netCall: ["the network", "the host owns every resource"],
  tlsCall: ["TLS", "the host owns every resource"],
  random: ["crypto randomness (getRandomValues, randomUUID, randomBytes)", "the randomness is the host's: a profile import with role \"random\" supplies it"],
  sleep: ["blocking sleeps", "the host drives the module through its exports"],
  sigCall: ["signals", "a library module has no process"],
  watchCall: ["file watching", "the host owns every resource"],
  stdinCall: ["stdin", "a library module has no process"],
  fetch: ["fetch", "the host owns every resource"],
};

export const WASMLIB_KIND_RE = /^library:(?:import:(\w+)|(tla))$/;

/** Constructs refused in library mode before emission, found in the IR. */
export function wasmLibIrRefusals(mod: IrModule, profile: WasmLibProfile | null): ScrDiagnostic[] {
  const out: ScrDiagnostic[] = [];
  const seen = new Set<string>();
  const refuse = (cap: string, why: string, loc: SrcLoc): void => {
    if (seen.has(cap)) return;
    seen.add(cap);
    out.push(wasmLibCapabilityDiag(cap, why, loc));
  };
  const hasRandom = profile !== null && [...profile.imports.values()].some((t) => [...t.values()].some((s) => s.role === "random"));
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const n of node) walk(n);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const o = node as { kind?: unknown; name?: unknown; fn?: unknown; args?: unknown[]; loc?: SrcLoc };
    if (o.kind === "libCall" && o.fn === "console.builtin") {
      // A console call of a program that can put its own console on
      // globalThis (SEMANTICS.md S155): the builtin call it holds is never
      // emitted in library mode (the emitter stops by name there instead),
      // so only the swapped flag is code. Its arguments were bound before.
      walk(o.args?.[0]);
      return;
    }
    if (o.kind === "intrinsic" && (o.name === "console.log" || o.name === "console.error") && o.loc !== undefined) {
      refuse("the console", "a library module writes through its host's imports (a log import, or a console object the program puts on globalThis)", o.loc);
    }
    if (o.kind === "intrinsic" && o.name === "module.await" && o.loc !== undefined) {
      refuse("top-level await", "module evaluation must finish inside the first export call", o.loc);
    }
    if (o.kind === "libCall" && typeof o.fn === "string" && o.loc !== undefined) {
      const fn = o.fn;
      if (fn === "math.random" && !hasRandom) refuse("Math.random", "the randomness is the host's: a profile import with role \"random\" supplies it", o.loc);
      else if (fn === "date.now" || fn.startsWith("date.local")) refuse("the wall clock (Date.now, new Date())", "game time comes in as export parameters (tick, dt)", o.loc);
      else if (fn === "perf.now") refuse("performance.now", "game time comes in as export parameters (tick, dt)", o.loc);
      else if (fn === "timers.queueMicrotask") refuse("queueMicrotask", "not yet; a resolved promise's then() queues the same microtask", o.loc);
      else if (fn.startsWith("timers.")) refuse("timers (setTimeout, setInterval, setImmediate)", "the host drives the module through its exports; tick-driven waits are ordinary promises", o.loc);
      else if (fn.startsWith("process.") || fn.startsWith("stdout.") || fn.startsWith("stderr.")) refuse("process", "a library module has no process", o.loc);
      else if (fn === "island.eval") refuse("the dynamic engine", "a library module is static code only", o.loc);
    }
    for (const v of Object.values(o)) if (v !== null && typeof v === "object") walk(v);
  };
  for (const fn of mod.functions) walk(fn.body);
  for (const g of mod.globals ?? []) walk(g);
  return out;
}

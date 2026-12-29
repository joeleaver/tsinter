/* The wasm backend's refusal: an IR construct outside the current tier.
 * `kind` is a stable machine-readable tag ("stmt:switch", "expr:closure",
 * "global:string", "libCall:console.log", ...) — the differential harness
 * histograms the next increment's queue from it. Its OWN kind namespace,
 * disjoint from the LLVM backend's: the two tiers grow independently and
 * their histograms are never comparable, so nothing should ever join them.
 * Never catch-and-continue: any refusal aborts the whole module.
 *
 * There is no fallback lane to catch this: compile() surfaces every
 * refusal as diagnostic SC3001 naming the construct, on both WasmGC lanes
 * (wasm, and wasm-native, the default native build since N4).
 * Its own module so the emitter and the shape tables to come can both
 * throw it without an import cycle. */
import type { SrcLoc } from "../../ir/nodes.js";

/** A module with opened types (frontend/types/opened-types.ts) checks a dynamic
 * value into the plain record of one, which would lose the fields of a narrower
 * one. No refusal, and no part of the backend catches it: the driver builds the
 * program again without opened types (driver/kept-defaults-build.ts). */
export class OpenedCheck extends Error {
  constructor(readonly loc?: SrcLoc) {
    super("a dynamic value checked into an opened type could lose fields");
    this.name = "OpenedCheck";
  }
}

export class WasmUnsupportedError extends Error {
  constructor(
    readonly kind: string,
    readonly loc?: SrcLoc,
  ) {
    super(`the wasm backend does not support this construct yet (${kind})`);
    this.name = "WasmUnsupportedError";
  }
}

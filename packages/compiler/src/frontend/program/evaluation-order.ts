/* Node's evaluation order over the module edges, and the startup crash its
 * resolution phase reports. */

import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import * as ts from "../ts7/adapter.js";
import type { StartupCrash } from "./load-result.js";
import { makeCycleAdmission } from "./cycle-admission.js";
import type { ModuleEdges } from "./edge-scan.js";

export function evaluationOrder(
  program: ts.Program,
  entry: ts.SourceFile,
  { edges }: ModuleEdges,
  diags: ScrDiagnostic[],
): ts.SourceFile[] {
  // Node's evaluation order: depth-first postorder from the entry, each
  // module once, back-edges answered from the cache (a module already
  // evaluating is skipped) — which the guarded %init calls reproduce
  // exactly. Cycles are admitted only where Node's partially-initialized
  // semantics are UNOBSERVABLE (JS's partial-initialization is otherwise a
  // silent-misbehavior trap, so SC1016 stays for the rest):
  //  - a DIRECT SELF-IMPORT (the package self-name reference resolving to
  //    the importing module itself — Node's self-reference rule): the
  //    imported bindings alias the module's OWN top-level bindings with
  //    identical timing, evaluation happens once — always benign;
  //  - a back edge the shared admission engine (makeCycleAdmission)
  //    clears: the cheap per-edge rule (nothing binds, or only namespace
  //    objects bound to bare-statement uses — no read can hit TDZ or a
  //    stale slot) or the DECLARATION-ONLY INIT WINDOW analysis (the
  //    benign-cycle admission block: every module of the cycle's
  //    strongly-connected component has an inert top level and the
  //    closing edge's bindings are used only in deferred positions, so no
  //    read can execute before every member initialized).
  const cycleAdmissionReason = makeCycleAdmission(program, (sf) => edges.get(sf) ?? []);
  const order: ts.SourceFile[] = [];
  const state = new Map<ts.SourceFile, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (sf: ts.SourceFile): void => {
    state.set(sf, "visiting");
    stack.push(sf.fileName);
    for (const e of edges.get(sf) ?? []) {
      if (e.dep === sf) continue; // self-import: a Node cache hit, not a cycle
      const s = state.get(e.dep);
      if (s === "done") continue;
      if (s === "visiting") {
        // A back-edge: Node answers it from the cache (the module is
        // already evaluating) — benign exactly when nothing can observe
        // the partial initialization through this edge's bindings, by the
        // cheap per-edge rule or the declaration-only init window rule.
        const reason = cycleAdmissionReason(sf, e);
        if (reason !== null) {
          const cycleStart = stack.indexOf(e.dep.fileName);
          const cycle = [...stack.slice(cycleStart), e.dep.fileName].join(" → ");
          diags.push(
            unsupportedDiag(
              "SC1016",
              { file: e.dep.fileName, start: 0, end: 0 },
              `circular imports (${cycle}; ${reason})`,
            ),
          );
        }
        continue;
      }
      visit(e.dep);
    }
    stack.pop();
    state.set(sf, "done");
    order.push(sf);
  };
  visit(entry);
  return order;
}

export function resolutionCrash(
  entry: ts.SourceFile,
  { refusals, depPositions }: ModuleEdges,
  diags: ScrDiagnostic[],
): StartupCrash | null {
  // The startup crash Node's RESOLUTION phase reports: modules resolve
  // their request specifiers in source order, children linking depth-first
  // as each resolves (ModuleJob.syncLink) — a preorder walk over the
  // resolved edges, statement-interleaved, so the first refusal found here
  // is the one Node reports. Refusal candidates in modules the entry never
  // reaches keep their compile-fence fallback instead (Node never resolves
  // them). A found resolution crash wins over the CJS link check (cjs-link-check.ts):
  // Node's fetch/resolve phase runs before instantiate.
  let resolveCrash: StartupCrash | null = null;
  {
    const seen = new Set<ts.SourceFile>();
    const walk = (sf: ts.SourceFile): StartupCrash | null => {
      if (seen.has(sf)) return null;
      seen.add(sf);
      const steps: { pos: number; dep?: ts.SourceFile; crash?: StartupCrash }[] = [
        ...(depPositions.get(sf) ?? []),
        ...(refusals.get(sf) ?? []).map((r) => ({ pos: r.pos, crash: r.crash })),
      ].sort((a, b) => a.pos - b.pos);
      for (const step of steps) {
        if (step.crash !== undefined) return step.crash;
        if (step.dep !== undefined && step.dep !== sf) {
          const hit = walk(step.dep);
          if (hit !== null) return hit;
        }
      }
      return null;
    };
    resolveCrash = walk(entry);
    // The crash channel engages only for programs that OTHERWISE pass
    // preflight: when any other diagnostic already fails the build, every
    // refusal keeps its compile-fence fallback instead — the report names
    // each import's story rather than silently dropping edges whose crash
    // will never compile. (No reachable refusal → same: fallbacks only.)
    if (resolveCrash === null || diags.length > 0) {
      resolveCrash = null;
      for (const cands of refusals.values()) {
        for (const c of cands) if (c.fallback !== null) diags.push(c.fallback);
      }
    }
  }
  return resolveCrash;
}

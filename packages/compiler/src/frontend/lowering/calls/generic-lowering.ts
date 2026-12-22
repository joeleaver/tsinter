/* What one lowering does with the generic functions of a program's `any` and
 * `unknown` slots (GH #870), and what it found of them.
 *
 * A program is lowered as develop lowered it first, without them. Only one
 * that has such a slot is lowered again, with them, and that module is used
 * only as a whole (isWhole): were one literal to keep its function and
 * another to lose it, a program that compares the two would change
 * (SEMANTICS.md S165). */
import * as ts from "../../ts7/adapter.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { validateModule } from "../../../ir/validate/module.js";
import type { LowerResult } from "../lower-api.js";
import type { Lowerer } from "../lowerer.js";
import { locatedStops, nextGenericTwins, type GenericStops } from "./generic-any-value.js";

export class GenericLowering {
  /** The code a lowering without the functions handles differently from one
   * with them. */
  readonly sites = new Set<ts.Node>();
  /** Does an object lack a generic function, or a function a member of its
   * own, that something may miss? */
  lost = false;
  /** Is some function a stand-in that stops when it is called? */
  stopped = false;
  /** The functions whose value stops when called, and those both an `any`
   * slot and a typed one hold, after a pass that showed they are. */
  stops: GenericStops = new Map();
  twins: ReadonlySet<ts.Node> = new Set();

  /** `values`: do `any` slots take the functions? `mayStop`: may one be a
   * stand-in (the program did not compile without them)? */
  constructor(readonly values: boolean, readonly mayStop: boolean) {}

  /** Prepares the next round of this lowering after `L`'s, which gave
   * `result`; false when it was the last. */
  again(L: Lowerer, result: LowerResult): boolean {
    if (!this.values || this.lost || (this.stopped && !this.mayStop)) return false;
    if (result.module === null || validateModule(result.module).length > 0) {
      const stops = this.mayStop ? locatedStops(L, result, this.stops) : null;
      if (stops === null) return false;
      this.stops = stops;
      return true;
    }
    const twins = nextGenericTwins(L, this.twins);
    if (twins === null) return false;
    this.twins = twins;
    return true;
  }

  /** Is `result`, this lowering's, a program with every generic function its
   * slots take? None is left out and, where the program compiled without
   * them (`base`), nothing stops that did not stop there. */
  isWhole(result: LowerResult, base: LowerResult): boolean {
    if (result.module === null || this.lost) return false;
    if (this.mayStop) return true;
    const known = new Set(base.runtimeFences.map(fenceKey));
    return !this.stopped && result.runtimeFences.every((d) => known.has(fenceKey(d)));
  }

  /** May a lowering with the functions give what this one, without them,
   * did not? Not where a refusal has nothing to do with them. */
  mayGain(result: LowerResult): boolean {
    if (this.sites.size === 0) return false;
    if (result.module !== null) return true;
    const refusals = result.diagnostics.filter((d) => d.code !== INHERITED);
    return refusals.length > 0 && refusals.every((d) => [...this.sites].some((s) => overlaps(s, d)));
  }
}

/** "uses of 'x' inherit the blocker on its declaration": says nothing of its
 * own. */
const INHERITED = "SC2004";

function fenceKey(d: ScrDiagnostic): string {
  return `${d.code} ${d.loc.file} ${d.loc.start}`;
}

function overlaps(n: ts.Node, d: ScrDiagnostic): boolean {
  return n.getSourceFile().fileName === d.loc.file && d.loc.start < n.end && n.pos <= Math.max(d.loc.end, d.loc.start);
}

/** Do `any` slots take generic functions in this lowering? `site` is code
 * whose lowering depends on the answer. */
export function genericValuesOn(L: Lowerer, site: ts.Node): boolean {
  if (!L.generics.values) L.generics.sites.add(site);
  return L.generics.values;
}

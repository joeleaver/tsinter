/* The rounds a program with generic functions in `any` slots is lowered in
 * (GH #870; lower-entry.ts runs them). A round that refuses gives up some of
 * what those slots add, down to a program whose literals are all built from
 * their static types, as every one was before GH #870. */
import type * as ts from "../../ts7/adapter.js";
import type { LowerResult } from "../lower-api.js";
import type { Lowerer } from "../lowerer.js";
import { validateModule } from "../../../ir/validate/module.js";
import { refusedLiterals, type GenericsLeftOut } from "../exprs/object-literal-generic.js";
import { addStops, locatedStops, type GenericStops } from "./generic-any-value.js";

/** What a lowering does with the generic functions of `any` slots: which
 * stop when called, and which literals are built without them. */
export interface GenericRound {
  readonly stops: GenericStops;
  readonly leftOut: GenericsLeftOut;
}

/** What a lowering gives up though it builds: nothing, every function's
 * instance, or also every literal's generic members (LowerOptions). */
export type GenericGiveUp = "none" | "instances" | "literals";

/** The rounds, each giving up as little as may help. After one that refuses,
 * or whose module does not validate, the next
 *   1. stops the functions that a refusal lies in; for one that lies in a
 *      literal, stops the functions the literal holds, and where that does
 *      not help builds the literal (the innermost) without them;
 *   2. stops every function;
 *   3. builds every literal without generic members, with 1's stops;
 *   4. does both. No literal then differs from its static form, so a program
 *      that only its literals made refuse builds (SEMANTICS.md S165 (g)). */
export class GenericRounds {
  private located: GenericStops = new Map();
  private step = 1;
  /** The literals whose functions 1 has stopped. */
  private readonly tried = new Set<ts.Node>();
  round: GenericRound = { stops: this.located, leftOut: new Set() };

  constructor(private readonly giveUp: GenericGiveUp) {}

  /** The round after `round`, which gave `result`; null when it is the last. */
  next(L: Lowerer, result: LowerResult): GenericRound | null {
    const next = result.module !== null && validateModule(result.module).length === 0 ? this.afterBuilt(L, result) : this.afterRefused(L, result);
    if (next !== null) this.round = next;
    return next;
  }

  private afterBuilt(L: Lowerer, result: LowerResult): GenericRound | null {
    if (this.giveUp === "none") return null;
    const stops = addStops(L, result, this.round.stops);
    const literals = this.giveUp === "literals" && L.genericLiterals.size > 0;
    if (stops === null && !literals) return null;
    return { stops: stops ?? this.round.stops, leftOut: literals ? "all" : this.round.leftOut };
  }

  private afterRefused(L: Lowerer, result: LowerResult): GenericRound | null {
    const { stops, leftOut } = this.round;
    if (this.step === 1) {
      const more = locatedStops(L, result, this.located);
      if (more !== null) {
        this.located = more;
        return { stops: more, leftOut };
      }
      const refused = refusedLiterals(L, result);
      const again = [...refused].filter((n) => this.tried.has(n));
      for (const n of refused) this.tried.add(n);
      if (leftOut !== "all" && refused.size > 0) {
        const without = again.length === 0 ? leftOut : new Set([...leftOut, ...again]);
        const held = this.heldStops(L, result, without);
        if (without !== leftOut || held.size > stops.size) return { stops: held, leftOut: without };
        return this.afterRefused(L, result);
      }
      this.step = 2;
      const all = addStops(L, result, stops);
      if (all !== null) return { stops: all, leftOut };
    }
    if (this.step === 2) {
      this.step = 3;
      if (L.genericLiterals.size > 0) return { stops: this.located, leftOut: "all" };
    }
    const all = leftOut === "all" ? addStops(L, result, stops) : null;
    return all === null ? null : { stops: all, leftOut };
  }

  /** The stops of 1: those a refusal located, and the functions of the
   * literals tried and still built with them, each with its first reason. */
  private heldStops(L: Lowerer, result: LowerResult, leftOut: ReadonlySet<ts.Node>): GenericStops {
    const within = new Set([...this.tried].filter((n) => !leftOut.has(n)));
    const held = addStops(L, result, this.located, within) ?? this.located;
    return new Map([...held].map(([decl, why]) => [decl, this.round.stops.get(decl) ?? why]));
  }
}

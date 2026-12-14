/* FunctionLowering part: the suspension split: one await or yield
 * becomes a park, a state boundary and a resumption.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import type { IrStmt } from "../../../ir/nodes.js";
import { type WStmt, type WExpr, widenExpr } from "./wir.js";
import type { Suspension } from "./suspensions.js";
import { DISPATCH_LABEL, STATE_FIELD } from "./frame-names.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbSuspensionPart = {
  /* ── the suspension split ────────────────────────────────────────────── */

  /** `s` is the consuming statement (varDecl / assign / exprStmt /
   * return); `susp` is the suspension at the root of its value slot. */
  lowerSuspension(this: FunctionLowering, s: IrStmt, cur: number, susp: Suspension): number {
    const resumeState = this.newState();
    let resumed: WExpr | null = null;
    const reentry: WStmt[] = [];
    // How the suspending state ENDS. Every form but the module wait leaves
    // resume outright; that one only leaves when it actually parked, so it
    // ends by falling into its own resume state through the dispatch loop
    // (%state is already k) — no microtask turn for a settled dependency.
    let tail: WStmt = this.ret();

    // An exhaustive switch, not the if/else-if chain this used to be: a
    // bare trailing `else` type-checked here only by accident (the type
    // errors a missing arm produces are ordinary property-access errors
    // in that branch, not an exhaustiveness failure — there was no
    // `never`-check anywhere to trip). The `default` below is the guard;
    // adding a Suspension form without a case here is now a compile
    // error by construction, matching every other exhaustive dispatch in
    // this file (emitter.ts's `const rest: never = e` idiom).
    switch (susp.form) {
      case "moduleAwait": {
        const slot = this.awaitSlot(susp.dep.type);
        this.emit(cur, this.set(slot, susp.dep));
        this.emit(cur, ...this.saves(), this.set(STATE_FIELD, this.num(resumeState)), {
          kind: "%async.subscribeIfPending",
          promise: this.get(slot, susp.dep.type),
          frame: this.frameRef(),
          resume: this.resumeClosure(),
          loc: susp.loc,
        });
        tail = { kind: "continue", label: DISPATCH_LABEL, loc: susp.loc };
        reentry.push({ kind: "%async.rejectCheck", promise: this.get(slot, susp.dep.type), loc: susp.loc });
        break;
      }
      case "hop": {
        // susp.result is always null or a bare %awaited varRef — see the
        // three construction sites in lowering/exprs/expr-await.ts (classifySuspension's
        // own hop arm), no fourth shape exists. That is WHY reading it
        // here, after saves(), is safe: a varRef has no side effect to
        // lose, and the operand's real evaluation already ran inside
        // `before`, emitted above, before saves(). Structural, not merely
        // an artifact of emission order — a future frontend change that
        // let result be a CALL (or anything else with a side effect)
        // would need the same slot treatment await and yield use, and
        // this comment is the trip wire for that change to reckon with.
        this.emit(cur, ...susp.before);
        this.emit(cur, ...this.saves(), this.set(STATE_FIELD, this.num(resumeState)), {
          kind: "%async.hop",
          frame: this.frameRef(),
          resume: this.resumeClosure(),
          loc: susp.before[0]?.loc ?? this.loc,
        });
        resumed = susp.result;
        break;
      }
      case "await": {
        const node = susp.node;
        const slot = this.awaitSlot(node.value.type);
        this.emit(cur, this.set(slot, node.value));
        this.emit(cur, ...this.saves(), this.set(STATE_FIELD, this.num(resumeState)), {
          kind: "%async.subscribe",
          promise: this.get(slot, node.value.type),
          frame: this.frameRef(),
          resume: this.resumeClosure(),
          loc: node.loc,
        });
        reentry.push({ kind: "%async.rejectCheck", promise: this.get(slot, node.value.type), loc: node.loc });
        if (node.type.kind !== "void") {
          resumed = { kind: "%async.settled", promise: this.get(slot, node.value.type), type: node.type, loc: node.loc };
        }
        break;
      }
      case "awaitUnion": {
        const node = susp.node;
        const slot = this.awaitSlot(node.value.type);
        this.emit(cur, this.set(slot, node.value));
        this.emit(cur, ...this.saves(), this.set(STATE_FIELD, this.num(resumeState)), {
          kind: "%async.subscribeUnion",
          value: this.get(slot, node.value.type),
          promiseTag: node.promiseTag,
          frame: this.frameRef(),
          resume: this.resumeClosure(),
          loc: node.loc,
        });
        reentry.push({
          kind: "%async.rejectCheckUnion",
          value: this.get(slot, node.value.type),
          promiseTag: node.promiseTag,
          loc: node.loc,
        });
        if (node.type.kind !== "void") {
          resumed = {
            kind: "%async.settledUnion",
            value: this.get(slot, node.value.type),
            promiseTag: node.promiseTag,
            type: node.type,
            loc: node.loc,
          };
        }
        break;
      }
      case "yield": {
        // No event loop, no settled-dependency fast path: EVERY yield
        // suspends and returns — `tail` keeps its default (this.ret()).
        const node = susp.node;
        // The operand evaluates into its OWN frame slot BEFORE saves() —
        // mirroring "await"'s own `this.set(slot, node.value)` ahead of
        // its save block, for the identical reason: an operand with a
        // side effect of its own (`yield i++`) must have that effect
        // already landed in the local BY THE TIME saves() reads it.
        // Embedding node.value straight into %gen.suspend's own value
        // field (the pre-fix shape) evaluated it AFTER saves() had
        // already run — the side effect happened too late to be saved,
        // so a resumed generator restored the STALE pre-effect local and
        // `while (true) yield i++;` yielded the same element forever.
        // Found live during stage C (2454's Feed/#emit()/takeTwo(),
        // Node-measured "0+1@2" vs this pass's then-"0+0@0"), but the
        // bug is in stage A2c's own machinery, not this stage's own
        // scope — every yield site was exposed to it, this is just the
        // first program shape to combine a suspending loop with a
        // side-effecting yield operand. Mutation-checked below.
        const slot = node.value === null ? null : this.awaitSlot(node.value.type);
        if (slot !== null) this.emit(cur, this.set(slot, node.value!));
        this.emit(cur, ...this.saves(), this.set(STATE_FIELD, this.num(resumeState)), {
          kind: "%gen.suspend",
          gen: this.genRef(),
          // The RAW yieldT-typed operand, un-retagged (null for a bare
          // `yield;`) — see %gen.suspend's own doc comment for why the
          // pass never wraps this into V itself. Read back from the slot
          // above, never node.value again — re-embedding it here would
          // evaluate it a SECOND time, re-running any side effect (and,
          // for a non-stable expression, changing what value ships).
          value: slot === null ? null : this.get(slot, node.value!.type),
          loc: node.loc,
        });
        // NEXT falls through as a no-op; THROW/GENRET unwind into the
        // SAME per-iteration catch every other unwind already reaches
        // (%gen.injectCheck's own doc comment has the full three-way
        // story) — reentry order matters no differently than
        // rejectCheck's: it runs AFTER restore, BEFORE the resumed read,
        // exactly mirroring await's own reentry/resumed split below.
        reentry.push({ kind: "%gen.injectCheck", gen: this.genRef(), loc: node.loc });
        // nextT's "no value" spelling is the undefined-unit arm, not
        // `void` (generators.ts's GeneratorBuilder draws this exact
        // line for $gen's own `sent` field — mirrored here so the two
        // never drift apart on what "no sent slot" means).
        if (node.type.kind !== "undefinedT") {
          resumed = { kind: "%gen.sent", gen: this.genRef(), type: node.type, loc: node.loc };
        }
        break;
      }
      default: {
        // The never-check plus a LOUD, NAMED refusal — emitter.ts's own
        // idiom (its six `const rest: never = e; this.refuse(...)` sites),
        // not a bare compile-time-only assertNever: a future Suspension
        // form added here without a case declines this ONE function by
        // name (this.decline bails via AsyncBail, which
        // lowerResumableFunctions already catches and moves on from) —
        // never a hard crash of the whole compilation, matching "never
        // miscompile, refuse loudly" everywhere else in this file.
        const rest: never = susp;
        this.decline(`fn:async:unhandled-suspension-${(rest as Suspension).form}`);
      }
    }
    this.emit(cur, tail);

    this.emit(resumeState, ...this.restores(), ...reentry);
    switch (s.kind) {
      case "varDecl":
        if (resumed !== null) {
          this.emit(resumeState, { kind: "varDecl", localId: s.localId, init: widenExpr(resumed), loc: s.loc });
        }
        break;
      case "assign":
        if (resumed !== null) {
          this.emit(resumeState, { kind: "assign", localId: s.localId, value: widenExpr(resumed), loc: s.loc });
        }
        break;
      case "exprStmt":
        // The awaited value is discarded; the reject check above is the
        // whole observable effect.
        break;
      case "return":
        this.emit(resumeState, ...this.completeOrPark(resumeState, resumed === null ? null : widenExpr(resumed)));
        break;
      default:
        throw new Error(`async lowering: suspension under ${s.kind}`);
    }
    return resumeState;
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    lowerSuspension: (typeof smbSuspensionPart)["lowerSuspension"];
  }
}

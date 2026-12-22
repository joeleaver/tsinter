/* FunctionLowering part: state linearization: new states, the nearest
 * protection, emitting into and jumping between states, lowering a
 * statement list, and the return and jump rewrites.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import type { IrStmt } from "../../../ir/nodes.js";
import { type WStmt, widenBody } from "./wir.js";
import { anyNode, hasSuspension, hasReturn, isTerminator } from "./predicates.js";
import { escapes } from "./box-sites.js";
import { classifySuspension, rootOf } from "./suspensions.js";
import { DISPATCH_LABEL, LEAVE_LABEL, STATE_FIELD } from "./frame-names.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbStatesPart = {
  /* ── state linearization ─────────────────────────────────────────────── */

  newState(): number {
    this.states.push([]);
    const region = this.regions[this.regions.length - 1];
    const finallyRegion = this.finallyRegions[this.finallyRegions.length - 1];
    this.handlerOf.push(region?.handler ?? -1);
    this.finallyOf.push(finallyRegion?.entry ?? -1);
    this.handlerSeq.push(region?.seq ?? -1);
    this.finallySeq.push(finallyRegion?.seq ?? -1);
    return this.states.length - 1;
  },

  /** Which protection a real exception (THROW) reaches FIRST from `state`:
   * whichever of handlerOf/finallyOf has the HIGHER (more recently
   * pushed, so more deeply nested) seq wins; the one that's absent (-1)
   * never wins over a present one; "none" when neither is set.
   *
   * THE LOAD-BEARING INVARIANT, verified by the reviewer's own pre-read
   * (round 3) and restated here because it is what makes a bare integer
   * comparison equivalent to "which is nested inside the other": all
   * three `regions`/`finallyRegions` push sites live inside `lowerTry`,
   * and `lowerTry` runs as one DFS pre-order walk over the source's own
   * nesting — every push happens exactly when that walk first descends
   * into the region it opens, every pop when it leaves. A future region
   * KIND (if one is ever added) preserves this invariant only by pushing
   * at ITS OWN "just descended into this protection" point and popping
   * at ITS OWN "just left it" point — anything that pushes early, pops
   * late, or batches multiple pushes out of the walk's own order breaks
   * the comparison silently. The verification also confirmed the
   * INTRA-STATEMENT order for a full try/catch/finally specifically:
   * finally pushes before its own handler (so the handler is more
   * recently pushed, hence nearer, for that try's own body states — JS's
   * catch-before-finally rule, unaffected by this round), and the
   * handler pops before the catch body lowers while the finally pops
   * only after — exactly what `lowerTry`'s own header comment already
   * described, now cross-checked against the seq numbers themselves
   * rather than only against the region-stack shape. RETURN and GENRET
   * never call this method — see `protectionSeq`'s doc comment for why
   * they only ever consult `finallyOf` directly, and genretRouting's own
   * doc comment for why calling `nearestOf` there specifically would be
   * a real miscompile, not a redundant-but-harmless check. */
  nearestOf(state: number): "handler" | "finally" | "none" {
    const hSeq = this.handlerSeq[state] ?? -1;
    const fSeq = this.finallySeq[state] ?? -1;
    if (hSeq < 0 && fSeq < 0) return "none";
    return hSeq > fSeq ? "handler" : "finally";
  },

  emit(state: number, ...stmts: WStmt[]): void {
    this.states[state]!.push(...stmts);
  },

  /** Jump to state `n` and re-enter the dispatch loop. */
  goto(n: number): WStmt[] {
    return [this.set(STATE_FIELD, this.num(n)), { kind: "continue", label: DISPATCH_LABEL, loc: this.loc }];
  },

  /** Lower a statement list into `cur`; answers the state control falls
   * through to, or null when every path out of the list terminated. */
  lowerList(body: IrStmt[], cur: number): number | null {
    let at: number | null = cur;
    for (const s of body) {
      if (at === null) break; // unreachable tail
      at = this.lowerStmt(s, at);
    }
    return at;
  },

  lowerStmt(this: FunctionLowering, s: IrStmt, cur: number): number | null {
    if (s.kind === "return") {
      const susp = s.value === null ? null : classifySuspension(s.value);
      if (susp !== null) return this.lowerSuspension(s, cur, susp);
      if (this.leavesWithAny(s.value, cur)) return this.lowerAnyLeave(s.value, cur);
      this.emit(cur, ...this.parkReturn(s), ...this.completeOrPark(cur, s.value));
      return null;
    }
    if (s.kind === "break" || s.kind === "continue") {
      const target = this.resolveJump(s.kind, s.label);
      this.emit(cur, ...this.goto(target));
      return null;
    }
    const crosses = this.returnCrossesFinally(s, cur);
    if (crosses && s.kind === "forOf") {
      // A for-of cannot be exploded as itself: an array one takes the
      // same index-based `for` a suspending one is desugared to; any other
      // iterable keeps the finally-crossing return refused by name.
      if (s.iterable.type.kind !== "array" || hasSuspension(s)) this.decline("fn:async:return-in-finally");
      const [arrDecl, forNode] = this.desugarArrayForOf(s);
      this.emit(cur, arrDecl);
      return this.lowerStmt(forNode, cur);
    }
    if (!hasSuspension(s) && !escapes(s) && !crosses) {
      // Kept verbatim — but a `return` nested inside it still has to
      // settle the promise instead of leaving the caller's value behind.
      this.emit(cur, hasReturn(s) ? this.rewriteReturns(s) : s);
      // Syntactic on purpose: an over-conservative "not terminated" only
      // costs a dead statement after the state, never correctness.
      return isTerminator(s) ? null : cur;
    }

    switch (s.kind) {
      case "varDecl":
      case "assign":
      case "exprStmt":
        return this.lowerSuspension(s, cur, classifySuspension(rootOf(s))!);
      case "if":
        return this.lowerIf(s, cur);
      case "while":
        return this.lowerWhile(s, cur);
      case "doWhile":
        return this.lowerDoWhile(s, cur);
      case "for":
        return this.lowerFor(s, cur);
      case "switch":
        return this.lowerSwitch(s, cur);
      case "block":
        return s.labels?.[0] === LEAVE_LABEL ? this.lowerLeave(s, cur) : this.lowerBlock(s, cur);
      case "tryCatch":
        return this.lowerTry(s, cur);
      default:
        // A construct with a jump out of it that the pass cannot explode
        // (for-of); suspensions inside it already refused during the
        // eligibility scan. Forked on genType like every other census
        // name in this file — the hardcoded "fn:async:" prefix used to
        // fire here for a generator's escaping switch too, before switch
        // got its own case above; kept forked now for whatever kind
        // reaches this default next.
        return this.decline(
          this.linearizationRefusal(`fn:async:jump-out-of-${s.kind.toLowerCase()}`, `fn:generator:jump-out-of-${s.kind.toLowerCase()}`),
        );
    }
  },

  /** Does a `return` inside `s` have to run a finally before it completes?
   * Yes when a finally the linearization owns encloses this state
   * (finallyOf[cur]), or when `s` itself holds a finally-bearing try with
   * a return in it. Such a statement is never kept verbatim: a verbatim
   * return settles through rewriteReturns BEFORE any finally runs (the
   * settle is observable — a finally that throws can no longer reject,
   * and a microtask it schedules runs after the settled value's
   * reactions), and under a linearized finally it leaves resume without
   * reaching the finally's states at all (board #173). Exploding the
   * statement instead routes every return through completeOrPark, which
   * parks the value — evaluated before the finally — and runs the
   * finally first. Lifted closures are separate functions, so a return
   * inside one never makes its enclosing statement cross anything. */
  returnCrossesFinally(s: IrStmt, cur: number): boolean {
    if (!hasReturn(s)) return false;
    if ((this.finallyOf[cur] ?? -1) >= 0) return true;
    return anyNode(s, (rec) => rec["kind"] === "tryCatch" && rec["finallyBody"] !== null && hasReturn(rec));
  },

  resolveJump(kind: "break" | "continue", label: string | undefined): number {
    for (let i = this.jumps.length - 1; i >= 0; i--) {
      const j = this.jumps[i]!;
      if (label !== undefined) {
        if (!j.labels.includes(label)) continue;
        if (kind === "break") return j.breakState;
        if (j.continueState !== null) return j.continueState;
        continue;
      }
      if (kind === "break" && j.breakable) return j.breakState;
      if (kind === "continue" && j.continueState !== null) return j.continueState;
    }
    // The validator guarantees source jumps resolve, and every construct
    // enclosing an exploded one is itself exploded — so an unresolved jump
    // here is a pass bug, not a program shape.
    throw new Error(`async lowering: unresolved ${kind} in "${this.fn.name}"`);
  },

  /** `return` inside a statement kept verbatim: splice the settle in
   * ahead of it, in place, everywhere it appears. Reached only for a
   * statement whose returns cross no finally (returnCrossesFinally). */
  rewriteReturns(s: IrStmt): WStmt {
    const list = (body: IrStmt[]): IrStmt[] => widenBody(body.flatMap((st) => rewriteOne(st)));
    const rewriteOne = (st: IrStmt): WStmt[] => {
      if (st.kind === "return") return [...this.parkReturn(st), ...this.completion(st.value)];
      if (!hasReturn(st)) return [st];
      switch (st.kind) {
        case "if":
          return [{ ...st, then: list(st.then), else_: st.else_ === null ? null : list(st.else_) }];
        case "while":
        case "doWhile":
        case "block":
        case "forOf":
          return [{ ...st, body: list(st.body) }];
        case "for":
          return [{ ...st, body: list(st.body) }];
        case "switch":
          return [{ ...st, cases: st.cases.map((c) => ({ ...c, body: list(c.body) })) }];
        case "tryCatch":
          return [
            {
              ...st,
              tryBody: list(st.tryBody),
              catchBody: st.catchBody === null ? null : list(st.catchBody),
              finallyBody: st.finallyBody === null ? null : list(st.finallyBody),
            },
          ];
        default:
          // A `return` can only live in a statement LIST, so every kind
          // that reports one is a container handled above. Refuse rather
          // than assume if the IR ever grows one this pass has not met.
          return this.decline(`fn:async:return-in-${st.kind.toLowerCase()}`);
      }
    };
    const out = rewriteOne(s);
    if (out.length !== 1) throw new Error("async lowering: kept statement expanded");
    return out[0]!;
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    newState: (typeof smbStatesPart)["newState"];
    nearestOf: (typeof smbStatesPart)["nearestOf"];
    emit: (typeof smbStatesPart)["emit"];
    goto: (typeof smbStatesPart)["goto"];
    lowerList: (typeof smbStatesPart)["lowerList"];
    lowerStmt: (typeof smbStatesPart)["lowerStmt"];
    returnCrossesFinally: (typeof smbStatesPart)["returnCrossesFinally"];
    resolveJump: (typeof smbStatesPart)["resolveJump"];
    rewriteReturns: (typeof smbStatesPart)["rewriteReturns"];
  }
}

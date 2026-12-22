/* FunctionLowering part: exploded control flow: if, while, do-while,
 * for, switch, try and block statements that hold a suspension,
 * lowered into states.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import type { IrStmt } from "../../../ir/nodes.js";
import { widenBody } from "./wir.js";
import { hasSuspension } from "./predicates.js";
import { escapes } from "./box-sites.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbControlFlowPart = {
  /* ── exploded control flow ───────────────────────────────────────────── */

  lowerIf(s: Extract<IrStmt, { kind: "if" }>, cur: number): number {
    const thenS = this.newState();
    const elseS = this.newState();
    const joinS = this.newState();
    this.emit(cur, {
      kind: "if",
      cond: s.cond,
      then: widenBody(this.goto(thenS)),
      else_: widenBody(this.goto(elseS)),
      loc: s.loc,
    });
    const a = this.lowerList(s.then, thenS);
    if (a !== null) this.emit(a, ...this.goto(joinS));
    const b = this.lowerList(s.else_ ?? [], elseS);
    if (b !== null) this.emit(b, ...this.goto(joinS));
    return joinS;
  },

  lowerWhile(s: Extract<IrStmt, { kind: "while" }>, cur: number): number {
    const headS = this.newState();
    const bodyS = this.newState();
    const exitS = this.newState();
    this.emit(cur, ...this.goto(headS));
    this.emit(headS, {
      kind: "if",
      cond: s.cond,
      then: widenBody(this.goto(bodyS)),
      else_: widenBody(this.goto(exitS)),
      loc: s.loc,
    });
    this.jumps.push({
      labels: s.labels ?? [],
      loop: true,
      breakable: true,
      breakState: exitS,
      continueState: headS,
    });
    const end = this.lowerList(s.body, bodyS);
    this.jumps.pop();
    if (end !== null) this.emit(end, ...this.goto(headS));
    return exitS;
  },

  lowerDoWhile(s: Extract<IrStmt, { kind: "doWhile" }>, cur: number): number {
    const bodyS = this.newState();
    const condS = this.newState();
    const exitS = this.newState();
    this.emit(cur, ...this.goto(bodyS));
    this.jumps.push({
      labels: s.labels ?? [],
      loop: true,
      breakable: true,
      breakState: exitS,
      // `continue` in a do-while lands at the CONDITION, not the top.
      continueState: condS,
    });
    const end = this.lowerList(s.body, bodyS);
    this.jumps.pop();
    if (end !== null) this.emit(end, ...this.goto(condS));
    this.emit(condS, {
      kind: "if",
      cond: s.cond,
      then: widenBody(this.goto(bodyS)),
      else_: widenBody(this.goto(exitS)),
      loc: s.loc,
    });
    return exitS;
  },

  lowerFor(s: Extract<IrStmt, { kind: "for" }>, cur: number): number {
    if (s.init !== null) this.emit(cur, s.init);
    const headS = this.newState();
    const bodyS = this.newState();
    const updS = this.newState();
    const exitS = this.newState();
    this.emit(cur, ...this.goto(headS));
    this.emit(
      headS,
      ...(s.cond === null
        ? this.goto(bodyS)
        : [
            {
              kind: "if" as const,
              cond: s.cond,
              then: widenBody(this.goto(bodyS)),
              else_: widenBody(this.goto(exitS)),
              loc: s.loc,
            },
          ]),
    );
    this.jumps.push({
      labels: s.labels ?? [],
      loop: true,
      breakable: true,
      breakState: exitS,
      // `continue` in a for runs the UPDATE first.
      continueState: updS,
    });
    const end = this.lowerList(s.body, bodyS);
    this.jumps.pop();
    if (end !== null) this.emit(end, ...this.goto(updS));
    // A captured head variable (`for (let i ...)` with a closure over i):
    // each iteration gets a FRESH binding holding a copy of the previous
    // one, and the UPDATE mutates the fresh binding — the emitter's own
    // verbatim `for` does exactly this for a loop it emits whole. A
    // `varDecl` of the boxed local reading its own current value is that
    // copy (the boxed varDecl mints the new box; the read goes through
    // the old one). `continue` lands here too.
    if (s.init !== null && s.init.kind === "varDecl" && this.loopBoxIds.has(s.init.localId)) {
      const l = this.locals.find((x) => x.id === (s.init as { localId: string }).localId)!;
      this.emit(updS, {
        kind: "varDecl",
        localId: l.id,
        init: { kind: "varRef", localId: l.id, type: l.type, loc: s.loc },
        loc: s.loc,
      });
    }
    if (s.update !== null) this.emit(updS, s.update);
    this.emit(updS, ...this.goto(headS));
    return exitS;
  },

  /** `switch` — the ONE construct this pass splits by reusing its own
   * source shape as the dispatch, rather than building new comparison
   * logic: `disc` and every `test` carry over VERBATIM, in source order,
   * so the emitter's already-correct f64/bool/string comparison and
   * laziness (a test after the matching one never evaluates) apply
   * unchanged — the split only replaces each case's BODY with a `goto`
   * into a dedicated new state. A source switch with no `default` gets a
   * SYNTHETIC trailing `{test: null, body: goto(exitS)}` arm: falling out
   * of the wasm-level switch construct in the split world does not reach
   * "whatever comes after" the way it would in un-split code (there is no
   * "after" in the same state) — without this arm, "no match, no default"
   * would silently stall instead of reaching exitS. Caught at design time,
   * mutation-checked below.
   *
   * FALLTHROUGH (including a real, mid-list `default`, and stacked case
   * labels with empty bodies) comes for free from `lowerList`'s own
   * contract: a non-null return means the list fell through, so chaining
   * `goto(next case's state)` after each case's own end reproduces it
   * exactly, IN SOURCE ORDER — the default's own STATE sits at its own
   * source position in that chain like any other case, so a middle
   * default falls through into whatever follows it textually, exactly as
   * Node does; only the LAST case's fall-through lands at exitS.
   *
   * `break` binds to the switch (scopeFor's own `{loop:false,
   * breakable:true}`); `continue` does not — `continueState: null` lets
   * `resolveJump` walk past this switch to the enclosing loop unchanged
   * (the pass-through rule). Both need the switch's OWN `labels`, not a
   * hardcoded `[]` — a labeled break naming this switch must bind HERE,
   * not to whatever outer construct happens to share a jump target. */
  lowerSwitch(s: Extract<IrStmt, { kind: "switch" }>, cur: number): number {
    const exitS = this.newState();
    const hasDefault = s.cases.some((c) => c.test === null);
    const caseStates = s.cases.map(() => this.newState());
    const dispatchCases = s.cases.map((c, i) => ({
      test: c.test,
      body: widenBody(this.goto(caseStates[i]!)),
    }));
    if (!hasDefault) dispatchCases.push({ test: null, body: widenBody(this.goto(exitS)) });
    this.emit(cur, { kind: "switch", disc: s.disc, cases: dispatchCases, loc: s.loc });

    this.jumps.push({
      labels: s.labels ?? [],
      loop: false,
      breakable: true,
      breakState: exitS,
      continueState: null,
    });
    let prevEnd: number | null = null;
    for (let i = 0; i < s.cases.length; i++) {
      if (prevEnd !== null) this.emit(prevEnd, ...this.goto(caseStates[i]!));
      prevEnd = this.lowerList(s.cases[i]!.body, caseStates[i]!);
    }
    this.jumps.pop();
    if (prevEnd !== null) this.emit(prevEnd, ...this.goto(exitS));
    return exitS;
  },

  /** A try/catch (no finally) a suspension crosses, or (stage B) a
   * try/catch/finally or catchless try/finally one does. What makes an
   * exception ROUTE is the region stack, open only while the try body
   * (and, with a finally, the catch body too) is lowered — see the
   * header's TRY/CATCH section for the no-finally mechanism, and its
   * stage-B ADDITION for how a finally's own region nests around it.
   *
   * STAGE B shape: the finally's own region opens BEFORE either the try
   * or catch body lowers and stays open across BOTH — a throw from
   * inside catch still has to run the SAME finally (JS: a finally
   * always runs, whether or not a catch handled anything first; the
   * catch body is not protected by its own try's CATCH, but it IS
   * protected by that try's FINALLY). The handler (if a catch exists)
   * opens only around the try body, nested inside. Every path that
   * would otherwise leave the try/catch pair for the join — normal
   * fall-through from either body — detours through the finally
   * (parkNormal) instead. The finally body itself lowers OUTSIDE both
   * regions: nothing protects a finally from its own exceptions except
   * whatever encloses the WHOLE try statement, which is exactly right —
   * a throw inside it propagates PAST this try entirely, correctly
   * "replacing" whatever was parked (parkThrow/completeOrPark/
   * genretRouting's own doc comments have the "why no explicit
   * clearing" argument: control simply never reaches reraisePending). */
  lowerTry(this: FunctionLowering, s: Extract<IrStmt, { kind: "tryCatch" }>, cur: number): number | null {
    if (s.finallyBody === null) {
      if (s.catchBody === null) {
        // Structurally unreachable (the validator's own grammar: a
        // catchless try always has a finally) — a defensive decline
        // rather than an assumption.
        this.decline("fn:async:jump-out-of-trycatch");
      }
      // Created with the region still CLOSED: the catch body is not
      // protected by its own try, and the join is past the region
      // entirely.
      const handlerState = this.newState();
      const joinState = this.newState();
      this.catchBindings.set(handlerState, s.catchLocalId);
      this.regions.push({ handler: handlerState, seq: this.protectionSeq++ });
      // The try body opens a state of its own — `cur` may already hold
      // the statements that ran before the try, which this handler must
      // not cover (the header's first ordering fact).
      const bodyState = this.newState();
      this.emit(cur, ...this.goto(bodyState));
      const tried = this.lowerList(s.tryBody, bodyState);
      this.regions.pop();
      if (tried !== null) this.emit(tried, ...this.goto(joinState));
      const caught = this.lowerList(s.catchBody, handlerState);
      if (caught !== null) this.emit(caught, ...this.goto(joinState));
      return joinState;
    }

    if (!hasSuspension(s) && escapes(s)) {
      // (A non-suspending finally-bearing try reaches here for a crossing
      // `return` — returnCrossesFinally — and linearizes like any other.)
      // A break/continue leaves this finally-bearing try without
      // anything inside it suspending — running the finally on the way
      // out needs jump-routing stage B has not built (the design
      // report's own named, accepted gap). A NAMED refusal, never a
      // silent miscompile: the census keeps naming exactly this shape,
      // same as before stage B existed at all.
      this.decline("fn:async:jump-out-of-trycatch");
    }

    const finallyEntry = this.newState();
    const joinState = this.newState();
    this.finallyRegions.push({ entry: finallyEntry, seq: this.protectionSeq++ });

    let handlerState: number | null = null;
    if (s.catchBody !== null) {
      handlerState = this.newState();
      this.catchBindings.set(handlerState, s.catchLocalId);
      // Pushed AFTER the finally, above: for a full try/catch/finally the
      // catch is nested INSIDE the finally's own protection (this
      // method's own header comment), so its seq is correctly higher —
      // nearestOf() sees the catch as nearer for this try body's states,
      // matching JS (an exception in the try body hits ITS OWN catch
      // first, not the finally).
      this.regions.push({ handler: handlerState, seq: this.protectionSeq++ });
    }
    const bodyState = this.newState();
    this.emit(cur, ...this.goto(bodyState));
    const tried = this.lowerList(s.tryBody, bodyState);
    if (handlerState !== null) this.regions.pop();
    if (tried !== null) this.emit(tried, ...this.parkNormal(finallyEntry));

    if (handlerState !== null) {
      const caught = this.lowerList(s.catchBody!, handlerState);
      if (caught !== null) this.emit(caught, ...this.parkNormal(finallyEntry));
    }

    this.finallyRegions.pop();
    const before = ++this.finallysLowered;
    this.finallyBodies++;
    const finallyEnd = this.lowerList(s.finallyBody, finallyEntry);
    this.finallyBodies--;
    // A finally inside this one's body parks completions of its own.
    if (this.finallysLowered > before) this.keepPending(finallyEntry, finallyEnd);
    if (finallyEnd !== null) this.emit(finallyEnd, ...this.reraisePending(finallyEnd, joinState));

    return joinState;
  },

  lowerBlock(s: Extract<IrStmt, { kind: "block" }>, cur: number): number {
    const bodyS = this.newState();
    const exitS = this.newState();
    this.emit(cur, ...this.goto(bodyS));
    this.jumps.push({
      labels: s.labels ?? [],
      loop: false,
      breakable: false,
      breakState: exitS,
      continueState: null,
    });
    const end = this.lowerList(s.body, bodyS);
    this.jumps.pop();
    if (end !== null) this.emit(end, ...this.goto(exitS));
    return exitS;
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    lowerIf: (typeof smbControlFlowPart)["lowerIf"];
    lowerWhile: (typeof smbControlFlowPart)["lowerWhile"];
    lowerDoWhile: (typeof smbControlFlowPart)["lowerDoWhile"];
    lowerFor: (typeof smbControlFlowPart)["lowerFor"];
    lowerSwitch: (typeof smbControlFlowPart)["lowerSwitch"];
    lowerTry: (typeof smbControlFlowPart)["lowerTry"];
    lowerBlock: (typeof smbControlFlowPart)["lowerBlock"];
  }
}

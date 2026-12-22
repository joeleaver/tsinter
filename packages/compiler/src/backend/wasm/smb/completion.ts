/* FunctionLowering part: completions: settling or parking the frame, a
 * generator's return exit and its routing through finally blocks, the
 * parked throw and normal completions, the handler dispatch, the
 * finally's re-raise, and the fall-through.
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import { type IrExpr, type IrStmt, type SrcLoc, BOOL, CAUGHT, F64 } from "../../../ir/nodes.js";
import { type WStmt, type WExpr, widenBody, widenExpr } from "./wir.js";
import {
  PROMISE_FIELD,
  PENDING_KIND_FIELD,
  PENDING_PREFIX,
  PENDING_VALUE_FIELD,
  PENDING_EXC_FIELD,
  PENDING_NORMAL,
  PENDING_RETURN,
  PENDING_THROW,
  PENDING_GENRET,
  PENDING_DELEGATE,
  PENDING_DELEGATE_FIELD,
  PENDING_LEAVE,
} from "./frame-names.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbCompletionPart = {
  /** Fulfil my own completion channel with `value` and leave resume —
   * `%async.settle` a promise, or (increment 19, stage A2c) `%gen.complete`
   * a generator's `$gen.out`/state=DONE. One genType branch at the top,
   * not two duplicated shapes: both channels share the identical "void
   * body still runs its (dropped) value expression" rule below, so only
   * the completion OP itself differs, never the surrounding logic. */
  completion(value: IrExpr | null): WStmt[] {
    const out: WStmt[] = [];
    if (value?.kind === "asyncDelegate") {
      return [
        { kind: "%async.delegate", promise: this.get(PROMISE_FIELD, this.promiseType), executor: widenExpr(value.executor), settles: value.type, loc: value.loc },
        this.ret(),
      ];
    }
    const settle = (v: WExpr | null, loc: SrcLoc): WStmt =>
      this.genType !== null
        ? { kind: "%gen.complete", gen: this.genRef(), value: v, loc }
        : { kind: "%async.settle", promise: this.get(PROMISE_FIELD, this.promiseType), value: v, loc };
    if (this.fn.returnType.kind === "void") {
      // A void `return f()` still has to RUN f(); only its (absent) value
      // is dropped.
      if (value !== null) out.push({ kind: "exprStmt", expr: value, loc: value.loc });
      out.push(settle(null, this.loc));
    } else {
      // value can legitimately be null here too (a non-void function's
      // return site with no operand is not this pass's business to
      // second-guess — settle()/%gen.complete's own `value: WExpr | null`
      // shape already carries it through unchanged, matching the
      // pre-existing behavior this branch always had).
      out.push(settle(value === null ? null : widenExpr(value), value?.loc ?? this.loc));
    }
    out.push(this.ret());
    return out;
  },

  /** GH #677: a `return` carrying `park` (a generator body whose return
   * channel is VOID — frontend gen-dropped-returns.ts) writes the parked
   * value at the return site itself, ahead of its completion or finally
   * detour: a pending return re-dispatched after a finally carries no
   * park, so the last `return` that RAN decides. */
  parkReturn(s: IrStmt & { kind: "return" }): WStmt[] {
    if (s.park === undefined) return [];
    if (this.genType === null) throw new Error("smb bug: a parked return outside a generator");
    const value = s.park === null || s.park === "self" ? s.park : widenExpr(s.park);
    return [{ kind: "%gen.park", gen: this.genRef(), value, loc: s.loc }];
  },

  /** Stage B: `completion()`'s own front door for a `return` reached
   * during the REAL linearization walk (lowerStmt's own return case,
   * and lowerSuspension's resumed continuation for `return await x`/
   * `return yield x`) — NOT for `rewriteReturns`' rewrite of a `return`
   * nested inside a construct kept VERBATIM, which stays on plain
   * `completion()` unconditionally. That is sound only because a
   * statement whose return crosses ANY finally is never kept verbatim
   * (lowerStmt's returnCrossesFinally explodes it, INC-27 U4): a
   * verbatim settle runs BEFORE a verbatim finally, and a verbatim
   * return under a linearized finally would leave resume without
   * running it at all (board #173).
   *
   * `state` is the CURRENTLY-LOWERING state (whatever `cur`/`resumeState`
   * this return's own statements are being emitted into) — its
   * `finallyOf` entry, fixed the moment that state was created
   * (newState's own read of the live finallyRegions stack), says
   * whether a finally still has to run before this return can complete
   * for real. No open region: identical to `completion(value)`. */
  completeOrPark(state: number, value: IrExpr | null): WStmt[] {
    const entry = this.finallyOf[state] ?? -1;
    if (entry < 0) return this.completion(value);
    this.pendingFields();
    const out: WStmt[] = [];
    if (value?.kind === "asyncDelegate") {
      // The executor waits in the frame; the finally's own end calls it.
      this.pendingDelegate(value.executor.type);
      out.push(this.set(PENDING_DELEGATE_FIELD, widenExpr(value.executor)), this.set(PENDING_KIND_FIELD, this.num(PENDING_DELEGATE)));
      out.push(...this.goto(entry));
      return out;
    }
    if (this.fn.returnType.kind === "void") {
      // Same "run it for the effect, the value itself has nothing to
      // park" rule completion()'s own void branch already applies.
      if (value !== null) out.push({ kind: "exprStmt", expr: widenExpr(value), loc: value.loc });
    } else if (value !== null) {
      out.push(this.set(PENDING_VALUE_FIELD, widenExpr(value)));
    }
    out.push(this.set(PENDING_KIND_FIELD, this.num(PENDING_RETURN)));
    out.push(...this.goto(entry));
    return out;
  },

  /** The TRUE final GENRET completion — no finally left to run. Promote
   * $gen.retPark into `out`, mark DONE (generator-only; called from
   * BOTH catchArm's own sentinel prologue/bare-default AND a finally's
   * own GENRET re-raise, whichever turns out to be the LAST stop). */
  genretExit(): WStmt[] {
    return [
      {
        kind: "%gen.complete",
        gen: this.genRef(),
        value:
          this.fn.returnType.kind === "void"
            ? null
            : { kind: "%gen.retPark", gen: this.genRef(), type: this.fn.returnType, loc: this.loc },
        loc: this.loc,
      },
      this.ret(),
    ];
  },

  /** GENRET's own routing AT a given state: complete for real if
   * nothing encloses it, or park+detour into whatever finally does — the
   * SAME choice a handler group's sentinel prologue and a finally's own
   * GENRET re-raise both have to make. GENRET never needs a value write
   * here: it already lives in $gen.retPark, untouched either way.
   *
   * TRAP FOR A FUTURE READER, mandated at this exact site (round 3's
   * pre-read): this method reads `finallyOf[state]` directly, NEVER
   * `nearestOf(state)` — do not "simplify" it to use nearestOf just
   * because catchArm's own grouping now computes nearestOf right next to
   * every genretRouting call and the two LOOK interchangeable there. They
   * are not. `nearestOf` answers "handler or finally, whichever a REAL
   * EXCEPTION reaches first" — a question that only makes sense because a
   * thrown value genuinely CAN be caught by either. A `.return(v)`
   * completion is never caught by a handler, full stop; a `return`
   * statement never triggers a catch block reached from the same
   * position. The moment a state's nearest protection is a handler
   * (nearestOf would say "handler") while `finallyOf[state]` is STILL
   * non-negative (a finally further out, past that handler), swapping in
   * `nearestOf` here would wrongly treat the handler as GENRET's own
   * destination — genretExit()'s "nothing encloses it" branch (or a
   * detour to the WRONG place) instead of the correct behavior: skip the
   * handler entirely (GENRET was never going there) and detour into the
   * finally exactly as this method already does. */
  genretRouting(state: number): WStmt[] {
    const entry = this.finallyOf[state] ?? -1;
    if (entry < 0) return this.genretExit();
    this.pendingFields();
    return [this.set(PENDING_KIND_FIELD, this.num(PENDING_GENRET)), ...this.goto(entry)];
  },

  /** An uncaught real exception's routing at a state covered by a
   * finally but no handler: park it into `%pending.exc` and detour.
   * `caught` is the routing table's OWN `excRef` (buildResume's single
   * `EXC_LOCAL` binding) — NOT a fresh read of the exception cell: by
   * the time ANY of catchArm()'s switch cases run (this one included),
   * the enclosing `guarded` tryCatch's generic catch prologue has
   * ALREADY built `excRef` from the cell AND unconditionally cleared it
   * (`case "tryCatch"`'s own `catch (e)` handling, emitter.ts — the
   * clear runs whether or not a binding was requested, right before
   * `catchBody` — catchArm()'s own switch — is ever reached). A second
   * read of the cell at that point sees only the clear, not the
   * exception: this was a real, shipped bug (an earlier `%async
   * .excSnapshot` op tried exactly that "read the cell directly" shape,
   * always observed a drained cell at its one and only call site here,
   * and silently manufactured an empty completion — no crash, no wrong
   * VALUE even, just a THROW park whose payload was NORMAL/nothing,
   * which reraisePending's own restore-and-return then propagated as
   * "nothing pending" instead of the real exception). `excRef` sidesteps
   * the whole hazard: it is already the correct, already-built snapshot,
   * the SAME one `%gen.excIsGenret`'s read uses one line above this
   * call, so reusing it needs no new read of anything. No separate drain
   * op is needed either — the SAME tryCatch prologue that built `excRef`
   * already cleared the cell unconditionally, before catchArm's switch
   * (and so before this method) ever runs; parkThrow has nothing left to
   * drain. The finally's own re-raise (THROW kind, reraisePending)
   * restores the parked snapshot into the cell immediately before
   * returning (`%async.pendingUnwind`'s own doc comment) — never
   * `rethrow`, which reads a per-invocation LOCAL a wasm catch clause
   * bound, gone by the time a suspending finally's re-raise runs in its
   * own, later, separate resume call. A NEW throw from inside the
   * finally still needs no special handling to "replace" this park: it
   * fills the cell itself and routes through the ordinary table,
   * diverting control away from ever reaching the re-raise at all. */
  parkThrow(entry: number, caught: WExpr): WStmt[] {
    this.pendingFields();
    return [
      this.set(PENDING_EXC_FIELD, widenExpr(caught)),
      this.set(PENDING_KIND_FIELD, this.num(PENDING_THROW)),
      ...this.goto(entry),
    ];
  },

  /** Bind (if any), save every live local to the frame, and jump to
   * `handler`'s own state — the exact operation BOTH catchArm's own
   * per-group body (a state whose nearest enclosing protection IS this
   * handler) and reraisePending's THROW arm (round 3's F1 fix: a
   * re-raise that has exhausted every enclosing finally and finds this
   * handler next) need, identically; only WHERE the caught value comes
   * from differs — catchArm's own freshly-caught `excRef`, or
   * reraisePending's frame-resident `%pending.exc` read — so `caught` is
   * a parameter, the same shape `parkThrow` already established. Uses
   * `goto()` (a LABELED continue to the dispatch loop), not a bare
   * `break`: catchArm's OWN switch happens to sit directly in the loop
   * body, where a break and a labeled continue coincide, but
   * reraisePending's switch is nested inside a STATE's own body inside
   * the states switch — a bare break there would only exit reraisePending's
   * own switch and fall through into wasm's OWN case-fallthrough
   * behavior, landing in whatever the NEXT case happens to be, never the
   * dispatch loop. `goto()`'s labeled continue is what NORMAL/RETURN
   * already use from this exact nesting depth (reraisePending's own
   * first two cases), proven safe; this reuses the same mechanism rather
   * than inventing a second "jump to a state" idiom that only works one
   * level deep. */
  dispatchToHandler(handler: number, caught: WExpr): WStmt[] {
    const binding = this.catchBindings.get(handler) ?? null;
    return [
      ...(binding === null ? [] : [{ kind: "assign" as const, localId: binding, value: widenExpr(caught), loc: this.loc }]),
      ...this.saves(),
      ...this.goto(handler),
    ];
  },

  /** Normal completion of a try or catch body that a finally still has
   * to run before the join state — lowerTry's own detour, used at both
   * of its "this body fell through" points. */
  parkNormal(entry: number): WStmt[] {
    this.pendingFields();
    return [this.set(PENDING_KIND_FIELD, this.num(PENDING_NORMAL)), ...this.goto(entry)];
  },

  /** A finally's own natural end (lowerTry's finallyEnd): dispatch on
   * `%pending.kind` and either complete the parked completion for real,
   * detour into a STILL-open OUTER finally (nested finallys chain —
   * probe-gen-cell.ts's case C; completeOrPark/genretRouting make this
   * exact check against `state`'s own `finallyOf`, which — since this
   * always runs AFTER lowerTry has already popped THIS finally's own
   * region — correctly names the next one out, or none), or (NORMAL)
   * simply fall through to the join state past the whole try/catch/
   * finally. THROW restores `%pending.exc` (parkThrow's own snapshot)
   * into the exception cell and unwinds via `%async.pendingUnwind`, NOT
   * `rethrow`: `rethrow` reads a CAUGHT-typed LOCAL a wasm catch clause
   * bound, and this finally may have suspended since then, meaning the
   * re-raise runs in a LATER, SEPARATE resume invocation with its own
   * fresh (never-bound, null) locals — `%async.pendingUnwind`'s own doc
   * comment has the crash this produced before the fix (a real
   * regression this slice's own test caught: a THROW park crossing a
   * suspending OUTER finally trapped "dereferencing a null pointer" on
   * `rethrow`'s stale EXC_LOCAL). `%pending.exc` is frame-resident, not
   * a local — it survives the invocation boundary fine, which is why
   * restoring it into the cell works.
   *
   * ROUND 3, F1: restoring the cell is not the end of the THROW arm's
   * own job — RETURN and GENRET both consult `finallyOf[state]` before
   * deciding whether they're actually done (completeOrPark/genretRouting
   * detour into a STILL-open outer finally otherwise); THROW used to
   * skip that check entirely and unwind unconditionally, which is wrong
   * the moment a suspending finally is itself nested inside ANOTHER
   * suspending finally (probe-sb3-chained-reraise.ts: a plain
   * source-level `throw` parks at the inner finally, which suspends;
   * resuming it reaches the inner finally's own natural end, which used
   * to propagate straight out instead of running the STILL-open outer
   * finally first — a real, shipped miscompile, silent in the "clean
   * exit" variant since nothing crashes, just the wrong output).
   *
   * ROUND 3, F8 (found by the reviewer's re-gate, ONE substitution after
   * F1's own first attempt): the F1 fix above gave THROW a `finallyOf`
   * check, but hard-coded it FIRST with `handlerOf` only as a fallback —
   * exactly the category-first mistake F2 already named and fixed inside
   * catchArm's OWN grouping, reintroduced here at the one site that
   * never got routed through `nearestOf` at all. The premise this
   * comment used to state — "once THIS finally's own natural end is
   * reached, a still-open OUTER finally is always what a real exception
   * hits next, ahead of anything else" — is FALSE whenever a catch sits
   * BETWEEN this finally and that outer one (sb3-varK.ts /
   * sb3-varL.ts: `try { try { try { throw } finally {yields} } catch
   * (e) {...} } finally {...}` — at the inner finally's own end state,
   * handlerOf names the MIDDLE catch, finallyOf names the OUTER finally,
   * and the middle catch is nearer — it was pushed after the outer
   * finally, more deeply nested, exactly the same seq comparison
   * `nearestOf`'s own doc comment already proves out for catchArm's
   * grouping). Checking finallyOf unconditionally first skipped that
   * catch entirely — JS delivers there, this arm delivered past it,
   * silently reaching the outer finally and completing normally through
   * it (generator: the exception escapes uncaught instead of being
   * caught; async: the promise rejects instead of resolving, the exact
   * "clean exit, inverted outcome" shape F7 already named as this
   * increment's worst class). THE FIX: this arm now calls `nearestOf`
   * — the SAME function, the SAME comparison, the SAME invariant
   * catchArm's own grouping already relies on — rather than a
   * hand-rolled ordering that happened to get RETURN/GENRET's own
   * finally-only rule (correct for them) and applied it to THROW too
   * (wrong for THROW, which — like catchArm's own routing — can land in
   * either kind of protection depending on nesting, never a fixed
   * priority). `dispatchToHandler` is the exact same bind+saves+goto
   * operation catchArm's own handler groups use — this is genuinely the
   * SAME destination a real exception reaching this lexical position
   * from any other angle would land at, not a special case. Neither
   * finallyOf nor handlerOf left (nearestOf answers "none"): THIS is the
   * true final exit — `throwFinalExit()`, ROUND 3's F6/F7 fix (its own
   * doc comment has the "what's missing without it" story;
   * `%async.pendingUnwind` ALONE, as this arm used until F6/F7 was
   * found, is NOT the true final exit — it restores the cell and
   * returns, nothing more, which is silently wrong for both lanes). */
  /** The true final exit for an uncaught THROW re-raise — neither an
   * enclosing finally nor an enclosing handler is left to route into.
   * ROUND 3, F6/F7 (the reviewer's pre-read, caught live during this
   * round's own build): `%async.pendingUnwind` alone restores the
   * exception cell and returns — that is the RIGHT thing for a state
   * that's ABOUT to be caught by something else (parkThrow's detour
   * cases), but it is NOT a complete exit on its own, and this arm
   * briefly used it as one. catchArm's own `trueDefault` is what an
   * uncaught exception ACTUALLY does at the routing table's own default
   * — mirrored here exactly, per lane, using the frame-resident snapshot
   * instead of `excRef` (the same substitution `parkThrow`/`dispatchToHandler`
   * already make, for the same reason: this runs in whatever invocation
   * resumed the finally, not the one that caught the exception).
   *
   * GENERATOR (F6, sb3-varH.ts): skipping `%gen.markDone` leaves
   * `$gen.state` SUSPENDED — Node marks a generator that throws all the
   * way out DONE (every `.next()` after answers `{value:undefined,
   * done:true}` forever, the finally never runs a second time), but a
   * SUSPENDED generator is, to this backend's own state machine, a
   * generator with a valid resume point — the NEXT `.next()` call
   * resumed `resume` at a state with nothing left to legitimately do:
   * a trap, not a value. Marking DONE first, THEN restoring the cell and
   * returning (unchanged from before) is the fix — the two together are
   * what trueDefault's own generator branch does too, just reached from
   * a different arm.
   *
   * ASYNC (F7, sb3-varI.ts): skipping `%async.reject` leaves the
   * promise UNSETTLED forever — nothing rejects it, the awaiting caller
   * never resumes, and the PROGRAM EXITS 0 WITH TRUNCATED OUTPUT instead
   * of the rejection Node delivers. This is the worst divergence class
   * this increment can produce: no trap, no wrong value at an
   * identifiable point, just silence exactly where Node keeps running —
   * indistinguishable from success by exit code alone. Async's own
   * completion is entirely promise-based (no genResume-style caller-side
   * cell check exists for it), so rejecting IS the whole exit — no cell
   * restore needed here at all, unlike the generator branch. */
  throwFinalExit(): WStmt[] {
    const snapshot = widenExpr(this.get(PENDING_EXC_FIELD, CAUGHT));
    if (this.genType !== null) {
      return [
        { kind: "%gen.markDone", gen: this.genRef(), loc: this.loc },
        { kind: "%async.pendingUnwind", snapshot, loc: this.loc },
      ];
    }
    return [
      { kind: "%async.reject", promise: this.get(PROMISE_FIELD, this.promiseType), caught: snapshot, loc: this.loc },
      this.ret(),
    ];
  },

  /** A finally body from state `entry` to `end`, which holds another
   * finally: the completion it was entered with waits in frame fields of
   * this nesting depth while the inner one uses `%pending.*`, and is back
   * for reraisePending. Every such completion was parked before the body was
   * lowered, but fields the body added are copied too: they are unset. */
  keepPending(this: FunctionLowering, entry: number, end: number | null): void {
    this.pendingFields();
    const suffix = `@${this.finallyBodies}`;
    const have = new Set(this.frameFields.map((f) => f.name));
    const fields = this.frameFields.filter((f) => f.name.startsWith(PENDING_PREFIX) && !f.name.includes("@") && f.type.kind !== "void");
    for (const { name, type } of fields) if (!have.has(name + suffix)) this.frameFields.push({ name: name + suffix, type });
    const copy = (to: string, from: string): WStmt[] => fields.map(({ name, type }) => this.set(name + to, this.get(name + from, type)));
    const keep = copy(suffix, "");
    const { returnType, loc } = this.fn;
    if (this.genType !== null && returnType.kind !== "void") {
      // A `.return(v)`'s value is in the generator, where a second one made
      // inside the body replaces it: kept as a return of `v`.
      const injected: IrExpr = { kind: "bin", op: "===", left: widenExpr(this.get(PENDING_KIND_FIELD, F64)), right: this.num(PENDING_GENRET), type: BOOL, loc };
      const value: WExpr = { kind: "%gen.retPark", gen: this.genRef(), type: returnType, loc };
      const then = [this.set(PENDING_VALUE_FIELD + suffix, value), this.set(PENDING_KIND_FIELD + suffix, this.num(PENDING_RETURN))];
      keep.push({ kind: "if", cond: injected, then: widenBody(then), else_: null, loc });
    }
    this.states[entry]!.unshift(...keep);
    if (end !== null) this.emit(end, ...copy("", suffix));
  },

  reraisePending(state: number, joinState: number): WStmt[] {
    // F3: reraisePending is the ONE place that reads %pending.* without
    // necessarily having gone through a park call first on every path —
    // a defensive, unconditional call, not a hopeful one; pendingFields()
    // is idempotent, so this costs nothing when a park call already ran.
    this.pendingFields();
    const returnValue =
      this.fn.returnType.kind === "void" ? null : widenExpr(this.get(PENDING_VALUE_FIELD, this.fn.returnType));
    const outerFinally = this.finallyOf[state] ?? -1;
    const outerHandler = this.handlerOf[state] ?? -1;
    // F8: nearestOf, not a hand-rolled "finally first" order — see this
    // method's own doc comment for the shape (a catch nested between
    // this finally and an outer one) that a fixed priority gets wrong.
    const nearest = this.nearestOf(state);
    const throwArm: WStmt[] =
      nearest === "finally"
        ? // Kind is already THROW, %pending.exc already holds the right
          // snapshot — nothing to rewrite, just detour to the next finally
          // out, same as parkThrow's own goto half.
          this.goto(outerFinally)
        : nearest === "handler"
          ? this.dispatchToHandler(outerHandler, widenExpr(this.get(PENDING_EXC_FIELD, CAUGHT)))
          : this.throwFinalExit();
    const cases: { test: IrExpr | null; body: IrStmt[] }[] = [
      { test: this.num(PENDING_NORMAL), body: widenBody(this.goto(joinState)) },
      { test: this.num(PENDING_RETURN), body: widenBody(this.completeOrPark(state, returnValue)) },
      { test: this.num(PENDING_THROW), body: widenBody(throwArm) },
    ];
    if (this.genType !== null) {
      cases.push({ test: this.num(PENDING_GENRET), body: widenBody(this.genretRouting(state)) });
    }
    if (this.pendingDelegateType !== null) {
      const executor = widenExpr(this.get(PENDING_DELEGATE_FIELD, this.pendingDelegateType));
      const delegate: IrExpr = { kind: "asyncDelegate", executor, type: this.fn.returnType, loc: this.loc };
      cases.push({ test: this.num(PENDING_DELEGATE), body: widenBody(this.completeOrPark(state, delegate)) });
    }
    if (this.pendingLeaveAdded) cases.push({ test: this.num(PENDING_LEAVE), body: widenBody(this.resumeLeave(state)) });
    // Unreachable: this pass is the only writer of %pending.kind.
    cases.push({ test: null, body: widenBody([this.ret()]) });
    return [{ kind: "switch", disc: widenExpr(this.get(PENDING_KIND_FIELD, F64)), cases, loc: this.loc }];
  },

  /** Running off the end of a state. For a void body that is the implicit
   * `return;` — fulfil with undefined and leave.
   *
   * For a NON-void body it is dead code, generator or async alike: such a
   * body cannot fall off its end (the frontend appends an implicit return
   * on every path — appendImplicitUndefinedReturn — a rule generators
   * follow identically to ordinary functions), and the states this
   * reaches are the join/exit states nothing branched to; the bare
   * `return` is there so the switch case ENDS, not because anything runs
   * it. The tempting alternative — an SC9002 runtimeFence, which the wasm
   * emitter turns into `unreachable` exactly like the trap it appends to
   * every non-void sync body — is deliberately NOT used: computeMayThrow
   * seeds on every runtimeFence regardless of code, so one defensive trap
   * per resume would make every async function may-throw and put a
   * pending check after every call to one. The state graph's closure is
   * pinned by unit test instead, which is where a numbering bug actually
   * shows up. (This is why the non-void branch below needs no genType
   * split at all — a bare `this.ret()` names no field either way.) */
  fellThrough(): WStmt[] {
    if (this.fn.returnType.kind !== "void") return [this.ret()];
    const settle: WStmt =
      this.genType !== null
        ? { kind: "%gen.complete", gen: this.genRef(), value: null, loc: this.loc }
        : { kind: "%async.settle", promise: this.get(PROMISE_FIELD, this.promiseType), value: null, loc: this.loc };
    return [settle, this.ret()];
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    completion: (typeof smbCompletionPart)["completion"];
    parkReturn: (typeof smbCompletionPart)["parkReturn"];
    completeOrPark: (typeof smbCompletionPart)["completeOrPark"];
    genretExit: (typeof smbCompletionPart)["genretExit"];
    genretRouting: (typeof smbCompletionPart)["genretRouting"];
    parkThrow: (typeof smbCompletionPart)["parkThrow"];
    dispatchToHandler: (typeof smbCompletionPart)["dispatchToHandler"];
    parkNormal: (typeof smbCompletionPart)["parkNormal"];
    throwFinalExit: (typeof smbCompletionPart)["throwFinalExit"];
    keepPending: (typeof smbCompletionPart)["keepPending"];
    reraisePending: (typeof smbCompletionPart)["reraisePending"];
    fellThrough: (typeof smbCompletionPart)["fellThrough"];
  }
}

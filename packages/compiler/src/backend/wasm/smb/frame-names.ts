/* The resumable lowering's own names (statemachine.ts): the void hoist's
 * marker, the frame's and resume's locals, the hoist temps' prefix, the
 * dispatch label, the frame's fields, the pending completion's kinds,
 * and a source local's frame slot. */
import { VOID } from "../../../ir/nodes.js";

/** The void hoist's marker (INC-27 U4): toTemp answers it, instead of a
 * temp, for a VOID operand it has just run as a statement of its own — a
 * void value has no frame slot and nothing to read back. hoistParts
 * resolves it by the operand's parent: a unionWrap's value becomes a
 * unitLit of the undefined arm (the tag the frontend already chose), a
 * recordLit's field holding it is dropped (only a `drop:true` field can
 * hold a void value, and its expression already ran). A marker left
 * anywhere else is `fn:async:hoist-void`. Never emitted: nothing outside
 * this file ever sees it. */
export const VOID_DONE = { kind: "%hoist.voidDone", type: VOID } as const;
export const FRAME_LOCAL = "%async.frame";
/** Resume's actual parameter — the base-typed frame the cast prologue
 * narrows into FRAME_LOCAL. */
export const FRAME_ANY_LOCAL = "%async.frameAny";
export const EXC_LOCAL = "%async.exc";
/** The lazy generator wrapper's own $gen binding — built once the frame
 * exists (so `%gen.new` has a frame reference to hand $gen), read twice
 * (the frame.%gen write-back, then the return) — never inlined, since
 * `%gen.new` allocates a fresh $gen on every evaluation and this value
 * must be the SAME one both places name. */
export const GEN_LOCAL = "%gen.wrapper";
/** The hoisting rewrite's temps (see the header). Guarded against a
 * source local wearing the same prefix, like the three bindings above. */
export const HOIST_PREFIX = "%hoist.";
export const DISPATCH_LABEL = "%dispatch";
export const STATE_FIELD = "%state";
export const PROMISE_FIELD = "%promise";
/** A generator frame's back-reference to its own $gen<triple> struct —
 * mirrors PROMISE_FIELD exactly: the wrapper allocates both frame and
 * $gen together (the design doc's Representation section), and resume,
 * given only the frame, needs a way back to $gen's own state/out/sent/
 * inject/retPark slots. Only present on a generator's frame; async's
 * carries PROMISE_FIELD instead — the two are mutually exclusive, same
 * as fn.generator/fn.async themselves. */
export const GEN_FIELD = "%gen";

/** Stage B (finalizer linearization): a try/finally whose finally is
 * itself entered from more than one path — normal fall-through, an
 * uncaught exception, a `return`, or (generator only) a GENRET unwind —
 * has to remember WHICH one, and (for RETURN) the value, across however
 * many states the finally's own body splits into. Frame-resident, not
 * $gen-resident, because a finally can suspend in EITHER lane (async's
 * own await-in-finally lift rides the same fields) — generators.ts's
 * `retPark` is a different slot for a different job (a GENRET's OWN
 * parked value, read back once by genretExit; this is the completion a
 * finally is currently running ON BEHALF OF). Only RETURN needs
 * `%pending.value` (always present — mapTypeSoft's own never-refuses
 * doctrine covers a void returnType exactly like retPark already does);
 * THROW needs `%pending.exc` instead (below) — GENRET needs neither, its
 * payload staying in `$gen.retPark` throughout.
 *
 * ONE SET AT WORK: the finallys around a completion run one after the
 * other, so a single %pending.kind/%pending.value/%pending.exc set serves
 * them all. A finally whose own BODY holds another finally still owes its
 * completion while the inner one runs, so it keeps it in a set of its
 * nesting depth meanwhile (keepPending, GH #946).
 *
 * WRITE DISCIPLINE, the FULL requirement after the reviewer's pre-read
 * AND two rounds of crashes/miscompiles a mandated pin test found in
 * this exact corner (documented in full because both are the kind of
 * bug that reappears in a slightly different shape if the reasoning
 * behind the fix is lost): %pending.kind is written on EVERY park,
 * unconditionally — parkNormal/parkThrow/genretRouting/completeOrPark
 * ALL write it. That alone was NOT sufficient for THROW specifically:
 * THROW's payload rides the shared, module-global exception cell
 * (kindG/f64G/refG/preG), and the cell's own lifetime does NOT line up
 * with a park that survives a suspend.
 *
 * ROUND 1 (the crash): leaving the cell set-but-unconsumed across the
 * suspend a park causes is UNSAFE — `%gen.injectCheck` (pre-existing,
 * every yield's own re-entry prologue) unconditionally checks that SAME
 * cell on every resume call, regardless of that call's own inject mode,
 * so a stale cell misroutes the very next resume before this finally
 * even reaches its own natural end. Fixed by having parkThrow move the
 * exception INTO frame storage before parking, rather than leaving it
 * in the cell.
 *
 * ROUND 2 (the miscompile, found by the SAME pin once round 1's own fix
 * was in place — the pin passed on "does it crash", not yet on "is the
 * value right", which is exactly why outcome-asserting pins matter more
 * than crash-only ones): the FIRST version of "move the exception into
 * frame storage" tried to do it by reading the cell directly (an
 * `%async.excSnapshot` op, since removed) — but parkThrow only ever
 * runs from INSIDE catchArm()'s own routing table, which only ever runs
 * AFTER the enclosing `guarded` tryCatch's generic `catch (e)` prologue
 * has ALREADY built its own snapshot (`excRef`, buildResume's EXC_LOCAL
 * binding) AND unconditionally cleared the cell. A second read of the
 * cell at that point sees only the clear — a THROW park whose payload
 * silently became "nothing", which reraisePending's own restore then
 * propagated as "nothing pending" instead of the real exception. No
 * trap, no wrong-shaped output even — just the generator quietly
 * finishing as if nothing had been thrown. Fixed by having parkThrow
 * reuse `excRef` directly (the routing table already has it, already
 * correct, already built before the clear) instead of re-reading
 * anything — see parkThrow's own doc comment for the full mechanism.
 *
 * THE INVARIANT, restated exactly: the completion record is never
 * cleared, only replaced; the exception cell's CONTENTS move into frame
 * storage via whatever snapshot the surrounding machinery has already
 * built (never a fresh read taken after that machinery's own clear).
 * Pinned by a regression test (a source-level `return` parks RETURN in
 * an INNER finally that itself suspends; a CONSUMER `.throw()`
 * injection then crosses into an OUTER finally also covering that point
 * — the throw must propagate once the outer finally reaches ITS OWN
 * natural end, the parked return value must never surface anywhere,
 * and the propagated value must be the INJECTED error, not merely
 * "some" error or an empty completion) — nested on purpose: a single,
 * non-nested finally never actually reaches parkThrow at all (an
 * injected throw with no outer finally to detour into hits the routing
 * table's TRUE default directly), so nesting is what the mutation check
 * needs to prove the pin is testing the real mechanism, not a
 * coincidence.
 *
 * GENRET's CELL WRITE DISCIPLINE (this section's own topic — a stale
 * kindG surviving a suspend) was measured SEPARATELY, by the SAME method
 * (Node-diffed, with a tail statement after the finally's own yield to
 * disambiguate "ran to completion" from "spuriously short-circuited") —
 * no analogous drain fix needed there. `%gen.injectCheck`'s GENRET arm
 * ALSO writes the shared cell (kindG=EXC_GENRET) before unwinding, and
 * genretRouting's own park branch does not drain it either — the SAME
 * shape THROW had for ITS write discipline specifically. Measured twice
 * (a plain nested case and the tail-disambiguated one), both
 * byte-identical to Node: no misroute observed for the cell-write half.
 *
 * THIS DOES NOT MEAN "GENRET needed no fix at all" — an unqualified
 * version of that sentence shipped in this comment for one round and
 * was wrong: GENRET's finally CHAINING (this section, sb3-varE) is and
 * was always correct — genretRouting has read `finallyOf[state]`
 * directly since it was written, never touching handlerOf, so nothing
 * about round 3's F1/F2 fixes changes it. But GENRET's HANDLER-GROUP
 * ROUTING was NOT correct (round 3's F4, sb3-varG): catchArm's own
 * per-handler-group GENRET sentinel used to be computed from an
 * arbitrary representative state's finallyOf, which could differ from
 * the state actually GENRET'd if the group spanned states with
 * different finallyOf — closed by the SAME (handlerOf, finallyOf) pair
 * grouping fix F2 needed (catchArm's own doc comment has the full
 * mechanism), not a separate patch to genretRouting itself. The
 * takeaway, stated so it cannot drift back to the unqualified form: two
 * genuinely different questions share the name "GENRET" here — cell
 * write discipline (fine, measured) and handler-group routing (was
 * broken, now fixed) — and a sentence about one is never evidence about
 * the other. */
export const PENDING_KIND_FIELD = "%pending.kind";
/** What every `%pending.*` field's name starts with. */
export const PENDING_PREFIX = "%pending.";
/** this.fn.returnType is the LANE's completion-value type, not
 * necessarily the wrapper's own declared signature: for async it is the
 * unwrapped settle payload T (`this.promiseType` is built by WRAPPING
 * it — `{kind:"promise", inner: fn.returnType}` — so fn.returnType
 * itself was never promise-typed to begin with); for a generator it is
 * retT directly (genType's own construction reads `retT: fn.returnType`
 * verbatim). completion() already relies on this exact fact for its own
 * settle() value, never re-deriving against promiseType — this field's
 * type does the same, deliberately, not by coincidence. */
export const PENDING_VALUE_FIELD = "%pending.value";
/** THROW's own parked payload — a `caught`-typed struct, the SAME one
 * buildResume's own `guarded` tryCatch already built into `excRef`
 * (its `EXC_LOCAL` binding) before catchArm()'s routing table — and so
 * parkThrow — ever runs. parkThrow writes THAT value here directly
 * (PENDING_KIND_FIELD's own "write discipline" section has the full
 * "why not re-read the cell" story: the cell is unconditionally clear
 * by this point, drained by the SAME tryCatch prologue that built
 * `excRef`, so a fresh read finds nothing). Read back exactly once, by
 * reraisePending's own THROW arm, which restores it into the cell
 * immediately before returning (`%async.pendingUnwind`'s own doc
 * comment). Lazy like the others — pendingFields() adds it unconditionally
 * alongside kind/value whenever ANY finally exists in the function,
 * since a static build can't know in advance whether THIS specific
 * finally will ever actually receive a parked throw. */
export const PENDING_EXC_FIELD = "%pending.exc";
/** `%pending.kind` values — what a finally, once it reaches its own
 * natural end, re-raises. NORMAL falls through to the join state;
 * RETURN/GENRET either complete for real or, if ANOTHER finally still
 * encloses this point, re-park and detour there (nested finallys chain,
 * probe-gen-cell.ts's case C); THROW restores `%pending.exc` into the
 * exception cell and unwinds unconditionally — never a value READ in
 * the %pending.value sense, but very much NOT untouched (see
 * PENDING_EXC_FIELD's own doc comment — this comment used to claim the
 * cell was "never touched", true before the write-discipline fix, false
 * after it). */
export const PENDING_NORMAL = 0;
export const PENDING_RETURN = 1;
export const PENDING_THROW = 2;
export const PENDING_GENRET = 3;
/** `return <asyncDelegate>`: `%pending.delegate` holds its executor, which
 * runs once no finally is left. */
export const PENDING_DELEGATE = 4;
export const PENDING_DELEGATE_FIELD = "%pending.delegate";
/** `return p` of a promise: `%pending.leave` holds the state that resolves
 * the function with it, entered once no finally is left (leave.ts). */
export const PENDING_LEAVE = 5;
export const PENDING_LEAVE_FIELD = "%pending.leave";
/** The `any` value a return cast to the function's result type, uncast: the
 * promise it may be is adopted, not cast. */
export const PENDING_ANY_FIELD = "%pending.any";
/** Labels the block that resolves the function with a promise returned
 * inside a try. */
export const LEAVE_LABEL = "%leave";

export function slotOf(localId: string): string {
  return `%l_${localId}`;
}

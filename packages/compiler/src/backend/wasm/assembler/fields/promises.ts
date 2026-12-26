/* The Assembler's state for promises: new Promise, typed and dyn
 * adoption, Promise.all and Promise.race, the import bridge, and the
 * dyn promise side. */
import type { IrType, SrcLoc } from "../../../../ir/nodes.js";
import type { ValType } from "../../module.js";
import { AssemblerDynamicState } from "./dynamic.js";

export class AssemblerPromiseState extends AssemblerDynamicState {
  /* ── new Promise(executor) ──────────────────────────────────────────────
   *
   * `new Promise<T>((resolve, reject) => ...)` is a mint, one or two
   * settler CLOSURES over that promise, and a synchronous call. The
   * settlers are emitted functions (one per payload representation, since
   * the body is just "settle my captured promise with my argument"), and
   * their environment is a one-field subtype of the settler signature's
   * closure struct holding the promise — envTypeFor's shape without an IR
   * function to derive it from.
   *
   * The executor is the ONE call site with a custom pending check: a
   * throw out of it REJECTS the promise (JS-exact) and the creator keeps
   * running, so the cell is drained into the rejection rather than
   * unwound. */

  readonly settlerFns = new Map<string, number>();
  /* ── board #234: a TYPED destination adopting an any-held promise ──────
   *
   * `async function g(): Promise<T> { return x; }` and `new Promise<T>((r)
   * => r(x))` with `x` an `any` reach this emitter as a resolution whose
   * value is `dynCheck(x → T)`: the cast to the typed slot would run
   * BEFORE settle's adoption prologue could see a PROMISE box, so Node's
   * adoption became the boundary's "expected number, got Promise". Both
   * sites (the state machine's `%async.settle` and a call of a closure
   * that may be a typed settler) evaluate `x` once and ask
   * %w.async.adoptAs:<T> first. A PROMISE box is adopted exactly as
   * adoptInSettle adopts one (already-resolved ignored, the chaining-cycle
   * TypeError, the ADOPTING mark, NewPromiseResolveThenableJob's hop, a
   * handled subscription) — only the reaction differs: a fulfilment is
   * read as dyn, cast to T by the same %w.dyn.check:<T> walker (a failed
   * cast rejects the destination with the boundary TypeError, as the
   * direct path would have), and settled through T's own settler. Node's
   * two jobs. Anything else takes the unchanged direct path, its dynCheck
   * re-walked over the already-evaluated operand (`%wasm.scratch`). */

  readonly adoptAsFns = new Map<string, number | null>();
  typedResolverKeysField: Set<string> | null = null;
  /** promise/void-resolve.ts (SEMANTICS.md S172): whether the module makes a
   * `resolve` without a parameter; the global that says which one may settle;
   * the function that sets it. */
  makesVoidResolveField: boolean | null = null;
  vouchedG: number | null = null;
  vouchFnField: number | null = null;
  readonly jsExitScalarFns = new Map<string, number>();
  jsExitArrField: number | null = null;
  /* ── Promise.all / Promise.race ─────────────────────────────────────────
   *
   * Both are the same three moves: mint a result promise, and subscribe
   * one REACTION to every entry. A reaction is an ordinary waiter whose
   * closure is one of the interned functions below and whose frame is one
   * of promises.ts's two entry nodes — so the promise runtime needs no
   * change at all, and the FIFO the reactions ride is the microtask queue
   * itself.
   *
   * WHICH IS ALSO WHERE THE TURNS COME FROM. ECMAScript builds both
   * combinators out of `.then(...)` on each entry, so an entry's
   * settlement ENQUEUES its reaction rather than running it: the result
   * settles one microtask turn after the deciding entry, and an awaiter of
   * the result resumes a turn after that. Riding the waiter queue gives
   * exactly that. (The deleted C runtime ran its callbacks synchronously
   * inside settle and landed the result a turn early — measured against Node with
   * a competing microtask chain, which no corpus program has; Node is the
   * oracle, so this lane queues. See promises.ts's reaction block.)
   *
   * FIRST-SETTLE-WINS IS FREE. Every reaction settles the RESULT, and
   * settle already ignores a non-pending promise, so the first reaction to
   * run decides and every later one is a no-op — no flags, no unlinking.
   *
   * AND EVERY ENTRY IS HANDLED. Both subscribe through
   * subscribeHandled(): attaching a handler is what makes a rejection
   * handled in JS, so a loser's rejection never reaches the
   * unhandled-rejection report. */

  readonly allFns = new Map<string, number>();
  readonly allRxFns = new Map<string, number>();
  readonly raceRxFns = new Map<string, number>();
  /** `promiseGivenFn`, by payload representation. */
  readonly givenFns = new Map<string, number>();
  /* ── the import bridge's promise machinery (increment 21, stage C) ────
   *
   * `Promise.resolve().then(builder)` (lowering/island/dynamic-import.ts lowerOwnModuleImport) and
   * `jsBridgePromise` both need ONE new reaction shape beyond Promise.all
   * /race's: "run a handler closure with the settled value, then settle a
   * DESTINATION promise with whatever it returns — adopting a thenable
   * result rather than nesting it." `raceReactionFor`'s "copy" path
   * (typeEquals(from,to)) already IS the degenerate case of this — copy
   * the WHOLE outcome, unread — which is exactly right for jsval-shaped
   * promises: their fulfilment payload is ALWAYS (kind=EXC_REF, ref=<dyn
   * box>), so a promise-of-jsval settling from ANOTHER promise-of-jsval
   * is a plain field-wise copy, no conversion. Both the `then` reaction's
   * adoption step and jsBridgePromise's jsval/dyn arm reuse it directly
   * (`raceReactionFor(JSVAL, JSVAL, loc)`, forced onto the "copy" key)
   * rather than duplicating settleFrom-over-raceEntryT a third time. */

  thenEntryField: number | null = null;
  thenReactionField: number | null = null;
  /* ── the dyn promise side (INC-27 U4) ──────────────────────────────────
   *
   * A statically typed promise crossing into dyn is boxed BY REFERENCE
   * (emitDynFromBody's promise arm) whatever its inner type, so identity
   * is the promise and a second crossing is `===`. Its settled value is
   * converted to dyn only when a dyn reader asks for it, and then ONCE:
   * %w.dynprom.view caches the result on the promise (PROM_DYNVIEW), so
   * two reactions on one promise see one object and one Error.
   *
   * THE GATE. A module that boxes a typed promise (the adapt arm, whichever
   * site requested its walker — the IR dynFrom node, a boxed function's
   * return conversion, an argument adapter, a composite's field) or that
   * runs a dyn receiver's then/catch/finally sets `dynPromGate` while it
   * is being walked. finalizeDynProm samples it ONCE, after every function
   * has been walked; only then are the readers that could meet a typed
   * payload given their bodies — the import spine's `.then` reaction
   * (thenRx), the shared "copy" reaction (the spine's bridge), the trio's
   * and a dyn Promise.race's own copy (%w.dynprom.copyRx), the jsval/dyn
   * payload reader %w.prom.readDyn — converting in a
   * gated module, exactly today's instructions in every other one, whose
   * promise struct also stays unchanged. A walker built where it was
   * requested and SET here is the whole mechanism; a typed box minted
   * after the sample is an emitter bug and throws.
   *
   * THE TRIO. `.then(onF, onR)` / `.catch(onR)` / `.finally(onF)` on a
   * PROMISE box (%w.dynthen.go) mint the derived promise and subscribe one
   * reaction to the receiver's own waiter list, so dyn and typed reactions
   * on one promise keep one order. The reaction (%w.dynthen.rx) runs one
   * microtask after the receiver settles: a callable handler gets the dyn
   * view (fulfilment) or the reason (rejection), a non-callable one passes
   * the outcome through; a throw rejects the derived promise; a returned
   * value resolves it through %w.dynthen.resolve — a PROMISE box is
   * ADOPTED with Node's two extra jobs (one hop, then a subscribe whose
   * reaction settles the derived promise), a promise resolved with itself
   * rejects with Node's TypeError, an object with its own callable `then`
   * rejects with a named run-time refusal (adopting a non-promise
   * thenable is not built), anything else fulfils it. `.finally` calls its
   * handler with no arguments and then waits for the handler's result
   * (%w.dynthen.fin) before settling with the receiver's own outcome —
   * or with the result's rejection. */

  dynPromGate = false;
  dynPromGateSampled = false;
  dynPromGateValue = false;
  readonly dynPromConvTypes: IrType[] = [];
  readonly dynPromConvByKey = new Map<string, number>();
  readonly dynPromDeferred: {
    idx: number;
    locals: ValType[];
    bytes: Uint8Array;
    gated: () => { locals: ValType[]; bytes: Uint8Array } | null;
  }[] = [];
  dynPromViewField: number | null = null;
  dynPromConvField: number | null = null;
  copyRaceLoc: SrcLoc | null = null;
  copyBridgeUsed = false;
  dynThenGoField: number | null = null;
  dynThenRxField: number | null = null;
  dynThenEntryField: number | null = null;
  dynThenFinEntryField: number | null = null;
  dynThenResolveField: number | null = null;
  dynThenAdoptField: number | null = null;
  dynThenFinField: number | null = null;
  /* ── adopting a promise held in dyn (boards #176 #177 #182 #184) ─────────
   *
   * The untyped-value bridge's promise half. A value of dyn type (an `any`
   * or `unknown`) can hold a PROMISE box, and three paths can meet one:
   *
   *   1. THE RESOLVE FUNCTION. `async function g(): Promise<any> { return
   *      x }`, `new Promise((r) => r(x))` and `Promise.resolve(x)`'s slow
   *      path all reach promises.ts's shared settle with (EXC_REF, <the
   *      box>). ECMA-262's promise resolve function ADOPTS a thenable
   *      (NewPromiseResolveThenableJob), so settle's prologue
   *      (adoptInSettle) does too: one hop, then a subscription whose
   *      reaction settles the destination — Node's two extra jobs. A
   *      promise resolved with itself rejects with Node's TypeError; an
   *      object with its own callable `then` is a NAMED run-time refusal
   *      (Joe's ruling 2026-10-23: full thenable adoption is not built).
   *   2. PROMISERESOLVE. `Promise.resolve(x)` and `await x` (the island
   *      bridge, emitJsBridgePromise) take %w.dynprom.resolve: a PROMISE
   *      box answers its own promise — V8's `IsPromise(x) && x.constructor
   *      === %Promise%` identity, no job — and any other value a fresh
   *      promise settled through (1).
   *   3. ISLAND then/catch/finally. `x.then(...)` on an `any` lowers to
   *      jsOp callMethod; a PROMISE receiver takes the reaction trio
   *      (%w.dynthen.*, below), exactly as an `unknown` receiver's
   *      dynInvoke does.
   *
   * Identity in (2) means a `Promise<any>` slot can, in a GATED module,
   * hold a statically typed promise whose payload is not dyn-shaped (an
   * f64, a typed record). Every jsval/dyn payload read therefore goes
   * through %w.prom.readDyn (emitSettledPayload), whose body
   * finalizeDynProm chooses: today's two instructions in an ungated module,
   * a dyn-box test falling back to %w.dynprom.view in a gated one.
   *
   * THE IMPORT SPINE IS HELD FIXED. lowering/island/dynamic-import.ts's lowerOwnModuleImport
   * synthesizes `jsBridgePromise(jsOp then(jsOp resolve(globalGet
   * "Promise"), builder))`; isImportSpineThen recognizes exactly that IR
   * shape and keeps the original thenRx + copying bridge for it. Its
   * timing is board #181's (an every-lane fix; SEMANTICS.md S083's
   * import() cells), and the claimed TLA/import programs depend on it. */

  /** Set while walking by every site that can FULFIL a promise with a dyn
   * value (a dyn-typed settle or settler, %w.dynprom.resolve, the trio);
   * finalizeDynProm reads it to decide whether settle gets the adoption
   * prologue. A module that never fulfils with a dyn value cannot meet a
   * PROMISE box (or a thenable object) at settle, and keeps settle's
   * bytes. */
  settleAdoptNeeded = false;
  dynPromResolveField: number | null = null;
  promReadDynField: number | null = null;
  dynCopyRxField: number | null = null;
  bridgeArrSettleField: number | null = null;
  bridgeListT: number | null = null;
  bridgeListG: number | null = null;
  bridgeSettledField: number | null = null;
  bridgeAttachField: number | null = null;
  bridgeRootField: number | null = null;
}

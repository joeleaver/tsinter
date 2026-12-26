/* INC-26 pass P1 (design-host-v7.txt cccf7d6e §2.2-§2.5/§4, DECISIONS.md
 * D2/D3; CP1 cp1-plan-p1.txt 70a46350) — the process host contract's own
 * builder, in DateBuilder's shape (its own `cached()` memo, its own
 * `%w.proc.*` name prefix — the CACHED lesson: never a second builder under
 * an existing name).
 *
 * THE ARGV/ENV SNAPSHOT (D2, abi.ts §2.4). Both are read ONCE, at first
 * touch, through `hostStr`/`hostNum`, into module-owned storage: argv as
 * one string vec, env as TWO PARALLEL string vecs (keys, values) rather
 * than a hash map — Node's own process.env iterates in FIRST-READ-THEN-
 * APPEND order, which two parallel vecs give for free (the existing vec
 * machinery already has get/set/pushOne/splice; a hash map would have to
 * re-derive insertion order some other way for no benefit). `readHostStr`
 * is the ONE place the retry contract (abi.ts §2.2: len > cap means retry
 * with a bigger buffer) is implemented, reused by every hostStr read this
 * file makes.
 *
 * THE EXIT LISTENER LIST (D3, abi.ts's exit paragraph, design §4). One
 * self-referential struct, in the immediate queue's own shape
 * (timers.ts's `%w.immediate`: cb/tag-ish field, i32 flag, mutable
 * nullable-self next) with head/tail globals for FIFO append. THE ONE
 * DEPARTURE FROM `onExit`/`offExit`'s doc comment ("() => void or
 * (code: number) => void — the emitter picks the runtime adapter"): rather
 * than building an adapter CLOSURE that re-shapes a 0-arg callback into a
 * 1-arg one (which would store the ADAPTER's identity, not the ORIGINAL
 * closure's — breaking `offExit`'s removal-by-identity, Node's own
 * contract), the callback is stored as a GENERIC `(ref null eq)` value
 * alongside an i32 SHAPE TAG (0 or 1 params) recorded at the REGISTRATION
 * call site, where the concrete closure type is still statically known.
 * The drain (`exitDrain`) reads the tag and `ref.cast`s back to whichever
 * concrete closure type it registered, exactly reversing the implicit
 * upcast a struct field of a supertype always allows on the way in — no
 * cast is needed to STORE a closure as `eq`, only to READ one back as
 * itself. `offExit` compares by `ref.eq` against the SAME generic field,
 * which works on the original closure's identity directly since nothing
 * ever wrapped it. */
import { ModuleBuilder, type ValType } from "./module.js";
import type { ProcessDeps } from "./processb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { processArgvEnvPart } from "./processb/argv-env.js";
import { processExitPart } from "./processb/exit.js";
import { processUnhandledRejectionPart } from "./processb/unhandled-rejection.js";
import { processRejectionHandledPart } from "./processb/rejection-handled.js";
import { processWarningPart } from "./processb/warning.js";
import { processWarnSettingsPart } from "./processb/warn-settings.js";
import { processKillPart } from "./processb/kill.js";

export class ProcessBuilder {
  readonly fns = new Map<string, number>();
  argvGlobal: number | null = null;
  envKeysGlobal: number | null = null;
  envValuesGlobal: number | null = null;
  exitListHeadGlobal: number | null = null;
  exitListTailGlobal: number | null = null;
  exitDrainingGlobal: number | null = null;
  exitListenerStructField: number | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: ProcessDeps,
  ) {}

  strRef(): ValType {
    return this.deps.strRef();
  }
  strType(): number {
    return this.deps.strType();
  }

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.proc.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /* ── the unhandledRejection listener list (D3-adjacent; §3.2 EXACT) ─────
   * A SEPARATE list from the exit listeners'. Stores the RAW dyn callback
   * value AS GIVEN — never an unwrapped closure — specifically so
   * `offUnhandledRejection`'s identity comparison is against the exact
   * object `onUnhandledRejection` was called with (unwrapping is not
   * guaranteed identity-stable across two separate calls on the same dyn
   * value; storing the unwrapped form would have made removal silently
   * unreliable). The MAY_THROW callability check happens at the DISPATCH
   * ARM (emitter.ts, which owns the dyn/error machinery); by the time
   * this file sees a value it is already known to be a dyn FUNC. The
   * unwrap-to-callable step happens at DISPATCH time instead (see
   * `dispatchUnhandledRejection`), via `deps.rejCheckHelper()`. */

  rejListenerStructField: number | null = null;

  rejListHeadGlobal: number | null = null;
  rejListTailGlobal: number | null = null;

  /** The `(dyn,dyn)=>void` closure pair `rejCheckHelper()` unwraps into —
   * needed here only for the struct/function type indices `structGet`/
   * `callRef` require; the ACTUAL unwrap call is `deps.rejCheckHelper()`
   * itself, resolved by the emitter (which owns `dynCheckHelper`). */
  rejClosPairCache: { clos: number; fn: number } | null = null;

  /* ── process.onRejectionHandled ────────────────────────────────────────
   * RULING P1-R3 (supersedes the P1 build's original "registration only"
   * stance, D10's S-1 hazard): a registration-only key here would have
   * been a SILENT divergence from Node the moment a program registered
   * this event and later attached a handler to a reported-unhandled
   * rejection — exactly the class rule 1 forbids. Reuses `rejListenerT()`'s
   * exact struct shape (a second list of the SAME node type, not a second
   * builder under an existing name — the type is genuinely shared, the
   * LIST is not) with its OWN head/tail globals. DISPATCH: fired from
   * promises.ts's `subscribe`/`subscribeHandled` (the two, and only two,
   * places a handler attaches — see promises.ts's `PROM_REPORTED_UNHANDLED`
   * doc comment) via `dispatchRejectionHandled` below, with the Node-
   * measured single-argument shape (the promise, boxed as a fresh generic
   * dyn object like `onUnhandledRejection`'s own "promise" argument
   * already is — no identity fidelity is preserved either place).
   * `offRejectionHandled` is still not built at all (absent from the
   * whole increment's key partition; confirmed via the survey, CP1 §2). */
  rejHandledListHeadGlobal: number | null = null;
  rejHandledListTailGlobal: number | null = null;

  /** The `(dyn)=>void` closure pair `rejHandledCheckHelper()` unwraps
   * into — `rejClosPair()`'s own shape, one parameter narrower (P1-R3:
   * Node's real `rejectionHandled` listener takes only the promise). */
  rejHandledClosPairCache: { clos: number; fn: number } | null = null;

  /* ── process.onWarning / offWarning / emitWarning's dispatch list ─────
   * INC-26 P3 (design §3.2/§3D): reuses `rejListenerT()`'s exact struct
   * shape ONE MORE TIME (its own "once" field stored, unread — warning
   * listeners have no once-vs-on distinction, matching the
   * onRejectionHandled list's own precedent for the identical reason)
   * with its OWN head/tail globals. */
  warnListHeadGlobal: number | null = null;
  warnListTailGlobal: number | null = null;

  /* ── emitWarning's DEFERRAL (L5, DECISIONS.md 416a45a1) ────────────────
   * A private pending-warning list (this file's OWN, distinct from the
   * `warnListT` LISTENER list above — this one queues WARNING VALUES
   * waiting to be dispatched, streamb/tick.ts's `%w.rs` tick-queue shape) plus
   * ONE raw dispatch marker posted to nexttick.ts's queue per warning,
   * through `deps.enqueueRaw()` — the stage-B seam streamb/tick.ts's
   * `scheduleTick`/`dispatchOne` already exercises. */
  pendingWarnNodeType: number | null = null;
  pendingWarnHeadGlobal: number | null = null;
  pendingWarnTailGlobal: number | null = null;

  /** NODE_OPTIONS' options (warn-settings.ts), null until first asked. */
  nodeOptionsGlobal: number | null = null;
}

/* ProcessBuilder's methods that live in part files (processb/, partial-class/install-part.ts). */
installPart(ProcessBuilder, processArgvEnvPart);
installPart(ProcessBuilder, processExitPart);
installPart(ProcessBuilder, processUnhandledRejectionPart);
installPart(ProcessBuilder, processRejectionHandledPart);
installPart(ProcessBuilder, processWarningPart);
installPart(ProcessBuilder, processWarnSettingsPart);
installPart(ProcessBuilder, processKillPart);

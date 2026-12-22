/* FunctionLowering: the resumable lowering of ONE async function or
 * generator (statemachine.ts's header has the design;
 * lowerResumableFunctions there runs it per function). Its fields and
 * constructor live here; its methods live in parts under smb/,
 * installed below (partial-class/install-part.ts). */
import {
  type IrFunction,
  type IrLocal,
  type IrModule,
  type IrStmt,
  type IrType,
  type SrcLoc,
  VOID,
} from "../../../ir/nodes.js";
import { FRAME_BASE, widenType, type WStmt } from "./wir.js";
import type { JumpScope } from "./box-sites.js";
import type { Refuse } from "../statemachine.js";
import { installPart } from "../../../partial-class/install-part.js";
import { smbEntryPart } from "./entry.js";
import { smbHoistPart } from "./hoist.js";
import { smbConditionalPart } from "./conditional.js";
import { smbPositionsPart } from "./positions.js";
import { smbFramePart } from "./frame.js";
import { smbCompletionPart } from "./completion.js";
import { smbStatesPart } from "./states.js";
import { smbSuspensionPart } from "./suspension.js";
import { smbControlFlowPart } from "./control-flow.js";
import { smbLeavePart } from "./leave.js";
import { smbEmittedPart } from "./emitted.js";

/** A real generator reaches this class now (A2c slice 5's gate widening,
 * lowerResumableFunctions above) — through increment 19's stages A2b
 * through A2c-4b this export existed for the test surface ONLY (house
 * rule #9, increment 18: "force-emit what the lowering cannot reach,
 * behaviorally test what it can"), since `run()`'s own guard declined
 * every generator outright while the pass and the emitter caught up.
 * That guard is lifted; this comment is what is left of the story, kept
 * for the "why a test-only surface exists at all" question the three
 * TEST-ONLY methods below (runFrameAndStatesForTest/buildWrapperForTest/
 * buildResumeForTest) still answer — they remain useful for isolating
 * ONE piece of the lowering from the rest, which `run()` itself, now
 * reachable for real, does not offer. */
export class FunctionLowering {
  readonly loc: SrcLoc;
  readonly frameShapeId: string;
  readonly resumeName: string;
  readonly frameType: IrType;
  readonly resumeType: IrType;
  readonly promiseType: IrType;
  /** The function's OWN generator type (yieldT/retT/nextT), null for an
   * async function. Mutually exclusive with promiseType's relevance,
   * mirroring fn.generator/fn.async themselves. */
  readonly genType: IrType | null;
  /** The function's locals plus the hoisting rewrite's temps. */
  readonly locals: IrLocal[];
  /** The body AFTER the hoisting rewrite — what the linearization walks. */
  body: IrStmt[];
  /** Non-boxed locals (params and hoist temps included) — the total
   * save/restore set, fixed once the rewrite has stopped adding temps. */
  saved: IrLocal[] = [];
  /** Boxed (or tdz) locals this function OWNS rather than received — the
   * wrapper makes their boxes and resume captures them, in `locals`
   * order. See the header's BOXES THE BODY OWNS section. */
  bodyBoxed: IrLocal[] = [];
  /** The subset the wrapper must allocate. A boxed PARAM is excluded: the
   * wrapper declares the parameter, and the emitter's prologue re-boxes
   * every boxed argument into its slot before the body runs. */
  boxInits: IrLocal[] = [];
  readonly bodyBoxedIds = new Set<string>();
  /** The body boxes whose declaration sits inside a loop of an ASYNC body
   * (INC-27 U4): the declaration stays a `varDecl`, so the emitter's boxed
   * varDecl mints a FRESH box on every execution — JS's per-iteration
   * binding — and the next resumeClosure() packs whichever box the slot
   * holds now. That repack happens at every async suspension (each
   * subscribe/hop builds a new resume closure) and at NO generator one: a
   * yield carries no resume closure, so a generator re-enters through the
   * closure its wrapper built and would see the wrapper's box after a
   * yield. planBoxes therefore declines any loop box in a generator body
   * (board #179), and this set is only ever filled for async bodies. The
   * wrapper still pre-creates one (boxInits), so the env never packs a
   * null ref before the loop's first iteration has run. A loop `for`'s own
   * head variable is copied into a fresh box per iteration by lowerFor. */
  readonly loopBoxIds = new Set<string>();
  hoisted = 0;
  readonly frameFields: { name: string; type: IrType }[] = [];
  /** Dispatch states, each a stmt list that must end in a terminator. */
  readonly states: WStmt[][] = [];
  /** Parallel to `states`: the handler state of the innermost protected
   * region each one was created inside, or -1 for none. A state's handler
   * is fixed by WHERE IT WAS CREATED, which is the whole reason the frame
   * needs no try-entry stack (see the header). */
  readonly handlerOf: number[] = [];
  /** Protected regions open during linearization, innermost last. */
  readonly regions: { handler: number; seq: number }[] = [];
  /** Each region's catch binding, by handler state — recorded when the
   * region opens, read when the catch arm's routing table is built. */
  readonly catchBindings = new Map<number, string | null>();
  /** Stage B: parallel to `handlerOf`, but a DIFFERENT nesting than the
   * catch-region stack — a finally region covers BOTH the try body AND
   * the catch body (a throw from inside catch still has to run the
   * SAME finally; the catch body is not protected by its own try's
   * catch, but IS protected by that try's finally), while `regions`
   * (catch/handler) covers only the try body. `lowerTry` pushes/pops
   * the two independently to get this right. -1 for "no enclosing
   * finally", the same sentinel `handlerOf` uses. */
  readonly finallyOf: number[] = [];
  /** Parallel to `handlerOf`/`finallyOf`: the push-order seq of whichever
   * region entry each state's own handlerOf/finallyOf names, or -1 to
   * match. `nearestOf()`'s only inputs — see `protectionSeq`'s own doc
   * comment for why comparing these two answers "which is nearer". */
  readonly handlerSeq: number[] = [];
  readonly finallySeq: number[] = [];
  /** Open finally regions, innermost last — each one's own entry state
   * (where completion(), the GENRET default, and the uncaught-exception
   * default detour to instead of completing directly, once they find an
   * open region here). */
  readonly finallyRegions: { entry: number; seq: number }[] = [];
  /** NEAREST-ENCLOSING-PROTECTION, stage B round 3 (F1/F2/F4): `regions`
   * and `finallyRegions` are two SEPARATE stacks, but `lowerTry` pushes
   * and pops both in the SAME temporal order it actually recurses through
   * source nesting — a single monotonic counter, stamped onto each push
   * (both stacks share it), turns "which stack's top entry is more
   * recently pushed" into a plain integer comparison, which IS "which
   * protection is more deeply nested" for real exceptions. RETURN/GENRET
   * never need this: neither is ever caught by an enclosing handler (a
   * `return`/`.return()` completion skips catch blocks entirely — only
   * finally chains apply — completeOrPark/genretRouting read `finallyOf`
   * alone, correctly, unchanged here). THROW is the one completion kind
   * that genuinely can land in either an enclosing handler or an
   * enclosing finally, and which one is nearer depends on nesting order,
   * not a fixed priority: a full `try/catch/finally` nests its own catch
   * INSIDE its own finally (handler pushed after, so handler wins for
   * that try's own body — lowerTry's header comment), while an inner
   * `try/finally` wrapped by a SEPARATE outer `try/catch` nests the
   * other way (finally pushed after, so finally wins) — the same pair of
   * fields, `handlerOf`/`finallyOf`, cannot answer "which one" without
   * this. */
  protectionSeq = 0;
  /** Exploded break/continue targets, innermost last. */
  readonly jumps: (JumpScope & { breakState: number; continueState: number | null })[] = [];
  awaitSites = 0;
  /** Lazy, like awaitSlot's %await<k> slots: most functions have no
   * finally at all, so %pending.kind/%pending.value only join the frame
   * the first time a suspending (or GENRET/return-crossed) finally is
   * actually lowered. ONE pair serves every finally region in the
   * function — nested finallys process their parked completion
   * sequentially (probe-gen-cell.ts's case C), never concurrently, so
   * there is only ever one pending completion in flight at a time. */
  pendingFieldsAdded = false;
  /** The type of `%pending.delegate`, once a return parked one. */
  pendingDelegateType: IrType | null = null;
  /** The finally statements lowered so far, and the finally bodies around
   * the statement being lowered (keepPending). */
  finallysLowered = 0;
  finallyBodies = 0;
  /** Does the frame have `%pending.leave`? */
  pendingLeaveAdded = false;
  /** Does the frame have `%pending.any`? */
  pendingAnyAdded = false;
  /** The try statements protecting the statement being hoisted. */
  tryDepth = 0;

  constructor(
    readonly mod: IrModule,
    readonly fn: IrFunction,
    readonly refuse: Refuse,
  ) {
    this.loc = fn.loc;
    this.frameShapeId = `%frame.${fn.name}`;
    this.resumeName = `%${fn.name}.resume`;
    this.frameType = { kind: "record", shapeId: this.frameShapeId };
    // Base-typed, not frame-typed: the ONE signature every resume shares.
    this.resumeType = { kind: "func", params: [widenType(FRAME_BASE)], ret: VOID };
    this.promiseType = { kind: "promise", inner: fn.returnType };
    this.genType =
      fn.generator !== undefined
        ? { kind: "generator", yieldT: fn.generator.yieldT, retT: fn.returnType, nextT: fn.generator.nextT }
        : null;
    this.locals = [...fn.locals];
    this.body = fn.body;
  }
}

/* FunctionLowering's methods that live in part files (smb/, partial-class/install-part.ts). */
installPart(FunctionLowering, smbEntryPart);
installPart(FunctionLowering, smbHoistPart);
installPart(FunctionLowering, smbConditionalPart);
installPart(FunctionLowering, smbPositionsPart);
installPart(FunctionLowering, smbFramePart);
installPart(FunctionLowering, smbCompletionPart);
installPart(FunctionLowering, smbStatesPart);
installPart(FunctionLowering, smbSuspensionPart);
installPart(FunctionLowering, smbControlFlowPart);
installPart(FunctionLowering, smbLeavePart);
installPart(FunctionLowering, smbEmittedPart);

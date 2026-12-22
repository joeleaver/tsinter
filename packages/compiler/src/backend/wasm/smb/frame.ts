/* FunctionLowering part: the frame shape (its fields, the pending
 * completion's, the await slots) and the IR construction helpers over
 * it (frame and generator refs, field reads and writes, the resume
 * closure, the saves and restores around a suspension).
 *
 * Installed on FunctionLowering.prototype by installPart (function-lowering.ts). */
import { type IrExpr, type IrParam, type IrType, CAUGHT, F64 } from "../../../ir/nodes.js";
import { type WStmt, type WExpr, widenExpr } from "./wir.js";
import {
  FRAME_LOCAL,
  STATE_FIELD,
  PROMISE_FIELD,
  GEN_FIELD,
  PENDING_KIND_FIELD,
  PENDING_VALUE_FIELD,
  PENDING_EXC_FIELD,
  PENDING_DELEGATE_FIELD,
  slotOf,
} from "./frame-names.js";
import type { FunctionLowering } from "./function-lowering.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const smbFramePart = {
  /* ── the frame shape ─────────────────────────────────────────────────── */

  buildFrameFields(): void {
    this.frameFields.push({ name: STATE_FIELD, type: F64 });
    // A generator's frame carries the back-reference to its OWN $gen
    // (GEN_FIELD); an async function's carries the promise it settles
    // (PROMISE_FIELD) — mutually exclusive, mirroring fn.generator/
    // fn.async themselves.
    this.frameFields.push(
      this.genType !== null
        ? { name: GEN_FIELD, type: this.genType }
        : { name: PROMISE_FIELD, type: this.promiseType },
    );
    for (const l of this.saved) this.frameFields.push({ name: slotOf(l.id), type: l.type });
    // %await<k> slots are appended as linearization discovers the sites;
    // the emitter reads a shape's field order verbatim, so append order IS
    // the layout and nothing later re-sorts it. %pending.kind/%pending.value
    // (stage B) join the same way, lazily, the first time a finally is
    // actually lowered — see pendingFields()'s own doc comment.
  },

  /** Adds %pending.kind/%pending.value/%pending.exc to the frame on
   * first use, a no-op after (mirrors awaitSlot's lazy append, but ONE
   * set for the whole function rather than one per site — see
   * PENDING_KIND_FIELD's own doc comment for when one set is enough).
   * %pending.value's type is `this.fn.returnType` — ALREADY the lane's
   * completion-value type, not the wrapper's own declared signature:
   * `this.promiseType` above is built by WRAPPING `fn.returnType`
   * (`{kind:"promise", inner: fn.returnType}`), so `fn.returnType`
   * itself is the unwrapped settle payload for async and retT directly
   * for a generator (genType's own construction reads `retT:
   * fn.returnType`) — completion() already relies on this exact fact
   * for its own settle() value, never re-deriving against promiseType.
   * %pending.exc is added unconditionally alongside the other two
   * (never independently lazy) — PENDING_EXC_FIELD's own doc comment
   * has the reasoning: a static build cannot know in advance whether
   * THIS specific finally will ever receive a parked throw, and
   * reraisePending's own THROW arm is built the same way for every
   * finally regardless. */
  pendingFields(): void {
    if (this.pendingFieldsAdded) return;
    this.pendingFieldsAdded = true;
    this.frameFields.push({ name: PENDING_KIND_FIELD, type: F64 });
    this.frameFields.push({ name: PENDING_VALUE_FIELD, type: this.fn.returnType });
    this.frameFields.push({ name: PENDING_EXC_FIELD, type: CAUGHT });
  },

  /** The frame field of a parked delegation's executor, the same type
   * wherever one function delegates. */
  pendingDelegate(type: IrType): void {
    if (this.pendingDelegateType !== null) return;
    this.pendingDelegateType = type;
    this.frameFields.push({ name: PENDING_DELEGATE_FIELD, type });
  },

  /** A dedicated frame field for ONE suspension site's pre-suspend operand
   * — shared machinery despite the "%awaitN" name (minted when only
   * await used it; yield's own "yield" case in lowerSuspension reuses it
   * too, stage C's fix for the same reason await already needed it: the
   * operand must be EVALUATED, its side effects landed in a local
   * `saves()` can see, BEFORE `saves()` runs, not re-embedded into the
   * suspending op itself where it would evaluate AFTER the save already
   * ran). Renaming the field prefix per-form was considered and rejected
   * — it is an internal slot label several tests already assert on
   * verbatim, and the field's OWN doc comments here explain what it is;
   * a form-specific name would buy nothing a comment doesn't already. */
  awaitSlot(type: IrType): string {
    const name = `%await${++this.awaitSites}`;
    this.frameFields.push({ name, type });
    return name;
  },

  /* ── IR construction helpers ─────────────────────────────────────────── */

  frameRef(): WExpr {
    return { kind: "varRef", localId: FRAME_LOCAL, type: this.frameType, loc: this.loc };
  },

  /** `frame.%gen` — the generator's own $gen<triple> struct. Only valid
   * where genType is non-null (a generator function), which every yield
   * site is: yieldExpr is frontend-fenced to generator bodies, so
   * reaching lowerSuspension's "yield" form already proves it. */
  genRef(): WExpr {
    return this.get(GEN_FIELD, this.genType!);
  },

  get(field: string, type: IrType): WExpr {
    return { kind: "recordGet", obj: widenExpr(this.frameRef()), shapeId: this.frameShapeId, field, type, loc: this.loc };
  },

  set(field: string, value: WExpr): WStmt {
    return {
      kind: "recordSet",
      obj: widenExpr(this.frameRef()),
      shapeId: this.frameShapeId,
      field,
      value: widenExpr(value),
      loc: this.loc,
    };
  },

  num(value: number): IrExpr {
    return { kind: "numLit", value, type: F64, loc: this.loc };
  },

  ret(): WStmt {
    return { kind: "return", value: null, loc: this.loc };
  },

  /** Resume's environment: the boxes it must be handed to run a body.
   * RECEIVED captures first, in the async function's own captures[]
   * order, then the boxes the body owns in `locals` order — a function of
   * the input alone, so the env layout is deterministic. Every re-entry
   * unpacks the same boxes, which is what closure aliasing depends on. */
  resumeCaptures(): IrParam[] {
    return [
      ...(this.fn.captures ?? []),
      ...this.bodyBoxed.map((l) => ({ localId: l.id, name: l.name, type: l.type })),
    ];
  },

  /** The resume closure, materialized per use (see the header: it cannot
   * live in the frame). Its capture list is resumeCaptures()'s ids: in
   * the WRAPPER those name the boxes it just made, and inside resume they
   * name the slots its own prologue unpacked — the same boxes either way. */
  resumeClosure(): WExpr {
    return {
      kind: "closure",
      fnName: this.resumeName,
      captures: this.resumeCaptures().map((c) => c.localId),
      type: this.resumeType,
      loc: this.loc,
    };
  },

  saves(): WStmt[] {
    return this.saved.map((l) =>
      this.set(slotOf(l.id), { kind: "varRef", localId: l.id, type: l.type, loc: this.loc }),
    );
  },

  restores(): WStmt[] {
    return this.saved.map((l) => ({
      kind: "assign" as const,
      localId: l.id,
      value: widenExpr(this.get(slotOf(l.id), l.type)),
      loc: this.loc,
    }));
  },
} satisfies ThisType<FunctionLowering> & PartMethods;

declare module "./function-lowering.js" {
  interface FunctionLowering {
    buildFrameFields: (typeof smbFramePart)["buildFrameFields"];
    pendingFields: (typeof smbFramePart)["pendingFields"];
    pendingDelegate: (typeof smbFramePart)["pendingDelegate"];
    awaitSlot: (typeof smbFramePart)["awaitSlot"];
    frameRef: (typeof smbFramePart)["frameRef"];
    genRef: (typeof smbFramePart)["genRef"];
    get: (typeof smbFramePart)["get"];
    set: (typeof smbFramePart)["set"];
    num: (typeof smbFramePart)["num"];
    ret: (typeof smbFramePart)["ret"];
    resumeCaptures: (typeof smbFramePart)["resumeCaptures"];
    resumeClosure: (typeof smbFramePart)["resumeClosure"];
    saves: (typeof smbFramePart)["saves"];
    restores: (typeof smbFramePart)["restores"];
  }
}

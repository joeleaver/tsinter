/* Assembler part: an awaited promise, read back. The re-entry rejection
 * check, a settled promise's payload read by a static type, and the
 * union-armed await's value (`%async.settledUnion`).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, isUnitType } from "../../../../ir/nodes.js";
import { PROM_F64, PROM_KIND, PROM_OBSERVED, PROM_PRE, PROM_REF, PROM_STATE } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { UNDEF_UNION_TAG } from "../../undef.js";
import { boxTag } from "../../unions.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseAwaitedPart = {
  /* ── the awaited promise, read back ─────────────────────────────────────
   *
   * Three helpers the plain await ops and their union-armed twins share.
   * The union forms differ from the plain ones only in HOW they reach the
   * promise (one tag test and a narrow); everything after is identical, so
   * it lives here once. */

  /** The re-entry rejection check, over a local already holding the
   * awaited promise: observe it (this frame is about to re-throw, so it
   * IS handled), copy the payload into the exception cell (kind LAST, the
   * commit) and unwind — which lands in resume's own catch and becomes
   * this frame's rejection. */
  emitRejectCheckOn(pr: number): void {
    const code = this.fn.code;
    const exc = this.exc();
    code.localGet(pr);
    code.structGet(this.proms.promT, PROM_STATE);
    code.i32Const(2);
    code.i32Eq();
    this.openIf();
    code.localGet(pr);
    code.i32Const(1);
    code.structSet(this.proms.promT, PROM_OBSERVED);
    code.localGet(pr);
    code.structGet(this.proms.promT, PROM_F64);
    code.globalSet(exc.f64G);
    code.localGet(pr);
    code.structGet(this.proms.promT, PROM_REF);
    code.globalSet(exc.refG);
    code.localGet(pr);
    code.structGet(this.proms.promT, PROM_PRE);
    code.globalSet(exc.preG);
    code.localGet(pr);
    code.structGet(this.proms.promT, PROM_KIND);
    code.globalSet(exc.kindG);
    this.emitUnwind();
    this.close();
  },

  /** A settled promise's payload, read back by a STATIC type — the
   * payload triple carries no type of its own. `push` leaves the promise
   * on `c`'s stack; false means the representation refused, under `what`.
   * Takes the buffer rather than using this.fn.code because the
   * combinators' reaction functions are built outside any IR function. */
  emitSettledPayload(
    c: Code,
    t: IrType,
    push: () => void,
    what: string,
    loc: SrcLoc | undefined,
  ): boolean {
    const promT = this.proms.promT;
    if (t.kind === "f64") {
      push();
      c.structGet(promT, PROM_F64);
      return true;
    }
    if (t.kind === "bool") {
      push();
      c.structGet(promT, PROM_F64);
      if (this.undefSlots) {
        // the slot's undefined (2) survives the promise (S119)
        c.i32TruncF64S();
        return true;
      }
      c.f64Const(0);
      c.f64Ne();
      return true;
    }
    if (t.kind === "jsval" || t.kind === "dyn") {
      // Boards #176/#184: a `Promise<any>` may be a typed promise handed
      // out by %w.dynprom.resolve's identity — read through the helper
      // whose body finalizeDynProm chooses (see promReadDynFn).
      push();
      c.call(this.promReadDynFn());
      return true;
    }
    const val = this.mapType(t, loc);
    if (val === null || val.kind !== "ref") {
      this.refuse(`${what}:${t.kind}`, loc);
      return false;
    }
    push();
    c.structGet(promT, PROM_REF);
    // a slot holding undefined rides through as null (S119)
    if (this.undefSlots) c.refCastNull(val.typeIndex);
    else c.refCast(val.typeIndex);
    return true;
  },

  /** The `promiseTag` arm's payload subtype for an awaited
   * `Promise<T> | units` union — the cast target the three union-armed
   * ops narrow through. Null (refusal recorded) when the arm's
   * representation is out of tier. */
  awaitUnionArm(value: WExpr, promiseTag: number, loc: SrcLoc): number | null {
    const ut = value.type;
    if (ut.kind !== "union") throw new Error("await-union op over a non-union value");
    return this.unionArmStruct(ut.unionId, promiseTag, loc);
  },

  /** `await (p: Promise<T> | units)`'s value, in the RESULT union.
   *
   * THE TWO UNIONS DO NOT SHARE A NUMBERING, and that is the whole
   * difficulty. The awaited union's arms are `[Promise<T>, ...units]`; the
   * result's are `[T, ...units]` (nodes.ts's awaitUnionExpr contract) —
   * two different interned unions, each sorted by typeKey, so a unit arm's
   * tag can MOVE between them. `Promise<number> | null` is the smallest
   * witness: "null" sorts after "promise<f64>" but before "f64", so null
   * is arm 0 going in and arm 1 coming out. Passing the value through
   * unchanged would be a silent miscompile — a unit instance is interned
   * per TAG across the whole module, so the wrong tag is a well-typed lie.
   *
   * So every arm is mapped BY TYPE (typeEquals against the result's
   * canonical arms), never by position, and a lookup that fails refuses by
   * name instead of guessing. Unit arms carry no payload, which makes the
   * whole conversion the retag: one interned instance for another. */
  emitSettledUnion(e: Extract<WExpr, { kind: "%async.settledUnion" }>): void {
    const code = this.fn.code;
    const ut = e.value.type;
    if (ut.kind !== "union") throw new Error("%async.settledUnion over a non-union value");
    const inDef = this.unionDef(ut.unionId);
    const promArm = inDef.arms[e.promiseTag];
    if (promArm?.kind !== "promise") throw new Error("%async.settledUnion promiseTag is not a promise arm");
    if (e.type.kind !== "union") {
      // A non-union result means the value had nowhere to put the unit
      // arms; the frontend only builds one when it interned the combined
      // union, so this is a contract breach, not a representation gap.
      this.refuse("expr:%async.settledUnion:non-union-result", e.loc);
      code.unreachable();
      return;
    }
    const outId = e.type.unionId;
    // Plan every arm before emitting (unionDisc's rule): one unmappable
    // arm refuses the whole read rather than leaving partial code.
    const innerTag = this.unionArmTag(outId, promArm.inner);
    if (innerTag < 0) {
      this.refuse(`expr:%async.settledUnion:inner:${promArm.inner.kind}`, e.loc);
      code.unreachable();
      return;
    }
    const units: { inTag: number; global: number }[] = [];
    const outArms = this.unionDef(outId).arms;
    for (const [i, arm] of inDef.arms.entries()) {
      if (i === e.promiseTag) continue;
      if (!isUnitType(arm)) throw new Error("%async.settledUnion over a non-unit sibling arm");
      const outTag = this.unionArmTag(outId, arm);
      if (outTag < 0) {
        this.refuse(`expr:%async.settledUnion:unit:${arm.kind}`, e.loc);
        code.unreachable();
        return;
      }
      units.push({ inTag: boxTag(inDef.arms, i), global: this.unions.unitGlobal(outArms, outTag) });
    }
    if (this.undefinedArmTag(ut.unionId) < 0) {
      // undefined in a union with no arm for it (a missing array element, S119)
      units.push({ inTag: UNDEF_UNION_TAG, global: this.unions.undefGlobal() });
    }
    const innerIsUnit = isUnitType(promArm.inner);
    const outArm = innerIsUnit ? 0 : this.unionArmStruct(outId, innerTag, e.loc);
    const inArm = this.unionArmStruct(ut.unionId, e.promiseTag, e.loc);
    if (outArm === null || inArm === null) {
      code.unreachable();
      return;
    }

    const baseRef = this.unions.baseRef();
    const u = this.acquireScratch(baseRef);
    this.walkExpr(e.value);
    code.localSet(u);
    code.localGet(u);
    code.structGet(this.unions.base(), 0);
    code.i32Const(e.promiseTag);
    code.i32Eq();
    this.openIfResult(baseRef);
    if (innerIsUnit) {
      // A unit inner (`Promise<undefined>`) has no payload to read: the
      // settled value IS the interned instance for its result tag.
      code.globalGet(this.unions.unitGlobal(outArms, innerTag));
    } else {
      const ok = this.emitSettledPayload(
        code,
        promArm.inner,
        () => {
          code.localGet(u);
          code.refCast(inArm);
          code.structGet(inArm, 1);
        },
        "expr:%async.settledUnion",
        e.loc,
      );
      if (!ok) code.unreachable();
      else this.emitSlotBox(code, outId, outArms, innerTag, outArm);
    }
    code.else_();
    for (const arm of units) {
      code.localGet(u);
      code.structGet(this.unions.base(), 0);
      code.i32Const(arm.inTag);
      code.i32Eq();
      this.openIfResult(baseRef);
      code.globalGet(arm.global);
      code.else_();
    }
    // No arm matched: a corrupted tag, loud like every other union
    // dispatch's default.
    code.unreachable();
    for (let i = 0; i < units.length; i++) this.close();
    this.close();
    this.releaseScratch(baseRef, u);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitRejectCheckOn: (typeof promiseAwaitedPart)["emitRejectCheckOn"];
    emitSettledPayload: (typeof promiseAwaitedPart)["emitSettledPayload"];
    awaitUnionArm: (typeof promiseAwaitedPart)["awaitUnionArm"];
    emitSettledUnion: (typeof promiseAwaitedPart)["emitSettledUnion"];
  }
}

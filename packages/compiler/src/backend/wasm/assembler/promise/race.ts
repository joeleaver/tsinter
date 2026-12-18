/* Assembler part: Promise.race. Its reaction (first settle wins), the
 * retag plan for an entry whose payload type differs from the result's,
 * and the combinator itself.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, type IrType, type SrcLoc, isUnitType, typeEquals, typeKey } from "../../../../ir/nodes.js";
import { PROM_REF, PROM_STATE, RACEE_DST, RACEE_SRC } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import { boxTag } from "../../unions.js";
import type { ValType } from "../../module.js";
import { EXC_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseRacePart = {
  /** One Promise.race entry settling — the spec's pair of capability
   * callbacks. A rejection copies raw (a reason is not the inner type); a
   * fulfilment converts the payload to the RESULT's inner type first,
   * which is what `adapt` means below and the only reason a race reaction
   * is interned per (from, to) rather than once. */
  raceReactionFor(from: IrType, to: IrType, loc: SrcLoc, bridge = false): number | null {
    // A dyn race (`Promise<any>` entries into a `Promise<any>`): an entry
    // may be a typed promise handed out by %w.dynprom.resolve's identity
    // (boards #176/#184), so it copies through the dyn view in a gated
    // module — its own reaction, never the typed race's raw "copy".
    if (!bridge && typeEquals(from, to) && (from.kind === "jsval" || from.kind === "dyn")) return this.dynCopyRxFn();
    // JavaScript resolves the result with the entry's value, which may have
    // a `then` by now (promise/settle-check.ts).
    const same = typeEquals(from, to);
    const asks = !bridge && same && this.settleCheckOf(to, loc) !== null;
    const key = !same || asks ? `${typeKey(from)}=>${typeKey(to)}` : "copy";
    // INC-27 U4: who shares the "copy" reaction decides its body at
    // finalizeDynProm — a typed same-type Promise.race must copy raw, a dyn
    // bridge in a module that boxes typed promises must convert.
    if (key === "copy") {
      if (bridge) this.copyBridgeUsed = true;
      else this.copyRaceLoc ??= loc;
    }
    const hit = this.raceRxFns.get(key);
    if (hit !== undefined) return hit;
    // Plan the whole conversion before declaring anything: an entry the
    // adapter cannot express refuses by name and emits no function.
    let adapt: ((c: Code, src: number) => void) | null = null;
    if (key === "copy") {
      adapt = null; // the settleFrom path below
    } else if (same) {
      adapt = null; // the same, the value asked first
    } else if (to.kind !== "union") {
      // The frontend fences entries to the result type, one of its arms,
      // or a sub-union of it — all three need a union result.
      this.refuse(`intrinsic:promise.race:adapt:${to.kind}`, loc);
      return null;
    } else if (from.kind === "union") {
      const plan = this.raceRetagPlan(from.unionId, to.unionId, loc);
      if (plan === null) return null;
      adapt = (c, src) => this.emitRaceRetag(c, src, to.unionId, plan);
    } else {
      const tag = this.unionArmTag(to.unionId, from);
      if (tag < 0) {
        this.refuse(`intrinsic:promise.race:adapt:arm:${from.kind}`, loc);
        return null;
      }
      if (isUnitType(from)) {
        const g = this.unions.unitGlobal(this.unionDef(to.unionId).arms, tag);
        adapt = (c) => c.globalGet(g);
      } else {
        const arm = this.unionArmStruct(to.unionId, tag, loc);
        if (arm === null) return null;
        adapt = (c, src) => {
          if (!this.emitSettledPayload(c, from, () => c.localGet(src), "intrinsic:promise.race:adapt", loc)) {
            c.unreachable();
            return;
          }
          this.emitSlotBox(c, to.unionId, this.unionDef(to.unionId).arms, tag, arm);
        };
      }
    }

    const pair = this.resumeClosPair();
    const idx = this.mb.declareFunc(pair.fn, `%w.async.raceRx:${this.raceRxFns.size}`);
    this.raceRxFns.set(key, idx);
    const promT = this.proms.promT;
    const entryT = this.proms.raceEntryT;
    const c = new Code();
    const E = 2, DST = 3, SRC = 4;
    c.localGet(1);
    c.refCast(entryT);
    c.localSet(E);
    c.localGet(E);
    c.structGet(entryT, RACEE_DST);
    c.localSet(DST);
    c.localGet(E);
    c.structGet(entryT, RACEE_SRC);
    c.localSet(SRC);
    if (asks) {
      c.localGet(SRC);
      c.structGet(promT, PROM_STATE);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      this.pushSettled(c, to, () => {
        if (!this.emitSettledPayload(c, from, () => c.localGet(SRC), "intrinsic:promise.race:adapt", loc)) c.unreachable();
      }, loc);
      c.drop();
      c.end();
      c.localGet(DST);
      c.localGet(SRC);
      c.call(this.proms.settleFrom());
    } else if (adapt === null) {
      // Same inner type: the whole outcome moves across unread, state
      // included, so one call serves both fulfilment and rejection.
      c.localGet(DST);
      c.localGet(SRC);
      c.call(this.proms.settleFrom());
      // INC-27 U4: this body is SET at finalizeDynProm — unchanged in a
      // module that boxes no typed promise into dyn (see buildCopyRxGated
      // for the other case).
      const locals: ValType[] = [{ kind: "ref", nullable: true, typeIndex: entryT }, this.proms.promRef(), this.proms.promRef()];
      this.deferDynPromBody(idx, locals, c.bytes(), () => this.buildCopyRxGated());
      return idx;
    } else {
      c.localGet(SRC);
      c.structGet(promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.localGet(DST);
      c.localGet(SRC);
      c.call(this.proms.settleFrom());
      c.return_();
      c.end();
      c.localGet(DST);
      c.i32Const(EXC_REF);
      c.f64Const(0);
      const value = adapt;
      this.pushSettled(c, to, () => value(c, SRC), loc);
      c.i32Const(-1);
      c.i32Const(1);
      c.call(this.proms.settle());
    }
    this.mb.setBody(
      idx,
      [{ kind: "ref", nullable: true, typeIndex: entryT }, this.proms.promRef(), this.proms.promRef()],
      c.bytes(),
    );
    return idx;
  },

  /** A sub-union entry's arm-by-arm re-tagging into the result union.
   * Same problem as emitSettledUnion's: two interned unions number their
   * arms independently, so every arm is looked up BY TYPE and rebuilt
   * under the result's tag. Null (refusal recorded) when an arm has no
   * counterpart or no representation. */
  raceRetagPlan(
    fromId: string,
    toId: string,
    loc: SrcLoc,
  ): { tag: number; outTag: number; inArm: number | null; outArm: number | null }[] | null {
    const plan: { tag: number; outTag: number; inArm: number | null; outArm: number | null }[] = [];
    for (const [i, arm] of this.unionDef(fromId).arms.entries()) {
      const outTag = this.unionArmTag(toId, arm);
      if (outTag < 0) {
        this.refuse(`intrinsic:promise.race:adapt:arm:${arm.kind}`, loc);
        return null;
      }
      if (isUnitType(arm)) {
        plan.push({ tag: boxTag(this.unionDef(fromId).arms, i), outTag, inArm: null, outArm: null });
        continue;
      }
      const inArm = this.unionArmStruct(fromId, i, loc);
      const outArm = this.unionArmStruct(toId, outTag, loc);
      if (inArm === null || outArm === null) return null;
      plan.push({ tag: i, outTag, inArm, outArm });
    }
    return plan;
  },

  emitRaceRetag(
    c: Code,
    src: number,
    toId: string,
    plan: { tag: number; outTag: number; inArm: number | null; outArm: number | null }[],
  ): void {
    const baseRef = this.unions.baseRef();
    const base = this.unions.base();
    // The entry's fulfilment payload IS a union value (its inner type is a
    // union), so it reads back off the ref slot.
    const read = (): void => {
      c.localGet(src);
      c.structGet(this.proms.promT, PROM_REF);
      c.refCast(base);
    };
    for (const arm of plan) {
      read();
      c.structGet(base, 0);
      c.i32Const(arm.tag);
      c.i32Eq();
      c.ifResult(baseRef);
      if (arm.inArm === null || arm.outArm === null) {
        c.globalGet(this.unions.unitGlobal(this.unionDef(toId).arms, arm.outTag));
      } else {
        c.i32Const(arm.outTag);
        read();
        c.refCast(arm.inArm);
        c.structGet(arm.inArm, 1);
        this.emitArmBox(c, toId, this.unionDef(toId).arms, arm.outTag, arm.outArm);
      }
      c.else_();
    }
    // No arm: undefined in a union with no arm for it (S119), the one box
    // that is the same in the result union.
    read();
    for (let i = 0; i < plan.length; i++) c.end();
  },

  emitPromiseRace(e: Extract<IrExpr, { kind: "intrinsic" }>): void {
    const code = this.fn.code;
    if (e.type.kind !== "promise") throw new Error("promise.race outside its validated shape");
    const to = e.type.inner;
    // Every adapter resolves BEFORE any emission (unionDisc's rule): one
    // entry the tier cannot convert refuses the whole race.
    const reactions: number[] = [];
    for (const entry of e.args) {
      if (entry.type.kind !== "promise") throw new Error("promise.race entry is not a promise");
      const rx = this.raceReactionFor(entry.type.inner, to, e.loc);
      if (rx === null) {
        code.unreachable();
        return;
      }
      reactions.push(rx);
    }
    // EVERY entry evaluates before ANY of them is subscribed, because the
    // array literal is a separate expression from the call: an entry that
    // throws must leave its predecessors un-subscribed (and so NOT marked
    // handled), which interleaving the two loops would get wrong.
    const promRef = this.proms.promRef();
    const held: number[] = [];
    for (const entry of e.args) {
      const slot = this.acquireScratch(promRef);
      this.walkExpr(entry);
      code.localSet(slot);
      held.push(slot);
    }
    const result = this.acquireScratch(promRef);
    code.call(this.proms.mint());
    code.localSet(result);
    for (const [i, slot] of held.entries()) {
      code.localGet(slot);
      this.pushReactionClosure(code, reactions[i]!);
      code.localGet(result);
      code.localGet(slot);
      code.structNew(this.proms.raceEntryT);
      code.call(this.proms.subscribeHandled());
    }
    code.localGet(result);
    this.releaseScratch(promRef, result);
    for (const slot of held) this.releaseScratch(promRef, slot);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    raceReactionFor: (typeof promiseRacePart)["raceReactionFor"];
    raceRetagPlan: (typeof promiseRacePart)["raceRetagPlan"];
    emitRaceRetag: (typeof promiseRacePart)["emitRaceRetag"];
    emitPromiseRace: (typeof promiseRacePart)["emitPromiseRace"];
  }
}

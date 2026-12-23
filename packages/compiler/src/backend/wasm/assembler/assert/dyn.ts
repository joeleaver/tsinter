/* Assembler part: node:assert over dyn operands, its libCall segment
 * (assert.eqDyn, assert.expectsErrDyn).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN } from "../../dynb/layout.js";
import { bytesProtoLive } from "../../dynb/bytes-proto.js";
import { I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertDynPart = {
  /** After deepEqDyn: a getter named `constructor` on a byte array's
   * replaced prototype may have thrown (bytes-proto-equal.ts). */
  emitDeepEqPending(): void {
    if (bytesProtoLive(this.dyn) && this.accessorsLive) this.emitPendingCheck();
  },

  /** node:assert over dyn operands, a segment of emitAssertLibCall: dyn
   * equality and a dyn thrown value checked against an expected error.
   * Returns false, emitting nothing, for any other libCall. */
  emitAssertDynCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      // (a, b, negated, deep, msg, hasMsg) -> void. strictEqual/
      // notStrictEqual/deepStrictEqual/notDeepStrictEqual over dyn
      // values (increment 23 P2b, retiring the P2a refusal). Same
      // eager-IR-order argument-evaluation shape as eqF64/eqStr above;
      // `same` branches on `deep` FIRST to pick the comparison
      // algorithm (P2a's own `deepEqDyn`/`sameValueDyn`), THEN xors
      // with `negated`. On failure, `ia = cfInspect(a)` is computed
      // ONCE (both the eq and neq assemblers need it; only eq also
      // needs `ib`), then routed to `dynNeqFailHelper`/`dynEqFailHelper`
      // (D.1-D.5) exactly as D.9's own boxing shim routes eqStr's own
      // failure path — `assert.eqDyn` itself never re-enters here, the
      // comparison above has already decided.
      case "assert.eqDyn": {
        const dynRefT = this.dyn.dynRef();
        const strRefT = this.strRef;
        const aLocal = this.acquireScratch(dynRefT);
        const bLocal = this.acquireScratch(dynRefT);
        const negatedLocal = this.acquireScratch(I32);
        const deepLocal = this.acquireScratch(I32);
        const msgLocal = this.acquireScratch(strRefT);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(aLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(bLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(negatedLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(deepLocal);
        this.walkExpr(e.args[4]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[5]!);
        code.localSet(hasMsgLocal);

        const sameLocal = this.acquireScratch(I32);
        code.localGet(deepLocal);
        this.openIfResult(I32);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.call(this.dyn.deepEqDyn());
        code.else_();
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.call(this.dyn.sameValueDyn());
        this.close();
        code.localSet(sameLocal);
        this.emitDeepEqPending();

        code.localGet(sameLocal);
        code.localGet(negatedLocal);
        code.i32Xor();
        code.i32Eqz();
        this.openIf();
        const iaLocal = this.acquireScratch(strRefT);
        code.localGet(aLocal);
        code.call(this.insp.cfInspect());
        code.localSet(iaLocal);
        const msgResultLocal = this.acquireScratch(strRefT);
        code.localGet(negatedLocal);
        this.openIf();
        code.localGet(aLocal);
        code.localGet(iaLocal);
        code.localGet(deepLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.dynNeqFailHelper());
        code.localSet(msgResultLocal);
        code.else_();
        const ibLocal = this.acquireScratch(strRefT);
        code.localGet(bLocal);
        code.call(this.insp.cfInspect());
        code.localSet(ibLocal);
        code.localGet(aLocal);
        code.localGet(bLocal);
        code.localGet(iaLocal);
        code.localGet(ibLocal);
        code.localGet(deepLocal);
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.dynEqFailHelper());
        code.localSet(msgResultLocal);
        this.releaseScratch(strRefT, ibLocal);
        this.close();
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgResultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(strRefT, msgResultLocal);
        this.releaseScratch(strRefT, iaLocal);
        this.close();
        this.releaseScratch(I32, sameLocal);
        this.releaseScratch(dynRefT, aLocal);
        this.releaseScratch(dynRefT, bLocal);
        this.releaseScratch(I32, negatedLocal);
        this.releaseScratch(I32, deepLocal);
        this.releaseScratch(strRefT, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      // (actual, expected, msg, hasMsg) -> void. `assert.throws`'s own
      // object-shape matcher (increment 23 P2b, D.7 — scr_assert_
      // expects_err_dyn ported): when BOTH sides are OBJ, walk
      // EXPECTED's own keys (skipping the reserved "%error" marker) and
      // require each to `deepEqDyn` against ACTUAL's value at the same
      // key — extra ACTUAL keys are fine, Node walks expected's keys
      // ONLY. On the first mismatch, on a missing key, or when EITHER
      // side is not an OBJ, fall through to the full `deepStrictEqual`
      // (deep=true, negated=false) via the SAME `dynEqFailHelper` path
      // `assert.eqDyn` above uses (never re-entering `eqDyn` itself,
      // matching D.9's own "never re-enter eqDyn" discipline: the walk
      // here has already decided, so it goes straight to the failure
      // assembler when it fails, and returns silently when it does not).
      // Claims NOTHING in the six-corpus set (its only known consumer,
      // 1722, is regex-blocked to a later increment) — built anyway per
      // D.7's own recommendation: cheap on top of machinery this pass
      // already builds, and it retires a name from the refusal
      // histogram now rather than re-loading this context later.
      case "assert.expectsErrDyn": {
        const dynRefT = this.dyn.dynRef();
        const objRefT = this.dyn.objRef();
        const objT = this.dyn.objT();
        const entryT = this.dyn.entryT();
        const entriesArrT = this.dyn.entriesArrayType();
        const strRefT = this.strRef;
        const actualLocal = this.acquireScratch(dynRefT);
        const expectedLocal = this.acquireScratch(dynRefT);
        const msgLocal = this.acquireScratch(strRefT);
        const hasMsgLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(actualLocal);
        this.walkExpr(e.args[1]!);
        code.localSet(expectedLocal);
        this.walkExpr(e.args[2]!);
        code.localSet(msgLocal);
        this.walkExpr(e.args[3]!);
        code.localSet(hasMsgLocal);

        // matched = both OBJ && every expected-OWN-entry (except the
        // "%error" key) deep-equals actual's own value at that key —
        // walking expected's own `entries` array directly, the SAME
        // representation `deepEqDyn`'s own OBJ arm walks (dyn.ts), NOT
        // the heavier `objWalk` (that produces a user-visible
        // `Object.keys()` dyn array; this needs only the raw entries).
        const matchedLocal = this.acquireScratch(I32);
        code.i32Const(0);
        code.localSet(matchedLocal);
        code.localGet(actualLocal);
        code.call(this.dyn.isObject());
        code.localGet(expectedLocal);
        code.call(this.dyn.isObject());
        code.i32And();
        this.openIf();
        code.i32Const(1);
        code.localSet(matchedLocal);
        const eoLocal = this.acquireScratch(objRefT);
        const aoLocal = this.acquireScratch(objRefT);
        this.dyn.objPayload(code, (c) => c.localGet(expectedLocal));
        code.localSet(eoLocal);
        this.dyn.objPayload(code, (c) => c.localGet(actualLocal));
        code.localSet(aoLocal);
        const nLocal = this.acquireScratch(I32);
        const iLocal = this.acquireScratch(I32);
        code.localGet(eoLocal);
        code.structGet(objT, OBJ_LEN);
        code.localSet(nLocal);
        code.i32Const(0);
        code.localSet(iLocal);
        const breakPos = this.openBlock();
        const continuePos = this.openLoop();
        code.localGet(iLocal);
        code.localGet(nLocal);
        code.i32GeS();
        this.brTo(breakPos, true);
        const entryLocal = this.acquireScratch(this.dyn.entryRef());
        const keyLocal = this.acquireScratch(strRefT);
        code.localGet(eoLocal);
        code.structGet(objT, OBJ_ENTRIES);
        code.localGet(iLocal);
        code.arrayGet(entriesArrT);
        code.localSet(entryLocal);
        code.localGet(entryLocal);
        code.structGet(entryT, ENTRY_KEY);
        code.localSet(keyLocal);
        code.localGet(keyLocal);
        this.pushStrLitInto(code, "%error");
        code.call(this.strEqHelper());
        code.i32Eqz();
        this.openIf(); // skip the reserved marker entirely
        const bvLocal = this.acquireScratch(dynRefT);
        code.localGet(aoLocal);
        code.localGet(keyLocal);
        code.call(this.dyn.objGet());
        code.localTee(bvLocal);
        code.refIsNull();
        this.openIf();
        code.i32Const(0);
        code.localSet(matchedLocal);
        this.brTo(breakPos, false);
        code.else_();
        code.localGet(entryLocal);
        code.structGet(entryT, ENTRY_VALUE); this.dyn.guardCell(code);
        code.localGet(bvLocal);
        code.call(this.dyn.deepEqDyn());
        code.i32Eqz();
        this.openIf();
        this.emitDeepEqPending();
        code.i32Const(0);
        code.localSet(matchedLocal);
        this.brTo(breakPos, false);
        this.close();
        this.close();
        this.releaseScratch(dynRefT, bvLocal);
        this.close();
        this.releaseScratch(strRefT, keyLocal);
        this.releaseScratch(this.dyn.entryRef(), entryLocal);
        code.localGet(iLocal);
        code.i32Const(1);
        code.i32Add();
        code.localSet(iLocal);
        this.brTo(continuePos, false);
        this.close();
        this.close();
        this.releaseScratch(I32, iLocal);
        this.releaseScratch(I32, nLocal);
        this.releaseScratch(objRefT, aoLocal);
        this.releaseScratch(objRefT, eoLocal);
        this.close();
        code.localGet(matchedLocal);
        code.i32Eqz();
        this.openIf();
        const iaLocal = this.acquireScratch(strRefT);
        code.localGet(actualLocal);
        code.call(this.insp.cfInspect());
        code.localSet(iaLocal);
        const ibLocal = this.acquireScratch(strRefT);
        code.localGet(expectedLocal);
        code.call(this.insp.cfInspect());
        code.localSet(ibLocal);
        const msgResultLocal = this.acquireScratch(strRefT);
        code.localGet(actualLocal);
        code.localGet(expectedLocal);
        code.localGet(iaLocal);
        code.localGet(ibLocal);
        code.i32Const(1); // deep=true
        code.localGet(msgLocal);
        code.localGet(hasMsgLocal);
        code.call(this.dynEqFailHelper());
        code.localSet(msgResultLocal);
        this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(msgResultLocal), "ERR_ASSERTION");
        this.emitUnwind();
        this.releaseScratch(strRefT, msgResultLocal);
        this.releaseScratch(strRefT, ibLocal);
        this.releaseScratch(strRefT, iaLocal);
        this.close();
        this.releaseScratch(I32, matchedLocal);
        this.releaseScratch(dynRefT, actualLocal);
        this.releaseScratch(dynRefT, expectedLocal);
        this.releaseScratch(strRefT, msgLocal);
        this.releaseScratch(I32, hasMsgLocal);
        return true;
      }
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDeepEqPending: (typeof assertDynPart)["emitDeepEqPending"];
    emitAssertDynCall: (typeof assertDynPart)["emitAssertDynCall"];
  }
}

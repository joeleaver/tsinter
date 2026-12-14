/* Assembler part: assert.ifError. Its libCall segment, the shared
 * failure, and a string's inspect rendering into a local.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import { ERR_NAME, ERR_MESSAGE } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertIfErrorPart = {
  /** assert.ifError over each static type and over dyn, a segment of
   * emitAssertLibCall. Returns false, emitting nothing, for any other
   * libCall. */
  emitAssertIfErrorCall(e: Extract<IrExpr, { kind: "libCall" }>): boolean {
    const code = this.fn.code;
    switch (e.fn) {
      // (v) -> void. assert.ifError over an %Error-hierarchy value: the
      // error's message, or its name when the message is empty
      // (scr_assert_iferror_err). Both fields are NON-NULLABLE str
      // arrays on exc().errT (errToStrHelper's own stance: "a reached
      // error always carries two real arrays") — no null check needed.
      case "assert.ifErrorErr": {
        const errT = this.exc().errT;
        const errRefT: ValType = { kind: "ref", nullable: true, typeIndex: errT };
        const vLocal = this.acquireScratch(errRefT);
        this.walkExpr(e.args[0]!);
        code.localSet(vLocal);
        this.emitIfErrorFail(code, () => {
          code.localGet(vLocal);
          code.structGet(errT, ERR_MESSAGE);
          code.arrayLen();
          this.openIfResult(this.strRef);
          code.localGet(vLocal);
          code.structGet(errT, ERR_MESSAGE);
          code.else_();
          code.localGet(vLocal);
          code.structGet(errT, ERR_NAME);
          this.close();
        });
        this.releaseScratch(errRefT, vLocal);
        return true;
      }
      case "assert.ifErrorF64": {
        const vLocal = this.acquireScratch(F64);
        this.walkExpr(e.args[0]!);
        code.localSet(vLocal);
        this.emitIfErrorFail(code, () => {
          code.localGet(vLocal);
          code.call(this.inspF64Helper());
        });
        this.releaseScratch(F64, vLocal);
        return true;
      }
      case "assert.ifErrorStr": {
        const vLocal = this.acquireScratch(this.strRef);
        this.walkExpr(e.args[0]!);
        code.localSet(vLocal);
        const quotedLocal = this.acquireScratch(this.strRef);
        this.emitInspectStrInto(code, () => code.localGet(vLocal), quotedLocal);
        this.emitIfErrorFail(code, () => code.localGet(quotedLocal));
        this.releaseScratch(this.strRef, quotedLocal);
        this.releaseScratch(this.strRef, vLocal);
        return true;
      }
      case "assert.ifErrorBool": {
        const vLocal = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        code.localSet(vLocal);
        this.emitIfErrorFail(code, () => {
          code.localGet(vLocal);
          this.openIfResult(this.strRef);
          this.pushStrLitInto(code, "true");
          code.else_();
          this.pushStrLitInto(code, "false");
          this.close();
        });
        this.releaseScratch(I32, vLocal);
        return true;
      }
      // (v) -> void. assert.ifError over a checked-dynamic value
      // (test/common's mustSucceed idiom): UNDEF/NULL pass quietly, an
      // OBJ carrying the reserved "%error" key throws with its message
      // (name when empty — LEANS on fromError() being the marker's ONLY
      // producer, always stamping both as non-null strings per dyn.ts's
      // own header doc: a violated invariant traps at the refCast below
      // rather than silently answering wrong), other SCALAR kinds
      // (BOOL/NUM/STR) throw with the value's inspection (the SAME
      // machinery the static ifErrorF64/Str/Bool arms use — confirmed
      // Node-identical by plan.txt's dyncheck.mjs probe). Composite
      // kinds this pass does not model (ARR, OBJ without "%error",
      // BYTES, HANDLE, PROMISE, JSVAL, AND FUNC — the brief's own arm
      // enumeration did not name FUNC either way; grouped here as a
      // judgment call, RULED ACCEPTED for P1) hit a bare, deliberately
      // silent sentinel trap (a plain `unreachable`, no diagnostic —
      // NOT rule 1's "refuse loudly with a named diagnostic"; the pins
      // tell it apart from an ordinary uncaught AssertionError by empty
      // stderr) — ALL OF THEM P2b's job (design-p2.txt D.8: once P2's compact:false
      // renderer lands, this whole trap becomes one line, a plain
      // `cfInspect(v)` call — a retired sentinel, not a rewrite): the
      // increment-22 P2b HANDLE/JSVAL sentinel precedent's own style
      // (bare unreachable, no refuse() — this arm IS reachable by real
      // source, just not by any program this pass claims; force-pinned
      // via wasm-host.ts's runWasmToTrap, no hand-built dyn box needed
      // since ordinary source can produce e.g. `assert.ifError([1,2,3])`
      // directly). 2285 (this pass's one ifErrorDyn claim) never reaches
      // this arm — verified by reading the program: its only dyn shapes
      // are undefined/null/a message-bearing Error/a plain string/a
      // plain number.
      case "assert.ifErrorDyn": {
        const dynRefT = this.dyn.dynRef();
        const dynT = this.dyn.dynT();
        const objRefT = this.dyn.objRef();
        const vLocal = this.acquireScratch(dynRefT);
        this.walkExpr(e.args[0]!);
        code.localSet(vLocal);
        const kLocal = this.acquireScratch(I32);
        code.localGet(vLocal);
        code.structGet(dynT, DYN_KIND);
        code.localSet(kLocal);

        code.localGet(kLocal);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        this.openIf(); // #1 UNDEF: no-op
        code.else_();
        code.localGet(kLocal);
        code.i32Const(DK.NULL);
        code.i32Eq();
        this.openIf(); // #2 NULL: no-op
        code.else_();
        code.localGet(kLocal);
        code.i32Const(DK.OBJ);
        code.i32Eq();
        this.openIf(); // #3 OBJ
        {
          const oLocal = this.acquireScratch(objRefT);
          this.dyn.objPayload(code, (c) => c.localGet(vLocal));
          code.localSet(oLocal);
          code.localGet(oLocal);
          this.pushStrLitInto(code, "%error");
          code.call(this.dyn.objGet());
          code.refIsNull();
          code.i32Eqz();
          this.openIf(); // #3a has "%error"
          {
            const detailLocal = this.acquireScratch(this.strRef);
            const msgMemberLocal = this.acquireScratch(dynRefT);
            const nameMemberLocal = this.acquireScratch(dynRefT);
            code.localGet(oLocal);
            this.pushStrLitInto(code, "message");
            code.call(this.dyn.objGet());
            code.localSet(msgMemberLocal);
            code.localGet(msgMemberLocal);
            code.structGet(dynT, DYN_REF);
            emitFlatCast(code, this.strType);
            code.arrayLen();
            this.openIf(); // #3a-i message.length>0
            code.localGet(msgMemberLocal);
            code.structGet(dynT, DYN_REF);
            emitFlatCast(code, this.strType);
            code.localSet(detailLocal);
            code.else_();
            code.localGet(oLocal);
            this.pushStrLitInto(code, "name");
            code.call(this.dyn.objGet());
            code.localSet(nameMemberLocal);
            code.localGet(nameMemberLocal);
            code.structGet(dynT, DYN_REF);
            emitFlatCast(code, this.strType);
            code.localSet(detailLocal);
            this.close(); // #3a-i
            this.emitIfErrorFail(code, () => code.localGet(detailLocal));
            this.releaseScratch(this.strRef, detailLocal);
            this.releaseScratch(dynRefT, msgMemberLocal);
            this.releaseScratch(dynRefT, nameMemberLocal);
          }
          code.else_();
          // OBJ without "%error": increment 23 P2b, D.8's own "one line"
          // rider — the real `cfInspect` call, retiring the named trap
          // (P1's brief had this as a runtime trap since 2285 never
          // reached it; P2's renderer makes it real).
          this.emitIfErrorFail(code, () => {
            code.localGet(vLocal);
            code.call(this.insp.cfInspect());
          });
          this.close(); // #3a
          this.releaseScratch(objRefT, oLocal);
        }
        code.else_();
        code.localGet(kLocal);
        code.i32Const(DK.BOOL);
        code.i32Eq();
        this.openIf(); // #4 BOOL
        this.emitIfErrorFail(code, () => {
          code.localGet(vLocal);
          code.structGet(dynT, DYN_NUM);
          code.f64Const(0);
          code.f64Ne();
          this.openIfResult(this.strRef);
          this.pushStrLitInto(code, "true");
          code.else_();
          this.pushStrLitInto(code, "false");
          this.close();
        });
        code.else_();
        code.localGet(kLocal);
        code.i32Const(DK.NUM);
        code.i32Eq();
        this.openIf(); // #5 NUM
        this.emitIfErrorFail(code, () => {
          code.localGet(vLocal);
          code.structGet(dynT, DYN_NUM);
          code.call(this.inspF64Helper());
        });
        code.else_();
        code.localGet(kLocal);
        code.i32Const(DK.STR);
        code.i32Eq();
        this.openIf(); // #6 STR
        {
          const strValLocal = this.acquireScratch(this.strRef);
          code.localGet(vLocal);
          code.structGet(dynT, DYN_REF);
          emitFlatCast(code, this.strType);
          code.localSet(strValLocal);
          const quotedLocal = this.acquireScratch(this.strRef);
          this.emitInspectStrInto(code, () => code.localGet(strValLocal), quotedLocal);
          this.emitIfErrorFail(code, () => code.localGet(quotedLocal));
          this.releaseScratch(this.strRef, quotedLocal);
          this.releaseScratch(this.strRef, strValLocal);
        }
        code.else_();
        // ARR, BYTES, FUNC, HANDLE, PROMISE, JSVAL: D.8's own "one line"
        // rider, same as the OBJ-without-"%error" arm above — the real
        // `cfInspect` call. ARR/BYTES/FUNC render properly; HANDLE/
        // PROMISE/JSVAL still trap, but INSIDE cfInspect's own A.5 trap
        // (already registered), not a second, duplicate trap here.
        this.emitIfErrorFail(code, () => {
          code.localGet(vLocal);
          code.call(this.insp.cfInspect());
        });
        this.close(); // #6
        this.close(); // #5
        this.close(); // #4
        this.close(); // #3
        this.close(); // #2
        this.close(); // #1
        this.releaseScratch(I32, kLocal);
        this.releaseScratch(dynRefT, vLocal);
        return true;
      }
      default:
        return false;
    }
  },

  /** Shared by ifErrorErr/F64/Str/Bool/Dyn's scalar+error arms
   * (scr_assert_iferror_fail ported): one fixed prefix, one detail
   * piece from the caller, always throws (the caller has already
   * decided whether to call this at all). Emits into `this.fn.code`
   * (the CURRENT program function) — unlike the standalone helpers
   * above, this uses `this.insp.*` but NOT a fresh `Code`, so it is a
   * plain private method rather than an interned wasm function (each
   * call site's `pushDetail` differs). */
  emitIfErrorFail(code: Code, pushDetail: () => void): void {
    const markLocal = this.acquireScratch(I32);
    this.insp.pushMark(code);
    code.localSet(markLocal);
    this.pushStrLitInto(code, "ifError got unwanted exception: ");
    code.call(this.insp.ibPuts());
    pushDetail();
    code.call(this.insp.ibPuts());
    const resultLocal = this.acquireScratch(this.strRef);
    code.localGet(markLocal);
    code.call(this.insp.ibTake());
    code.localSet(resultLocal);
    this.releaseScratch(I32, markLocal);
    this.emitSetCellError(code, "%Error", "AssertionError", () => code.localGet(resultLocal), "ERR_ASSERTION");
    this.emitUnwind();
    this.releaseScratch(this.strRef, resultLocal);
  },

  /** Node's real strEscape rendering (quoteInto) of a string into a
   * fresh local — `pushStr` MUST be side-effect-free (called twice:
   * once for quoteInto's `s` argument, once more for its own `to` bound
   * via arrayLen); every call site here passes a bare localGet. Shared
   * by eqStr's ia/ib and ifErrorStr/ifErrorDyn's STR arm. Emits into
   * `this.fn.code`, like emitIfErrorFail above. */
  emitInspectStrInto(code: Code, pushStr: () => void, destLocal: number): void {
    const markLocal = this.acquireScratch(I32);
    this.insp.pushMark(code);
    code.localSet(markLocal);
    pushStr();
    code.i32Const(0);
    pushStr();
    code.arrayLen();
    code.call(this.insp.quoteInto());
    code.localGet(markLocal);
    code.call(this.insp.ibTake());
    code.localSet(destLocal);
    this.releaseScratch(I32, markLocal);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitAssertIfErrorCall: (typeof assertIfErrorPart)["emitAssertIfErrorCall"];
    emitIfErrorFail: (typeof assertIfErrorPart)["emitIfErrorFail"];
    emitInspectStrInto: (typeof assertIfErrorPart)["emitInspectStrInto"];
  }
}

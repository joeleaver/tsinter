/* Assembler part: a settled promise's (kind, f64, ref) payload from a
 * value's static type, a promise slot resolved where it holds undefined,
 * and a rejection reason boxed to dyn.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrType, type SrcLoc, isUnitType } from "../../../../ir/nodes.js";
import { PROM_F64, PROM_KIND, PROM_PRE, PROM_REF } from "../../promisesb/fields.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { UNDEF_BOOL } from "../../undef.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ, ANY_HEAP } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** An object-typed value that is always an instance, never its slot's
 * undefined: one built here (`Promise.reject(new Error(m))`). */
function isInstance(v: WExpr): boolean {
  if (v.kind === "upcast") return isInstance(v.value);
  return !mayBeSlotUndef(v) || (v.kind === "libCall" && (v.fn === "error.new" || v.fn === "error.newCoded" || v.fn === "error.newDom"));
}

export const promisePayloadPart = {
  /** Push a settled promise's (kind, f64, ref) payload triple from a
   * value's STATIC type — emitThrowValue's dispatch, answering the same
   * three slots because a promise payload and a thrown payload share one
   * encoding. `null` is a VOID fulfilment (kind 0, no payload). The
   * unused slots still push their zero: the runtime takes all three.
   * The 4th slot is the OBJ payload's class interval, -1 otherwise —
   * the exception cell's encoding exactly, so a rejection re-entering as
   * an exception restores the class it was thrown with. */
  emitPayload(v: WExpr | null, what: string, loc: SrcLoc): void {
    const code = this.fn.code;
    if (v === null) {
      code.i32Const(0);
      code.f64Const(0);
      code.refNull(ANY_HEAP);
      code.i32Const(-1);
      return;
    }
    const t = v.type;
    switch (t.kind) {
      case "void":
        // A void-typed call in value position: run it, carry nothing.
        this.walkExpr(v);
        code.i32Const(0);
        code.f64Const(0);
        code.refNull(ANY_HEAP);
        code.i32Const(-1);
        return;
      case "f64":
        code.i32Const(EXC_F64);
        this.walkExpr(v);
        code.refNull(ANY_HEAP);
        code.i32Const(-1);
        return;
      case "bool":
        code.i32Const(EXC_BOOL);
        this.walkExpr(v);
        code.f64ConvertI32U();
        code.refNull(ANY_HEAP);
        code.i32Const(-1);
        return;
      case "string":
        code.i32Const(EXC_STR);
        code.f64Const(0);
        this.walkExpr(v);
        code.i32Const(-1);
        return;
      case "object": {
        // ANY class. The payload now carries the DYNAMIC interval beside
        // the reference, exactly as the exception cell does, so a
        // rejection that re-enters as an exception restores the class it
        // was thrown with — which is what used to force error-rooted
        // reasons and is why `rejecting` no longer gates anything here.
        const info = this.classInfo(t.className, v.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const ref = this.classes.ref(info);
        const o = this.acquireScratch(ref);
        this.walkExpr(v);
        code.localSet(o);
        code.i32Const(EXC_OBJ);
        code.f64Const(0);
        code.localGet(o);
        if (this.undefSlots && info.meta.hierarchy && !isInstance(v)) {
          // a slot holding undefined has no class to read (S119)
          code.localGet(o);
          code.refIsNull();
          code.ifResult(I32);
          code.i32Const(-1);
          code.else_();
          this.emitDynamicPre(o, info);
          code.end();
        } else this.emitDynamicPre(o, info);
        this.releaseScratch(ref, o);
        return;
      }
      case "promise":
        // Settling WITH a promise is adoption (see promises.ts): the
        // payload would have to be subscribed to, not stored. The
        // lowering refuses these functions up front; this is the
        // backstop for any other route to the same shape.
        this.refuse(`${what}:adopt`, loc);
        code.unreachable();
        return;
      default: {
        const soft = this.mapType(t, v.loc);
        if (soft === null || soft.kind !== "ref") {
          this.refuse(`${what}:${t.kind}`, loc);
          code.unreachable();
          return;
        }
        code.i32Const(EXC_REF);
        code.f64Const(0);
        this.walkExpr(v);
        code.i32Const(-1);
        return;
      }
    }
  },

  /** %w.async.given (promise) → promise: PromiseResolve of a slot typed
   * `Promise<inner>` (SEMANTICS.md S119). A promise is itself; undefined is
   * a fresh promise fulfilled with the undefined of `inner`'s slot. One
   * helper per payload representation. */
  promiseGivenFn(inner: IrType, loc: SrcLoc | undefined): number {
    const kind = inner.kind;
    const unit = kind === "void" || isUnitType(inner);
    const key = unit ? "void" : kind === "f64" || kind === "bool" || kind === "string" || kind === "object" || kind === "union" ? kind : kind === "dyn" || kind === "jsval" ? "dyn" : "ref";
    const hit = this.givenFns.get(key);
    if (hit !== undefined) return hit;
    const promRef = this.proms.promRef();
    const idx = this.mb.declareFunc(this.mb.funcType([promRef], [promRef]), `%w.async.given:${key}`);
    this.givenFns.set(key, idx);
    const c = new Code();
    c.localGet(0);
    c.refIsNull();
    c.ifVoid();
    c.call(this.proms.mint());
    c.localTee(0);
    c.i32Const(unit ? 0 : key === "f64" ? EXC_F64 : key === "bool" ? EXC_BOOL : key === "string" ? EXC_STR : key === "object" ? EXC_OBJ : EXC_REF);
    if (key === "f64") this.emitSlotUndef(inner, loc, c);
    else c.f64Const(key === "bool" ? UNDEF_BOOL : 0);
    if (key === "union") c.globalGet(this.unions.undefGlobal());
    else if (key === "dyn") c.globalGet(this.dyn.undefinedGlobal());
    else c.refNull(ANY_HEAP);
    c.i32Const(-1);
    c.i32Const(1);
    c.call(this.proms.settle());
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** INC-26 P1's own use of `caughtToDyn`'s exact kind-dispatch (case
   * "caughtToDyn" above) — a promise's rejection payload rides the SAME
   * (kind, f64, ref, pre) encoding a caught exception snapshot does
   * (promises.ts's own header comment: "the payload rides a (kind, f64,
   * ref) triple with the EXCEPTION CELL's encoding"), so boxing it into a
   * dyn value for `process.on('unhandledRejection', (reason, promise) =>
   * ...)` is the identical walk over PROM_KIND/PROM_F64/PROM_REF/PROM_PRE
   * instead of caughtT's fields 0/1/2/3. Leaves a dyn value on the stack.
   * `p` is a local already holding the rejected promise; `k` is a
   * CALLER-SUPPLIED i32 scratch local index — NOT `acquireScratch` (the
   * SAME "own Code buffer, own local numbering" hazard `mtResumeHelper`'s
   * own comment documents: this method is called while building a
   * hand-built standalone function via its own `new Code()`, never while
   * `this.fn` is the function actually being walked, so touching the
   * scratch pool here would silently corrupt whatever function IS
   * current). */
  boxPromiseReasonToDyn(c: Code, p: number, k: number): void {
    const dynRef = this.dyn.dynRef();
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_KIND);
    c.localSet(k);
    const kindIs = (tag: number): void => {
      c.localGet(k);
      c.i32Const(tag);
      c.i32Eq();
    };
    kindIs(EXC_F64);
    c.ifResult(dynRef);
    this.dyn.boxNum(c, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_F64);
    });
    c.else_();
    kindIs(EXC_BOOL);
    c.ifResult(dynRef);
    this.dyn.boxBool(c, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_F64);
      x.f64Const(0);
      x.f64Ne();
    });
    c.else_();
    kindIs(EXC_STR);
    c.ifResult(dynRef);
    this.dyn.boxStr(c, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_REF);
      emitFlatCast(x, this.strType);
    });
    c.else_();
    c.localGet(k);
    c.i32Const(EXC_OBJ);
    c.i32Eq();
    c.ifResult(I32);
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_PRE);
    this.emitErrIntervalTest(c);
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifResult(dynRef);
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_REF);
    c.refCast(this.exc().errT);
    c.call(this.dyn.fromError());
    c.else_();
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_REF);
    c.refTest(this.dyn.dynT());
    c.ifResult(dynRef);
    c.localGet(p);
    c.structGet(this.proms.promT, PROM_REF);
    c.refCast(this.dyn.dynT());
    c.else_();
    // A thrown typed value: its dynamic form, made now (thrown-lift.ts).
    this.emitThrownLift(c, (x) => x.localGet(k), (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_REF);
    }, (x) => {
      x.localGet(p);
      x.structGet(this.proms.promT, PROM_PRE);
    });
    c.end();
    c.end();
    c.end();
    c.end();
    c.end();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitPayload: (typeof promisePayloadPart)["emitPayload"];
    promiseGivenFn: (typeof promisePayloadPart)["promiseGivenFn"];
    boxPromiseReasonToDyn: (typeof promisePayloadPart)["boxPromiseReasonToDyn"];
  }
}

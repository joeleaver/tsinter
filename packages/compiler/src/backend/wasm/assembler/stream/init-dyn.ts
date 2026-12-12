/* Assembler part: a Readable / Writable `.initDyn` construction (the
 * DYN-ADAPTER PHASE, 1812): its options record read as dyn data, the
 * scalar options checked, and each callback slot bound at run time.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { RS_AUTO_DESTROY, RS_EMIT_CLOSE, RS_SIDES } from "../../streamb/state.js";
import { FIN_SIDE_R } from "../../streamb/layout.js";
import { Code } from "../../code.js";
import { F64, I32 } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const streamInitDynPart = {
  /** i32 TRUE iff the dyn value `pushVal` produces is null, DK.UNDEF, or
   * DK.NULL — GATE FIX, found by execution (a bare wasm trap, empty
   * stderr, on 1812's own zero-arg `new MyReader()`): the FIRST cut
   * wrote this as `refIsNull() || DK==UNDEF || DK==NULL` via `i32.or`
   * over an UNCONDITIONAL `structGet` on the possibly-null value —
   * wasm's `i32.or`/`i32.and` never short-circuit (both operands always
   * evaluate, unlike JS `||`/`&&`), so `structGet` on a genuinely-null
   * ref traps immediately instead of the OR ever getting a chance to
   * short it out. `pushVal` is called up to twice (locals are safe to
   * re-read; this is never handed a stack value), and the second/third
   * reads only happen INSIDE the `else_` arm, where nullness has
   * already been excluded — the fix IS the short-circuit, via a real
   * `ifResult` branch instead of a bitwise OR. */
  emitDynIsAbsentish(code: Code, pushVal: (code: Code) => void): void {
    const dynT = this.dyn.dynT();
    pushVal(code);
    code.refIsNull();
    code.ifResult(I32);
    code.i32Const(1);
    code.else_();
    pushVal(code);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.UNDEF);
    code.i32Eq();
    pushVal(code);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.NULL);
    code.i32Eq();
    code.i32Or();
    code.end();
  },

  /** `dynOpts[key]` if `hasOpts`, else a dyn NULL (never traps on a
   * missing key — `objGet`'s own null answer, matching a genuinely
   * absent options record). Shared by `emitInitDynScalars` and
   * `emitInitDynSlot` so the "is there even a record" guard is written
   * once. */
  emitInitDynGet(code: Code, hasOpts: number, dynOpts: number, key: string): void {
    const dynRefT = this.dyn.dynRef();
    code.localGet(hasOpts);
    code.ifResult(dynRefT);
    this.dyn.objPayload(code, (cc) => cc.localGet(dynOpts));
    this.pushStrLitInto(code, key);
    code.call(this.dyn.objGet());
    code.else_();
    code.refNull(this.dyn.dynT());
    code.end();
  },

  /** DYN-ADAPTER PHASE (1812): the scalar half of a `.initDyn`
   * construction — highWaterMark/encoding/autoDestroy, measured
   * directly against Node (m-initdyn-scalars.cjs). SCOPED: 1812's own
   * three constructions only ever pass undefined-or-valid-integer hwm
   * and the single valid encoding 'utf8' — the throwing edge cases
   * (Node validates hwm strictly and throws for non-integer/negative/
   * non-number; an unrecognized encoding name also throws) are NOT
   * replicated here (Node's own message needs util.inspect-quality
   * value rendering, zero corpus payoff right now) — a loud named
   * runtime trap instead, never a silent default. autoDestroy is built
   * to the FULL measured rule (`!== false`, not truthiness) despite
   * zero exercise, since it reuses the exact DK-check shape already on
   * hand. emitClose is defaulted true unconditionally — no claim reads
   * the record for it at all. */
  emitInitDynScalars(code: Code, root: number, st: number, hasOpts: number, dynOpts: number, hwmField: number, sides: number): void {
    const dynRefT = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    // highWaterMark.
    const HWM = this.acquireScratch(dynRefT);
    this.emitInitDynGet(code, hasOpts, dynOpts, "highWaterMark");
    code.localSet(HWM);
    code.localGet(st);
    this.emitDynIsAbsentish(code, (cc) => cc.localGet(HWM));
    code.ifResult(F64);
    this.os.emitDefaultHwmF64(code);
    code.else_();
    code.localGet(HWM);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.NUM);
    code.i32Eq();
    code.ifResult(F64);
    // A valid hwm: non-negative, integer-valued, not NaN (f64Trunc(NaN)
    // is NaN, and NaN never equals itself, so the trunc-equality check
    // excludes NaN for free without a separate self-compare).
    const HWMVAL = this.acquireScratch(F64);
    code.localGet(HWM);
    code.structGet(dynT, DYN_NUM);
    code.localSet(HWMVAL);
    code.localGet(HWMVAL);
    code.f64Const(0);
    code.f64Ge();
    code.localGet(HWMVAL);
    code.localGet(HWMVAL);
    code.f64Trunc();
    code.f64Eq();
    code.i32And();
    code.ifResult(F64);
    code.localGet(HWMVAL);
    code.else_();
    // GH #86 review: Node's getHighWaterMark throws here — its TypeError,
    // catchable, the number rendered as util.inspect renders it.
    this.emitHwmInvalid(code, (cc) => {
      cc.localGet(HWMVAL);
      cc.call(this.f64ToStrHelper());
    });
    code.f64Const(0);
    code.end();
    this.releaseScratch(F64, HWMVAL);
    code.else_();
    // A string or boolean is Node's same TypeError (a string quoted as
    // util.inspect quotes a plain printable one); any other kind, or a
    // string inspect would escape, stays the fence.
    code.localGet(HWM);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BOOL);
    code.i32Eq();
    code.ifResult(F64);
    this.emitHwmInvalid(code, (cc) => {
      cc.localGet(HWM);
      cc.call(this.dyn.toStr());
    });
    code.f64Const(0);
    code.else_();
    code.localGet(HWM);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.STR);
    code.i32Eq();
    code.ifResult(I32);
    code.localGet(HWM);
    code.structGet(dynT, DYN_REF);
    emitFlatCast(code, this.strType);
    code.call(this.plainQuotableHelper());
    code.else_();
    code.i32Const(0);
    code.end();
    code.ifResult(F64);
    this.emitHwmInvalid(code, (cc) => {
      this.pushStrLitInto(cc, "'");
      cc.localGet(HWM);
      cc.structGet(dynT, DYN_REF);
      emitFlatCast(cc, this.strType);
      cc.call(this.concatHelper());
      this.pushStrLitInto(cc, "'");
      cc.call(this.concatHelper());
    });
    code.f64Const(0);
    code.else_();
    this.emitFenceFatal(code, (cc) => this.pushStrLitInto(cc, "a highWaterMark of this kind in a dynamic options record is not supported yet"), null);
    code.end();
    code.end();
    code.end();
    code.end();
    code.structSet(this.stream.stateT(), hwmField);
    this.releaseScratch(dynRefT, HWM);
    this.emitPendingCheck();
    // encoding.
    const ENC = this.acquireScratch(dynRefT);
    this.emitInitDynGet(code, hasOpts, dynOpts, "encoding");
    code.localSet(ENC);
    this.emitDynIsAbsentish(code, (cc) => cc.localGet(ENC));
    code.ifVoid();
    // absent: no setEncoding call at all, matches the default off state.
    code.else_();
    code.localGet(ENC);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.STR);
    code.i32Eq();
    code.ifVoid();
    const ENCVAL = this.acquireScratch(this.strRef);
    code.localGet(ENC);
    code.structGet(dynT, DYN_REF);
    emitFlatCast(code, this.strType);
    code.localSet(ENCVAL);
    code.localGet(ENCVAL);
    this.pushStrLitInto(code, "utf8");
    code.call(this.strEqHelper());
    code.ifVoid();
    code.localGet(root);
    code.call(this.stream.setEncodingUtf8Core());
    code.drop();
    code.else_();
    code.localGet(ENCVAL);
    this.pushStrLitInto(code, "hex");
    code.call(this.strEqHelper());
    code.ifVoid();
    code.localGet(root);
    code.call(this.stream.setEncodingHexCore());
    code.drop();
    code.else_();
    if (sides === FIN_SIDE_R) {
      // GH #86 review: the readable state's StringDecoder — "" is falsy
      // (no decoder, as absent), a name Buffer does not know is Node's
      // ERR_UNKNOWN_ENCODING TypeError, catchable; a known name this tier
      // does not build stays the fence.
      code.localGet(ENCVAL);
      code.arrayLen();
      code.i32Eqz();
      code.ifVoid();
      code.else_();
      code.localGet(ENCVAL);
      code.call(this.bytesB.isEncodingHelper());
      code.i32Eqz();
      code.ifVoid();
      this.emitUnknownEncoding(code, (cc) => cc.localGet(ENCVAL));
      code.else_();
      this.emitFenceFatal(code, (cc) => this.pushStrLitInto(cc, "this dyn options record's encoding name is not supported yet (only 'utf8'/'hex' are built)"), null);
      code.end();
      code.end();
    } else {
      this.emitFenceFatal(code, (cc) => this.pushStrLitInto(cc, "this dyn options record's encoding name is not supported yet (only 'utf8'/'hex' are built)"), null);
    }
    code.end();
    code.end();
    this.releaseScratch(this.strRef, ENCVAL);
    code.else_();
    if (sides === FIN_SIDE_R) {
      // a number or boolean: falsy is no decoder (as absent); truthy is
      // Node's "Unknown encoding: <String(v)>"
      code.localGet(ENC);
      code.structGet(dynT, DYN_KIND);
      code.i32Const(DK.NUM);
      code.i32Eq();
      code.localGet(ENC);
      code.structGet(dynT, DYN_KIND);
      code.i32Const(DK.BOOL);
      code.i32Eq();
      code.i32Or();
      code.ifVoid();
      code.localGet(ENC);
      code.structGet(dynT, DYN_NUM);
      code.f64Const(0);
      code.f64Ne();
      code.localGet(ENC);
      code.structGet(dynT, DYN_NUM);
      code.localGet(ENC);
      code.structGet(dynT, DYN_NUM);
      code.f64Eq();
      code.i32And();
      code.ifVoid();
      this.emitUnknownEncoding(code, (cc) => {
        cc.localGet(ENC);
        cc.call(this.dyn.toStr());
      });
      code.end();
      code.else_();
      this.emitFenceFatal(code, (cc) => this.pushStrLitInto(cc, "a non-string encoding for this dyn options record is not supported yet"), null);
      code.end();
    } else {
      this.emitFenceFatal(code, (cc) => this.pushStrLitInto(cc, "a non-string encoding for this dyn options record is not supported yet"), null);
    }
    code.end();
    code.end();
    this.emitPendingCheck();
    this.releaseScratch(dynRefT, ENC);
    // autoDestroy: measured `!== false`, not truthiness (m-initdyn-
    // scalars.cjs: a truthy string, and 0, both still leave it true;
    // only the literal boolean false flips it).
    const AD = this.acquireScratch(dynRefT);
    this.emitInitDynGet(code, hasOpts, dynOpts, "autoDestroy");
    code.localSet(AD);
    code.localGet(st);
    code.localGet(AD);
    code.refIsNull();
    code.ifResult(I32);
    code.i32Const(1); // absent -> never the literal false -> true
    code.else_();
    code.localGet(AD);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BOOL);
    code.i32Eq();
    code.ifResult(I32);
    code.localGet(AD);
    code.structGet(dynT, DYN_NUM);
    code.f64Const(0);
    code.f64Eq(); // BOOL false is stored with num=0 (boxBool's own widening)
    code.i32Eqz(); // NOT false -> true
    code.else_();
    code.i32Const(1); // not a bool at all -> never the literal false -> true
    code.end();
    code.end();
    code.structSet(this.stream.stateT(), RS_AUTO_DESTROY);
    this.releaseScratch(dynRefT, AD);
    // emitClose: unconditional default, no claim reads it from the record.
    code.localGet(st);
    code.i32Const(1);
    code.structSet(this.stream.stateT(), RS_EMIT_CLOSE);
    // STAGE D FIX ROUND (gate finding, v4/v5): RS_SIDES — a compile-time
    // constant per call site (readable.initDyn passes R, writable.
    // initDyn passes W), same "kind-parameterized like hwmField" shape
    // this function already uses. Board #78's PRE-EXISTING, separately-
    // tracked emitClose:false dyn divergence (this function's own
    // unconditional RS_EMIT_CLOSE=1 above) means the .initDyn path can
    // never actually hit the emitClose:false trap — self-consistent,
    // not this fix's concern.
    code.localGet(st);
    code.i32Const(sides);
    code.structSet(this.stream.stateT(), RS_SIDES);
  },

  /** DYN-ADAPTER PHASE (1812): binds ONE callback slot (read/write/
   * final/destroy) for a `.initDyn` construction. Unlike readable.new/
   * writable.new's compile-time cbExpr, the options record is RUNTIME
   * data, so the choice (dyn-adapter / class fallback / nothing) is
   * made AT RUNTIME per Node's own instance-property-over-prototype
   * rule: a same-named options VALUE that is a real function shadows
   * the class's own declared override (1812's own `{ read:
   * identity(shadowRead) }`); a non-function value (1812's own `{
   * write: 1 }`, Node's own typeof guard) or an absent key falls back
   * to the class's declared method, if any; absent with no declared
   * method leaves the slot unbound (readable.new's own construct-
   * WITHOUT precedent). `dynAdapterThunkIdx` is NOT a new adapter
   * family — it is a thunk ALREADY built by readThunkFor/writeThunkFor/
   * finalThunkFor/destroyThunkFor (1811/2313/1747's own family),
   * reused here by constructing the SAME adapterT shape those call
   * sites' own `dynCheck` already produces (typeKey-identical, so this
   * is a cache hit whenever the SAME slot kind was already built
   * elsewhere in the module, a fresh build otherwise). `fallbackExpr`
   * is walked AT MOST ONCE (the two conditions that route to it —
   * absent, or present-but-not-a-function — are combined into one
   * `isDynFunc` flag first) since a closure literal's own construction
   * may not be side-effect-free to duplicate. */
  emitInitDynSlot(
    code: Code,
    st: number,
    hasOpts: number,
    dynOpts: number,
    slotName: string,
    fallbackExpr: IrExpr | null,
    closField: number,
    thunkField: number,
    dynAdapterThunkIdx: number,
    dynAdapterFn: number,
    dynAdapterEnv: number,
    fallbackThunkIdx: number | null,
  ): void {
    const dynRef = this.dyn.dynRef();
    const OPTVAL = this.acquireScratch(dynRef);
    this.emitInitDynGet(code, hasOpts, dynOpts, slotName);
    code.localSet(OPTVAL);
    code.localGet(OPTVAL);
    code.refIsNull();
    code.ifResult(I32);
    code.i32Const(0); // absent -> never DK.FUNC
    code.else_();
    code.localGet(OPTVAL);
    code.structGet(this.dyn.dynT(), DYN_KIND);
    code.i32Const(DK.FUNC);
    code.i32Eq();
    code.end(); // present AND DK.FUNC (short-circuit-safe: structGet only runs when non-null)
    code.ifVoid();
    // GATE FIX, found by execution (a bare wasm trap during `_read`'s
    // own re-entry, empty stderr — 1812's own THIRD construction, the
    // shadowing case): `closField` must hold a `pair.clos`-SHAPED value
    // (whatever `dynAdapterThunkIdx`'s own body refCasts against), not
    // the raw `$dyn` OPTVAL directly — 1811's own construction reaches
    // this shape via the FRONTEND's `dynCheck` (its FUNC arm mints
    // EXACTLY this wrapper via `dynFnAdapter`, emitDynCheckBody's own
    // "case func" — readThunkFor's header has the trace). Reading
    // straight from `dyn.objGet()` here skips that conversion entirely,
    // so refCasting the bare dyn struct against `pair.clos` at CALL time
    // trapped (a genuine type mismatch, wasm validates it but the two
    // struct shapes are unrelated). Fixed: mint the SAME wrapper here —
    // `dynAdapterFn`/`dynAdapterEnv` (this method's own new params, from
    // `dynFnAdapter(adapterT, loc)`, called once per slot by the two
    // `.initDyn` case bodies) — `refFunc(dynAdapterFn); OPTVAL;
    // structNew(dynAdapterEnv)`, a `pair.clos` subtype by construction
    // (dynFnAdapter's own env is declared as exactly that subtype).
    code.localGet(st);
    code.refFunc(dynAdapterFn);
    code.localGet(OPTVAL);
    code.structNew(dynAdapterEnv);
    code.structSet(this.stream.stateT(), closField);
    code.localGet(st);
    code.refFunc(dynAdapterThunkIdx);
    code.structSet(this.stream.stateT(), thunkField);
    code.else_();
    if (fallbackThunkIdx !== null && fallbackExpr !== null) {
      code.localGet(st);
      this.walkExpr(fallbackExpr);
      code.structSet(this.stream.stateT(), closField);
      code.localGet(st);
      code.refFunc(fallbackThunkIdx);
      code.structSet(this.stream.stateT(), thunkField);
    }
    code.end();
    this.releaseScratch(dynRef, OPTVAL);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDynIsAbsentish: (typeof streamInitDynPart)["emitDynIsAbsentish"];
    emitInitDynGet: (typeof streamInitDynPart)["emitInitDynGet"];
    emitInitDynScalars: (typeof streamInitDynPart)["emitInitDynScalars"];
    emitInitDynSlot: (typeof streamInitDynPart)["emitInitDynSlot"];
  }
}

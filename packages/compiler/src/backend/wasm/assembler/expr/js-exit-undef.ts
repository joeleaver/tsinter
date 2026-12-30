/* Assembler part: walkExprValue's arms for island exits and views,
 * typed-slot undefined tests and host calls.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { bytesInstance, bytesProtoLive } from "../../dynb/bytes-proto.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, VIEW_SIG, VIEW_TOKEN } from "../../dynb/layout.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprJsExitUndefPart = {
  /** walkExprValue's arms for island exits and views, typed-slot
   * undefined tests and host calls: a segment of its switch (unit E10
   * cut it into ordered segments). walkExprValue routes each of this
   * switch's labels here. */
  walkExprJsExitUndef(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* Island → static validated exit (jsval ≡ dyn, increment 21):
       * STRICT tag reads for primitives (no coercion — a wrong-kind exit
       * throws the catchable TypeError scr_jsval_exit_f64/bool/str throw
       * natively, "expected <want>, got <typeof>" — ported verbatim, see
       * the deleted C runtime's island exit check; this text has no Node
       * oracle, scriptc-only synthetic diagnostic, same footing as S009's
       * dynCheck messages), plus the array<jsval> reference exit
       * (Array.isArray-gated, the dyn ARR payload's own vector handed
       * over BY REFERENCE — vecKeyFor's jsval arm above makes that
       * vector's wasm type identical to array<jsval>'s, so this is a
       * plain read, no copy, no cast of the vector itself). */
      case "jsExit": {
        const t = e.type;
        if (t.kind === "f64" || t.kind === "bool" || t.kind === "string") {
          const wantDK = t.kind === "f64" ? DK.NUM : t.kind === "bool" ? DK.BOOL : DK.STR;
          const wantDesc = t.kind === "f64" ? "number" : t.kind === "bool" ? "boolean" : "string";
          const dynT = this.dyn.dynT();
          const dynRef = this.dyn.dynRef();
          const d = this.acquireScratch(dynRef);
          const resT: ValType = t.kind === "f64" ? F64 : t.kind === "string" ? this.strRef : I32;
          const check = (): void => {
            code.localGet(d);
            code.structGet(dynT, DYN_KIND);
            code.i32Const(wantDK);
            code.i32Eq();
            this.openIfResult(resT);
            code.localGet(d);
            if (t.kind === "string") {
              code.structGet(dynT, DYN_REF);
              emitFlatCast(code, this.strType);
            } else {
              code.structGet(dynT, DYN_NUM);
              if (t.kind === "bool") {
                code.f64Const(0);
                code.f64Ne();
              }
            }
            code.else_();
            // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
            if (this.undefSlots) {
              code.localGet(d);
              code.structGet(dynT, DYN_KIND);
              code.i32Const(DK.UNDEF);
              code.i32Eq();
              this.openIfResult(resT);
              if (t.kind === "string") code.refNull(this.strType);
              else this.emitSlotUndef(t, e.loc);
              code.else_();
            }
            const urlExit = t.kind === "string" && this.urlDynLive;
            if (urlExit) {
              // Unit I: a URL held in a dynamic value reaching a string slot
              // (`new URL(u)`, a string parameter): Node ToStrings it where
              // the API does (`new URL(u)` reads its href) and holds the
              // object where the slot is only a type, so neither the href
              // nor the boundary's TypeError is right for every site — it
              // refuses by name.
              code.localGet(d);
              code.structGet(dynT, DYN_KIND);
              code.i32Const(DK.OBJ);
              code.i32Eq();
              code.ifResult(I32);
              this.dyn.objPayload(code, (c) => c.localGet(d));
              code.refTest(this.dyn.objUrlT());
              code.else_();
              code.i32Const(0);
              code.end();
              code.ifVoid();
              this.emitFenceFatal(code, (c) =>
                this.pushStrLitInto(c, "passing a URL held in a dynamic value where a string is expected is not supported yet"), null);
              code.else_();
            }
            // GH #86 review (SEMANTICS.md S122): the island exit's type check
            // is tsinter's own (Node has no boundary) — it ends the program.
            this.emitFenceFatal(code, (c) => {
              this.pushStrLitInto(c, `expected ${wantDesc}, got `);
              c.localGet(d);
              c.call(this.dyn.typeOf());
              c.call(this.concatHelper());
            }, "SC1100");
            if (urlExit) code.end();
            this.emitUnwind();
            if (this.undefSlots) this.close();
            this.close();
          };
          // U8a (loop-num.ts): `const n: number = xs.length` reads an
          // island array's length unboxed; `check` runs for the rest.
          if (t.kind !== "f64" || !this.loopNum.emitLengthExit(e.value, d, check)) {
            this.walkExpr(e.value);
            code.localSet(d);
            check();
          }
          this.releaseScratch(dynRef, d);
          return;
        }
        if (t.kind === "array" && t.elem.kind === "jsval") {
          const vecInfo = this.vecInfoFor(t, e.loc);
          if (vecInfo === null) {
            code.unreachable();
            return;
          }
          const dynT = this.dyn.dynT();
          const dynRef = this.dyn.dynRef();
          const d = this.acquireScratch(dynRef);
          this.walkExpr(e.value);
          code.localSet(d);
          code.localGet(d);
          code.structGet(dynT, DYN_KIND);
          code.i32Const(DK.ARR);
          code.i32Eq();
          this.openIfResult(this.vecs.vecRef(vecInfo));
          this.dyn.arrPayload(code, () => code.localGet(d));
          code.else_();
          this.emitArrExitFail(code, d);
          this.emitUnwind();
          this.close();
          this.releaseScratch(dynRef, d);
          return;
        }
        // Composite JSON-safe types (records, arrays of non-jsval
        // elements, bytes<u8>, undefined-armed unions of JSON-safe arms
        // — canExitIslandToType's domain past the two special cases
        // above): the design doc's own §5 note frames the native lane's
        // mechanism as an "engine-JSON round-trip", an IMPLEMENTATION
        // DETAIL — the OBSERVABLE contract is "validate the dyn tree
        // against T, building the typed value, or throw the catchable
        // path-annotated TypeError", which is EXACTLY `dynCheckHelper`'s
        // own existing contract (the `as`-cast / typed-parameter
        // validator). Measured directly (scratchpad/oracle3/jsexit-
        // composite.mjs): a missing OPTIONAL field builds the undefined
        // arm (matches JSON.parse-of-a-stringify-that-dropped-the-key,
        // AND matches a plain missing-property read); a WRONG-TYPE field
        // throws a catchable TypeError either way (Node's `JSON.parse`
        // would itself have produced a wrongly-typed value that a
        // subsequent structural check rejects — this walker just skips
        // the redundant text round-trip and checks the dyn tree
        // directly, an unobservable mechanism change, same as bytes<u8>
        // ALIASING here rather than copying, which S014's own precedent
        // already covers for this exact walker). canExitIslandToType's
        // domain never admits a function-or-undefined-valued FIELD TYPE
        // in the first place (isJsonSafeType excludes them), so the
        // "JSON.stringify silently drops/nulls a bad member" case this
        // note worried about cannot arise: every field this walker reads
        // is declared JSON-safe, and a value that doesn't match it is
        // unconditionally a type error on BOTH lanes.
        {
          const inner = this.dynCheckHelper(t, e.loc);
          if (inner !== null) {
            const dynRef = this.dyn.dynRef();
            const d = this.acquireScratch(dynRef);
            this.walkExpr(e.value);
            code.localSet(d);
            code.localGet(d);
            code.refNull(this.dyn.pathT());
            code.call(inner);
            this.emitPendingCheck();
            this.releaseScratch(dynRef, d);
            return;
          }
        }
        // Bucket names are currency: whatever dynCheckHelper itself
        // could not map (an unmappable inner type) shares the stable
        // "expr:jsExit" aggregate, not a fragmented per-target-type name.
        this.refuse(`expr:${e.kind}`, e.loc);
        code.unreachable();
        return;
      }

      case "jsView": {
        // A querystring parse result is a NULL-PROTOTYPE object in Node; a
        // view would answer Object.prototype's members (hasOwnProperty,
        // String()) where Node throws — the same named refusal as its
        // dynamic copy (dynFromHelper's gate), never a silent answer.
        if (this.qsNullProtoType(e.value.type)) {
          this.refuse(`libCall:${this.nullProtoOrigin(e.value.type)}:null-proto-dyn`, e.loc);
          code.unreachable();
          return;
        }
        // Unit H (SEMANTICS.md S115): the typed composite's live view —
        // the static value itself as the token, the accessor closures
        // (FUNC boxes) the frontend built per static type.
        const sig = this.viewSigId(e.typeKey);
        if (!this.viewSigTypes.has(sig)) this.viewSigTypes.set(sig, e.value.type);
        this.dyn.boxView(
          code,
          e.record,
          () => this.walkExpr(e.value),
          sig,
          () => (e.labelOf !== undefined ? this.walkExpr(e.labelOf) : this.pushStrLit(e.label)),
          // The accessors in their slots (VIEW_F0..F3), the integrity
          // accessor, when the view has one, in the fifth (VIEW_F4), the
          // inherited keys, when it has them, in the sixth (VIEW_F5).
          [0, 1, 2, 3, 4, 5].map((i) => {
            const f = i < 4 ? e.fns[i] : i === 4 ? e.integ : e.inherited;
            return f === undefined ? undefined : () => this.walkExpr(f);
          }),
        );
        return;
      }
      case "jsFits": {
        // Unit U2b: the exact-shape test in front of a speculative copy.
        const h = this.dynFitsHelper(e.target, e.loc, e.lenient === true, e.width === true && e.lenient === true && e.target.kind === "record");
        if (h === null) {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        this.walkExpr(e.value);
        code.call(h);
        return;
      }
      case "jsUnview": {
        // A view of this static type unwraps to its static value (no
        // copy); anything else throws the named TypeError.
        const vt = this.mapType(e.type, e.loc);
        if (vt === null || vt.kind !== "ref") {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const dynRef = this.dyn.dynRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.value);
        code.localSet(d);
        const approved = this.emitTakeNewValue(e, d);
        // A promise is held as itself (its box's payload), never as a view:
        // a promise<void> slot reads no payload, so any promise fits it.
        const promise = e.type.kind === "promise";
        if (promise) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.PROMISE);
          code.i32Eq();
        } else {
          this.dyn.isView(code, (c) => c.localGet(d));
        }
        this.openIfResult(I32);
        if (promise) {
          code.i32Const(1);
        } else if (e.classTest === true) {
          // A class-instance view: its instance's run-time class decides
          // (emitViewOfClassTest), never its struct type.
          if (e.type.kind !== "object") throw new Error("wasm emitter bug: a class jsUnview into a non-class slot");
          if (!this.emitViewOfClassTest(code, d, e.type.className, e.loc)) code.unreachable();
        } else {
          this.dyn.viewField(code, (c) => c.localGet(d), VIEW_SIG);
          code.i32Const(this.viewSigId(e.typeKey));
          code.i32Eq();
          // A tuple's view in a slot of its array type, or an array's in a
          // tuple's (record/tuple-views.ts): the same object.
          for (const key of this.tupleViewKeys(e.type)) {
            this.dyn.viewField(code, (c) => c.localGet(d), VIEW_SIG);
            code.i32Const(this.viewSigId(key));
            code.i32Eq();
            code.i32Or();
          }
        }
        code.else_();
        code.i32Const(0);
        this.close();
        this.openIfResult(vt);
        if (!promise) {
          this.dyn.viewField(code, (c) => c.localGet(d), VIEW_TOKEN);
        } else {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_REF);
        }
        const opened = e.classTest === true ? null : this.tupleViewOpenFn(e.type);
        if (opened !== null) {
          this.dyn.viewField(code, (c) => c.localGet(d), VIEW_SIG);
          code.call(opened);
        }
        code.refCast(vt.typeIndex);
        code.else_();
        if (e.orNull === true) {
          // A test, not a check: anything else is the slot's null.
          code.refNull(vt.typeIndex);
          this.close();
          this.releaseScratch(dynRef, d);
          if (approved !== null) this.releaseScratch(I32, approved);
          return;
        }
        // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
        code.localGet(d);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.UNDEF);
        code.i32Eq();
        this.openIfResult(vt);
        code.refNull(vt.typeIndex);
        code.else_();
        // GH #1056: a value parsed for this call is built as the slot's type.
        if (approved !== null) this.emitNewValueExit(d, approved, e, vt);
        // GH #86 review (SEMANTICS.md S115, S122): a check Node never makes
        // — it ends the program.
        this.emitFenceFatal(code, (c) => {
          this.pushStrLitInto(c, "Cannot store ");
          // The value's kind as `typeof` names it, but `null` by name
          // (typeof says "object").
          c.localGet(d);
          c.structGet(this.dyn.dynT(), DYN_KIND);
          c.i32Const(DK.NULL);
          c.i32Eq();
          c.ifResult(this.strRef);
          this.pushStrLitInto(c, "null");
          c.else_();
          c.localGet(d);
          c.call(this.dyn.typeOf());
          c.end();
          c.call(this.concatHelper());
          this.pushStrLitInto(c, ` into ${e.what} (SEMANTICS.md S115)`);
          c.call(this.concatHelper());
        });
        code.refNull(vt.typeIndex);
        this.close();
        this.close();
        this.releaseScratch(dynRef, d);
        if (approved !== null) this.releaseScratch(I32, approved);
        this.emitPendingCheck();
        return;
      }

      case "jsHoldsPromise":
        this.walkExpr(e.value);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        code.i32Const(DK.PROMISE);
        code.i32Eq();
        return;

      case "jsViewOfClass": {
        // A class-instance view (class-views.ts) whose instance is a
        // `className` (subclasses included): the run-time class decides
        // (emitViewOfClassTest).
        const vt = this.mapType({ kind: "object", className: e.className }, e.loc);
        if (vt === null || vt.kind !== "ref") {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const dynRef = this.dyn.dynRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.value);
        if (e.inherited === true && bytesProtoLive(this.dyn)) code.call(bytesInstance(this.dyn));
        code.localSet(d);
        this.dyn.isView(code, (c) => c.localGet(d));
        this.openIfResult(I32);
        if (!this.emitViewOfClassTest(code, d, e.className, e.loc)) code.unreachable();
        code.else_();
        code.i32Const(0);
        this.close();
        this.releaseScratch(dynRef, d);
        return;
      }

      /* Unit U (SEMANTICS.md S119): the undefined of a typed slot. */
      case "slotUndef":
        this.emitSlotUndef(e.type, e.loc);
        return;

      case "isUndef":
        // A string's undefined is its null VALUE: tested on the value, so a
        // rope or slice view is not flattened for the test (GH #104 — a
        // tokenizer's subject binding keeps its window shadow).
        if (e.operand.type.kind === "string") this.walkValue(e.operand);
        else this.walkExpr(e.operand);
        this.emitIsUndefOnStack(e.operand.type);
        return;

      case "arrHasUndef": {
        const at = e.arr.type;
        if (at.kind !== "array") throw new Error("arrHasUndef on a non-array");
        const info = this.vecInfoFor(at, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        if (e.holes === true) {
          // Only once a hole exists anywhere (the scan is skipped — and the
          // operand still evaluated — otherwise).
          const vref = this.vecs.vecRef(info);
          const v = this.acquireScratch(vref);
          this.walkExpr(e.arr);
          code.localSet(v);
          code.globalGet(this.holesMadeGlobal());
          this.openIfResult(I32);
          code.localGet(v);
          code.call(this.vecs.hasUndef(info));
          code.else_();
          code.i32Const(0);
          this.close();
          this.releaseScratch(vref, v);
          return;
        }
        this.walkExpr(e.arr);
        code.call(this.vecs.hasUndef(info));
        return;
      }

      case "hostCall":
        this.walkHostCall(e);
        return;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprJsExitUndef: (typeof exprJsExitUndefPart)["walkExprJsExitUndef"];
  }
}

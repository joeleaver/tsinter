/* Assembler part: walkExprValue's arms for dyn method invocation, caught
 * values into dyn, dyn tests, and field reads, casts, arity widening and
 * field increments.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import { BORROWED_FROM_PROTOTYPE, BORROWED_WHOLE_CALL, type BorrowedMethod, borrowedMethodOf } from "../../../../ir/borrowed-call.js";
import { bridgeStop } from "../../../../ir/checked-narrowing.js";
import { DK, DYN_KIND } from "../../dynb/layout.js";
import { losesMembersGlobal, raisesHolesGlobal } from "../dyn/module-facts.js";
import { borrowedArrayCall } from "../../dynb/borrow.js";
import { bytesInstance, bytesProtoLive, invokeUnlooked } from "../../dynb/bytes-proto.js";
import { callCacheableName } from "../../ic-call.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { checksNarrowing } from "../../../../ir/class-unions.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_OBJ, DYNTHEN_THEN, DYNTHEN_CATCH, DYNTHEN_FINALLY } from "../consts/layout.js";
import { PROMISE_REACTION_METHODS, DYN_TEST_KINDS } from "../consts/surfaces.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** `[].slice.call(recv, ...args)` (GH #961): the receiver, the arguments,
 * then the call, whose helper makes the nullish test. */
function emitBorrowedCall(asm: Assembler, e: Extract<WExpr, { kind: "dynInvoke" }>, method: BorrowedMethod): void {
  const { code } = asm.fn;
  const dynRef = asm.dyn.dynRef();
  const arrRef = asm.dyn.arrRef();
  const d = asm.acquireScratch(dynRef);
  asm.walkExpr(e.recv);
  code.localSet(d);
  const a = asm.acquireScratch(arrRef);
  asm.newArgVec(code);
  code.localSet(a);
  for (const arg of e.args) {
    code.localGet(a);
    asm.walkExpr(arg);
    code.call(asm.dyn.arrPush());
  }
  code.localGet(d);
  code.localGet(a);
  if (e.calleeName === BORROWED_FROM_PROTOTYPE) code.refNull(asm.dyn.deps.strType());
  else asm.pushStrLitInto(code, e.calleeName);
  code.call(borrowedArrayCall(asm.dyn, method, e.method.startsWith(BORROWED_WHOLE_CALL), asm.dynToNumberFn(), losesMembersGlobal(asm), raisesHolesGlobal(asm)));
  asm.releaseScratch(arrRef, a);
  asm.releaseScratch(dynRef, d);
  asm.emitPendingCheck();
}

export const exprDynFieldsPart = {
  /** walkExprValue's arms for dyn method invocation, caught values into
   * dyn, dyn tests, and field reads, casts, arity widening and field
   * increments: a segment of its switch (unit E10 cut it into ordered
   * segments). walkExprValue routes each of this switch's labels here. */
  walkExprDynFields(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* Prototype-method DISPATCH on a dyn receiver — the same argument
       * vector `dynCall` builds, handed to the per-METHOD helper that
       * dispatches on the receiver's runtime kind (dyn.ts's invoke
       * section holds the ladder). Evaluation order is the receiver, then
       * the arguments in source order, then the dispatch — JS's, with one
       * test hoisted out of the helper to keep it so: a NULLISH receiver
       * throws at the MEMBER GET, which happens before a single argument
       * is evaluated, so `nul.push(f())` must not run `f`. The helper
       * keeps the same rung as its own first step for any other caller.
       * may-throw.ts seeds this node, so the pending checks cover the
       * whole family — the nullish read, the is-not-a-function refusals,
       * an argument fence, a callback's own throw. */
      case "dynInvoke": {
        const borrowed = borrowedMethodOf(e.method);
        if (borrowed !== null) {
          emitBorrowedCall(this, e, borrowed);
          return;
        }
        // `then`/`catch`/`finally` (INC-27 U4): a receiver that is a
        // PROMISE box takes the reaction trio (%w.dynthen.*, riding the
        // same waiter queue every await and combinator does); ANY other
        // receiver takes the generic dispatch below unchanged — an object
        // with its own callable `then` member has it called, a number or
        // a plain object answers Node's "... is not a function", a
        // nullish receiver throws at the member get. The evaluation order
        // (receiver, the nullish test, the arguments) is the generic
        // path's for both.
        const reaction = PROMISE_REACTION_METHODS.has(e.method);
        if (reaction) this.markDynPromGate();
        const dynRef = this.dyn.dynRef();
        const arrRef = this.dyn.arrRef();
        const d = this.acquireScratch(dynRef);
        this.walkExpr(e.recv);
        code.localSet(d);
        // U8e: the call cache (ic-call.ts), whose lookup makes the nullish
        // test; a reaction name keeps its promise arm below.
        if (!reaction && callCacheableName(e.method)) {
          this.emitCachedCall(e.args, e.method, e.calleeName, d);
          this.releaseScratch(dynRef, d);
          this.emitPendingCheck();
          return;
        }
        code.localGet(d);
        code.call(this.dyn.nullishRecv(e.method.replace(/^%/, "")));
        this.emitPendingCheck();
        const m = reaction ? this.emitMethodLookup(e.method, d, false) : -1;
        const a = this.acquireScratch(arrRef);
        this.newArgVec(code);
        code.localSet(a);
        for (const arg of e.args) {
          code.localGet(a);
          this.walkExpr(arg);
          code.call(this.dyn.arrPush());
        }
        if (reaction) {
          code.localGet(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.PROMISE);
          code.i32Eq();
          this.openIfResult(dynRef);
          code.localGet(d);
          code.localGet(a);
          code.i32Const(e.method === "then" ? DYNTHEN_THEN : e.method === "catch" ? DYNTHEN_CATCH : DYNTHEN_FINALLY);
          code.call(this.dynThenGoFn(e.loc));
          code.else_();
        }
        code.localGet(d);
        code.localGet(a);
        this.pushStrLitInto(code, e.calleeName);
        if (m >= 0) {
          code.localGet(m);
          code.call(this.callIc().invokeFound(e.method));
          this.close();
          this.releaseScratch(dynRef, m);
        } else code.call(invokeUnlooked(this.dyn, e.method));
        this.releaseScratch(arrRef, a);
        this.releaseScratch(dynRef, d);
        this.emitPendingCheck();
        return;
      }

      /* A catch binding flowing into an `unknown` slot: the exception
       * snapshot's RUNTIME kind decides, `sc_cd`'s ladder ported. Scalars
       * convert exactly; an Error-family payload becomes the `%error`
       * encoding through the identity cache, so one error crossing twice
       * is one JS value; a thrown DYN value passes back BY REFERENCE (the
       * traced-throw shape, and every thrown record, array, closure or
       * class instance — identity with every other holder); and a thrown
       * typed value is lifted to its dynamic form here, when it is read
       * (errors/thrown-lift.ts). Never throws. */
      case "caughtToDyn": {
        const exc = this.exc();
        const dynRef = this.dyn.dynRef();
        const c = this.acquireScratch(this.caughtRef());
        this.walkExpr(e.value);
        code.localSet(c);
        const k = this.acquireScratch(I32);
        code.localGet(c);
        code.structGet(exc.caughtT, 0);
        code.localSet(k);
        const kindIs = (tag: number): void => {
          code.localGet(k);
          code.i32Const(tag);
          code.i32Eq();
        };
        kindIs(EXC_F64);
        code.ifResult(dynRef);
        this.dyn.boxNum(code, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 1);
        });
        code.else_();
        kindIs(EXC_BOOL);
        code.ifResult(dynRef);
        // The cell widens a bool into the f64 slot; the box narrows it
        // back, exactly as `emitThrowValue` widened it.
        this.dyn.boxBool(code, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 1);
          x.f64Const(0);
          x.f64Ne();
        });
        code.else_();
        kindIs(EXC_STR);
        code.ifResult(dynRef);
        this.dyn.boxStr(code, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 2);
          emitFlatCast(x, this.strType);
        });
        code.else_();
        // An OBJ payload inside %Error's interval — a builtin or any
        // class rooted in one, both of which read their name/message
        // through errT's slots.
        code.localGet(k);
        code.i32Const(EXC_OBJ);
        code.i32Eq();
        code.ifResult(I32);
        code.localGet(c);
        code.structGet(exc.caughtT, 3);
        this.emitErrIntervalTest(code);
        code.else_();
        code.i32Const(0);
        code.end();
        code.ifResult(dynRef);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refCast(exc.errT);
        code.call(this.dyn.fromError());
        code.else_();
        // A thrown dyn value comes back as ITSELF. C tests the payload's
        // retain function; the GC type test asks the same question.
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refTest(this.dyn.dynT());
        code.ifResult(dynRef);
        code.localGet(c);
        code.structGet(exc.caughtT, 2);
        code.refCast(this.dyn.dynT());
        code.else_();
        // A thrown typed value: its dynamic form, made now
        // (errors/thrown-lift.ts).
        this.emitThrownLift(code, (x) => x.localGet(k), (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 2);
        }, (x) => {
          x.localGet(c);
          x.structGet(exc.caughtT, 3);
        });
        code.end();
        code.end();
        code.end();
        code.end();
        code.end();
        this.releaseScratch(I32, k);
        this.releaseScratch(this.caughtRef(), c);
        return;
      }

      /* Kind tests on a dyn value (`typeof u === "string"`,
       * `Array.isArray(u)`, `if (u)`): inline compares on the tag —
       * nothing allocates and nothing can throw. A passing test does NOT
       * license an unchecked payload read: the frontend still emits a
       * dynCheck for the narrowed read (nodes.ts's trust-but-VERIFY
       * stance, deliberately unlike unionNarrow). */
      case "dynTest": {
        if (e.test === "error") {
          // `u instanceof Error` is the dyn tree's reserved "%error"
          // object encoding and nothing else — the marker's presence IS
          // the test (nodes.ts), because only caughtToDyn and the
          // error-rooted dynFrom mint one.
          this.walkExpr(e.value);
          // GH #238 (review): an error prototype object on the left
          // (`Object.getPrototypeOf(err) instanceof Error`, true in Node
          // through its own chain) stops by name.
          if (this.dyn.errProtoLive) {
            const d = this.acquireScratch(this.dyn.dynRef());
            code.localTee(d);
            this.dyn.errProtoGuard(code, (c) => c.localGet(d), "'instanceof' with, on its left,");
          }
          if (e.inherited === true && bytesProtoLive(this.dyn)) code.call(bytesInstance(this.dyn));
          code.call(this.dyn.isError());
          if (e.negated === true) code.i32Eqz();
          return;
        }
        if (e.test === "truthy") {
          this.walkExpr(e.value);
          code.call(this.dyn.truthy());
          if (e.negated === true) code.i32Eqz();
          return;
        }
        // `u instanceof RegExp` (one-world lanes): an island RegExp is an
        // OBJ-kind dynamic value whose payload is the regex wrapper. In a
        // module that boxes no regex, no dynamic value is one.
        if (e.test === "regex") {
          this.walkExpr(e.value);
          if (!this.dyn.regexLive) {
            code.drop();
            code.i32Const(e.negated === true ? 1 : 0);
            return;
          }
          const d = this.acquireScratch(this.dyn.dynRef());
          code.localTee(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.i32Const(DK.OBJ);
          code.i32Eq();
          code.ifResult(I32);
          this.dyn.objPayload(code, (x) => x.localGet(d));
          code.refTest(this.dyn.objRegexT());
          code.else_();
          code.i32Const(0);
          code.end();
          if (e.negated === true) code.i32Eqz();
          this.releaseScratch(this.dyn.dynRef(), d);
          return;
        }
        // ArrayBuffer.isView: the bytes kind, or (where they can exist) a
        // dynamic typed array of another element kind — JSVAL-tagged with
        // a typedT payload (dyn.ts isTyped). The negation covers both.
        if (e.test === "view" && this.typedDynLive) {
          const d = this.acquireScratch(this.dyn.dynRef());
          const k = this.acquireScratch(I32);
          this.walkExpr(e.value);
          code.localTee(d);
          code.structGet(this.dyn.dynT(), DYN_KIND);
          code.localTee(k);
          code.i32Const(DK.BYTES);
          code.i32Eq();
          this.dyn.isTyped(code, d, k);
          code.i32Or();
          if (e.negated === true) code.i32Eqz();
          this.releaseScratch(I32, k);
          this.releaseScratch(this.dyn.dynRef(), d);
          return;
        }
        // Unit I: a dynamic typed array is JSVAL-tagged (dyn.ts typedT);
        // `typeof … === "object"` must see it (an accessor cell never
        // reaches a test as a value).
        const kinds = e.test === "object" && this.typedDynLive ? [...DYN_TEST_KINDS.object, DK.JSVAL] : DYN_TEST_KINDS[e.test];
        this.walkExpr(e.value);
        code.structGet(this.dyn.dynT(), DYN_KIND);
        if (kinds.length === 1) {
          code.i32Const(kinds[0]!);
          if (e.negated === true) code.i32Ne();
          else code.i32Eq();
          return;
        }
        const k = this.acquireScratch(I32);
        code.localSet(k);
        kinds.forEach((want, i) => {
          code.localGet(k);
          code.i32Const(want);
          code.i32Eq();
          if (i > 0) code.i32Or();
        });
        this.releaseScratch(I32, k);
        if (e.negated === true) code.i32Eqz();
        return;
      }

      /* Field reads. On the builtin errors `name` and `message` are the
       * shared errT's own slots (`%code` never reaches a fieldGet — its
       * read is the error.code libCall's `string | undefined` lowering);
       * on an emitted class it is the flattened field's own slot, past
       * the vt word on hierarchy members. */
      case "fieldGet": {
        if (RUNTIME_ERROR_CLASSES.has(e.className)) {
          const slot = e.field === "name" ? 1 : e.field === "message" ? 2 : 0;
          if (slot === 0) {
            this.refuse(`fieldGet:error:${e.field}`, e.loc);
            code.unreachable();
            return;
          }
          this.walkExpr(e.obj);
          code.structGet(this.exc().errT, slot);
          return;
        }
        const field = this.classField(e.className, e.field, e.loc);
        if (field === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.obj);
        this.emitUndefRecvFence(e.obj, e.field, code);
        code.structGet(field.info.struct, field.index);
        return;
      }

      /* Widening is subsumption and narrowing is `ref.cast`: emitted
       * classes are wasm subtypes along the source hierarchy, so an
       * upcast has literally nothing to emit and a downcast — which the
       * checker has already proven, so it cannot fail on a valid program
       * — only re-types. Between builtin errors ONE struct covers the
       * whole hierarchy, so both directions are the identical value.
       * Mixing the two families is the error unification's work. */
      case "upcast":
      case "downcast": {
        const from = e.value.type;
        const to = e.type;
        if (to.kind === "classval" && from.kind === "classval") {
          // A class VALUE widens without changing: the classobj struct is
          // keyed by (hierarchy root, constructor ABI), and the
          // validator's rule for this upcast — strict descendant with an
          // equal completed ABI — is exactly what keeps both ends on one
          // key. So this is type-only in the source and a no-op here.
          const toCv = this.classValInfo(to.className, e.loc, false);
          const fromCv = this.classValInfo(from.className, e.loc, false);
          if (toCv === null || fromCv === null) {
            code.unreachable();
            return;
          }
          if (toCv.objT !== fromCv.objT) {
            // Would be a silent bad store; the keying invariant broke.
            throw new Error(
              `wasm emitter bug: classval ${e.kind} ${from.className}→${to.className} crosses class-object types`,
            );
          }
          this.walkExpr(e.value);
          return;
        }
        if (to.kind !== "object" || from.kind !== "object") {
          this.refuse(`expr:${e.kind}`, e.loc);
          code.unreachable();
          return;
        }
        if (RUNTIME_ERROR_CLASSES.has(to.className) && RUNTIME_ERROR_CLASSES.has(from.className)) {
          this.walkExpr(e.value);
          return;
        }
        const toInfo = this.classInfo(to.className, e.loc);
        const fromInfo = this.classInfo(from.className, e.loc);
        if (toInfo === null || fromInfo === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.value);
        const stop = e.kind === "downcast" ? bridgeStop(e, `class '${to.className}'`) : null;
        if (stop !== null) this.emitCheckedDowncast(fromInfo, toInfo, to.className, e.loc, stop);
        else if (e.kind === "downcast" && !checksNarrowing(e, (id) => this.unionDef(id).arms)) code.refCast(toInfo.struct);
        else if (e.kind === "downcast") this.emitCheckedDowncast(fromInfo, toInfo, to.className, e.loc);
        return;
      }

      case "arityWiden": {
        // Board #85: a PURE arity-drop (predicate + full grounding in
        // ir/nodes.ts's pureArityDrop, validator-enforced) needs a marker
        // wrapper here — unlike object "upcast" above, WasmGC closure
        // struct/func-ref pairs are EXACT-ARITY-typed (closSigFor), so
        // there is no subtype relation a bare relabel could ride.
        // Generalizes board #75's listener-snapshot adapter family
        // (fnAdapterBase/listenerAdapterFn): the SAME marker-
        // struct-subtypes-clos + universalUnwrapFn cascade this backend
        // already consults at every identity site it has (bin ===/!==,
        // assert.refEqFn, and — via %assert.deq.N's own plain bin "===" —
        // assert.deepStrictEqual over function-element arrays) makes this
        // wrapper INVISIBLE at all three with ZERO new identity-site
        // code: the cascade is keyed purely off marker STRUCT TYPE,
        // agnostic to who minted it (see the section's own DEFERRED
        // FINALIZATION note — any caller, any order). The trampoline
        // body IS listenerAdapterFn's existing k-of-N shape (drop the
        // trailing params, call the captured original with the rest) —
        // that shape already IS the arity-drop invocation rule; board
        // #75 just reached it from a different producer (a listener()
        // snapshot's heterogeneous-arity array) than this single
        // statically-known coercion site does. Soundness of reusing
        // listenerAdapterFn's OWN destParams-sliced-to-k prefix (rather
        // than deriving the prefix from `from` directly): pureArityDrop
        // requires every shared param typeEquals-identical, and mapType
        // is a deterministic type-directed mapping (the mapType-lockstep
        // invariant), so slicing `to`'s own params to the first k
        // produces the IDENTICAL wasm type `closSigFor(from)` would —
        // the same content-addressed closPairFor key either way.
        const from = e.value.type;
        const to = e.type;
        if (from.kind !== "func" || to.kind !== "func") {
          throw new Error("wasm emitter bug: arityWiden operand/result must both be func-typed");
        }
        const destPair = this.closSigFor(to, e.loc);
        if (destPair === null) {
          code.unreachable();
          return;
        }
        const destParams: ValType[] = [];
        for (const p of to.params) {
          const v = this.mapType(p, e.loc);
          if (v === null) {
            code.unreachable();
            return;
          }
          destParams.push(v);
        }
        let destResults: ValType[];
        if (to.ret.kind === "void") {
          destResults = [];
        } else {
          const r = this.mapType(to.ret, e.loc);
          if (r === null) {
            code.unreachable();
            return;
          }
          destResults = [r];
        }
        const k = from.params.length;
        const base = this.fnAdapterBase(destPair.clos, destPair.fn);
        const adapterFn = this.listenerAdapterFn(destPair.clos, destPair.fn, destParams, destResults, k);
        if (e.value.kind === "closure") {
          code.refFunc(adapterFn);
          this.walkExpr(e.value);
          code.structNew(base);
          return;
        }
        // A slot holding undefined (SEMANTICS.md S119) stays undefined: a
        // wrapper over it would read as a function that is there.
        const src = this.mapType(from, e.loc);
        const dst = this.mapType(to, e.loc);
        if (src === null || dst === null) {
          code.unreachable();
          return;
        }
        const f = this.acquireScratch(src);
        this.walkExpr(e.value);
        code.localSet(f);
        code.localGet(f);
        this.emitIsUndefOnStack(from);
        this.openIfResult(dst);
        this.emitSlotUndef(to, e.loc);
        code.else_();
        code.refFunc(adapterFn);
        code.localGet(f);
        code.structNew(base);
        this.close();
        this.releaseScratch(src, f);
        return;
      }

      /* `obj.n++` — read, write ±1, yield old (postfix) or new (prefix),
       * the incDec discipline over a struct slot. The receiver evaluates
       * ONCE (JS's MemberExpression evaluation), so it is parked in a
       * local rather than walked twice. */
      case "fieldIncDec": {
        if (e.fieldDyn) {
          // A CHECKED-DYNAMIC field (increment 23 P3, SEMANTICS.md
          // S009's third amendment): the field's declared type is
          // `unknown` (an implicit-any JS class-field assignment,
          // lowering/exprs/field-target.ts's own gate) — the field NAME is still
          // always statically resolved (property or symbol-keyed
          // access), never a computed key. dynCheck the number OUT (catchable TypeError — the SAME dynCheckHelper
          // S009's two prior amendments already use), ±1, box back.
          // No manual release: WasmGC's own GC owns the old box.
          if (RUNTIME_ERROR_CLASSES.has(e.className)) {
            this.refuse("expr:fieldIncDec:error", e.loc);
            code.unreachable();
            return;
          }
          const dynField = this.classField(e.className, e.field, e.loc);
          if (dynField === null) {
            code.unreachable();
            return;
          }
          const check = this.dynCheckHelper({ kind: "f64" }, e.loc);
          if (check === null) {
            code.unreachable();
            return;
          }
          const objRef = this.classes.ref(dynField.info);
          const o = this.acquireScratch(objRef);
          const old = this.acquireScratch(F64);
          const next = this.acquireScratch(F64);
          this.walkExpr(e.obj);
          code.localSet(o);
          code.localGet(o);
          code.structGet(dynField.info.struct, dynField.index);
          code.refNull(this.dyn.pathT()); // the ROOT path: `$`
          code.call(check);
          this.emitPendingCheck();
          code.localSet(old);
          code.localGet(o);
          code.localGet(old);
          code.f64Const(1);
          if (e.op === "+") code.f64Add();
          else code.f64Sub();
          code.localSet(next);
          this.dyn.boxNum(code, (c) => c.localGet(next));
          code.structSet(dynField.info.struct, dynField.index);
          code.localGet(e.prefix ? next : old);
          this.releaseScratch(F64, next);
          this.releaseScratch(F64, old);
          this.releaseScratch(objRef, o);
          return;
        }
        if (RUNTIME_ERROR_CLASSES.has(e.className)) {
          this.refuse("expr:fieldIncDec:error", e.loc);
          code.unreachable();
          return;
        }
        const field = this.classField(e.className, e.field, e.loc);
        if (field === null) {
          code.unreachable();
          return;
        }
        if (field.type.kind !== "f64") {
          this.refuse(`expr:fieldIncDec:${field.type.kind}`, e.loc);
          code.unreachable();
          return;
        }
        const objRef = this.classes.ref(field.info);
        const o = this.acquireScratch(objRef);
        const old = this.acquireScratch(F64);
        const next = this.acquireScratch(F64);
        this.walkExpr(e.obj);
        code.localSet(o);
        code.localGet(o);
        code.structGet(field.info.struct, field.index);
        code.localSet(old);
        code.localGet(o);
        code.localGet(old);
        code.f64Const(1);
        if (e.op === "+") code.f64Add();
        else code.f64Sub();
        code.localTee(next);
        code.structSet(field.info.struct, field.index);
        if (this.errMirrorField(e.className, e.field)) {
          // GH #191 (errFieldSync, as fieldSet)
          code.localGet(o);
          this.pushStrLit(e.field);
          code.call(this.dyn.errFieldSync());
        }
        code.localGet(e.prefix ? next : old);
        this.releaseScratch(F64, next);
        this.releaseScratch(F64, old);
        this.releaseScratch(objRef, o);
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprDynFields: (typeof exprDynFieldsPart)["walkExprDynFields"];
  }
}

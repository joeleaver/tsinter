/* Assembler part: walkExprValue's arms for construction, instanceof,
 * class references, virtual calls and JSON.stringify.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { INSTANCEOF_MSG, RUNTIME_ERROR_CLASSES } from "../../../../ir/nodes.js";
import { CI_POST, CI_PRE, CLASSOBJ_CTOR, CLASS_VT, VTT_SLOT0 } from "../../classes.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprClassesPart = {
  /** walkExprValue's arms for construction, instanceof, class references,
   * virtual calls and JSON.stringify: a segment of its switch (unit E10
   * cut it into ordered segments). walkExprValue routes each of this
   * switch's labels here. */
  walkExprClasses(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      /* `new C(args)`: one struct.new with every operand explicit — the
       * class's interval global into `vt` on a hierarchy member, then a
       * zero per field, EXCEPT undefined-admitting union fields, which
       * start at the interned undefined arm because that is what JS reads
       * back from an uninitialized field and a base constructor can
       * observe one before the derived class assigns it. Then the
       * constructor over the fresh ref (uniform ABI: null closure,
       * `this` as the first declared param), with the standard
       * pending-check-after-call. The ref is parked in a local because
       * wasm has no way to duplicate a stack value. */
      case "new": {
        if (RUNTIME_ERROR_CLASSES.has(e.className)) {
          // `new Error(...)` reaches the emitter as an error.* libCall;
          // a raw `new` on a builtin means a shape that lowering missed.
          this.refuse("new:error", e.loc);
          code.unreachable();
          return;
        }
        const info = this.classInfo(e.className, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const objRef = this.classes.ref(info);
        const o = this.acquireScratch(objRef);
        this.emitAlloc(code, e.className, info);
        code.localSet(o);
        const ctor = this.ctorOf(e.className);
        code.refNull(this.fnClosPair(ctor.fn).clos);
        code.localGet(o);
        for (const a of e.args) this.walkExpr(a);
        code.call(ctor.index);
        if (this.mayThrow.has(ctor.name)) this.emitPendingCheck();
        code.localGet(o);
        this.releaseScratch(objRef, o);
        return;
      }

      /* `x instanceof C` — the O(1) PREORDER-INTERVAL test, the C and LLVM
       * lanes' `vt->pre >= C.pre && vt->pre <= C.post` ported instruction
       * for instruction. The instance carries its class's interval in the
       * vt field every hierarchy member has at slot 0; C's interval is a
       * whole-program constant, so both bounds inline. Preorder numbering
       * is what makes one range test answer for a whole subtree — and it
       * is why the numbering is IMPORTED rather than re-derived (a family
       * class's interval spans its generic instantiations, so
       * `boxOfNumbers instanceof Box` is true here exactly as in Node).
       *
       * Deliberately NOT null-checked: `vt` is stamped by struct.new and
       * immutable, and a class-typed value is never null — null and
       * undefined ride unions, which narrow before any instanceof. A null
       * receiver would trap on the struct.get rather than answer false,
       * which is the honest failure if that invariant ever breaks.
       *
       * Builtin errors take this same path: their class id became a vt,
       * so `e instanceof TypeError` and `e instanceof AppError` are one
       * mechanism — which is the whole point of the unification, since an
       * id compare could never have recognised a user subclass.
       * Statically-decided cases are folded by the frontend, so only real
       * tests arrive; the operand still evaluates for its effects. */
      case "instanceOf": {
        const v = e.value.type;
        if (v.kind !== "object") {
          this.refuse("expr:instanceOf", e.loc);
          code.unreachable();
          return;
        }
        const info = this.classInfo(v.className, e.loc);
        const target = this.classInfo(e.className, e.loc);
        if (info === null || target === null) {
          code.unreachable();
          return;
        }
        if (!info.meta.hierarchy) {
          // A standalone class has exactly one possible runtime class, so
          // the frontend folds the test instead of emitting it — and the
          // operand has no vt to read. Reaching here means it did not.
          throw new Error(`wasm emitter bug: instanceOf on standalone class ${v.className}`);
        }
        const pre = this.acquireScratch(I32);
        this.walkExpr(e.value);
        code.structGet(info.struct, CLASS_VT);
        // Through the SUBTYPE: a slotted hierarchy stamps $vtt_<root>
        // here, whose first two fields repeat $ci's head, so the interval
        // read is the same instruction either way.
        code.structGet(this.classes.ci(), CI_PRE);
        code.localTee(pre);
        code.i32Const(target.meta.pre);
        code.i32GeS();
        code.localGet(pre);
        code.i32Const(target.meta.post);
        code.i32LeS();
        code.i32And();
        this.releaseScratch(I32, pre);
        return;
      }

      /* The class itself as a value: its immortal class object. */
      case "classRef": {
        if (!this.emitClassObj(e.className, e.loc)) code.unreachable();
        return;
      }

      /* `new X(args)` through a class VALUE: the class object's construct
       * thunk. The thunk answers with the hierarchy ROOT's struct — one
       * type for every class the value could hold — so the result casts
       * back down to this site's own static class, which is honest
       * because a classval only ever holds that class or a descendant
       * (the upcast rule the validator enforces). */
      case "newValue": {
        const ct = e.callee.type;
        const rt = e.type;
        if (ct.kind !== "classval" || rt.kind !== "object") {
          this.refuse("expr:newValue", e.loc);
          code.unreachable();
          return;
        }
        const cv = this.classValInfo(ct.className, e.loc, false);
        const resultInfo = this.classInfo(rt.className, e.loc);
        if (cv === null || resultInfo === null) {
          code.unreachable();
          return;
        }
        const objRef: ValType = { kind: "ref", nullable: true, typeIndex: cv.objT };
        const o = this.acquireScratch(objRef);
        this.walkExpr(e.callee);
        code.localSet(o);
        code.refNull(cv.thunk.clos);
        for (const a of e.args) this.walkExpr(a);
        if (e.checked !== undefined) this.emitMissingIf(o, e.missing);
        code.localGet(o);
        code.structGet(cv.objT, CLASSOBJ_CTOR);
        code.callRef(cv.thunk.fn);
        code.refCast(resultInfo.struct);
        this.releaseScratch(objRef, o);
        // The dynamic constructor is unknown here, so may-throw.ts covers
        // the whole subtree and the check keys on any of them throwing.
        if (this.newValueMayThrow(ct.className)) this.emitPendingCheck();
        return;
      }

      /* `x instanceof X` with a class VALUE on the right: the same
       * interval containment as the static form, except the target's
       * bounds are READ off the class object instead of inlined — which
       * is what $ci's `post` exists for. */
      case "instanceOfValue": {
        const vt = e.value.type;
        const ct = e.classValue.type;
        if (vt.kind !== "object" || ct.kind !== "classval") {
          this.refuse("expr:instanceOfValue", e.loc);
          code.unreachable();
          return;
        }
        const info = this.classInfo(vt.className, e.loc);
        const cv = this.classValInfo(ct.className, e.loc, false);
        if (info === null || cv === null) {
          code.unreachable();
          return;
        }
        if (!info.meta.hierarchy) {
          throw new Error(`wasm emitter bug: instanceOfValue on standalone class ${vt.className}`);
        }
        const objRef: ValType = { kind: "ref", nullable: true, typeIndex: cv.objT };
        const t = this.acquireScratch(objRef);
        const pre = this.acquireScratch(I32);
        this.walkExpr(e.value);
        code.structGet(info.struct, CLASS_VT);
        code.structGet(this.classes.ci(), CI_PRE);
        code.localSet(pre);
        this.walkExpr(e.classValue);
        code.localSet(t);
        if (e.checked !== undefined) this.emitMissingIf(t, { text: INSTANCEOF_MSG });
        code.localGet(pre);
        code.localGet(t);
        code.structGet(cv.objT, CI_PRE);
        code.i32GeS();
        code.localGet(pre);
        code.localGet(t);
        code.structGet(cv.objT, CI_POST);
        code.i32LeS();
        code.i32And();
        this.releaseScratch(I32, pre);
        this.releaseScratch(objRef, t);
        return;
      }

      /* A call that must dispatch on the receiver's DYNAMIC class. The
       * slot lives on the method's root-most declaring class — an
       * ancestor of the static receiver, found by the same interval
       * containment the C emitter uses — and the vtable the instance
       * carries holds one funcref per slot of its ROOT's slot list.
       *
       * The receiver evaluates ONCE and is read twice (as the `this`
       * argument and to reach the vtable), so it parks in a local. It
       * needs no upcast: the slot's `this` is the declarer's, and wasm
       * subsumption already lets a narrower reference stand there.
       *
       * The vt is not null-checked, for instanceOf's reason: struct.new
       * stamps it and the field is immutable. The ref.cast to the root's
       * vtable would trap on a null vt rather than answer wrongly, which
       * is the honest failure. */
      case "virtualCall": {
        const info = this.classInfo(e.className, e.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const meta = info.meta;
        const slots = meta.root.slots;
        const slotIndex = slots.findIndex(
          (s) => s.method === e.method && s.declarer.pre <= meta.pre && meta.pre <= s.declarer.post,
        );
        const slot = slots[slotIndex];
        if (slot === undefined) {
          throw new Error(`wasm emitter bug: no vtable slot for ${e.className}.${e.method}`);
        }
        const recv = e.args[0];
        if (recv === undefined) throw new Error(`wasm emitter bug: virtualCall ${e.method} without a receiver`);
        const pair = this.vtSlotPair(slot);
        const vtt = this.classes.vttType(meta.root);
        const recvRef = this.classes.ref(info);
        const r = this.acquireScratch(recvRef);
        this.walkExpr(recv);
        const late = this.setterChecksLate(recv, e.method, e.args[1]);
        if (!late) this.emitUndefRecvFence(recv, e.method, code);
        code.localSet(r);
        code.refNull(pair.clos); // the uniform ABI's dead closure argument
        code.localGet(r);
        if (late) this.walkSetterValue(recv, e.method, e.args[1]!, code);
        else for (const a of e.args.slice(1)) this.walkExpr(a);
        code.localGet(r);
        code.structGet(info.struct, CLASS_VT);
        code.refCast(vtt);
        code.structGet(vtt, VTT_SLOT0 + slotIndex);
        code.callRef(pair.fn);
        this.releaseScratch(recvRef, r);
        if (this.mayThrowMethods.has(e.method)) this.emitPendingCheck();
        return;
      }

      case "jsonStringify": {
        // Type-directed serialization: the STATIC type picks the walker,
        // interned per type — no dynamic dispatch anywhere. A dyn ROOT is
        // the one shape with no static type to direct it, and takes the
        // runtime walk instead: the tree's own kinds drive it, it can
        // throw (the depth cap, S026), and so the site checks the cell.
        if (e.value.type.kind === "dyn") {
          this.walkExpr(e.value);
          code.call(this.json.stringifyDyn());
          this.emitPendingCheck();
          this.emitJsonIndent(e);
          return;
        }
        const helper = this.jsonWriteHelper(e.value.type, e.loc);
        const val = this.mapType(e.value.type, e.loc);
        if (helper === null || val === null) {
          code.unreachable();
          return;
        }
        // The value is evaluated FIRST (JS order) and parked, so the
        // buffer prologue sits immediately before this walk — a nested
        // `JSON.stringify` inside the argument then finishes, and resets
        // the buffer, strictly before the prologue rather than after it.
        const v = this.acquireScratch(val);
        this.walkExpr(e.value);
        code.localSet(v);
        code.call(this.json.jbBegin());
        code.localGet(v);
        code.call(helper);
        this.releaseScratch(val, v);
        code.call(this.json.jbFinish());
        // A BigInt always throws (GH #967); without the shared checks no
        // caller would know.
        // Any COMPOSITE root gets the check, deliberately without asking
        // whether this particular one can throw. The finer question —
        // "can the walk reach a cycle-capable container?" — is not
        // `jsonCyclic(root)`: a root that merely CONTAINS a cyclic type
        // without being reachable from itself throws through a nested
        // walker while answering false here, and the missing check turns
        // a pending TypeError into a garbage string (then an unreachable
        // trap downstream). C asks the reachability version of the
        // question; the branch is available if it ever matters, but a
        // hand-maintained predicate is exactly what just went wrong, and
        // may-throw.ts seeds this node at KIND level for the same reason
        // — a never-taken check costs one flag read.
        const rootKind = e.value.type.kind;
        if (rootKind === "record" || rootKind === "array" || rootKind === "union" || (rootKind === "bigint" && this.checksCalls)) {
          this.emitPendingCheck();
        }
        this.emitJsonIndent(e);
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprClasses: (typeof exprClassesPart)["walkExprClasses"];
  }
}

/* Assembler part: walkExprValue's arms for toString and the unions:
 * wrap, narrow, tag tests, equality, discriminants and keyed reads.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { isUnitType, typeEquals } from "../../../../ir/nodes.js";
import { bridgeStop } from "../../../../ir/checked-narrowing.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { checksNarrowing, isClassUnion } from "../../../../ir/class-unions.js";
import { UNDEF_BOOL } from "../../undef.js";
import { boxTag } from "../../unions.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ } from "../consts/layout.js";
import { mayBeSlotUndef } from "../ir-facts.js";
import type { Code } from "../../code.js";
import { emitRecordFieldGet, recordHasField } from "../record/fields.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const exprUnionsPart = {
  /** walkExprValue's arms for toString and the unions: wrap, narrow, tag
   * tests, equality, discriminants and keyed reads: a segment of its
   * switch (unit E10 cut it into ordered segments). walkExprValue routes
   * each of this switch's labels here. */
  walkExprUnions(e: WExpr): void {
    const code = this.fn.code;
    switch (e.kind) {

      case "toString": {
        const k = e.operand.type.kind;
        if (k === "f64") {
          this.walkExpr(e.operand);
          code.call(this.f64ToStrHelper());
          return;
        }
        if (k === "bigint") {
          // decimal, no suffix (String(1n) is "1"); a null slot is Unit
          // U's undefined
          this.walkExpr(e.operand);
          const s = this.acquireScratch(this.big.bigRef());
          code.localTee(s);
          code.refIsNull();
          this.openIfResult(this.strRef);
          this.pushStrLit("undefined");
          code.else_();
          code.localGet(s);
          code.call(this.big.toStr10());
          this.close();
          this.releaseScratch(this.big.bigRef(), s);
          return;
        }
        if (k === "bool") {
          this.walkExpr(e.operand);
          if (this.undefSlots && mayBeSlotUndef(e.operand as WExpr)) {
            // Unit U (SEMANTICS.md S119): the bool undefined is 2.
            const b = this.acquireScratch(I32);
            code.localTee(b);
            code.i32Const(UNDEF_BOOL);
            code.i32Eq();
            this.openIfResult(this.strRef);
            this.pushStrLit("undefined");
            code.else_();
            code.localGet(b);
            this.openIfResult(this.strRef);
            this.pushStrLit("true");
            code.else_();
            this.pushStrLit("false");
            this.close();
            this.close();
            this.releaseScratch(I32, b);
            return;
          }
          this.openIfResult(this.strRef);
          this.pushStrLit("true");
          code.else_();
          this.pushStrLit("false");
          this.close();
          return;
        }
        if (k === "string" && this.undefSlots) {
          // Unit U: String(s) of a string slot holding undefined.
          this.walkValue(e.operand);
          this.emitStrUndefAsText();
          this.emitFlat();
          return;
        }
        if (k === "union") {
          // The ARM value's ToString via the per-union interned helper
          // (arms frontend-fenced to unit/string/f64/bool).
          const h = this.unionToStrHelper(e.operand.type.unionId, e.loc);
          if (h === null) {
            code.unreachable();
            return;
          }
          this.walkExpr(e.operand);
          code.call(h);
          return;
        }
        if (k === "dyn") {
          // String(u) / `${u}` over a checked-dynamic value — the C
          // emitter's sc_ds walker, which is NOT typeof's table and not
          // the `u.toString()` method spelling (see dyn.ts's toStr), with
          // GH #134's object protocol: a `toString` / `valueOf` member is
          // called (dyn.ts toStrUser), its throw propagates.
          this.walkExpr(e.operand);
          if (e.hint === "message") {
            code.call(this.dyn.v8Str());
            this.emitPendingCheck();
            this.emitFlat();
            return;
          }
          if (e.hint === "default") {
            // The `+` operator's operand: ToPrimitive with the default
            // hint (the number order for every object a dyn value holds:
            // valueOf first), then ToString — a symbol answer is its
            // TypeError, a BigInt its decimal text (GH #616).
            code.call(this.dyn.toPrimitive("number"));
            this.emitPendingCheck();
            code.call(this.dyn.toStrUser());
            this.emitPendingCheck();
            return;
          }
          // String(u) itself: a symbol is its descriptive text (GH #600).
          code.call(e.stringCall === true ? this.dyn.stringCall() : this.dyn.toStrUser());
          this.emitPendingCheck();
          return;
        }
        if (k === "caught") {
          // String(e) over the exception snapshot — scr_caught_to_string
          // ported. Scalars format directly (the SAME arms as f64/bool/
          // string above, over the snapshot's fields instead of a live
          // value); an OBJ payload inside %Error's interval renders
          // through the identical helper `e.toString()` on a statically
          // -typed Error uses (errToStrHelper — the "error.toString"
          // libCall, scr_error_to_string ported once already, verified
          // against Node's own bracketed NodeError texts, e.g. Buffer.from
          // (123)'s "TypeError [ERR_INVALID_ARG_TYPE]: ..."). A thrown
          // dynamic value (which every thrown array, closure, record and
          // class instance is, GH #683, made when read: thrown-lift.ts)
          // converts by its own protocol.
          const exc = this.exc();
          // A module whose throws keep lifters has dynamic values even
          // when no other node is typed dyn (a jsval-only one).
          const dynCaught = this.dynValuesLive || this.thrownLifts().all.size > 0;
          const c = this.acquireScratch(this.caughtRef());
          this.walkExpr(e.operand);
          code.localSet(c);
          const kind = this.acquireScratch(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 0);
          code.localSet(kind);
          const kindIs = (tag: number): void => {
            code.localGet(kind);
            code.i32Const(tag);
            code.i32Eq();
          };
          kindIs(EXC_F64);
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 1);
          code.call(this.f64ToStrHelper());
          code.else_();
          kindIs(EXC_BOOL);
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 1);
          code.f64Const(0);
          code.f64Ne();
          this.openIfResult(this.strRef);
          this.pushStrLit("true");
          code.else_();
          this.pushStrLit("false");
          this.close();
          code.else_();
          kindIs(EXC_STR);
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 2);
          emitFlatCast(code, this.strType);
          code.else_();
          // OBJ AND inside %Error's interval — everything else (including
          // REF) falls to the default text. The interval read is only
          // valid once kind is confirmed OBJ (the same gating caughtToDyn
          // uses): a REF payload's field 3 is whatever an EARLIER OBJ
          // throw left behind (tryCatch's snapshot always copies all four
          // cell globals), never meaningful on its own.
          code.localGet(kind);
          code.i32Const(EXC_OBJ);
          code.i32Eq();
          this.openIfResult(I32);
          code.localGet(c);
          code.structGet(exc.caughtT, 3);
          this.emitErrIntervalTest(code);
          code.else_();
          code.i32Const(0);
          this.close();
          this.openIfResult(this.strRef);
          code.localGet(c);
          code.structGet(exc.caughtT, 2);
          code.refCast(exc.errT);
          if (this.dynValuesLive) code.call(this.errToStrLiveHelper("caught"));
          else code.call(this.errToStrHelper());
          code.else_();
          // A thrown DYNAMIC value converts through dyn toStr — its
          // array, number and string texts, a null-prototype object's
          // named refusal, a container stand-in's class tag — in every
          // module (board #228: this was once gated on the module also
          // building one of the latter two).
          if (!dynCaught) {
            // No dynamic values, so no lifters either (reach/core.ts).
            this.emitFenceFatal(code, (x) => this.pushStrLitInto(x,
              "converting a caught value that has no dynamic form to a string is not supported yet (SEMANTICS.md S022)"));
          } else {
            code.localGet(kind);
            code.i32Const(EXC_REF);
            code.i32Eq();
            this.openIfResult(I32);
            code.localGet(c);
            code.structGet(exc.caughtT, 2);
            code.refTest(this.dyn.dynT());
            code.else_();
            code.i32Const(0);
            this.close();
            this.openIfResult(this.dyn.dynRef());
            code.localGet(c);
            code.structGet(exc.caughtT, 2);
            code.refCast(this.dyn.dynT());
            code.else_();
            // A thrown typed value: its dynamic form (thrown-lift.ts).
            this.emitThrownLift(code, (x) => x.localGet(kind), (x) => {
              x.localGet(c);
              x.structGet(exc.caughtT, 2);
            }, (x) => {
              x.localGet(c);
              x.structGet(exc.caughtT, 3);
            });
            this.close();
            // GH #134: its own toString / valueOf member runs, and its
            // throw propagates (the pending check below). A thrown symbol
            // is String(e)'s descriptive text, `${e}`'s TypeError (GH #600).
            code.call(e.stringCall === true ? this.dyn.stringCall() : this.dyn.toStrUser());
          }
          this.close();
          this.close();
          this.close();
          this.close();
          this.releaseScratch(I32, kind);
          this.releaseScratch(this.caughtRef(), c);
          if (dynCaught) this.emitPendingCheck();
          return;
        }
        if (k === "record") {
          if (this.qsNullProtoType(e.operand.type)) {
            // Node: a null-prototype object has no toString, so its
            // ToString throws "Cannot convert object to primitive value".
            this.refuse(`libCall:${this.nullProtoOrigin(e.operand.type)}:null-proto-tostring`, e.loc);
            code.unreachable();
            return;
          }
          // ToString(record) is Object.prototype.toString.call(record) =
          // the CONSTANT "[object Object]" — no field enumeration, ever
          // (INC-27 U2). The OPERAND still evaluates first — side
          // effects observable — walkExpr pushes the record ref, which
          // this arm discards unread, exactly the "[object Object]"
          // fallback the caught-object arm above already uses for the
          // same constant.
          this.walkExpr(e.operand);
          code.drop();
          this.pushStrLit("[object Object]");
          return;
        }
        this.refuse(`toString:${k}`, e.loc);
        code.unreachable();
        return;
      }

      /* ── tagged unions (see the unions block above walkFunction) ─────── */

      case "unionWrap": {
        const vt = e.value.type;
        if (isUnitType(vt)) {
          // No payload and no evaluation: a unit-typed value is a pure
          // unitLit (the frontend's slot contract) — every wrap yields
          // THE interned immortal instance for the tag.
          code.globalGet(this.unions.unitGlobal(this.unionDef(e.unionId).arms, e.tag));
          return;
        }
        if (vt.kind === "void") {
          // A void call flowing into an undefined arm: effects first,
          // then the interned instance.
          this.walkExpr(e.value);
          code.globalGet(this.unions.unitGlobal(this.unionDef(e.unionId).arms, e.tag));
          return;
        }
        const st = this.unionArmStruct(e.unionId, e.tag, e.loc);
        if (st === null) {
          code.unreachable();
          return;
        }
        if (this.undefSlots && mayBeSlotUndef(e.value as WExpr) && vt.kind !== "dyn" && vt.kind !== "jsval" && vt.kind !== "caught") {
          // Unit U (SEMANTICS.md S119): a plain value holding its slot's
          // undefined wraps as the union's undefined, not as an arm.
          const pv = this.mapTypeSoft(vt);
          const v = this.acquireScratch(pv);
          this.walkValue(e.value);
          code.localTee(v);
          this.emitIsUndefOnStack(vt);
          this.openIfResult(this.unions.baseRef());
          this.emitSlotUndef({ kind: "union", unionId: e.unionId }, e.loc);
          code.else_();
          code.i32Const(e.tag);
          code.localGet(v);
          this.emitArmBox(code, e.unionId, this.unionDef(e.unionId).arms, e.tag, st);
          this.close();
          this.releaseScratch(pv, v);
          return;
        }
        code.i32Const(e.tag);
        this.walkValue(e.value);
        // A class operand here is a `new`: exactly its own arm already.
        code.structNew(st);
        return;
      }

      case "unionNarrow": {
        // Tag-UNCHECKED extraction — the frontend emits this only under
        // tsc's proof, and the cast can only fail on a frontend bug (it
        // traps loudly rather than misreading).
        const st = this.unionArmStruct(e.unionId, e.tag, e.loc);
        if (st === null) {
          code.unreachable();
          return;
        }
        if (this.undefSlots && !isUnitType(e.type)) {
          // Unit U (SEMANTICS.md S119): the checker narrows by ASSIGNMENT
          // too (`const v: T | undefined = xs[i]` reads as T), so the box
          // may hold the union's undefined — it narrows to the arm's own
          // undefined. Any other arm is still the loud trap.
          const vt = this.mapTypeSoft(e.type);
          const u = this.acquireScratch(this.unions.baseRef());
          this.walkExpr(e.value);
          const arms = this.unionDef(e.unionId).arms;
          const widen = this.unionClasses.widen(e.unionId, arms, e.tag);
          if (widen !== null) code.call(widen);
          // One object can be held under another arm (S164): an identity
          // test finds it there, and so must the narrowing after it.
          const share = this.unionShareFn(e.unionId, e.tag, e.loc);
          if (share !== null) code.call(share);
          code.localTee(u);
          // Narrowing assert mode (unit N1) and the checked residual (N2):
          // ir/checked-narrowing.ts.
          const stop = bridgeStop(e, `member ${e.tag} of its union`);
          if (stop !== null || (this.classUnions && checksNarrowing(e, () => arms))) {
            // The cast below compares layouts, and a write the checker did
            // not track can leave an arm of the same one: the tag decides.
            code.structGet(this.unions.base(), 0);
            code.i32Const(e.tag);
            code.i32Eq();
          } else {
            code.refTest(st);
          }
          this.openIfResult(vt);
          code.localGet(u);
          code.refCast(st);
          code.structGet(st, 1);
          code.else_();
          code.localGet(u);
          this.emitIsUndefOnStack({ kind: "union", unionId: e.unionId });
          code.i32Eqz();
          this.openIf();
          // GH #126 (SEMANTICS.md S122): the box holds another arm — a
          // checked dynamic value whose discriminant or shape lied about
          // its type (`JSON.parse('{"kind":"c"}') as U`, then `u.kind ===
          // "a"` narrowing the else branch to the other arm), or a user type
          // predicate that answered true for another arm (`if (isStr(x))`,
          // `.filter((x): x is string => …)`). Node reads on regardless;
          // this tier stops by name, never a bare trap.
          const at = this.fenceSiteTag(e.loc);
          if (stop !== null) this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, stop.message), `${stop.code}${at}`);
          else {
            this.emitFenceFatal(
              code,
              (c) => this.pushStrLitInto(c, "a value narrowed to one member of a union holds another member (the member the type checker narrowed to is not the one the value holds: a dynamic value checked into the union carried a discriminant or shape its static type does not admit, a type predicate ('x is T') answered true for a value of another member, or a write the checker did not track, such as one inside a called function, replaced it — SEMANTICS.md S122)"),
              `SC1100${at}`,
            );
          }
          this.close();
          this.emitSlotUndef(e.type, e.loc);
          this.close();
          this.releaseScratch(this.unions.baseRef(), u);
          return;
        }
        this.walkExpr(e.value);
        const stop = bridgeStop(e, `member ${e.tag} of its union`);
        if (stop !== null) {
          // Without undefined slots (no WasmGC build lowers so today), the
          // same exact tag test, with nothing to pass through.
          const u = this.acquireScratch(this.unions.baseRef());
          code.localTee(u);
          code.structGet(this.unions.base(), 0);
          code.i32Const(e.tag);
          code.i32Ne();
          this.openIf();
          this.emitFenceFatal(code, (c) => this.pushStrLitInto(c, stop.message), `${stop.code}${this.fenceSiteTag(e.loc)}`);
          this.close();
          code.localGet(u);
          this.releaseScratch(this.unions.baseRef(), u);
        }
        code.refCast(st);
        code.structGet(st, 1);
        return;
      }

      case "unionIsTag": {
        this.walkExpr(e.value);
        code.structGet(this.unions.base(), 0);
        code.i32Const(boxTag(this.unionDef(e.unionId).arms, e.tag));
        if (e.negated) code.i32Ne();
        else code.i32Eq();
        return;
      }

      case "unionEq": {
        const h = this.unionEqHelper(e.unionId, e.sameValue, e.loc);
        if (h === null) {
          code.unreachable();
          return;
        }
        this.walkExpr(e.left);
        this.walkExpr(e.right);
        code.call(h);
        if (e.negated) code.i32Eqz();
        return;
      }

      case "unionDisc": {
        // Shared-field read: switch on the tag, read the (same-typed)
        // field from the concretely-cast payload. Every arm resolves
        // BEFORE any emission — one out-of-tier arm refuses the whole
        // read, never partial code.
        const def = this.unionDef(e.unionId);
        const rt = this.mapType(e.type, e.loc);
        if (rt === null) {
          code.unreachable();
          return;
        }
        const overClasses = this.classUnions && isClassUnion(def.arms);
        // `read`: [the arm's payload] → [the field].
        const plan: { struct: number; read: (c: Code) => void }[] = [];
        for (let i = 0; i < def.arms.length; i++) {
          const armT = def.arms[i]!;
          if (overClasses && armT.kind === "object") {
            const at = this.classField(armT.className, e.field, e.loc);
            const st = this.unionArmStruct(e.unionId, i, e.loc);
            if (at === null || st === null) {
              code.unreachable();
              return;
            }
            plan.push({ struct: st, read: (c) => c.structGet(at.info.struct, at.index) });
            continue;
          }
          if (armT.kind !== "record") {
            // A class arm beside no other class waits on class objects.
            this.refuse(`unionDisc:arm:${armT.kind}`, e.loc);
            code.unreachable();
            return;
          }
          const info = this.recordInfo(armT.shapeId, e.loc, false);
          const st = this.unionArmStruct(e.unionId, i, e.loc);
          if (info === null || st === null) {
            code.unreachable();
            return;
          }
          if (!recordHasField(info, e.field)) throw new Error(`unionDisc field ${e.field} not on shape ${armT.shapeId}`);
          plan.push({ struct: st, read: (c) => emitRecordFieldGet(c, info, e.field) });
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.value);
        code.localSet(u);
        const t = this.acquireScratch(I32);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.localSet(t);
        // Nested if-chain over tags; the innermost else is the slot's
        // undefined (S119): Node's TypeError.
        for (const [i, p] of plan.entries()) {
          code.localGet(t);
          code.i32Const(i);
          code.i32Eq();
          this.openIfResult(rt);
          code.localGet(u);
          code.refCast(p.struct);
          code.structGet(p.struct, 1);
          p.read(code);
          code.else_();
        }
        this.emitNoArmRead(e.value as WExpr, e.field);
        for (let i = 0; i < plan.length; i++) this.close();
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        return;
      }

      case "unionKeyGet": {
        // The unionDisc generalization: per arm, a statically-resolved
        // answer at the JOIN type — a declared literal field reads its
        // slot (wrapping an arm-typed answer into the join), a unit arm
        // throws Node's TypeError (the checker took it for narrowed away,
        // and the value came to hold it since), and anything else
        // (a runtime key, or a literal touching only an arm's overflow
        // map) rides the SAME %w.rkg helper a single-record keyed read
        // uses — recordKeyGetHelper already does declared-then-overflow-
        // then-miss-policy generically per (shape, resultType), so this
        // is routing, not reimplementing (increment 17 stage C). Array
        // arms wait on their own machinery.
        const def = this.unionDef(e.unionId);
        const rt = this.mapType(e.type, e.loc);
        if (rt === null) {
          code.unreachable();
          return;
        }
        const resultUnionId = e.type.kind === "union" ? e.type.unionId : null;
        const literal = e.key.kind === "strLit" ? e.key.value : null;
        type ArmPlan =
          | { kind: "null" }
          | { kind: "read"; struct: number; read: (c: Code) => void; wrap: { tag: number; struct: number } | null }
          | { kind: "keyed"; struct: number; helper: number };
        const plan: ({ tag: number } & ArmPlan)[] = [];
        for (let i = 0; i < def.arms.length; i++) {
          const armT = def.arms[i]!;
          if (isUnitType(armT)) {
            // Undefined is the chain's cold end, whatever the union's arms
            // (unions.ts's header).
            if (armT.kind === "nullT") plan.push({ tag: boxTag(def.arms, i), kind: "null" });
            continue;
          }
          if (armT.kind === "array") {
            // The string-key → element-index runtime path is not in tier.
            this.refuse("unionKeyGet:arm:array", e.loc);
            code.unreachable();
            return;
          }
          if (armT.kind !== "record") throw new Error(`unionKeyGet arm of kind ${armT.kind}`);
          const shape = this.recordShapes.get(armT.shapeId);
          if (shape === undefined) throw new Error(`unknown record shape ${armT.shapeId}`);
          const declared = literal !== null ? shape.fields.find((f) => f.name === literal) : undefined;
          if (declared === undefined) {
            // A LITERAL key naming no declared field is known to touch
            // only the overflow at compile time (overflowOnly = true, an
            // optimization recordKeyGetHelper's own contract already
            // supports); a genuinely runtime key must still check the
            // declared chain, since the checker never proved it misses.
            const helper = this.recordKeyGetHelper(armT.shapeId, e.type, literal !== null, e.loc);
            const st2 = this.unionArmStruct(e.unionId, i, e.loc);
            if (helper === null || st2 === null) {
              code.unreachable();
              return;
            }
            plan.push({ tag: i, kind: "keyed", struct: st2, helper });
            continue;
          }
          const info = this.recordInfo(armT.shapeId, e.loc, false);
          const st = this.unionArmStruct(e.unionId, i, e.loc);
          if (info === null || st === null) {
            code.unreachable();
            return;
          }
          if (!recordHasField(info, declared.name)) throw new Error(`unionKeyGet field ${declared.name} not on shape ${armT.shapeId}`);
          const read = (c: Code): void => emitRecordFieldGet(c, info, declared.name);
          if (typeEquals(declared.type, e.type)) {
            plan.push({ tag: i, kind: "read", struct: st, read, wrap: null });
            continue;
          }
          if (resultUnionId === null || isUnitType(declared.type)) {
            throw new Error(`unionKeyGet arm answer ${declared.type.kind} outside the join`);
          }
          const wtag = this.unionArmTag(resultUnionId, declared.type);
          if (wtag < 0) throw new Error(`unionKeyGet arm answer ${declared.type.kind} outside the join`);
          const wstruct = this.unionArmStruct(resultUnionId, wtag, e.loc);
          if (wstruct === null) {
            code.unreachable();
            return;
          }
          plan.push({ tag: i, kind: "read", struct: st, read, wrap: { tag: wtag, struct: wstruct } });
        }
        const u = this.acquireScratch(this.unions.baseRef());
        this.walkExpr(e.value);
        code.localSet(u);
        // The key evaluates ONCE, after the receiver and before the switch:
        // its effects are owed even for a plan with no "keyed" entry. A
        // "keyed" entry needs the VALUE too (recordKeyGetHelper's second
        // parameter), so it survives in a scratch instead of dropping.
        const needsKey = plan.some((p) => p.kind === "keyed");
        let keyLocal = -1;
        if (needsKey) {
          keyLocal = this.acquireScratch(this.strRef);
          this.walkExpr(e.key);
          code.localSet(keyLocal);
        } else {
          this.walkExpr(e.key);
          code.drop();
        }
        const t = this.acquireScratch(I32);
        code.localGet(u);
        code.structGet(this.unions.base(), 0);
        code.localSet(t);
        for (const p of plan) {
          code.localGet(t);
          code.i32Const(p.tag);
          code.i32Eq();
          this.openIfResult(rt);
          if (p.kind === "null") {
            this.emitNullishReadThrow(literal ?? { local: keyLocal }, "null");
          } else if (p.kind === "read") {
            code.localGet(u);
            code.refCast(p.struct);
            code.structGet(p.struct, 1);
            p.read(code);
            if (p.wrap !== null) this.emitSlotBox(code, resultUnionId!, this.unionDef(resultUnionId!).arms, p.wrap.tag, p.wrap.struct);
          } else {
            code.localGet(u);
            code.refCast(p.struct);
            code.structGet(p.struct, 1);
            code.localGet(keyLocal);
            code.call(p.helper);
          }
          code.else_();
        }
        // No record and not null: undefined (the union's arm or the slot's,
        // one tag: S119), Node's TypeError. A run-time key always has a
        // "keyed" arm, so its value is in the scratch.
        const key = literal ?? { local: keyLocal };
        if (def.arms.some((a) => a.kind === "undefinedT")) this.emitNullishReadThrow(key, "undefined");
        else this.emitNoArmRead(e.value as WExpr, key);
        for (let i = 0; i < plan.length; i++) this.close();
        this.releaseScratch(I32, t);
        this.releaseScratch(this.unions.baseRef(), u);
        if (needsKey) this.releaseScratch(this.strRef, keyLocal);
        return;
      }
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    walkExprUnions: (typeof exprUnionsPart)["walkExprUnions"];
  }
}

/* DynBuilder part: strict equality, SameValueZero and SameValue over
 * dynamic values, the object test, and the operator morph check.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, FN_CLOS } from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynEqualityPart = {
  /* ── the dispatch helpers ───────────────────────────────────────────── */

  /** %w.dyn.strictEq(a, b) → i32 — JS `===` over two dyn values, exactly
   * `scr_dyn_strict_eq`: differing kinds never equal; the units equal by
   * kind alone; BOOL and NUM compare their shared `num` slot with `f64.eq`
   * (which hands us NaN !== NaN and +0 === -0 for free, both JS-exact);
   * strings compare CONTENT; PROMISE compares the PAYLOAD because a
   * promise crossing the boundary twice may be reboxed and is still one
   * JS value; and ARR/OBJ/BYTES — C's `default` arm and nothing else —
   * compare the BOXES, which is C's stance for the kinds it never reboxes.
   * FUNC compares the boxed CLOSURE, C's own payload-identity arm; the
   * two remaining payload-identity kinds (HANDLE, JSVAL) are
   * unconstructible here and trap rather than borrow that answer.
   *
   * Its caller is `dynScalarEq` with BOTH operands dyn, so `f === g` over
   * two boxed functions arrives here — which is exactly why FN_CLOS must
   * be sourced from the closure value itself. Two boxes built over a null
   * closure would answer `true` (ref.eq on two nulls is true), silently;
   * `boxFn` spells the discipline that prevents it. */
  strictEqRaw(): number {
    return this.cached("strictEq", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 2;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localTee(K);
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      this.bigArm(c, K, () => { this.bigPayload(c, 0); this.bigPayload(c, 1); c.call(this.deps.big!.eq()); });
      this.symArm(c, K, () => { this.symPayload(c, 0); this.symPayload(c, 1); c.refEq(); });
      // Unit I: two dynamic typed arrays are the same value when they
      // alias the same bytes (each crossing boxes afresh, S014's bytes rule).
      this.typedArm(c, 0, K, () => {
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refTest(this.typedT());
        c.ifResult(I32);
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.typedT());
        c.structGet(this.typedT(), 0);
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.typedT());
        c.structGet(this.typedT(), 0);
        c.refEq();
        c.else_();
        c.i32Const(0);
        c.end();
      });
      this.arm(c, K, [DK.UNDEF, DK.NULL], () => c.i32Const(1));
      this.arm(c, K, [DK.BOOL, DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.localGet(1);
        c.structGet(dynT, DYN_NUM);
        c.f64Eq();
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.call(this.deps.strEq());
      });
      // FUNC: identity is the boxed CLOSURE, never the box — one closure
      // crossing the boundary twice is still ONE JS function value, and
      // the box is a boundary artifact. The former C runtime's compare
      // exactly: the boxes, OR the closures they carry.
      this.arm(c, K, [DK.FUNC], () => {
        c.localGet(0);
        c.localGet(1);
        c.refEq();
        this.fnPayload(c, (x) => x.localGet(0));
        c.structGet(this.fnT(), FN_CLOS);
        this.pushFnIdent(c);
        this.fnPayload(c, (x) => x.localGet(1));
        c.structGet(this.fnT(), FN_CLOS);
        this.pushFnIdent(c);
        c.refEq();
        c.i32Or();
      });
      this.arm(c, K, [DK.PROMISE], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refEq();
      });
      // BYTES compares the ALIASED `$bytes` PAYLOAD, never the `$dynBytes`
      // WRAPPER and never the `$dyn` BOX — deliberately NOT the ARR/OBJ/
      // BYTES box-identity default just below. Those two kinds always
      // COPY on crossing (S014), so a box comparison and a payload
      // comparison coincide for them (every crossing mints a fresh box
      // AND a fresh payload together). BYTES is S014's registered
      // exception: it ALIASES, so the SAME source value crossing `unknown`
      // via two independent `dynFrom` calls produces two DIFFERENT boxes
      // (and, since `pushNewBytesPayload` also runs per call, two
      // different `$dynBytes` wrappers) around the IDENTICAL `$bytes`
      // ref — Node's `u1 === u2` is true there (erased casts hand back
      // the same object), so this must compare past both wrapper layers
      // to the shared payload to agree (SEMANTICS.md's S014 bytes
      // amendment, unit-pinned: "crossing twice is === through unknown").
      this.arm(c, K, [DK.BYTES], () => {
        this.bytesPayloadBytes(c, (x) => x.localGet(0));
        this.bytesPayloadBytes(c, (x) => x.localGet(1));
        c.refEq();
      });
      // HANDLE and JSVAL had their OWN arms in the C runtime and did NOT
      // fall into the default: a handle compared its payload (tag +
      // pointer) and an island value routed to the ENGINE's strict
      // equality. Neither is constructible on
      // this tier, so neither may borrow the box-identity answer below —
      // that would be a wrong answer rather than a loud one.
      if (this.deps.handle !== undefined) {
        // INC-29 U1: a handle is its payload (C's tag + pointer compare);
        // the process streams carry no pointer, so the tag decides them.
        this.arm(c, K, [DK.HANDLE], () => {
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          c.localGet(1);
          c.structGet(dynT, DYN_REF);
          c.refEq();
          c.localGet(0);
          c.structGet(dynT, DYN_NUM);
          c.localGet(1);
          c.structGet(dynT, DYN_NUM);
          c.f64Eq();
          c.i32And();
        });
        this.arm(c, K, [DK.JSVAL], () => this.unmodeledKindFence(c, [DK.JSVAL]));
      } else {
        this.arm(c, K, [DK.HANDLE, DK.JSVAL], () => this.unmodeledKindFence(c, [DK.HANDLE, DK.JSVAL]));
      }
      // ARR compares its VECTOR (unit P, review B2): an `any[]` value is
      // an island array's own vector, and crossing back into a dynamic
      // value boxes that vector afresh (dynFromHelper's array<jsval> arm),
      // so two boxes of one vector are one JS array — BYTES's reasoning.
      this.arm(c, K, [DK.ARR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        c.localGet(1);
        c.structGet(dynT, DYN_REF);
        c.refEq();
      });
      // OBJ — and ONLY that one now (BYTES and ARR have their own arms
      // above): the C runtime's `default: return a == b`. Node
      // identity is the dyn tree's object identity because an object is
      // never reboxed.
      c.localGet(0);
      c.localGet(1);
      c.refEq();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.svZero(a, b) → i32 — SameValueZero: `===` with exactly one
   * arm changed, NaN matching NaN. `Array.prototype.includes` is the only
   * caller, because it is the only method in this file the spec routes
   * here — `indexOf` and `lastIndexOf` keep strict equality, so
   * `[1,2,NaN].includes(NaN)` is true while `[1,2,NaN].indexOf(NaN)` is
   * -1. That split is JS's own, not an inconsistency of ours. The other
   * direction (+0 matching -0) needs no arm: `f64.eq` already answers it
   * inside `strictEq`, and SameValueZero wants the same answer. */
  svZero(): number {
    return this.cached("svZero", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      c.localGet(0);
      c.localGet(1);
      c.call(this.strictEq());
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      // The one pair strict equality answers false for and this answers
      // true: both NUM, both NaN. NaN is the only double failing `n == n`.
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.f64Ne();
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.f64Ne();
      c.i32And();
      c.return_();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.isObject(d) → i32 — B.3's shared predicate (increment 23
   * P2a, design-p2.txt): Node's `actual != null && typeof actual ===
   * 'object'` over a dyn value. ARR/OBJ/BYTES/PROMISE/HANDLE → true
   * (Node's real typeof answers "object" for all five); NULL/UNDEF/
   * BOOL/NUM/STR/FUNC → false — FUNC excluded because typeof is
   * "function" (own re-measure, matching 1770's own line 22 shape).
   * Drives both the comma-disparity line rule (P2b) and
   * checkOperatorMorph below. */
  isObject(): number {
    return this.cached("isObject", [this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.typedArm(c, 0, K, () => c.i32Const(1)); // Unit I: typeof "object"
      c.localGet(K);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.localGet(K);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.i32Or();
      c.localGet(K);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.i32Or();
      c.localGet(K);
      c.i32Const(DK.PROMISE);
      c.i32Eq();
      c.i32Or();
      c.localGet(K);
      c.i32Const(DK.HANDLE);
      c.i32Eq();
      c.i32Or();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** %w.dyn.checkOperatorMorph(a, b, deep) → i32 — B.5's header morph
   * (increment 23 P2a), assertion_error.js:92-105 ported: `deep` NEVER
   * morphs (Node's own gate is `operator === 'strictEqual'`, exactly
   * the non-deep strictEqual family — own re-measure: deep-fn keeps
   * the deep header regardless); otherwise morphs when BOTH operands
   * are dyn-objects (isObject) OR both are FUNC. Own re-measure:
   * fn-vs-fn morphs (the reference-equal header), fn-vs-obj does not
   * (the plain header), arr-vs-obj morphs the same as obj-vs-obj. */
  checkOperatorMorph(): number {
    return this.cached("checkOperatorMorph", [this.dynRef(), this.dynRef(), I32], [I32], (idx) => {
      const dynT = this.dynT();
      const isObj = this.isObject();
      const c = new Code();
      const DEEP = 2;
      c.localGet(DEEP);
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(0);
      c.call(isObj);
      c.localGet(1);
      c.call(isObj);
      c.i32And();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.FUNC);
      c.i32Eq();
      c.i32And();
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.sameValueDyn(a, b) → i32 — 0.3/B.1 (increment 23 P2a):
   * SameValue over dyn values reuses strictEq for every kind EXCEPT
   * NUM, where strictEq's `f64.eq` gives NaN!==NaN and +0===-0, both
   * wrong for SameValue — routed instead to the injected sameValueF64
   * (increment 23 P1's own helper). Do NOT port C's re-implemented
   * switch (own re-measure, 0.3): its BYTES default arm compares the
   * BOX, wrong for this tier's aliasing semantics (S014) — reusing
   * strictEq inherits every already-measured, already-pinned decision
   * instead (bytes payload aliasing, the FUNC closure identity through
   * the universal unwrap, board #89, B.1a). */
  sameValueDyn(): number {
    return this.cached("sameValueDyn", [this.dynRef(), this.dynRef()], [I32], (idx) => {
      const dynT = this.dynT();
      const sameF64 = this.deps.sameValueF64();
      const strictEqFn = this.strictEq();
      const c = new Code();
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.localGet(1);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.localGet(1);
      c.structGet(dynT, DYN_NUM);
      c.call(sameF64);
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(1);
      c.call(strictEqFn);
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    strictEqRaw: (typeof dynEqualityPart)["strictEqRaw"];
    svZero: (typeof dynEqualityPart)["svZero"];
    isObject: (typeof dynEqualityPart)["isObject"];
    checkOperatorMorph: (typeof dynEqualityPart)["checkOperatorMorph"];
    sameValueDyn: (typeof dynEqualityPart)["sameValueDyn"];
  }
}

/* Assembler part: the deepStrictEqual cycle memo (assert.deqEnter /
 * deqLeave, SEMANTICS.md S056). Its pair arrays and globals, and the
 * enter, leave, push and grow functions (scr_assert_deq_* ported).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import { EQ_HEAP, EQ_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const assertDeepEqualMemoPart = {
  deqArrType(): number {
    this.deqArrT ??= this.mb.arrayType(EQ_REF, true);
    return this.deqArrT;
  },

  deqArrRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.deqArrType() };
  },

  deqSideGlobal(field: "deqAG" | "deqBG"): number {
    if (this[field] === null) {
      const t = this.deqArrType();
      this[field] = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: t }, true, (w) => {
        w.u8(0xd0);
        w.sleb(t);
      });
    }
    return this[field]!;
  },

  deqLenGlobal(): number {
    this.deqLenG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.deqLenG;
  },

  /** The four scalar memo slots — Node's memos.a/b/c/d, one live value
   * each (never stacked; see the memo doc comment above for why). */
  deqScalarGlobal(field: "deqTopAG" | "deqTopBG" | "deqMidAG" | "deqMidBG"): number {
    if (this[field] === null) {
      this[field] = this.mb.addGlobal(EQ_REF, true, (w) => {
        w.u8(0xd0);
        w.sleb(EQ_HEAP);
      });
    }
    return this[field]!;
  },

  deqDeepGlobal(): number {
    this.deqDeepG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.deqDeepG;
  },

  deqSetActiveGlobal(): number {
    this.deqSetActiveG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.deqSetActiveG;
  },

  /** Open-WALK-frame counter — see the memo doc comment for what each
   * pre-decrement value at deqLeave means. */
  deqDepthGlobal(): number {
    this.deqDepthG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.deqDepthG;
  },

  /** Grow one deq pair-memo side to hold `need` slots, preserving
   * `keep` — the exact shape of inspb/circular.ts's growEq. */
  growDeqSide(cacheField: "growDeqAFunc" | "growDeqBFunc", global: number): number {
    if (this[cacheField] !== null) return this[cacheField]!;
    const arrT = this.deqArrType();
    const idx = this.mb.declareFunc(
      this.mb.funcType([I32, I32], []),
      cacheField === "growDeqAFunc" ? "%w.assert.growDeqA" : "%w.assert.growDeqB",
    );
    this[cacheField] = idx;
    const c = new Code();
    const NEED = 0;
    const KEEP = 1;
    const CAP = 2;
    const NA = 3;
    c.globalGet(global);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(NEED);
    c.globalGet(global);
    c.arrayLen();
    c.i32LeU();
    c.ifVoid();
    c.return_();
    c.end();
    c.globalGet(global);
    c.arrayLen();
    c.localSet(CAP);
    c.end();
    c.localGet(CAP);
    c.i32Const(8);
    c.i32LtU();
    c.ifVoid();
    c.i32Const(8);
    c.localSet(CAP);
    c.end();
    c.block();
    c.loop();
    c.localGet(CAP);
    c.localGet(NEED);
    c.i32GeU();
    c.brIf(1);
    c.localGet(CAP);
    c.i32Const(1);
    c.i32Shl();
    c.localSet(CAP);
    c.localGet(CAP);
    c.i32Eqz();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.br(0);
    c.end();
    c.end();
    c.localGet(CAP);
    c.arrayNewDefault(arrT);
    c.localSet(NA);
    c.localGet(KEEP);
    c.ifVoid();
    c.localGet(NA);
    c.i32Const(0);
    c.globalGet(global);
    c.i32Const(0);
    c.localGet(KEEP);
    c.arrayCopy(arrT, arrT);
    c.end();
    c.localGet(NA);
    c.globalSet(global);
    this.mb.setBody(idx, [I32, this.deqArrRef()], c.bytes());
    return idx;
  },

  /** %w.assert.deqPushPair(a, b) → void — append (a,b) as a new row of
   * the promoted set's two-column storage (Set.add(a); Set.add(b), one
   * push). Shared by deqEnter's promotion seeding (called twice, for
   * the top pair then the mid pair) and its own set-rule push. */
  pushDeqPairHelper(): number {
    if (this.pushDeqPairFunc !== null) return this.pushDeqPairFunc;
    const arrT = this.deqArrType();
    const aGlobal = this.deqSideGlobal("deqAG");
    const bGlobal = this.deqSideGlobal("deqBG");
    const lenGlobal = this.deqLenGlobal();
    const idx = this.mb.declareFunc(this.mb.funcType([EQ_REF, EQ_REF], []), "%w.assert.deqPushPair");
    this.pushDeqPairFunc = idx;
    const c = new Code();
    const A = 0;
    const B = 1;
    c.globalGet(lenGlobal);
    c.i32Const(1);
    c.i32Add();
    c.globalGet(lenGlobal);
    c.call(this.growDeqSide("growDeqAFunc", aGlobal));
    c.globalGet(lenGlobal);
    c.i32Const(1);
    c.i32Add();
    c.globalGet(lenGlobal);
    c.call(this.growDeqSide("growDeqBFunc", bGlobal));
    c.globalGet(aGlobal);
    c.globalGet(lenGlobal);
    c.localGet(A);
    c.arraySet(arrT);
    c.globalGet(bGlobal);
    c.globalGet(lenGlobal);
    c.localGet(B);
    c.arraySet(arrT);
    c.globalGet(lenGlobal);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(lenGlobal);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.assert.deqEnter(a, b) → F64 — scr_assert_deq_enter ported: the
   * 3-way F64 verdict (0=WALK/1=EQUAL/2=UNEQUAL) is unchanged from F1,
   * but the RULE is now Node's real two-phase memo — see the doc
   * comment above the deq state fields for the full phase table and
   * SEMANTICS.md S056 for the measured record (comparisons.js's
   * detectCycles/handleCycles). Never throws. */
  deqEnterHelper(): number {
    if (this.deqEnterFunc !== null) return this.deqEnterFunc;
    const arrT = this.deqArrType();
    const aGlobal = this.deqSideGlobal("deqAG");
    const bGlobal = this.deqSideGlobal("deqBG");
    const lenGlobal = this.deqLenGlobal();
    const topA = this.deqScalarGlobal("deqTopAG");
    const topB = this.deqScalarGlobal("deqTopBG");
    const midA = this.deqScalarGlobal("deqMidAG");
    const midB = this.deqScalarGlobal("deqMidBG");
    const deepG = this.deqDeepGlobal();
    const setActiveG = this.deqSetActiveGlobal();
    const depthG = this.deqDepthGlobal();
    const push = this.pushDeqPairHelper();
    const idx = this.mb.declareFunc(this.mb.funcType([EQ_REF, EQ_REF], [F64]), "%w.assert.deqEnter");
    this.deqEnterFunc = idx;
    const c = new Code();
    const A = 0;
    const B = 1;
    const I = 2;
    const APRESENT = 3;
    const BPRESENT = 4;

    // depth 1 (Node: memos === undefined) — record the top pair, WALK
    // unconditionally.
    c.globalGet(depthG);
    c.i32Eqz();
    c.ifVoid();
    c.localGet(A);
    c.globalSet(topA);
    c.localGet(B);
    c.globalSet(topB);
    c.i32Const(0);
    c.globalSet(deepG);
    c.i32Const(0);
    c.globalSet(setActiveG);
    c.i32Const(1);
    c.globalSet(depthG);
    c.f64Const(0);
    c.return_();
    c.end();

    c.globalGet(setActiveG);
    c.i32Eqz();
    c.ifVoid();
    // set not yet promoted (Node: memos.set === undefined)
    c.globalGet(deepG);
    c.i32Eqz();
    c.ifVoid();
    // depth 2 (Node: memos.deep === false) — PAIR rules against the
    // top pair only.
    c.localGet(A);
    c.globalGet(topA);
    c.refEq();
    c.ifVoid();
    c.localGet(B);
    c.globalGet(topB);
    c.refEq();
    c.ifVoid();
    c.f64Const(1);
    c.return_();
    c.end();
    c.f64Const(2);
    c.return_();
    c.end();
    c.localGet(B);
    c.globalGet(topB);
    c.refEq();
    c.ifVoid();
    c.f64Const(2);
    c.return_();
    c.end();
    // else: record the mid pair, open the depth-2 frame, WALK.
    c.localGet(A);
    c.globalSet(midA);
    c.localGet(B);
    c.globalSet(midB);
    c.i32Const(1);
    c.globalSet(deepG);
    c.globalGet(depthG);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(depthG);
    c.f64Const(0);
    c.return_();
    c.end();
    // depth ≥3, first call while deep (Node: memos.deep === true) —
    // PROMOTE: seed the set with {top, mid}, then fall through to the
    // set rule below for (a,b) itself.
    c.globalGet(topA);
    c.globalGet(topB);
    c.call(push);
    c.globalGet(midA);
    c.globalGet(midB);
    c.call(push);
    c.i32Const(1);
    c.globalSet(setActiveG);
    c.end();

    // the set rule (Node: `const { set } = memos; ...`) — reached
    // either because setActive was already true, or just became true
    // above. Scans BOTH columns for BOTH a and b — a value can be
    // present in EITHER column from an earlier push, not just its own.
    const markPresent = (side: number, target: number, into: number): void => {
      c.globalGet(side);
      c.localGet(I);
      c.arrayGet(arrT);
      c.localGet(target);
      c.refEq();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(into);
      c.end();
    };
    c.i32Const(0);
    c.localSet(APRESENT);
    c.i32Const(0);
    c.localSet(BPRESENT);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.globalGet(lenGlobal);
    c.i32GeS();
    c.brIf(1);
    markPresent(aGlobal, A, APRESENT);
    markPresent(bGlobal, A, APRESENT);
    markPresent(aGlobal, B, BPRESENT);
    markPresent(bGlobal, B, BPRESENT);
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    // both present -> EQUAL (1)
    c.localGet(APRESENT);
    c.localGet(BPRESENT);
    c.i32And();
    c.ifVoid();
    c.f64Const(1);
    c.return_();
    c.end();
    // exactly one present -> UNEQUAL (2)
    c.localGet(APRESENT);
    c.localGet(BPRESENT);
    c.i32Ne();
    c.ifVoid();
    c.f64Const(2);
    c.return_();
    c.end();
    // neither present -> push both, open a set-rule frame, WALK (0)
    c.localGet(A);
    c.localGet(B);
    c.call(push);
    c.globalGet(depthG);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(depthG);
    c.f64Const(0);
    this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    return idx;
  },

  /** %w.assert.deqLeave() → void — scr_assert_deq_leave ported.
   * Classifies its own cleanup by the PRE-decrement depth value alone:
   * 1 -> the outermost frame closed, full reset (kept as belt-and-
   * braces hygiene for the NEXT top-level comparison — the "no stale
   * state survives a THROWN comparison" property this is pinned
   * against already holds independently of this reset: the wrapper's
   * own walk always returns its boolean and unwinds through deqLeave
   * BEFORE the assert libCall ever raises, so depth is already back to
   * 0 by the time anything throws; this reset is the only code that
   * ever clears the top pair at all, so it stays, it just isn't what
   * makes the pin pass); 2 -> the depth-2 frame closed (clear deep, and
   * if the set was
   * promoted during its walk, pop the mid seed back off); ≥3 -> an
   * ordinary set-rule frame closed, pop one entry. A later sibling that
   * nominally lands at "depth 2" through the set rule (setActive
   * already permanently true from an earlier promotion) still takes
   * the depth-2 branch here, but setActive being true makes its
   * "conditional pop" unconditional — the same single pop the ordinary
   * branch would have done; see the memo doc comment above. */
  deqLeaveHelper(): number {
    if (this.deqLeaveFunc !== null) return this.deqLeaveFunc;
    const lenGlobal = this.deqLenGlobal();
    const topA = this.deqScalarGlobal("deqTopAG");
    const topB = this.deqScalarGlobal("deqTopBG");
    const midA = this.deqScalarGlobal("deqMidAG");
    const midB = this.deqScalarGlobal("deqMidBG");
    const deepG = this.deqDeepGlobal();
    const setActiveG = this.deqSetActiveGlobal();
    const depthG = this.deqDepthGlobal();
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.assert.deqLeave");
    this.deqLeaveFunc = idx;
    const c = new Code();
    const D = 0;
    c.globalGet(depthG);
    c.localSet(D);
    c.localGet(D);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(depthG);

    // D == 1: outermost frame -> full reset.
    c.localGet(D);
    c.i32Const(1);
    c.i32Eq();
    c.ifVoid();
    c.refNull(EQ_HEAP);
    c.globalSet(topA);
    c.refNull(EQ_HEAP);
    c.globalSet(topB);
    c.refNull(EQ_HEAP);
    c.globalSet(midA);
    c.refNull(EQ_HEAP);
    c.globalSet(midB);
    c.i32Const(0);
    c.globalSet(deepG);
    c.i32Const(0);
    c.globalSet(setActiveG);
    c.i32Const(0);
    c.globalSet(lenGlobal);
    c.return_();
    c.end();

    // D == 2: the depth-2 frame -> clear deep; pop the mid seed if a
    // promotion happened during its walk.
    c.localGet(D);
    c.i32Const(2);
    c.i32Eq();
    c.ifVoid();
    c.i32Const(0);
    c.globalSet(deepG);
    c.globalGet(setActiveG);
    c.ifVoid();
    c.globalGet(lenGlobal);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(lenGlobal);
    c.end();
    c.refNull(EQ_HEAP);
    c.globalSet(midA);
    c.refNull(EQ_HEAP);
    c.globalSet(midB);
    c.return_();
    c.end();

    // D >= 3: an ordinary set-rule frame -> pop one entry.
    c.globalGet(lenGlobal);
    c.i32Const(0);
    c.i32GtS();
    c.ifVoid();
    c.globalGet(lenGlobal);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(lenGlobal);
    c.end();
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    deqArrType: (typeof assertDeepEqualMemoPart)["deqArrType"];
    deqArrRef: (typeof assertDeepEqualMemoPart)["deqArrRef"];
    deqSideGlobal: (typeof assertDeepEqualMemoPart)["deqSideGlobal"];
    deqLenGlobal: (typeof assertDeepEqualMemoPart)["deqLenGlobal"];
    deqScalarGlobal: (typeof assertDeepEqualMemoPart)["deqScalarGlobal"];
    deqDeepGlobal: (typeof assertDeepEqualMemoPart)["deqDeepGlobal"];
    deqSetActiveGlobal: (typeof assertDeepEqualMemoPart)["deqSetActiveGlobal"];
    deqDepthGlobal: (typeof assertDeepEqualMemoPart)["deqDepthGlobal"];
    growDeqSide: (typeof assertDeepEqualMemoPart)["growDeqSide"];
    pushDeqPairHelper: (typeof assertDeepEqualMemoPart)["pushDeqPairHelper"];
    deqEnterHelper: (typeof assertDeepEqualMemoPart)["deqEnterHelper"];
    deqLeaveHelper: (typeof assertDeepEqualMemoPart)["deqLeaveHelper"];
  }
}

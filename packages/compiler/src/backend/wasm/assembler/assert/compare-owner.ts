/* Assembler part: who owns the deep comparison's state (GH #884).
 *
 * In Node each top-level comparison has its own cycle memo (the `memos`
 * object comparisons.js detectCycles starts), and each util.inspect call
 * its own path of open values. A getter read in the middle of either can
 * start another one, or throw past the open frames. So both are set aside
 * when one starts and put back when it ends, however it ends:
 * compareOpen/compareClose for a comparison, pathOpen/pathClose for an
 * inspection.
 *
 * The one thing Node keeps for the whole process is detectCycles' switch.
 * Until a comparison throws, comparisons run without a memo, so equal
 * cycles really overflow the stack. The first throw of any kind turns the
 * memo on for good and runs that comparison again. The memo can't stand in
 * for that first walk: it answers a list against its own tail before it
 * reads the rest of it. An overflow ends the program here, so a walk
 * without the memo keeps the pairs it has open, and stops where Node's can
 * only overflow: at a pair already open (the walk is where it was, so only
 * a getter that changes its answer or throws could end it), or past
 * UNGUARDED_DEPTH. It stops by answering UNEQUAL, on which every
 * walker returns without another read.
 *
 * Used only by a module that compares a type with getters (comparesOwned);
 * in any other, only the rows of SEMANTICS.md S056 tell the memo from its
 * absence, and the memo runs always. So it does for the answer of every
 * comparison that runs no getter, in either kind of module.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import { EQ_HEAP, EQ_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Open container frames, over all comparisons in progress, from which on a
 * walk without the memo stops at a value it already has open, on either
 * side: values that hold themselves, or each other, and repeat no pair for
 * long (two rings of 60 and 61, a list against its own tail). Node 24.18.1
 * with its default stack (984 KB) overflows at about 600 to 1250 frames,
 * by the shape of the values, or up to 4250 once its comparisons are
 * optimized. This is more than the first, and half of what the wasm lane's
 * stack holds. Values with nothing open twice are walked to their end, as
 * the memo walks them. */
const UNGUARDED_DEPTH = 1500;

export const assertCompareOwnerPart = {
  /** `spent`: the process has used its one retry. `unguarded`: the open
   * comparison runs without the memo. `frames`: open frames of walks
   * without it. `overflowed`: the open one stopped where Node overflows. */
  compareI32Global(name: "spent" | "unguarded" | "frames" | "overflowed"): number {
    let g = this.compareGlobals.get(name);
    if (g === undefined) {
      g = this.mb.addGlobal(I32, true, (w) => {
        w.u8(0x41);
        w.sleb(0);
      });
      this.compareGlobals.set(name, g);
    }
    return g;
  },

  /** deqEnter's (a, b) answer while the open comparison runs without the
   * memo. The memo's pair arrays hold its open pairs; `i`, `open` (the
   * pair is) and `known` (one of its values is) are i32 locals the caller
   * has not set yet. */
  unguardedEnter(c: Code, a: number, b: number, i: number, open: number, known: number): void {
    const arrT = this.deqArrType();
    const [as, bs, len] = [this.deqSideGlobal("deqAG"), this.deqSideGlobal("deqBG"), this.deqLenGlobal()];
    const frames = this.compareI32Global("frames");
    const overflowed = this.compareI32Global("overflowed");
    const openAt = (side: number, value: number): void => {
      c.globalGet(side);
      c.localGet(i);
      c.arrayGet(arrT);
      c.localGet(value);
      c.refEq();
    };
    c.globalGet(this.compareI32Global("unguarded"));
    c.ifVoid();
    c.block();
    c.loop();
    c.localGet(i);
    c.globalGet(len);
    c.i32GeS();
    c.brIf(1);
    c.localGet(open);
    openAt(as, a);
    openAt(bs, b);
    c.i32And();
    c.i32Or();
    c.localSet(open);
    c.localGet(known);
    for (const side of [as, bs]) {
      for (const value of [a, b]) {
        openAt(side, value);
        c.i32Or();
      }
    }
    c.localSet(known);
    c.localGet(i);
    c.i32Const(1);
    c.i32Add();
    c.localSet(i);
    c.br(0);
    c.end();
    c.end();
    c.globalGet(overflowed);
    c.globalGet(frames);
    c.i32Const(UNGUARDED_DEPTH);
    c.i32GeS();
    c.localGet(known);
    c.i32And();
    c.i32Or();
    c.localGet(open);
    c.i32Or();
    c.ifVoid();
    c.i32Const(1);
    c.globalSet(overflowed);
    c.f64Const(2);
    c.return_();
    c.end();
    c.localGet(a);
    c.localGet(b);
    c.call(this.pushDeqPairHelper());
    c.globalGet(frames);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(frames);
    c.f64Const(0);
    c.return_();
    c.end();
  },

  unguardedLeave(c: Code): void {
    c.globalGet(this.compareI32Global("unguarded"));
    c.ifVoid();
    for (const count of [this.compareI32Global("frames"), this.deqLenGlobal()]) {
      c.globalGet(count);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(count);
    }
    c.return_();
    c.end();
  },

  /** What a comparison owns: each global, its type, and how it starts.
   * (`frames` goes on counting from the comparison around it, as the
   * stack does.) */
  compareOwned(): { global: number; type: ValType; start: ((c: Code) => void) | null }[] {
    const arrT = this.deqArrType();
    const zero = (c: Code): void => c.i32Const(0);
    const nul = (c: Code): void => c.refNull(EQ_HEAP);
    const side = (c: Code): void => c.refNull(arrT);
    const i32 = (global: number) => ({ global, type: I32, start: zero });
    const ref = (global: number) => ({ global, type: EQ_REF, start: nul });
    const arr = (global: number) => ({ global, type: this.deqArrRef(), start: side });
    return [
      arr(this.deqSideGlobal("deqAG")), arr(this.deqSideGlobal("deqBG")), i32(this.deqLenGlobal()),
      ref(this.deqScalarGlobal("deqTopAG")), ref(this.deqScalarGlobal("deqTopBG")),
      ref(this.deqScalarGlobal("deqMidAG")), ref(this.deqScalarGlobal("deqMidBG")),
      i32(this.deqDeepGlobal()), i32(this.deqSetActiveGlobal()), i32(this.deqDepthGlobal()),
      i32(this.compareI32Global("overflowed")), i32(this.compareI32Global("unguarded")),
      { global: this.compareI32Global("frames"), type: I32, start: null },
    ];
  },

  /** $compareFrame: compareOwned's values for the comparison set aside, then
   * the frame below it. */
  compareFrameType(): number {
    this.compareFrameT ??= this.mb.structType(
      [...this.compareOwned().map((o) => o.type), EQ_REF].map((storage) => ({ storage, mutable: false })),
    );
    return this.compareFrameT;
  },

  compareFrameGlobal(): number {
    this.compareFrameG ??= this.mb.addGlobal(EQ_REF, true, (w) => {
      w.u8(0xd0);
      w.sleb(EQ_HEAP);
    });
    return this.compareFrameG;
  },

  /** %w.assert.compareOpen(first: i32) → i32: whether the comparison that
   * starts runs without the memo, as a `first` walk does while the process
   * has its retry. */
  compareOpenHelper(): number {
    if (this.compareOpenFunc !== null) return this.compareOpenFunc;
    const owned = this.compareOwned();
    const top = this.compareFrameGlobal();
    const unguarded = this.compareI32Global("unguarded");
    const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.assert.compareOpen");
    this.compareOpenFunc = idx;
    const c = new Code();
    for (const o of owned) c.globalGet(o.global);
    c.globalGet(top);
    c.structNew(this.compareFrameType());
    c.globalSet(top);
    for (const o of owned) {
      if (o.start === null) continue;
      o.start(c);
      c.globalSet(o.global);
    }
    c.globalGet(this.compareI32Global("spent"));
    c.i32Eqz();
    c.localGet(0);
    c.i32And();
    c.globalSet(unguarded);
    c.globalGet(unguarded);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.assert.compareRetry() */
  compareRetryHelper(): number {
    if (this.compareRetryFunc !== null) return this.compareRetryFunc;
    const owned = this.compareOwned();
    const frameT = this.compareFrameType();
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.assert.compareRetry");
    this.compareRetryFunc = idx;
    const c = new Code();
    c.i32Const(1);
    c.globalSet(this.compareI32Global("spent"));
    owned.forEach((o, field) => {
      if (o.start !== null) o.start(c);
      else {
        c.globalGet(this.compareFrameGlobal());
        c.refCast(frameT);
        c.structGet(frameT, field);
      }
      c.globalSet(o.global);
    });
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.assert.compareClose() */
  compareCloseHelper(): number {
    if (this.compareCloseFunc !== null) return this.compareCloseFunc;
    const owned = this.compareOwned();
    const frameT = this.compareFrameType();
    const top = this.compareFrameGlobal();
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.assert.compareClose");
    this.compareCloseFunc = idx;
    const c = new Code();
    // The frame below last: each read goes through `top`.
    [...owned.map((o) => o.global), top].forEach((global, field) => {
      c.globalGet(top);
      c.refCast(frameT);
      c.structGet(frameT, field);
      c.globalSet(global);
    });
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** The function an assertion compares two dynamic values with. Their walk
   * runs no getter and doesn't throw, but equal cycles spend the retry: a
   * walk without the memo finds out, then the memo answers (S056), as in
   * the frontend's memoCompareHelper. */
  compareDynHelper(): number {
    if (!this.comparesOwned) return this.dyn.deepEqDyn();
    if (this.compareDynFunc !== null) return this.compareDynFunc;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef, dynRef], [I32]), "%w.assert.compareDyn");
    this.compareDynFunc = idx;
    const c = new Code();
    const open = (first: 0 | 1): void => {
      c.i32Const(first);
      c.call(this.compareOpenHelper());
    };
    const compare = (): void => {
      c.localGet(0);
      c.localGet(1);
      c.call(this.dyn.deepEqDyn());
    };
    open(1);
    c.ifVoid();
    compare();
    c.drop();
    c.globalGet(this.compareI32Global("overflowed"));
    c.ifVoid();
    c.call(this.compareRetryHelper());
    c.end();
    c.end();
    c.call(this.compareCloseHelper());
    open(0);
    c.drop();
    compare();
    c.call(this.compareCloseHelper());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  pathI32Global(field: "pathLenG" | "pathBaseG"): number {
    this[field] ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this[field];
  },

  /** %w.assert.pathOpen() → f64: an inspection starts. Its path is the part
   * of the stack above here; answers where the one around it starts. */
  pathOpenHelper(): number {
    if (this.pathOpenFunc !== null) return this.pathOpenFunc;
    const base = this.pathI32Global("pathBaseG");
    const idx = this.mb.declareFunc(this.mb.funcType([], [F64]), "%w.assert.pathOpen");
    this.pathOpenFunc = idx;
    const c = new Code();
    c.globalGet(base);
    c.f64ConvertI32S();
    c.globalGet(this.pathI32Global("pathLenG"));
    c.globalSet(base);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.assert.pathClose(outer: f64) */
  pathCloseHelper(): number {
    if (this.pathCloseFunc !== null) return this.pathCloseFunc;
    const base = this.pathI32Global("pathBaseG");
    const idx = this.mb.declareFunc(this.mb.funcType([F64], []), "%w.assert.pathClose");
    this.pathCloseFunc = idx;
    const c = new Code();
    c.globalGet(base);
    c.globalSet(this.pathI32Global("pathLenG"));
    c.localGet(0);
    c.i32TruncSatF64S();
    c.globalSet(base);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.assert.pathEnter(v) → i32: 0 when `v` is on the open inspection's
   * path, else push it and answer 1. */
  pathEnterHelper(): number {
    if (this.pathEnterFunc !== null) return this.pathEnterFunc;
    const arrT = this.deqArrType();
    const path = this.deqSideGlobal("pathG");
    const len = this.pathI32Global("pathLenG");
    const grow = this.growDeqSide("growPathFunc", path);
    const idx = this.mb.declareFunc(this.mb.funcType([EQ_REF], [I32]), "%w.assert.pathEnter");
    this.pathEnterFunc = idx;
    const c = new Code();
    const V = 0;
    const I = 1;
    c.globalGet(this.pathI32Global("pathBaseG"));
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.globalGet(len);
    c.i32GeS();
    c.brIf(1);
    c.globalGet(path);
    c.localGet(I);
    c.arrayGet(arrT);
    c.localGet(V);
    c.refEq();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.globalGet(len);
    c.i32Const(1);
    c.i32Add();
    c.globalGet(len);
    c.call(grow);
    c.globalGet(path);
    c.globalGet(len);
    c.localGet(V);
    c.arraySet(arrT);
    c.globalGet(len);
    c.i32Const(1);
    c.i32Add();
    c.globalSet(len);
    c.i32Const(1);
    this.mb.setBody(idx, [I32], c.bytes());
    return idx;
  },

  /** %w.assert.pathLeave() */
  pathLeaveHelper(): number {
    if (this.pathLeaveFunc !== null) return this.pathLeaveFunc;
    const len = this.pathI32Global("pathLenG");
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.assert.pathLeave");
    this.pathLeaveFunc = idx;
    const c = new Code();
    c.globalGet(len);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(len);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    compareI32Global: (typeof assertCompareOwnerPart)["compareI32Global"];
    unguardedEnter: (typeof assertCompareOwnerPart)["unguardedEnter"];
    unguardedLeave: (typeof assertCompareOwnerPart)["unguardedLeave"];
    compareOwned: (typeof assertCompareOwnerPart)["compareOwned"];
    compareFrameType: (typeof assertCompareOwnerPart)["compareFrameType"];
    compareFrameGlobal: (typeof assertCompareOwnerPart)["compareFrameGlobal"];
    compareOpenHelper: (typeof assertCompareOwnerPart)["compareOpenHelper"];
    compareRetryHelper: (typeof assertCompareOwnerPart)["compareRetryHelper"];
    compareCloseHelper: (typeof assertCompareOwnerPart)["compareCloseHelper"];
    compareDynHelper: (typeof assertCompareOwnerPart)["compareDynHelper"];
    pathI32Global: (typeof assertCompareOwnerPart)["pathI32Global"];
    pathOpenHelper: (typeof assertCompareOwnerPart)["pathOpenHelper"];
    pathCloseHelper: (typeof assertCompareOwnerPart)["pathCloseHelper"];
    pathEnterHelper: (typeof assertCompareOwnerPart)["pathEnterHelper"];
    pathLeaveHelper: (typeof assertCompareOwnerPart)["pathLeaveHelper"];
  }
}

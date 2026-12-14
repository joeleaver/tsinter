/* TimerBuilder part: the heap primitives: the (deadline, seq) order,
 * sift up and down, push, pop, removal and lookup by id, the delay
 * coercion, arming an entry and minting a handle id.
 *
 * Installed on TimerBuilder.prototype by installPart (timers.ts). */
import { Code } from "../code.js";
import { F64, I32, type ValType } from "../module.js";
import { T_DEADLINE, T_SEQ, T_ID, T_REFFED, TIMEOUT_MAX } from "./layout.js";
import type { TimerBuilder } from "../timers.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const timersHeapPart = {
  /* ── heap primitives ───────────────────────────────────────────────── */

  /** heap[i] onto the stack. */
  slot(c: Code, index: () => void): void {
    c.globalGet(this.g().arr);
    index();
    c.arrayGet(this.heapT);
  },

  /** `(deadline, seq)` order — the FIFO-at-equal-deadline rule. */
  before(): number {
    return this.cached("before", () => {
      const t = this.timerRef();
      const idx = this.mb.declareFunc(this.mb.funcType([t, t], [I32]), "%w.timer.before");
      const c = new Code();
      const A = 0, B = 1;
      c.localGet(A);
      c.structGet(this.timerT, T_DEADLINE);
      c.localGet(B);
      c.structGet(this.timerT, T_DEADLINE);
      c.f64Ne();
      c.ifResult(I32);
      c.localGet(A);
      c.structGet(this.timerT, T_DEADLINE);
      c.localGet(B);
      c.structGet(this.timerT, T_DEADLINE);
      c.f64Lt();
      c.else_();
      c.localGet(A);
      c.structGet(this.timerT, T_SEQ);
      c.localGet(B);
      c.structGet(this.timerT, T_SEQ);
      c.f64Lt();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  emitSwap(c: Code, I: number, J: number, TMP: number): void {
    const g = this.g();
    this.slot(c, () => c.localGet(I));
    c.localSet(TMP);
    c.globalGet(g.arr);
    c.localGet(I);
    this.slot(c, () => c.localGet(J));
    c.arraySet(this.heapT);
    c.globalGet(g.arr);
    c.localGet(J);
    c.localGet(TMP);
    c.arraySet(this.heapT);
  },

  /** Sifts entry `i` toward the root, answering where it came to rest —
   * removeAt needs that index to sift the same entry back down. */
  siftUp(): number {
    return this.cached("siftUp", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], [I32]), "%w.timer.siftUp");
      const before = this.before();
      const c = new Code();
      const I = 0, P = 1, TMP = 2;
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.i32Const(1);
      c.i32ShrU();
      c.localSet(P);
      this.slot(c, () => c.localGet(I));
      this.slot(c, () => c.localGet(P));
      c.call(before);
      c.i32Eqz();
      c.brIf(1);
      this.emitSwap(c, I, P, TMP);
      c.localGet(P);
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(I);
      this.mb.setBody(idx, [I32, this.timerRef()], c.bytes());
      return idx;
    });
  },

  siftDown(): number {
    return this.cached("siftDown", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], []), "%w.timer.siftDown");
      const before = this.before();
      const g = this.g();
      const c = new Code();
      const I = 0, L = 1, R = 2, M = 3, TMP = 4;
      c.loop();
      c.localGet(I);
      c.i32Const(1);
      c.i32Shl();
      c.i32Const(1);
      c.i32Add();
      c.localSet(L);
      c.localGet(L);
      c.i32Const(1);
      c.i32Add();
      c.localSet(R);
      c.localGet(I);
      c.localSet(M);
      for (const CHILD of [L, R]) {
        c.localGet(CHILD);
        c.globalGet(g.len);
        c.i32LtS();
        c.ifVoid();
        this.slot(c, () => c.localGet(CHILD));
        this.slot(c, () => c.localGet(M));
        c.call(before);
        c.ifVoid();
        c.localGet(CHILD);
        c.localSet(M);
        c.end();
        c.end();
      }
      c.localGet(M);
      c.localGet(I);
      c.i32Eq();
      c.ifVoid();
      c.return_();
      c.end();
      this.emitSwap(c, I, M, TMP);
      c.localGet(M);
      c.localSet(I);
      c.br(0);
      c.end();
      this.mb.setBody(idx, [I32, I32, I32, this.timerRef()], c.bytes());
      return idx;
    });
  },

  /** Insert, keeping the reffed count in step. */
  push(): number {
    return this.cached("push", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.timerRef()], []), "%w.timer.push");
      const siftUp = this.siftUp();
      const g = this.g();
      const c = new Code();
      const T = 0, NB = 1;
      c.localGet(T);
      c.structGet(this.timerT, T_REFFED);
      c.ifVoid();
      c.globalGet(g.reffed);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(g.reffed);
      c.end();
      // The store grows by copy — a GC array is fixed-length, so capacity
      // doubles the way the vector runtime's does.
      c.globalGet(g.arr);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(8);
      c.arrayNewDefault(this.heapT);
      c.globalSet(g.arr);
      c.end();
      c.globalGet(g.len);
      c.globalGet(g.arr);
      c.arrayLen();
      c.i32GeS();
      c.ifVoid();
      c.globalGet(g.arr);
      c.arrayLen();
      c.i32Const(1);
      c.i32Shl();
      c.i32Const(8);
      c.i32Or();
      c.arrayNewDefault(this.heapT);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.globalGet(g.arr);
      c.i32Const(0);
      c.globalGet(g.len);
      c.arrayCopy(this.heapT, this.heapT);
      c.localGet(NB);
      c.globalSet(g.arr);
      c.end();
      c.globalGet(g.arr);
      c.globalGet(g.len);
      c.localGet(T);
      c.arraySet(this.heapT);
      c.globalGet(g.len);
      c.i32Const(1);
      c.i32Add();
      c.globalSet(g.len);
      c.globalGet(g.len);
      c.i32Const(1);
      c.i32Sub();
      c.call(siftUp);
      c.drop();
      this.mb.setBody(idx, [this.heapRef()], c.bytes());
      return idx;
    });
  },

  /** The reffed-count decrement guarded exactly as the C runtime guards
   * it (the count is an invariant, not a trusted number). */
  emitUnreff(c: Code, counter: number): void {
    c.globalGet(counter);
    c.i32Const(0);
    c.i32GtS();
    c.ifVoid();
    c.globalGet(counter);
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(counter);
    c.end();
  },

  pop(): number {
    return this.cached("pop", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([], [this.timerRef()]), "%w.timer.pop");
      const siftDown = this.siftDown();
      const g = this.g();
      const c = new Code();
      const TOP = 0;
      this.slot(c, () => c.i32Const(0));
      c.localSet(TOP);
      c.localGet(TOP);
      c.structGet(this.timerT, T_REFFED);
      c.ifVoid();
      this.emitUnreff(c, g.reffed);
      c.end();
      c.globalGet(g.len);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(g.len);
      c.globalGet(g.arr);
      c.i32Const(0);
      this.slot(c, () => c.globalGet(g.len));
      c.arraySet(this.heapT);
      // Drop the vacated slot's reference: a live tail entry would keep
      // the whole fired prefix reachable for the GC.
      c.globalGet(g.arr);
      c.globalGet(g.len);
      c.refNull(this.timerT);
      c.arraySet(this.heapT);
      c.i32Const(0);
      c.call(siftDown);
      c.localGet(TOP);
      this.mb.setBody(idx, [this.timerRef()], c.bytes());
      return idx;
    });
  },

  removeAt(): number {
    return this.cached("removeAt", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([I32], []), "%w.timer.removeAt");
      const siftUp = this.siftUp();
      const siftDown = this.siftDown();
      const g = this.g();
      const c = new Code();
      const I = 0;
      this.slot(c, () => c.localGet(I));
      c.structGet(this.timerT, T_REFFED);
      c.ifVoid();
      this.emitUnreff(c, g.reffed);
      c.end();
      c.globalGet(g.len);
      c.i32Const(1);
      c.i32Sub();
      c.globalSet(g.len);
      c.globalGet(g.arr);
      c.localGet(I);
      this.slot(c, () => c.globalGet(g.len));
      c.arraySet(this.heapT);
      c.globalGet(g.arr);
      c.globalGet(g.len);
      c.refNull(this.timerT);
      c.arraySet(this.heapT);
      c.localGet(I);
      c.globalGet(g.len);
      c.i32GeS();
      c.ifVoid();
      c.return_();
      c.end();
      // The moved entry may belong either way — sift up first, then down
      // from wherever that left it (scr_timer_remove_at's shape).
      c.localGet(I);
      c.call(siftUp);
      c.call(siftDown);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** Heap index of the entry with this id, or -1. LINEAR: the corpus
   * arms a handful of timers at a time, and an id→index map would have to
   * be maintained through every sift. */
  find(): number {
    return this.cached("find", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [I32]), "%w.timer.find");
      const g = this.g();
      const c = new Code();
      const ID = 0, I = 1;
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(g.len);
      c.i32GeS();
      c.brIf(1);
      this.slot(c, () => c.localGet(I));
      c.structGet(this.timerT, T_ID);
      c.localGet(ID);
      c.f64Eq();
      c.ifVoid();
      c.localGet(I);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(-1);
      this.mb.setBody(idx, [I32], c.bytes());
      return idx;
    });
  },

  /** Node's delay coercion (see the header). */
  coerce(): number {
    return this.cached("coerce", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [F64]), "%w.timer.coerce");
      const c = new Code();
      const MS = 0;
      c.localGet(MS);
      c.f64Const(1);
      c.f64Ge();
      c.i32Eqz();
      c.ifVoid();
      c.f64Const(1);
      c.return_();
      c.end();
      c.localGet(MS);
      c.f64Const(TIMEOUT_MAX);
      c.f64Gt();
      c.ifVoid();
      c.f64Const(1);
      c.return_();
      c.end();
      c.localGet(MS);
      c.f64Trunc();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** arm(cb, ms, repeating, id) — the one entry point behind setTimeout,
   * setTimeoutHandle and setInterval. */
  arm(): number {
    return this.cached("arm", () => {
      const closRef: ValType = { kind: "ref", nullable: true, typeIndex: this.deps.voidClos().clos };
      const idx = this.mb.declareFunc(this.mb.funcType([closRef, F64, I32, F64], []), "%w.timer.arm");
      const coerce = this.coerce();
      const push = this.push();
      const g = this.g();
      const c = new Code();
      const CB = 0, MS = 1, REPEATING = 2, ID = 3;
      c.localGet(MS);
      c.call(coerce);
      c.localSet(MS);
      c.call(this.deps.now());
      c.localGet(MS);
      c.f64Add();
      c.globalGet(g.seq);
      c.localGet(CB);
      c.localGet(REPEATING);
      c.ifResult(F64);
      c.localGet(MS);
      c.else_();
      c.f64Const(0);
      c.end();
      c.localGet(ID);
      c.i32Const(1);
      c.localGet(MS);
      c.structNew(this.timerT);
      c.globalGet(g.seq);
      c.f64Const(1);
      c.f64Add();
      c.globalSet(g.seq);
      c.call(push);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** A fresh handle id (the shared timeout/interval space). */
  emitMintId(c: Code): void {
    const g = this.g();
    c.globalGet(g.nextId);
    c.globalGet(g.nextId);
    c.f64Const(1);
    c.f64Add();
    c.globalSet(g.nextId);
  },
} satisfies ThisType<TimerBuilder> & PartMethods;

declare module "../timers.js" {
  interface TimerBuilder {
    slot: (typeof timersHeapPart)["slot"];
    before: (typeof timersHeapPart)["before"];
    emitSwap: (typeof timersHeapPart)["emitSwap"];
    siftUp: (typeof timersHeapPart)["siftUp"];
    siftDown: (typeof timersHeapPart)["siftDown"];
    push: (typeof timersHeapPart)["push"];
    emitUnreff: (typeof timersHeapPart)["emitUnreff"];
    pop: (typeof timersHeapPart)["pop"];
    removeAt: (typeof timersHeapPart)["removeAt"];
    find: (typeof timersHeapPart)["find"];
    coerce: (typeof timersHeapPart)["coerce"];
    arm: (typeof timersHeapPart)["arm"];
    emitMintId: (typeof timersHeapPart)["emitMintId"];
  }
}

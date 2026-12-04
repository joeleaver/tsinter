/* util.inspect's render buffer, CLOSING a region (inspect-buffer.ts has
 * the buffer, its references and why they exist): `take` answers the
 * region flat, `takeV` as a rendering that keeps what the region
 * referenced; both truncate back to the mark and release the region's
 * references, and the last take of a render drops an outgrown array. */
import { Code } from "./code.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";
import { EQ_HEAP, EQ_REF, type InspPieces } from "./inspect-pieces.js";

/** The largest rendering a piece may describe: V8's String::kMaxLength.
 * Past it the take traps — what the flat buffer did when its doubling
 * outgrew what `array.new` can allocate. */
const MAX_LENGTH = 0x1fff_ffe8;
/** The array is released past this many units, once no render is live. */
const DROP_OVER = 1 << 16;

/** What a take reads and writes: inspect-buffer.ts's state. */
export interface RegionStore {
  readonly mb: ModuleBuilder;
  readonly d: {
    readonly cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void) => number;
    readonly strType: () => number;
    readonly strRef: () => ValType;
    readonly framesGlobal: () => number;
  };
  readonly pieces: InspPieces;
  buf(): number;
  len(): number;
  refPos(): number;
  refVal(): number;
  nrefs(): number;
  i32Arr(): number;
  eqArr(): number;
  tally(c: Code, push: () => void): void;
}

export class InspTake {
  constructor(private readonly s: RegionStore) {}

  /** `%w.insp.ibRefBase(mark)` → the index of the region's first
   * reference (`nrefs` when it holds none). Placeholders give every
   * reference its own position, so the region's are exactly those at or
   * above the mark, and they are the top of the stack. */
  private refBase(): number {
    return this.s.d.cached("ibRefBase", [I32], [I32], (idx) => {
      const c = new Code();
      const MARK = 0;
      const K = 1;
      c.globalGet(this.s.nrefs());
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.i32Eqz();
      c.brIf(1);
      c.globalGet(this.s.refPos());
      c.localGet(K);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(this.s.i32Arr());
      c.localGet(MARK);
      c.i32LtS();
      c.brIf(1);
      c.localGet(K);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(K);
      this.s.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** `%w.insp.ibRegionLen(mark, k)` → the rendered length of region
   * `[mark, len)` whose references start at `k`: its units less the
   * placeholders, plus what the references render. Past MAX_LENGTH it
   * traps (the header). */
  private regionLen(): number {
    return this.s.d.cached("ibRegionLen", [I32, I32], [I32], (idx) => {
      const c = new Code();
      const MARK = 0;
      const K = 1;
      const T = 2;
      const L = 3;
      c.globalGet(this.s.len());
      c.localGet(MARK);
      c.i32Sub();
      c.globalGet(this.s.nrefs());
      c.localGet(K);
      c.i32Sub();
      c.i32Sub();
      c.localSet(T);
      c.block();
      c.loop();
      c.localGet(K);
      c.globalGet(this.s.nrefs());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.s.refVal());
      c.localGet(K);
      c.arrayGet(this.s.eqArr());
      c.call(this.s.pieces.vlen());
      c.localSet(L);
      c.localGet(L);
      c.i32Const(MAX_LENGTH);
      c.localGet(T);
      c.i32Sub();
      c.i32GtU();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.localGet(T);
      c.localGet(L);
      c.i32Add();
      c.localSet(T);
      c.localGet(K);
      c.i32Const(1);
      c.i32Add();
      c.localSet(K);
      c.br(0);
      c.end();
      c.end();
      c.localGet(T);
      this.s.mb.setBody(idx, [I32, I32], c.bytes());
    });
  }

  /** `%w.insp.ibPop(mark, k)` — truncate to `mark`, releasing the
   * references from `k`, and drop an outgrown array once the render is
   * over (the header's rule). */
  private pop(): number {
    return this.s.d.cached("ibPop", [I32, I32], [], (idx) => {
      const c = new Code();
      const MARK = 0;
      const K = 1;
      const I = 2;
      c.localGet(K);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.s.nrefs());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.s.refVal());
      c.localGet(I);
      c.refNull(EQ_HEAP);
      c.arraySet(this.s.eqArr());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(K);
      c.globalSet(this.s.nrefs());
      c.localGet(MARK);
      c.globalSet(this.s.len());
      // The if-chain is the usual reason: array.len null-traps.
      c.localGet(MARK);
      c.globalGet(this.s.d.framesGlobal());
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.s.buf());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.s.buf());
      c.arrayLen();
      c.i32Const(DROP_OVER);
      c.i32GtU();
      c.ifVoid();
      c.refNull(this.s.d.strType());
      c.globalSet(this.s.buf());
      c.end();
      c.end();
      c.end();
      this.s.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** Copies buffer units [from, to) into flat `dest` at local OFF,
   * advancing it (no-op on an empty run: array.copy null-traps). */
  private emitRun(c: Code, dest: number, from: number, to: number, off: number): void {
    const strT = this.s.d.strType();
    c.localGet(to);
    c.localGet(from);
    c.i32GtS();
    c.ifVoid();
    c.localGet(dest);
    c.localGet(off);
    c.globalGet(this.s.buf());
    c.localGet(from);
    c.localGet(to);
    c.localGet(from);
    c.i32Sub();
    c.arrayCopy(strT, strT);
    this.s.tally(c, () => { c.localGet(to); c.localGet(from); c.i32Sub(); });
    c.localGet(off);
    c.localGet(to);
    c.localGet(from);
    c.i32Sub();
    c.i32Add();
    c.localSet(off);
    c.end();
  }

  /** `%w.insp.ibTake(mark)` → the region [mark, len) as a fresh FLAT
   * string, with the fill length truncated back to `mark` (C's `ib_take`).
   * A reference in the region is copied out here. */
  take(): number {
    return this.s.d.cached("ibTake", [I32], [this.s.d.strRef()], (idx) => {
      const strT = this.s.d.strType();
      const c = new Code();
      const MARK = 0;
      const K = 1;
      const R = 2;
      const OFF = 3;
      const P = 4; // the run's start
      const Q = 5; // the next reference's position
      const J = 6;
      const V = 7;
      c.localGet(MARK);
      c.call(this.refBase());
      c.localSet(K);
      c.localGet(MARK);
      c.localGet(K);
      c.call(this.regionLen());
      c.arrayNewDefault(strT);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(OFF);
      c.localGet(MARK);
      c.localSet(P);
      c.localGet(K);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.globalGet(this.s.nrefs());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.s.refPos());
      c.localGet(J);
      c.arrayGet(this.s.i32Arr());
      c.localSet(Q);
      this.emitRun(c, R, P, Q, OFF);
      c.globalGet(this.s.refVal());
      c.localGet(J);
      c.arrayGet(this.s.eqArr());
      c.localSet(V);
      c.localGet(R);
      c.localGet(OFF);
      c.localGet(V);
      c.call(this.s.pieces.copyInto());
      c.localGet(OFF);
      c.localGet(V);
      c.call(this.s.pieces.vlen());
      c.i32Add();
      c.localSet(OFF);
      c.localGet(Q);
      c.i32Const(1);
      c.i32Add();
      c.localSet(P);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(this.s.len());
      c.localSet(Q);
      this.emitRun(c, R, P, Q, OFF);
      c.localGet(MARK);
      c.localGet(K);
      c.call(this.pop());
      c.localGet(R);
      this.s.mb.setBody(idx, [I32, this.s.d.strRef(), I32, I32, I32, I32, EQ_REF], c.bytes());
    });
  }

  /** `%w.insp.ibTakeV(mark)` → the region [mark, len) as a RENDERING:
   * flat when it holds no reference (ibTake), the referenced value itself
   * when the region is nothing else, otherwise a piece over its flat runs
   * (each copied once) and its references (not copied). */
  takeV(): number {
    return this.s.d.cached("ibTakeV", [I32], [EQ_REF], (idx) => {
      const strT = this.s.d.strType();
      const arrT = this.s.eqArr();
      const c = new Code();
      const MARK = 0;
      const K = 1;
      const NP = 2; // the part count
      const PARTS = 3;
      const PI = 4; // the next part's index
      const P = 5;
      const Q = 6;
      const J = 7;
      const S = 8; // a run's flat copy
      const TOT = 9;
      const X = 10; // the lone reference
      c.localGet(MARK);
      c.call(this.refBase());
      c.localTee(K);
      c.globalGet(this.s.nrefs());
      c.i32Eq();
      c.ifVoid();
      c.localGet(MARK);
      c.call(this.take());
      c.return_();
      c.end();
      // A region that is one reference and nothing else answers it.
      c.globalGet(this.s.len());
      c.localGet(MARK);
      c.i32Sub();
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.globalGet(this.s.refVal());
      c.localGet(K);
      c.arrayGet(arrT);
      c.localSet(X);
      c.localGet(MARK);
      c.localGet(K);
      c.call(this.pop());
      c.localGet(X);
      c.return_();
      c.end();
      c.localGet(MARK);
      c.localGet(K);
      c.call(this.regionLen());
      c.localSet(TOT);
      // Count the parts: every reference, and every non-empty run.
      c.i32Const(0);
      c.localSet(NP);
      c.localGet(MARK);
      c.localSet(P);
      c.localGet(K);
      c.localSet(J);
      const walk = (onRun: () => void, onRef: () => void): void => {
        c.block();
        c.loop();
        c.localGet(J);
        c.globalGet(this.s.nrefs());
        c.i32GeS();
        c.brIf(1);
        c.globalGet(this.s.refPos());
        c.localGet(J);
        c.arrayGet(this.s.i32Arr());
        c.localSet(Q);
        c.localGet(Q);
        c.localGet(P);
        c.i32GtS();
        c.ifVoid();
        onRun();
        c.end();
        onRef();
        c.localGet(Q);
        c.i32Const(1);
        c.i32Add();
        c.localSet(P);
        c.localGet(J);
        c.i32Const(1);
        c.i32Add();
        c.localSet(J);
        c.br(0);
        c.end();
        c.end();
        c.globalGet(this.s.len());
        c.localSet(Q);
        c.localGet(Q);
        c.localGet(P);
        c.i32GtS();
        c.ifVoid();
        onRun();
        c.end();
      };
      const bump = (): void => {
        c.localGet(NP);
        c.i32Const(1);
        c.i32Add();
        c.localSet(NP);
      };
      walk(bump, bump);
      c.localGet(NP);
      c.arrayNewDefault(arrT);
      c.localSet(PARTS);
      c.i32Const(0);
      c.localSet(PI);
      c.localGet(MARK);
      c.localSet(P);
      c.localGet(K);
      c.localSet(J);
      const store = (push: () => void): void => {
        c.localGet(PARTS);
        c.localGet(PI);
        push();
        c.arraySet(arrT);
        c.localGet(PI);
        c.i32Const(1);
        c.i32Add();
        c.localSet(PI);
      };
      walk(
        () =>
          store(() => {
            c.localGet(Q);
            c.localGet(P);
            c.i32Sub();
            c.arrayNewDefault(strT);
            c.localTee(S);
            c.i32Const(0);
            c.globalGet(this.s.buf());
            c.localGet(P);
            c.localGet(Q);
            c.localGet(P);
            c.i32Sub();
            c.arrayCopy(strT, strT);
            this.s.tally(c, () => { c.localGet(Q); c.localGet(P); c.i32Sub(); });
            c.localGet(S);
          }),
        () =>
          store(() => {
            c.globalGet(this.s.refVal());
            c.localGet(J);
            c.arrayGet(arrT);
          }),
      );
      c.localGet(MARK);
      c.localGet(K);
      c.call(this.pop());
      c.localGet(TOT);
      c.localGet(PARTS);
      c.refAsNonNull();
      c.structNew(this.s.pieces.piece());
      this.s.mb.setBody(
        idx,
        [I32, I32, { kind: "ref", nullable: true, typeIndex: arrT }, I32, I32, I32, I32, this.s.d.strRef(), I32, EQ_REF],
        c.bytes(),
      );
    });
  }
}

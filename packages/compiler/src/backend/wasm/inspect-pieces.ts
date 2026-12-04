/* util.inspect's PIECES: a rendering held as its parts instead of one
 * flat string (inspect-buffer.ts has why). A piece is `{len, parts}`, its
 * parts flat `$chars` arrays or pieces, in order; `vlen` answers its
 * length in O(1) and `flat` writes it out once, iteratively, at the
 * boundary where a rendering leaves the engine.
 *
 * A "rendering" is an eqref: a flat `$chars` array or a piece. Pieces
 * never leave the engine (every public entry point flattens), so the flat
 * arm is cast with `castChars` directly: nothing here ever holds a
 * strings-unit rope or slice — every string that enters crossed emitFlat
 * first. */
import { Code } from "./code.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";

export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** Piece field indices. */
const P_LEN = 0;
const P_PARTS = 1;

export interface InspPiecesDeps {
  /** InspectBuilder's function cache: declares `%w.insp.<name>`. */
  readonly cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void) => number;
  readonly strType: () => number;
  readonly strRef: () => ValType;
  /** Adds the i32 `push` leaves to the unit counter, if any (InspBuffer.tally). */
  readonly tally: (c: Code, push: () => void) => void;
}

export class InspPieces {
  private pieceT: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly d: InspPiecesDeps,
  ) {}

  /** `(array (mut eqref))` — a piece's parts, and the reference stack. */
  eqArr(): number {
    return this.mb.arrayType(EQ_REF, true);
  }

  /** The piece struct `{len i32, parts (ref $eqArr)}`, in its own rec
   * group with a private brand (ropes.ts's reason): no other struct of the
   * same layout can ever answer a `ref.test` for it. */
  piece(): number {
    if (this.pieceT !== null) return this.pieceT;
    // Interned BEFORE the group opens: recGroup2 takes its base index
    // first, so a type declared inside `make` would land under it.
    const parts = this.eqArr();
    this.pieceT = this.mb.recGroup2("%w.insp.piece", () => [
      {
        kind: "struct",
        fields: [
          { storage: I32, mutable: false },
          { storage: { kind: "ref", nullable: false, typeIndex: parts }, mutable: false },
        ],
      },
      { kind: "struct", fields: [{ storage: "i8", mutable: false }, { storage: "i16", mutable: false }, { storage: "i8", mutable: false }] },
    ]);
    return this.pieceT;
  }

  /** `%w.insp.vlen(v)` → a rendering's length in code units. */
  vlen(): number {
    return this.d.cached("vlen", [EQ_REF], [I32], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.refTest(this.piece());
      c.ifResult(I32);
      c.localGet(0);
      c.refCast(this.piece());
      c.structGet(this.piece(), P_LEN);
      c.else_();
      c.localGet(0);
      c.castChars(this.d.strType(), false);
      c.arrayLen();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** `%w.insp.copyInto(dest, off, v)` — writes rendering `v` into `dest`
   * from `off`. ITERATIVE over an explicit work stack (a piece nests as
   * deep as the render recursed): pop a value, copy it if flat, else push
   * its parts last-first so they pop in order. */
  copyInto(): number {
    const strT = this.d.strType();
    const arrT = this.eqArr();
    const arrRef: ValType = { kind: "ref", nullable: true, typeIndex: arrT };
    return this.d.cached("copyInto", [this.d.strRef(), I32, EQ_REF], [], (idx) => {
      const c = new Code();
      const DEST = 0;
      const OFF = 1;
      const V = 2;
      const ST = 3; // the work stack
      const SP = 4;
      const X = 5; // eqref: the popped value
      const PARTS = 6;
      const N = 7;
      const S = 8; // the flat value
      const NS = 9; // a grown stack
      c.i32Const(16);
      c.arrayNewDefault(arrT);
      c.localTee(ST);
      c.i32Const(0);
      c.localGet(V);
      c.arraySet(arrT);
      c.i32Const(1);
      c.localSet(SP);
      c.block();
      c.loop();
      c.localGet(SP);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(SP);
      c.localGet(ST);
      c.localGet(SP);
      c.arrayGet(arrT);
      c.localSet(X);
      c.localGet(X);
      c.refTest(this.piece());
      c.ifVoid();
      c.localGet(X);
      c.refCast(this.piece());
      c.structGet(this.piece(), P_PARTS);
      c.localTee(PARTS);
      c.arrayLen();
      c.localSet(N);
      // Room for N more: double until it fits, keeping the SP live slots.
      c.localGet(SP);
      c.localGet(N);
      c.i32Add();
      c.localGet(ST);
      c.arrayLen();
      c.i32GtU();
      c.ifVoid();
      c.localGet(SP);
      c.localGet(N);
      c.i32Add();
      c.i32Const(1);
      c.i32Shl();
      c.arrayNewDefault(arrT);
      c.localTee(NS);
      c.i32Const(0);
      c.localGet(ST);
      c.i32Const(0);
      c.localGet(SP);
      c.arrayCopy(arrT, arrT);
      c.localGet(NS);
      c.localSet(ST);
      c.end();
      c.block();
      c.loop();
      c.localGet(N);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(N);
      c.localGet(ST);
      c.localGet(SP);
      c.localGet(PARTS);
      c.localGet(N);
      c.arrayGet(arrT);
      c.arraySet(arrT);
      c.localGet(SP);
      c.i32Const(1);
      c.i32Add();
      c.localSet(SP);
      c.br(0);
      c.end();
      c.end();
      c.else_();
      c.localGet(X);
      c.castChars(strT, false);
      c.localTee(S);
      c.arrayLen();
      c.ifVoid();
      c.localGet(DEST);
      c.localGet(OFF);
      c.localGet(S);
      c.i32Const(0);
      c.localGet(S);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      this.d.tally(c, () => { c.localGet(S); c.arrayLen(); });
      c.localGet(OFF);
      c.localGet(S);
      c.arrayLen();
      c.i32Add();
      c.localSet(OFF);
      c.end();
      c.end();
      c.br(0);
      c.end();
      c.end();
      const pieceArr: ValType = { kind: "ref", nullable: true, typeIndex: arrT };
      this.mb.setBody(idx, [arrRef, I32, EQ_REF, pieceArr, I32, this.d.strRef(), arrRef], c.bytes());
    });
  }

  /** `%w.insp.flat(v)` → `v` as one flat string: the boundary every
   * rendering crosses on its way out of the engine. Null passes through
   * (a render abandoned with an exception pending answers null). */
  flat(): number {
    return this.d.cached("flat", [EQ_REF], [this.d.strRef()], (idx) => {
      const strT = this.d.strType();
      const c = new Code();
      const V = 0;
      const R = 1;
      c.localGet(V);
      c.refTest(this.piece());
      c.i32Eqz();
      c.ifVoid();
      c.localGet(V);
      c.castChars(strT, true);
      c.return_();
      c.end();
      c.localGet(V);
      c.call(this.vlen());
      c.arrayNewDefault(strT);
      c.localTee(R);
      c.i32Const(0);
      c.localGet(V);
      c.call(this.copyInto());
      c.localGet(R);
      this.mb.setBody(idx, [this.d.strRef()], c.bytes());
    });
  }

}

/* util.inspect's render buffer: one module-global code-unit array used as a
 * STACK OF REGIONS (inspect.ts's header has the argument for the mark),
 * plus PIECES, which keep rendering linear in the size of the output.
 *
 * THE PROBLEM PIECES SOLVE. Node builds a composite's text by string
 * concatenation, which V8 answers with ConsStrings: putting a child's
 * rendering inside its parent's costs O(1), whatever the child's size. A
 * flat-array port that takes every finished composite out of the buffer
 * as a fresh string and copies it back in one level up moves the whole
 * subtree at every level: a chain 1000 objects deep (SEMANTICS.md S029's
 * test) renders about a million units of output but copied over a
 * billion, which took 16 seconds on nico.
 *
 * THE FIX keeps a big child where it already is. `ibPuts` of a piece
 * (below) or of a flat string longer than BREAK_LENGTH no longer copies
 * it: it records a REFERENCE at the current fill position, and the
 * buffer holds one placeholder unit there so every reference has its own
 * position (a mark taken right after a reference is then strictly above
 * it, which is what lets a nested take find exactly its own references).
 * `ibTakeV` closes a region into a PIECE — the flat runs between the
 * references, copied once, and the references themselves — without
 * materializing anything; `ibTake` keeps its old contract and returns the
 * region flat. A piece is flattened once, at the boundary where a
 * rendering leaves the engine (`flat`).
 *
 * Every layout decision Node makes needs only bounded content: the
 * single-line test reads entry LENGTHS (`vlen`, O(1) on a piece) and
 * scans for a newline only once the entries already fit in breakLength;
 * the grid's width pass flattens its entries, which is Node's own
 * O(entry) getStringWidth. So nothing here changes what is printed — only
 * how many times each unit is moved.
 *
 * Short strings are still copied: a string of at most BREAK_LENGTH units
 * is cheaper to copy than to reference, and can be copied only a bounded
 * number of times before the text around it outgrows that bound.
 *
 * VALUES. A "rendering" is now an eqref: a flat `$chars` array or a
 * piece. Pieces never leave the engine (every public entry point
 * flattens), so the flat arm is cast with `castChars` directly: nothing
 * here ever holds a strings-unit rope or slice — every string that enters
 * crossed emitFlat first.
 *
 * DROPPING THE ARRAY. A take that empties the buffer (mark 0) with no
 * frame live releases an array that grew past 2^16 units, so one giant
 * render cannot pin it for the module's lifetime. With a frame live the
 * render is still going (frames keep their entries OFF the buffer, so a
 * mark of 0 says nothing about whether the stack is empty), and dropping
 * there made the array regrow from 64 units at every level. */
import { Code } from "./code.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";

const EQ_HEAP = -0x13;
const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };

/** A flat string longer than this is referenced, not copied. */
const COPY_MAX = 80;
/** The largest rendering a piece may describe: V8's String::kMaxLength.
 * Past it the take traps — what the flat buffer did when its doubling
 * outgrew what `array.new` can allocate. */
const MAX_LENGTH = 0x1fff_ffe8;
/** The array is released past this many units, once no render is live. */
const DROP_OVER = 1 << 16;

/** Piece field indices. */
const P_LEN = 0;
const P_PARTS = 1;

export interface InspBufferDeps {
  /** InspectBuilder's function cache: declares `%w.insp.<name>`. */
  readonly cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void) => number;
  readonly strType: () => number;
  readonly strRef: () => ValType;
  /** The frame-count global: a nonzero value means a render is live. */
  readonly framesGlobal: () => number;
  /** TESTS ONLY (wasm-inspect-buffer.test.ts): an i32 global that every
   * code unit the buffer writes or copies is added to — the measure that
   * pins rendering as linear in its output. The emitter never passes it,
   * so a real module carries no counting code. */
  readonly unitCounter?: () => number;
}

export class InspBuffer {
  private bufG: number | null = null;
  private lenG: number | null = null;
  private refPosG: number | null = null;
  private refValG: number | null = null;
  private nrefsG: number | null = null;
  private pieceT: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly d: InspBufferDeps,
  ) {}

  /* ── types and globals ──────────────────────────────────────────────── */

  /** `(array (mut eqref))` — a piece's parts, and the reference stack. */
  eqArr(): number {
    return this.mb.arrayType(EQ_REF, true);
  }

  private i32Arr(): number {
    return this.mb.arrayType(I32, true);
  }

  /** The piece struct `{len i32, parts (ref $eqArr)}`, in its own rec
   * group with a private brand (ropes.ts's reason): no other struct of the
   * same layout can ever answer a `ref.test` for it. */
  private piece(): number {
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

  private nullGlobal(type: number): number {
    return this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: type }, true, (w) => {
      w.u8(0xd0);
      w.sleb(type);
    });
  }

  private zeroGlobal(): number {
    return this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
  }

  private buf(): number {
    this.bufG ??= this.nullGlobal(this.d.strType());
    return this.bufG;
  }

  /** The fill length: what every region mark records. */
  len(): number {
    this.lenG ??= this.zeroGlobal();
    return this.lenG;
  }

  private refPos(): number {
    this.refPosG ??= this.nullGlobal(this.i32Arr());
    return this.refPosG;
  }

  private refVal(): number {
    this.refValG ??= this.nullGlobal(this.eqArr());
    return this.refValG;
  }

  private nrefs(): number {
    this.nrefsG ??= this.zeroGlobal();
    return this.nrefsG;
  }

  /** Abandon every region (`%w.insp.reset`'s share): the fill length and
   * the reference stack, whose slots are released with it. */
  emitReset(c: Code): void {
    c.i32Const(0);
    c.globalSet(this.len());
    c.i32Const(0);
    c.globalSet(this.nrefs());
    c.refNull(this.eqArr());
    c.globalSet(this.refVal());
  }

  /** Adds the i32 `push` leaves to the test-only unit counter, if any. */
  private tally(c: Code, push: () => void): void {
    const g = this.d.unitCounter?.();
    if (g === undefined) return;
    c.globalGet(g);
    push();
    c.i32Add();
    c.globalSet(g);
  }

  /* ── values ─────────────────────────────────────────────────────────── */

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
  private copyInto(): number {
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
      this.tally(c, () => { c.localGet(S); c.arrayLen(); });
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

  /* ── appending ──────────────────────────────────────────────────────── */

  /** `%w.insp.ibEnsure(need)` — room for `need` more units, doubling from
   * a 64-unit floor (jbEnsure's shape). */
  private ensure(): number {
    return this.d.cached("ibEnsure", [I32], [], (idx) => {
      const strT = this.d.strType();
      const c = new Code();
      const NEED = 0;
      const WANT = 1;
      const CAP = 2;
      const NB = 3;
      c.globalGet(this.buf());
      c.refIsNull();
      c.ifVoid();
      c.i32Const(64);
      c.localGet(NEED);
      c.i32LtU();
      c.ifResult(I32);
      c.localGet(NEED);
      c.else_();
      c.i32Const(64);
      c.end();
      c.arrayNewDefault(strT);
      c.globalSet(this.buf());
      c.return_();
      c.end();
      c.globalGet(this.len());
      c.localGet(NEED);
      c.i32Add();
      c.localSet(WANT);
      c.localGet(WANT);
      c.globalGet(this.buf());
      c.arrayLen();
      c.i32LeU();
      c.ifVoid();
      c.return_();
      c.end();
      c.globalGet(this.buf());
      c.arrayLen();
      c.localSet(CAP);
      c.block();
      c.loop();
      c.localGet(CAP);
      c.i32Const(1);
      c.i32Shl();
      c.localSet(CAP);
      // A capacity that doubled THROUGH the i32 top is 0, and 0 is never
      // >= a positive want — the loop would spin forever. It takes a
      // 2^31-unit buffer to get here, so `array.new_default` traps on the
      // allocation long before, but a hang is a worse failure than a trap
      // and the guard is one compare.
      c.localGet(CAP);
      c.i32Eqz();
      c.ifVoid();
      c.unreachable();
      c.end();
      c.localGet(CAP);
      c.localGet(WANT);
      c.i32GeU();
      c.brIf(1);
      c.br(0);
      c.end();
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(strT);
      c.localSet(NB);
      c.localGet(NB);
      c.i32Const(0);
      c.globalGet(this.buf());
      c.i32Const(0);
      c.globalGet(this.len());
      c.arrayCopy(strT, strT);
      this.tally(c, () => c.globalGet(this.len()));
      c.localGet(NB);
      c.globalSet(this.buf());
      this.mb.setBody(idx, [I32, I32, this.d.strRef()], c.bytes());
    });
  }

  /** `%w.insp.ibPutc(unit)` — one code unit. */
  putc(): number {
    return this.d.cached("ibPutc", [I32], [], (idx) => {
      const c = new Code();
      c.i32Const(1);
      c.call(this.ensure());
      c.globalGet(this.buf());
      c.globalGet(this.len());
      c.localGet(0);
      c.arraySet(this.d.strType());
      this.tally(c, () => c.i32Const(1));
      c.globalGet(this.len());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.len());
      this.mb.setBody(idx, [], c.bytes());
    });
  }

  /** `%w.insp.ibRef(v)` — a reference to rendering `v` at the fill
   * position, over one placeholder unit. */
  private putRef(): number {
    return this.d.cached("ibRef", [EQ_REF], [], (idx) => {
      const c = new Code();
      const V = 0;
      const CAP = 1;
      const NP = 2;
      const NV = 3;
      const i32A = this.i32Arr();
      const eqA = this.eqArr();
      // Grow both stacks together (doubling from 8) when they are full.
      c.globalGet(this.refVal());
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.globalGet(this.nrefs());
      c.globalGet(this.refVal());
      c.arrayLen();
      c.i32GeU();
      c.end();
      c.ifVoid();
      c.globalGet(this.nrefs());
      c.i32Const(1);
      c.i32Shl();
      c.localTee(CAP);
      c.i32Const(8);
      c.i32LtU();
      c.ifVoid();
      c.i32Const(8);
      c.localSet(CAP);
      c.end();
      c.localGet(CAP);
      c.arrayNewDefault(i32A);
      c.localSet(NP);
      c.localGet(CAP);
      c.arrayNewDefault(eqA);
      c.localSet(NV);
      c.globalGet(this.nrefs());
      c.ifVoid();
      c.localGet(NP);
      c.i32Const(0);
      c.globalGet(this.refPos());
      c.i32Const(0);
      c.globalGet(this.nrefs());
      c.arrayCopy(i32A, i32A);
      c.localGet(NV);
      c.i32Const(0);
      c.globalGet(this.refVal());
      c.i32Const(0);
      c.globalGet(this.nrefs());
      c.arrayCopy(eqA, eqA);
      c.end();
      c.localGet(NP);
      c.globalSet(this.refPos());
      c.localGet(NV);
      c.globalSet(this.refVal());
      c.end();
      c.globalGet(this.refPos());
      c.globalGet(this.nrefs());
      c.globalGet(this.len());
      c.arraySet(i32A);
      c.globalGet(this.refVal());
      c.globalGet(this.nrefs());
      c.localGet(V);
      c.arraySet(eqA);
      c.globalGet(this.nrefs());
      c.i32Const(1);
      c.i32Add();
      c.globalSet(this.nrefs());
      // The placeholder: its value is never read.
      c.i32Const(0);
      c.call(this.putc());
      this.mb.setBody(
        idx,
        [I32, { kind: "ref", nullable: true, typeIndex: i32A }, { kind: "ref", nullable: true, typeIndex: eqA }],
        c.bytes(),
      );
    });
  }

  /** `%w.insp.ibPuts(v)` — a whole rendering, VERBATIM: copied when it is
   * flat and short, referenced otherwise. */
  puts(): number {
    return this.d.cached("ibPuts", [EQ_REF], [], (idx) => {
      const strT = this.d.strType();
      const c = new Code();
      const V = 0;
      const N = 1;
      const S = 2;
      c.localGet(V);
      c.refTest(this.piece());
      c.ifVoid();
      c.localGet(V);
      c.call(this.putRef());
      c.return_();
      c.end();
      c.localGet(V);
      c.castChars(strT, false);
      c.localTee(S);
      c.arrayLen();
      c.localTee(N);
      // array.copy null-traps on either side whatever the length, and an
      // empty literal would otherwise force a first allocation.
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(N);
      c.i32Const(COPY_MAX);
      c.i32GtU();
      c.ifVoid();
      c.localGet(S);
      c.call(this.putRef());
      c.return_();
      c.end();
      c.localGet(N);
      c.call(this.ensure());
      c.globalGet(this.buf());
      c.globalGet(this.len());
      c.localGet(S);
      c.i32Const(0);
      c.localGet(N);
      c.arrayCopy(strT, strT);
      this.tally(c, () => c.localGet(N));
      c.globalGet(this.len());
      c.localGet(N);
      c.i32Add();
      c.globalSet(this.len());
      this.mb.setBody(idx, [I32, this.d.strRef()], c.bytes());
    });
  }

  /** `%w.insp.ibPutRange(s, from, to)` — the `[from, to)` slice of `s`,
   * VERBATIM — `ibPuts`'s own shape with a range instead of the whole
   * string, added for `printMyersDiff` (design-p2.txt C.7), which
   * renders individual LINES sliced out of the two full rendered
   * strings rather than whole-string values. */
  putRange(): number {
    return this.d.cached("ibPutRange", [this.d.strRef(), I32, I32], [], (idx) => {
      const strT = this.d.strType();
      const c = new Code();
      const FROM = 1;
      const TO = 2;
      const N = 3;
      c.localGet(TO);
      c.localGet(FROM);
      c.i32Sub();
      c.localSet(N);
      // array.copy null-traps on either side whatever the length, and an
      // empty range would otherwise force a first allocation.
      c.localGet(N);
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(N);
      c.call(this.ensure());
      c.globalGet(this.buf());
      c.globalGet(this.len());
      c.localGet(0);
      c.localGet(FROM);
      c.localGet(N);
      c.arrayCopy(strT, strT);
      this.tally(c, () => c.localGet(N));
      c.globalGet(this.len());
      c.localGet(N);
      c.i32Add();
      c.globalSet(this.len());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** `%w.insp.ibSpaces(n)` — `ib_spaces`. */
  spaces(): number {
    return this.d.cached("ibSpaces", [I32], [], (idx) => {
      const c = new Code();
      const N = 0;
      const I = 1;
      c.localGet(N);
      c.i32Const(0);
      c.i32LeS();
      c.ifVoid();
      c.return_();
      c.end();
      c.localGet(N);
      c.call(this.ensure());
      this.tally(c, () => c.localGet(N));
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.buf());
      c.globalGet(this.len());
      c.localGet(I);
      c.i32Add();
      c.i32Const(0x20);
      c.arraySet(this.d.strType());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.globalGet(this.len());
      c.localGet(N);
      c.i32Add();
      c.globalSet(this.len());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /* ── taking a region ────────────────────────────────────────────────── */

  /** `%w.insp.ibRefBase(mark)` → the index of the region's first
   * reference (`nrefs` when it holds none). Placeholders give every
   * reference its own position, so the region's are exactly those at or
   * above the mark, and they are the top of the stack. */
  private refBase(): number {
    return this.d.cached("ibRefBase", [I32], [I32], (idx) => {
      const c = new Code();
      const MARK = 0;
      const K = 1;
      c.globalGet(this.nrefs());
      c.localSet(K);
      c.block();
      c.loop();
      c.localGet(K);
      c.i32Eqz();
      c.brIf(1);
      c.globalGet(this.refPos());
      c.localGet(K);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGet(this.i32Arr());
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
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** `%w.insp.ibRegionLen(mark, k)` → the rendered length of region
   * `[mark, len)` whose references start at `k`: its units less the
   * placeholders, plus what the references render. Past MAX_LENGTH it
   * traps (the header). */
  private regionLen(): number {
    return this.d.cached("ibRegionLen", [I32, I32], [I32], (idx) => {
      const c = new Code();
      const MARK = 0;
      const K = 1;
      const T = 2;
      const L = 3;
      c.globalGet(this.len());
      c.localGet(MARK);
      c.i32Sub();
      c.globalGet(this.nrefs());
      c.localGet(K);
      c.i32Sub();
      c.i32Sub();
      c.localSet(T);
      c.block();
      c.loop();
      c.localGet(K);
      c.globalGet(this.nrefs());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.refVal());
      c.localGet(K);
      c.arrayGet(this.eqArr());
      c.call(this.vlen());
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
      this.mb.setBody(idx, [I32, I32], c.bytes());
    });
  }

  /** `%w.insp.ibPop(mark, k)` — truncate to `mark`, releasing the
   * references from `k`, and drop an outgrown array once the render is
   * over (the header's rule). */
  private pop(): number {
    return this.d.cached("ibPop", [I32, I32], [], (idx) => {
      const c = new Code();
      const MARK = 0;
      const K = 1;
      const I = 2;
      c.localGet(K);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.globalGet(this.nrefs());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.refVal());
      c.localGet(I);
      c.refNull(EQ_HEAP);
      c.arraySet(this.eqArr());
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(K);
      c.globalSet(this.nrefs());
      c.localGet(MARK);
      c.globalSet(this.len());
      // The if-chain is the usual reason: array.len null-traps.
      c.localGet(MARK);
      c.globalGet(this.d.framesGlobal());
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.buf());
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.globalGet(this.buf());
      c.arrayLen();
      c.i32Const(DROP_OVER);
      c.i32GtU();
      c.ifVoid();
      c.refNull(this.d.strType());
      c.globalSet(this.buf());
      c.end();
      c.end();
      c.end();
      this.mb.setBody(idx, [I32], c.bytes());
    });
  }

  /** Copies buffer units [from, to) into flat `dest` at local OFF,
   * advancing it (no-op on an empty run: array.copy null-traps). */
  private emitRun(c: Code, dest: number, from: number, to: number, off: number): void {
    const strT = this.d.strType();
    c.localGet(to);
    c.localGet(from);
    c.i32GtS();
    c.ifVoid();
    c.localGet(dest);
    c.localGet(off);
    c.globalGet(this.buf());
    c.localGet(from);
    c.localGet(to);
    c.localGet(from);
    c.i32Sub();
    c.arrayCopy(strT, strT);
    this.tally(c, () => { c.localGet(to); c.localGet(from); c.i32Sub(); });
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
    return this.d.cached("ibTake", [I32], [this.d.strRef()], (idx) => {
      const strT = this.d.strType();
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
      c.globalGet(this.nrefs());
      c.i32GeS();
      c.brIf(1);
      c.globalGet(this.refPos());
      c.localGet(J);
      c.arrayGet(this.i32Arr());
      c.localSet(Q);
      this.emitRun(c, R, P, Q, OFF);
      c.globalGet(this.refVal());
      c.localGet(J);
      c.arrayGet(this.eqArr());
      c.localSet(V);
      c.localGet(R);
      c.localGet(OFF);
      c.localGet(V);
      c.call(this.copyInto());
      c.localGet(OFF);
      c.localGet(V);
      c.call(this.vlen());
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
      c.globalGet(this.len());
      c.localSet(Q);
      this.emitRun(c, R, P, Q, OFF);
      c.localGet(MARK);
      c.localGet(K);
      c.call(this.pop());
      c.localGet(R);
      this.mb.setBody(idx, [I32, this.d.strRef(), I32, I32, I32, I32, EQ_REF], c.bytes());
    });
  }

  /** `%w.insp.ibTakeV(mark)` → the region [mark, len) as a RENDERING:
   * flat when it holds no reference (ibTake), the referenced value itself
   * when the region is nothing else, otherwise a piece over its flat runs
   * (each copied once) and its references (not copied). */
  takeV(): number {
    return this.d.cached("ibTakeV", [I32], [EQ_REF], (idx) => {
      const strT = this.d.strType();
      const arrT = this.eqArr();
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
      c.globalGet(this.nrefs());
      c.i32Eq();
      c.ifVoid();
      c.localGet(MARK);
      c.call(this.take());
      c.return_();
      c.end();
      // A region that is one reference and nothing else answers it.
      c.globalGet(this.len());
      c.localGet(MARK);
      c.i32Sub();
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.globalGet(this.refVal());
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
        c.globalGet(this.nrefs());
        c.i32GeS();
        c.brIf(1);
        c.globalGet(this.refPos());
        c.localGet(J);
        c.arrayGet(this.i32Arr());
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
        c.globalGet(this.len());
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
            c.globalGet(this.buf());
            c.localGet(P);
            c.localGet(Q);
            c.localGet(P);
            c.i32Sub();
            c.arrayCopy(strT, strT);
            this.tally(c, () => { c.localGet(Q); c.localGet(P); c.i32Sub(); });
            c.localGet(S);
          }),
        () =>
          store(() => {
            c.globalGet(this.refVal());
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
      c.structNew(this.piece());
      this.mb.setBody(
        idx,
        [I32, I32, { kind: "ref", nullable: true, typeIndex: arrT }, I32, I32, I32, I32, this.d.strRef(), I32, EQ_REF],
        c.bytes(),
      );
    });
  }
}

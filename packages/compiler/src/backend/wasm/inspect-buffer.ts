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
 * (below) or of a flat string longer than COPY_MAX no longer copies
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
 * Short strings are still copied: a string of at most COPY_MAX units
 * is cheaper to copy than to reference, and can be copied only a bounded
 * number of times before the text around it outgrows that bound.
 *
 * The pieces themselves are inspect-pieces.ts; closing a region is
 * inspect-take.ts.
 *
 * DROPPING THE ARRAY. A take that empties the buffer (mark 0) with no
 * frame live releases an array that grew past 2^16 units, so one giant
 * render cannot pin it for the module's lifetime. With a frame live the
 * render is still going (frames keep their entries OFF the buffer, so a
 * mark of 0 says nothing about whether the stack is empty), and dropping
 * there made the array regrow from 64 units at every level. */
import { Code } from "./code.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";
import { EQ_REF, InspPieces } from "./inspect-pieces.js";
import { InspTake } from "./inspect-take.js";
import { inspUnitsGlobal } from "./ic-stats.js";

/** A flat string longer than this is referenced, not copied. */
const COPY_MAX = 80;

export interface InspBufferDeps {
  /** InspectBuilder's function cache: declares `%w.insp.<name>`. */
  readonly cached: (name: string, params: ValType[], results: ValType[], build: (idx: number) => void) => number;
  readonly strType: () => number;
  readonly strRef: () => ValType;
  /** The frame-count global: a nonzero value means a render is live. */
  readonly framesGlobal: () => number;
  /** TESTS ONLY (wasm-inspect-buffer.test.ts's directly built module): an
   * i64 global that every code unit the buffer writes or copies is added
   * to — the measure that pins rendering as linear in its output. The
   * emitter never passes it; a compiled program is counted instead, into
   * ic-stats.ts's `insp-units`, when it is built with
   * SCRIPTC_WASM_IC_STATS=1. Otherwise a module carries no counting code. */
  readonly unitCounter?: () => number;
}

export class InspBuffer {
  private bufG: number | null = null;
  private lenG: number | null = null;
  private refPosG: number | null = null;
  private refValG: number | null = null;
  private nrefsG: number | null = null;
  readonly pieces: InspPieces;
  private readonly taker: InspTake;

  constructor(
    readonly mb: ModuleBuilder,
    readonly d: InspBufferDeps,
  ) {
    this.pieces = new InspPieces(mb, { ...d, tally: (c, push) => this.tally(c, push) });
    this.taker = new InspTake(this);
  }

  /* ── types and globals ──────────────────────────────────────────────── */

  /** `(array (mut eqref))` — the reference stack (a piece's parts too). */
  eqArr(): number {
    return this.pieces.eqArr();
  }

  i32Arr(): number {
    return this.mb.arrayType(I32, true);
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

  buf(): number {
    this.bufG ??= this.nullGlobal(this.d.strType());
    return this.bufG;
  }

  /** The fill length: what every region mark records. */
  len(): number {
    this.lenG ??= this.zeroGlobal();
    return this.lenG;
  }

  refPos(): number {
    this.refPosG ??= this.nullGlobal(this.i32Arr());
    return this.refPosG;
  }

  refVal(): number {
    this.refValG ??= this.nullGlobal(this.eqArr());
    return this.refValG;
  }

  nrefs(): number {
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

  /** Adds the i32 `push` leaves to the unit counter: the test module's
   * (`unitCounter`), else the stats build's `insp-units`, else none. */
  tally(c: Code, push: () => void): void {
    const g = this.d.unitCounter?.() ?? inspUnitsGlobal();
    if (g === undefined) return;
    c.globalGet(g);
    push();
    c.i64ExtendI32U();
    c.i64Add();
    c.globalSet(g);
  }

  /* ── values and taking (inspect-pieces.ts, inspect-take.ts) ─────────── */

  /** `%w.insp.vlen(v)` → a rendering's length. */
  vlen(): number {
    return this.pieces.vlen();
  }

  /** `%w.insp.flat(v)` → a rendering as one flat string. */
  flat(): number {
    return this.pieces.flat();
  }

  /** `%w.insp.ibTake(mark)` → the region as a fresh FLAT string. */
  take(): number {
    return this.taker.take();
  }

  /** `%w.insp.ibTakeV(mark)` → the region as a rendering. */
  takeV(): number {
    return this.taker.takeV();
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
   * flat and short, referenced otherwise.
   *
   * The parameter is eqref, and cannot be tightened so that passing an
   * unflattened string fails validation. A rendering is a flat `$chars`
   * array OR a piece (a struct), and WasmGC has no union types: the only
   * type both are subtypes of is eqref. That is also the static type of
   * every string VALUE (ropes.ts: a value is `$chars` or a `$rope` node,
   * typed `(ref null eq)`), so any parameter that admits a piece admits a
   * rope too. The contract is the caller's: a string value crosses
   * strings.ts emitFlat before it is put here, and a rope that slips
   * through traps at the `$chars` cast below rather than printing wrong
   * text. */
  puts(): number {
    return this.d.cached("ibPuts", [EQ_REF], [], (idx) => {
      const strT = this.d.strType();
      const c = new Code();
      const V = 0;
      const N = 1;
      const S = 2;
      c.localGet(V);
      c.refTest(this.pieces.piece());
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
}

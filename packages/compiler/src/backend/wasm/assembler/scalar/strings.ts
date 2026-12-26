/* Assembler part: the scalar runtime, strings over UTF-16 unit arrays
 * (S002). Equality, ordering (S005), Error.prototype.toString, the
 * too-long error, and concatenation.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const scalarStringsPart = {
  /** %w.strEq(ref, ref) → i32 — content equality: identical refs fast-path,
   * then length, then bytes. */
  strEqHelper(): number {
    if (this.strEqFunc !== null) return this.strEqFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef, this.strRef], [I32]), "%w.strEq");
    this.strEqFunc = idx;
    const c = new Code();
    const LEN = 2;
    const IDX = 3;
    c.localGet(0);
    c.localGet(1);
    c.refEq();
    c.ifVoid();
    c.i32Const(1);
    c.return_();
    c.end();
    if (this.undefSlots) {
      // Unit U (SEMANTICS.md S119): a string slot's undefined is null —
      // equal only to itself (the ref.eq above), never to a string.
      c.localGet(0);
      c.refIsNull();
      c.localGet(1);
      c.refIsNull();
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
    }
    c.localGet(0);
    c.arrayLen();
    c.localTee(LEN);
    c.localGet(1);
    c.arrayLen();
    c.i32Ne();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.i32Const(0);
    c.localSet(IDX);
    c.block();
    c.loop();
    c.localGet(IDX);
    c.localGet(LEN);
    c.i32GeU();
    c.brIf(1);
    c.localGet(0);
    c.localGet(IDX);
    c.arrayGetU(this.strType);
    c.localGet(1);
    c.localGet(IDX);
    c.arrayGetU(this.strType);
    c.i32Ne();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.localGet(IDX);
    c.i32Const(1);
    c.i32Add();
    c.localSet(IDX);
    c.br(0);
    c.end();
    c.end();
    c.i32Const(1);
    this.mb.setBody(idx, [I32, I32], c.bytes());
    return idx;
  },

  /** %w.strCmp(ref, ref) → i32 in {-1, 0, 1}, in the order the IR asks
   * for. Plain source comparisons use CODE-POINT order (SEMANTICS.md
   * S005): each UTF-16 unit is order-transformed so supplementary pairs
   * (whose high unit is 0xD800-0xDBFF) sort above every BMP unit —
   * u < 0xD800 stays, u ≥ 0xE000 drops by 0x800, surrogates rise by
   * 0x2000. The utf16 variant (the default sort comparator) compares raw
   * units — ECMAScript's own order. */
  strCmpHelper(utf16: boolean): number {
    const cached = utf16 ? this.strCmpU16Func : this.strCmpFunc;
    if (cached !== null) return cached;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, this.strRef], [I32]),
      utf16 ? "%w.strCmpU16" : "%w.strCmp",
    );
    if (utf16) this.strCmpU16Func = idx;
    else this.strCmpFunc = idx;
    const c = new Code();
    /** Order-transform the unit on the stack top (code-point order only). */
    const transform = (local: number): void => {
      if (utf16) return;
      c.localGet(local);
      c.i32Const(0xd800);
      c.i32LtU();
      c.ifResult(I32);
      c.localGet(local);
      c.else_();
      c.localGet(local);
      c.i32Const(0xe000);
      c.i32GeU();
      c.ifResult(I32);
      c.localGet(local);
      c.i32Const(0x800);
      c.i32Sub();
      c.else_();
      c.localGet(local);
      c.i32Const(0x2000);
      c.i32Add();
      c.end();
      c.end();
      c.localSet(local);
    };
    const LA = 2;
    const LB = 3;
    const MIN = 4;
    const IDX = 5;
    const CA = 6;
    const CB = 7;
    c.localGet(0);
    c.arrayLen();
    c.localSet(LA);
    c.localGet(1);
    c.arrayLen();
    c.localSet(LB);
    c.localGet(LA);
    c.localGet(LB);
    c.i32LtS();
    c.ifResult(I32);
    c.localGet(LA);
    c.else_();
    c.localGet(LB);
    c.end();
    c.localSet(MIN);
    c.i32Const(0);
    c.localSet(IDX);
    c.block();
    c.loop();
    c.localGet(IDX);
    c.localGet(MIN);
    c.i32GeU();
    c.brIf(1);
    c.localGet(0);
    c.localGet(IDX);
    c.arrayGetU(this.strType);
    c.localSet(CA);
    c.localGet(1);
    c.localGet(IDX);
    c.arrayGetU(this.strType);
    c.localSet(CB);
    transform(CA);
    transform(CB);
    c.localGet(CA);
    c.localGet(CB);
    c.i32Ne();
    c.ifVoid();
    c.localGet(CA);
    c.localGet(CB);
    c.i32GtU();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    c.i32Const(-1);
    c.end();
    c.return_();
    c.end();
    c.localGet(IDX);
    c.i32Const(1);
    c.i32Add();
    c.localSet(IDX);
    c.br(0);
    c.end();
    c.end();
    // Shared prefix: the shorter string sorts first.
    c.localGet(LA);
    c.localGet(LB);
    c.i32LtS();
    c.ifResult(I32);
    c.i32Const(-1);
    c.else_();
    c.localGet(LA);
    c.localGet(LB);
    c.i32GtS();
    c.end();
    this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32], c.bytes());
    return idx;
  },

  /** %w.err.toStr(errT) → str — scr_error_to_string ported: ECMA-262
   * Error.prototype.toString over the two fields, except that a code
   * starting "ERR_" renders Node's own "name [code]: message" (the
   * AssertionError / NodeError spelling). One arm of the C landed dead
   * and transcribed anyway, right when it became reachable: increment 23
   * P1's assert.ok/eqF64/eqStr/eqBool/etc. (emitAssertLibCall) are the
   * FIRST mint of a real "ERR_" code on this tier (every AssertionError's
   * "ERR_ASSERTION"), so the "ERR_" arm above is now live — 1602's own
   * `e.toString()` read exercises it directly ("AssertionError
   * [ERR_ASSERTION]: ..."). The fences still stamp SC#### codes only.
   * The NULL field tests still cannot fire — the IR types name and
   * message `string` — a reached error always carries two real arrays. */
  errToStrHelper(): number {
    if (this.errToStrFunc !== null) return this.errToStrFunc;
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([errRef], [this.strRef]), "%w.err.toStr");
    this.errToStrFunc = idx;
    const c = new Code();
    const E = 0, N = 1, M = 2, K = 3, A = 4, R = 5;
    const cat = (push: () => void): void => {
      c.localGet(R);
      push();
      c.call(this.concatHelper());
      c.localSet(R);
    };
    if (this.carriedErrors()) {
      this.emitIsCarried(c, (x) => x.localGet(E));
      c.ifVoid();
      c.localGet(E);
      c.call(this.dyn.fromError());
      c.call(this.dyn.toStr());
      c.return_();
      c.end();
    }
    c.localGet(E);
    c.structGet(exc.errT, 1);
    c.localSet(N);
    c.localGet(E);
    c.structGet(exc.errT, 2);
    c.localSet(M);
    c.localGet(E);
    c.structGet(exc.errT, 3);
    c.localSet(K);
    // assertion = the code slot is present and starts "ERR_".
    c.localGet(K);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(K);
    this.pushStrLitInto(c, "ERR_");
    c.i32Const(0);
    c.call(this.strs.matchAt());
    c.end();
    c.localSet(A);
    // An empty name answers with the message alone; an empty message (no
    // bracket to render) answers with the name alone.
    c.localGet(N);
    c.arrayLen();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(M);
    c.return_();
    c.end();
    c.localGet(A);
    c.i32Eqz();
    c.localGet(M);
    c.arrayLen();
    c.i32Eqz();
    c.i32And();
    c.ifVoid();
    c.localGet(N);
    c.return_();
    c.end();
    c.localGet(N);
    c.localSet(R);
    c.localGet(A);
    c.ifVoid();
    cat(() => this.pushStrLitInto(c, " ["));
    cat(() => c.localGet(K));
    cat(() => this.pushStrLitInto(c, "]"));
    c.end();
    cat(() => this.pushStrLitInto(c, ": "));
    cat(() => c.localGet(M));
    c.localGet(R);
    this.mb.setBody(idx, [this.strRef, this.strRef, this.strRef, I32, this.strRef], c.bytes());
    return idx;
  },

  /** %w.str.tooLong() — fills the exception cell with Node's
   * `RangeError: Invalid string length` (a concatenation past V8's
   * String::kMaxLength, ropesb/layout.ts MAX_STRING_LENGTH); the
   * concatenation site's pending check unwinds. */
  strTooLongHelper(): number {
    if (this.strTooLongFunc !== null) return this.strTooLongFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([], []), "%w.str.tooLong");
    this.strTooLongFunc = idx;
    const c = new Code();
    this.emitSetCellError(c, "%RangeError", "RangeError", (c2) => this.pushStrLitInto(c2, "Invalid string length"), null);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.concat(ref, ref) → ref — the one place string storage is written:
   * a fresh array filled by two array.copys, immutable from then on. */
  concatHelper(): number {
    if (this.concatFunc !== null) return this.concatFunc;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.strRef, this.strRef], [this.strRef]),
      "%w.concat",
    );
    this.concatFunc = idx;
    const c = new Code();
    const LA = 2; // i32
    const DEST = 3; // ref
    c.localGet(0);
    c.arrayLen();
    c.localTee(LA);
    c.localGet(1);
    c.arrayLen();
    c.i32Add();
    c.arrayNewDefault(this.strType);
    c.localSet(DEST);
    c.localGet(DEST);
    c.i32Const(0);
    c.localGet(0);
    c.i32Const(0);
    c.localGet(LA);
    c.arrayCopy(this.strType, this.strType);
    c.localGet(DEST);
    c.localGet(LA);
    c.localGet(1);
    c.i32Const(0);
    c.localGet(1);
    c.arrayLen();
    c.arrayCopy(this.strType, this.strType);
    c.localGet(DEST);
    this.mb.setBody(idx, [I32, this.strRef], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    strEqHelper: (typeof scalarStringsPart)["strEqHelper"];
    strCmpHelper: (typeof scalarStringsPart)["strCmpHelper"];
    errToStrHelper: (typeof scalarStringsPart)["errToStrHelper"];
    strTooLongHelper: (typeof scalarStringsPart)["strTooLongHelper"];
    concatHelper: (typeof scalarStringsPart)["concatHelper"];
  }
}

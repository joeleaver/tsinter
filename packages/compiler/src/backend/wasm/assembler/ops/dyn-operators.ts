/* Assembler part: the jsOp arithmetic and relational operators over two
 * dyn boxes, with the BIGINT arm a module that uses BigInt adds.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { DK, DYN_KIND, DYN_REF } from "../../dynb/layout.js";
import type { NumArithOp, NumRelOp } from "../../loop-num.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { emitBigRel } from "../code-helpers.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const opsDynOperatorsPart = {
  /** jsOp add / sub / mul / div / mod over the two evaluated operand
   * boxes in locals `a` and `b` (replaced by their ToPrimitive), leaving
   * the result box. */
  emitDynArithLocals(op: NumArithOp, a: number, b: number): void {
    const code = this.fn.code;
    if (op === "add") {
      // Board #251: both operands evaluate, then each runs ToPrimitive (an
      // own valueOf / toString is called, its throw propagates) left to
      // right, before the string-or-number decision.
      this.emitDynToPrimInPlace(a);
      this.emitDynToPrimInPlace(b);
      // Either answer a string: ToString both, left first — a BigInt is
      // its decimal text, a symbol Node's "Cannot convert a Symbol value
      // to a string" TypeError (GH #616).
      code.localGet(a);
      code.call(this.jsIsStrLikeHelper());
      code.localGet(b);
      code.call(this.jsIsStrLikeHelper());
      code.i32Or();
      this.openIfResult(this.dyn.dynRef());
      const sa = this.acquireScratch(this.strRef);
      const sb = this.acquireScratch(this.strRef);
      code.localGet(a);
      code.call(this.dyn.toStrUser());
      code.localSet(sa);
      this.emitPendingCheck();
      code.localGet(b);
      code.call(this.dyn.toStrUser());
      code.localSet(sb);
      this.emitPendingCheck();
      this.dyn.boxStr(code, (c) => {
        c.localGet(sa);
        c.localGet(sb);
        c.call(this.concatHelper());
      });
      this.releaseScratch(this.strRef, sb);
      this.releaseScratch(this.strRef, sa);
      code.else_();
      // Otherwise ToNumeric both: a symbol throws, a BigInt goes to the
      // BigInt arm (which mixed with a number is its TypeError).
      this.emitDynNumericSymCheck(a);
      this.emitDynNumericSymCheck(b);
      this.openBigDyn(a, b, this.dyn.dynRef(), () => code.call(this.bigDynArithFn("add")));
      this.dyn.boxSureNum(code, (c) => {
        c.localGet(a);
        c.call(this.jsToNumberHelper());
        c.localGet(b);
        c.call(this.jsToNumberHelper());
        c.f64Add();
      });
      this.closeBigDyn(true);
      this.close();
      return;
    }
    // Board #251: ToNumeric with the object protocol, left fully before
    // right (an own valueOf / toString is called, its throw propagates,
    // a symbol answer throws, before the right operand converts).
    this.emitDynToNumericInPlace(a);
    this.emitDynToNumericInPlace(b);
    this.openBigDyn(a, b, this.dyn.dynRef(), () => code.call(this.bigDynArithFn(op)));
    this.dyn.boxSureNum(code, (c) => {
      c.localGet(a);
      c.call(this.jsToNumberHelper());
      c.localGet(b);
      c.call(this.jsToNumberHelper());
      if (op === "sub") c.f64Sub();
      else if (op === "mul") c.f64Mul();
      else if (op === "div") c.f64Div();
      else c.call(this.fmodHelper()); // JS % is C fmod, ported already
    });
    this.closeBigDyn(true);
  },

  /** jsOp lt / le / gt / ge over the two evaluated operand boxes in locals
   * `a` and `b` (replaced by their ToPrimitive), leaving the i32 answer. */
  emitDynRelLocals(op: NumRelOp, a: number, b: number): void {
    const code = this.fn.code;
    // Board #251: ToPrimitive (number hint) on the left operand,
    // then the right — for `>` / `>=` too (IsLessThan with
    // LeftFirst false still converts the source-left one first).
    this.emitDynToPrimInPlace(a);
    this.emitDynToPrimInPlace(b);
    // ToNumeric's symbol step, left then right: a symbol is never a
    // string, so the both-strings comparison below cannot take it.
    this.emitDynNumericSymCheck(a);
    this.emitDynNumericSymCheck(b);
    this.openBigDyn(a, b, I32, () => code.call(this.bigDynCmpFn(op)));
    // Abstract Relational Comparison (7.2.14): both operands are
    // strings (post-ToPrimitive) → code-UNIT order (strCmpU16,
    // S005's own comparator); otherwise numeric — IEEE f64
    // compares already answer `false` for any NaN operand, which
    // is JS's own "undefined → false" rule for relational ops,
    // no separate check needed.
    code.localGet(a);
    code.call(this.jsIsStrLikeHelper());
    code.localGet(b);
    code.call(this.jsIsStrLikeHelper());
    code.i32And();
    code.ifResult(I32);
    code.localGet(a);
    code.call(this.dyn.toStr());
    code.localGet(b);
    code.call(this.dyn.toStr());
    code.call(this.strCmpHelper(true));
    code.i32Const(0);
    if (op === "lt") code.i32LtS();
    else if (op === "le") code.i32LeS();
    else if (op === "gt") code.i32GtS();
    else code.i32GeS();
    code.else_();
    code.localGet(a);
    code.call(this.jsToNumberHelper());
    code.localGet(b);
    code.call(this.jsToNumberHelper());
    if (op === "lt") code.f64Lt();
    else if (op === "le") code.f64Le();
    else if (op === "gt") code.f64Gt();
    else code.f64Ge();
    code.end();
    this.closeBigDyn(false);
  },

  openBigDyn(a: number, b: number, result: ValType, big: () => void): void {
    if (!this.bigModule) {
      this.bigDynOpen.push(false);
      return;
    }
    const code = this.fn.code;
    const dynT = this.dyn.dynT();
    code.localGet(a);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BIGINT);
    code.i32Eq();
    code.localGet(b);
    code.structGet(dynT, DYN_KIND);
    code.i32Const(DK.BIGINT);
    code.i32Eq();
    code.i32Or();
    this.openIfResult(result);
    code.localGet(a);
    code.localGet(b);
    big();
    code.else_();
    this.bigDynOpen.push(true);
  },

  closeBigDyn(throws: boolean): void {
    if (!this.bigDynOpen.pop()) return;
    this.close();
    if (throws) this.emitPendingCheck();
  },

  /** `%w.big.dyn:<op>(a, b) -> dyn` — an arithmetic operator with a BIGINT
   * operand, both ToNumeric answers (a string operand of `+` concatenated
   * before this is reached): both BigInt computes; anything else is V8's
   * "Cannot mix BigInt and other types" TypeError (pending, a null
   * result). `neg` reads only `a`. */
  bigDynArithFn(op: string): number {
    const hit = this.bigDynFns.get(op);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef, dynRef], [dynRef]), `%w.big.dyn:${op}`);
    this.bigDynFns.set(op, idx);
    const c = new Code();
    const dynT = this.dyn.dynT();
    const big = this.big;
    const payload = (p: number): void => {
      c.localGet(p);
      c.structGet(dynT, DYN_REF);
      c.refCast(big.bigType);
    };
    const isBig = (p: number): void => {
      c.localGet(p);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.BIGINT);
      c.i32Eq();
    };
    const fn =
      op === "add" ? big.arith("add") : op === "sub" ? big.arith("sub") : op === "mul" ? big.arith("mul")
      : op === "div" ? big.divRem("div") : op === "mod" ? big.divRem("rem") : op === "pow" ? big.pow() : big.neg();
    isBig(0);
    if (op !== "neg") {
      isBig(1);
      c.i32And();
    }
    c.ifVoid();
    this.dyn.boxBig(c, (x) => {
      payload(0);
      if (op !== "neg") payload(1);
      x.call(fn);
    });
    c.return_();
    c.end();
    this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Cannot mix BigInt and other types, use explicit conversions"), null);
    c.refNull(dynT);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** `%w.big.dynCmp:<op>(a, b) -> i32` — a relational operator with a
   * BIGINT operand (both ToPrimitive answers): against a BigInt; against a
   * string, its StringToBigInt (IsLessThan steps 3–4, GH #625: text that
   * is not a StringIntegerLiteral is undefined, every relation false);
   * else a number/boolean/null/undefined operand's ToNumber, compared by
   * mathematical value (NaN false). */
  bigDynCmpFn(op: string): number {
    const key = `cmp:${op}`;
    const hit = this.bigDynFns.get(key);
    if (hit !== undefined) return hit;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef, dynRef], [I32]), `%w.big.dynCmp:${op}`);
    this.bigDynFns.set(key, idx);
    const c = new Code();
    const dynT = this.dyn.dynT();
    const big = this.big;
    const rel = op === "lt" ? "<" : op === "le" ? "<=" : op === "gt" ? ">" : ">=";
    const mirror: Record<string, string> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };
    const payload = (p: number): void => {
      c.localGet(p);
      c.structGet(dynT, DYN_REF);
      c.refCast(big.bigType);
    };
    const kindIs = (p: number, k: number): void => {
      c.localGet(p);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(k);
      c.i32Eq();
    };
    // a string operand (the other one is the BigInt): StringToBigInt
    const P = 2;
    for (const s of [0, 1]) {
      c.localGet(s);
      c.call(this.jsIsStrLikeHelper());
      c.ifVoid();
      c.localGet(s);
      c.call(this.dyn.toStr());
      c.call(big.fromStrOrNull());
      c.localTee(P);
      c.refIsNull();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      if (s === 0) c.localGet(P);
      else payload(0);
      if (s === 0) payload(1);
      else c.localGet(P);
      c.call(big.cmp());
      emitBigRel(c, rel);
      c.return_();
      c.end();
    }
    kindIs(0, DK.BIGINT);
    kindIs(1, DK.BIGINT);
    c.i32And();
    c.ifVoid();
    payload(0);
    payload(1);
    c.call(big.cmp());
    emitBigRel(c, rel);
    c.return_();
    c.end();
    kindIs(0, DK.BIGINT);
    c.ifVoid();
    payload(0);
    c.localGet(1);
    c.call(this.jsToNumberHelper());
    c.call(big.cmpF64());
    emitBigRel(c, rel);
    c.return_();
    c.end();
    payload(1);
    c.localGet(0);
    c.call(this.jsToNumberHelper());
    c.call(big.cmpF64());
    emitBigRel(c, mirror[rel]!);
    this.mb.setBody(idx, [big.bigRef()], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitDynArithLocals: (typeof opsDynOperatorsPart)["emitDynArithLocals"];
    emitDynRelLocals: (typeof opsDynOperatorsPart)["emitDynRelLocals"];
    openBigDyn: (typeof opsDynOperatorsPart)["openBigDyn"];
    closeBigDyn: (typeof opsDynOperatorsPart)["closeBigDyn"];
    bigDynArithFn: (typeof opsDynOperatorsPart)["bigDynArithFn"];
    bigDynCmpFn: (typeof opsDynOperatorsPart)["bigDynCmpFn"];
  }
}

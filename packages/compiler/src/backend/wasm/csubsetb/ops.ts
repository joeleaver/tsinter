/* FnGen part: the operators: arithmetic, bitwise and shifts (with their
 * count check), comparisons, assignment and ++ / --.
 *
 * Installed on FnGen.prototype by installPart (csubset.ts). */
import { I32 } from "../module.js";
import { CSubsetError } from "./error.js";
import type { CT, Expr } from "./ast.js";
import { isInt, is64, isUnsigned, usual } from "./codegen-support.js";
import type { FnGen } from "../csubset.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fnGenOpsPart = {
  /** The value of the arithmetic `a op b` after the usual conversions, as `t`. */
  arith(this: FnGen, op: string, t: CT, line: number): void {
    const c = this.code;
    const w = is64(t);
    const u = isUnsigned(t);
    if (t === "double") {
      if (op === "+") c.f64Add();
      else if (op === "-") c.f64Sub();
      else if (op === "*") c.f64Mul();
      else if (op === "/") c.f64Div();
      else this.err(line, `${op} on doubles`);
      return;
    }
    switch (op) {
      case "+":
        if (w) c.i64Add();
        else c.i32Add();
        return;
      case "-":
        if (w) c.i64Sub();
        else c.i32Sub();
        return;
      case "*":
        if (w) c.i64Mul();
        else c.i32Mul();
        return;
      case "/":
        if (w && u) c.i64DivU();
        else if (w) this.err(line, "signed 64-bit division");
        else if (u) c.i32DivU();
        else c.i32DivS();
        return;
      case "%":
        if (w && u) c.i64RemU();
        else if (w) this.err(line, "signed 64-bit remainder");
        else if (u) c.i32RemU();
        else c.i32RemS();
        return;
      case "&":
        if (w) c.i64And();
        else c.i32And();
        return;
      case "|":
        if (w) c.i64Or();
        else c.i32Or();
        return;
      case "^":
        if (w) c.i64Xor();
        else c.i32Xor();
        return;
      case "<<":
        if (w) c.i64Shl();
        else c.i32Shl();
        return;
      case ">>":
        if (w && u) c.i64ShrU();
        else if (w) c.i64ShrS();
        else if (u) c.i32ShrU();
        else c.i32ShrS();
        return;
    }
    this.err(line, `operator ${op}`);
  },

  binop(this: FnGen, e: Extract<Expr, { k: "bin" }>): CT {
    const c = this.code;
    const op = e.op;
    if (op === "&&" || op === "||") {
      this.cond(e.a);
      c.ifResult(I32);
      if (op === "&&") {
        this.truth(e.b);
        c.else_();
        c.i32Const(0);
      } else {
        c.i32Const(1);
        c.else_();
        this.truth(e.b);
      }
      c.end();
      return "int";
    }
    const ta = this.typeOf(e.a);
    const tb = this.typeOf(e.b);
    if (op === "<<" || op === ">>") {
      if (!isInt(ta) || !isInt(tb)) this.err(e.line, "shift of a non-integer");
      this.checkShiftCount(e.b, ta, e.line);
      this.emit(e.a);
      this.emitAs(e.b, is64(ta) ? "u64" : "int");
      this.arith(op, ta, e.line);
      return ta;
    }
    const t = usual(ta, tb, e.line);
    this.emitAs(e.a, t);
    this.emitAs(e.b, t);
    if (["==", "!=", "<", ">", "<=", ">="].includes(op)) {
      this.compare(op, t);
      return "int";
    }
    if ((op === "&" || op === "|" || op === "^" || op === "%") && t === "double") this.err(e.line, `${op} on a double`);
    this.arith(op, t, e.line);
    return t;
  },

  /** A shift count known at compile time must be in [0, width): C leaves any
   * other undefined, and wasm would take it modulo the width. (A count known
   * only at run time is ieee754.cc's own business: every one it computes is in
   * range by its guards.) */
  checkShiftCount(this: FnGen, b: Expr, t: CT, line: number): void {
    const v = this.constInt(b);
    if (v === null) return;
    const width = is64(t) ? 64n : 32n;
    if (v < 0n || v >= width) this.err(line, `a shift by ${v} of a ${width}-bit value (undefined behaviour in C)`);
  },

  compare(op: string, t: CT): void {
    const c = this.code;
    if (t === "double") {
      if (op === "==") c.f64Eq();
      else if (op === "!=") c.f64Ne();
      else if (op === "<") c.f64Lt();
      else if (op === ">") c.f64Gt();
      else if (op === "<=") c.f64Le();
      else c.f64Ge();
      return;
    }
    const u = isUnsigned(t);
    if (is64(t)) {
      if (op === "==") c.i64Eq();
      else if (op === "!=") c.i64Ne();
      else if (op === "<" && u) c.i64LtU();
      else if (op === "<") c.i64LtS();
      else if (op === ">" && u) c.i64GtU();
      else if (op === ">") c.i64GtS();
      else if (op === "<=" && u) c.i64LeU();
      else if (op === "<=") c.i64LeS();
      else if (op === ">=" && u) c.i64GeU();
      else if (op === ">=") c.i64GeS();
      else throw new CSubsetError(`signed 64-bit ${op}`);
      return;
    }
    if (op === "==") c.i32Eq();
    else if (op === "!=") c.i32Ne();
    else if (op === "<") {
      if (u) c.i32LtU();
      else c.i32LtS();
    } else if (op === ">") {
      if (u) c.i32GtU();
      else c.i32GtS();
    } else if (op === "<=") {
      if (u) c.i32LeU();
      else c.i32LeS();
    } else if (u) c.i32GeU();
    else c.i32GeS();
  },

  /** `a op= b` / `a = b`; leaves the assigned value when `value`. */
  assign(this: FnGen, e: Extract<Expr, { k: "asg" }>, value: boolean): CT {
    const c = this.code;
    const tt = this.typeOf(e.a);
    const bop = e.op === "=" ? null : e.op.slice(0, -1);
    const rhs = (): void => {
      if (bop === null) {
        this.emitAs(e.b, tt);
        return;
      }
      // the target's value is already on the stack
      const tb = this.typeOf(e.b);
      if (bop === "<<" || bop === ">>") {
        this.checkShiftCount(e.b, tt, e.line);
        this.emitAs(e.b, is64(tt) ? "u64" : "int");
        this.arith(bop, tt, e.line);
        return;
      }
      const t = usual(tt, tb, e.line);
      this.conv(tt, t, e.line);
      this.emitAs(e.b, t);
      this.arith(bop, t, e.line);
      this.conv(t, tt, e.line);
    };
    if (e.a.k === "id") {
      const s = this.lookup(e.a.name, e.line);
      if (s.kind !== "local") this.err(e.line, `assignment to the static constant ${e.a.name} (statics are compile-time constants here)`);
      if (bop !== null) c.localGet(s.idx);
      rhs();
      if (value) c.localTee(s.idx);
      else c.localSet(s.idx);
      return tt;
    }
    if (e.a.k !== "idx") this.err(e.line, "assignment to a non-lvalue");
    const at = this.emit(e.a.a);
    if (at !== "fa" && at !== "ia" && at !== "ea") this.err(e.line, "subscript of a non-array");
    if (e.a.a.k === "id") {
      const s = this.lookup(e.a.a.name, e.line);
      if (s.kind === "const") this.err(e.line, `assignment into the constant table ${e.a.a.name}`);
    }
    const T = at === "fa" ? this.cc.fa : at === "ia" ? this.cc.ia : this.cc.need().arrayType;
    if (bop === null) {
      this.emitIndex(e.a.i);
      rhs();
    } else {
      const r = this.newLocal(at);
      const i = this.newLocal("int");
      c.localTee(r);
      this.emitIndex(e.a.i);
      c.localTee(i);
      c.localGet(r);
      c.localGet(i);
      c.arrayGet(T);
      rhs();
    }
    if (value) {
      const tmp = this.newLocal(tt);
      c.localTee(tmp);
      c.arraySet(T);
      c.localGet(tmp);
    } else c.arraySet(T);
    return tt;
  },

  incr(this: FnGen, e: Extract<Expr, { k: "inc" }>, value: boolean): CT {
    const c = this.code;
    if (e.a.k !== "id") this.err(e.line, "++/-- on a non-variable");
    const s = this.lookup(e.a.name, e.line);
    if (s.kind === "const") this.err(e.line, `++/-- on the static constant ${e.a.name} (statics are compile-time constants here)`);
    if (s.t !== "int" && s.t !== "uint") this.err(e.line, "++/-- on a non-int variable");
    if (value && !e.pre) c.localGet(s.idx);
    c.localGet(s.idx);
    c.i32Const(e.d);
    c.i32Add();
    if (value && e.pre) c.localTee(s.idx);
    else c.localSet(s.idx);
    return s.t;
  },
} satisfies ThisType<FnGen> & PartMethods;

declare module "../csubset.js" {
  interface FnGen {
    arith: (typeof fnGenOpsPart)["arith"];
    binop: (typeof fnGenOpsPart)["binop"];
    checkShiftCount: (typeof fnGenOpsPart)["checkShiftCount"];
    compare: (typeof fnGenOpsPart)["compare"];
    assign: (typeof fnGenOpsPart)["assign"];
    incr: (typeof fnGenOpsPart)["incr"];
  }
}

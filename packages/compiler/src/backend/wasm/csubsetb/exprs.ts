/* FnGen part: expressions as values, conditions and effects, and array
 * indexes.
 *
 * Installed on FnGen.prototype by installPart (csubset.ts). */
import type { CT, Expr } from "./ast.js";
import { isInt, is64 } from "./codegen-support.js";
import type { FnGen } from "../csubset.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fnGenExprsPart = {
  /** Pushes an i32 that is nonzero exactly when `e` is true. */
  cond(this: FnGen, e: Expr): void {
    const t = this.emit(e);
    const c = this.code;
    if (t === "int" || t === "uint") return;
    if (is64(t)) {
      c.i64Eqz();
      c.i32Eqz();
      return;
    }
    if (t === "double") {
      c.f64Const(0);
      c.f64Ne();
      return;
    }
    this.err(e.line, "an array as a condition");
  },

  /** A 0/1 truth value. */
  truth(e: Expr): void {
    this.cond(e);
    const t = this.typeOf(e);
    if (t === "int" || t === "uint") {
      this.code.i32Eqz();
      this.code.i32Eqz();
    }
  },

  /** Evaluates `e` for its effects only. */
  effect(e: Expr): void {
    if (e.k === "asg") {
      this.assign(e, false);
      return;
    }
    if (e.k === "inc") {
      this.incr(e, false);
      return;
    }
    if (e.k === "comma") {
      this.effect(e.a);
      this.effect(e.b);
      return;
    }
    this.emit(e);
    this.code.drop();
  },

  /** Emits `e`, returning its C type. */
  emit(this: FnGen, e: Expr): CT {
    const c = this.code;
    switch (e.k) {
      case "num":
        this.constPush(e.t, e.v);
        return e.t;
      case "lim":
        if (e.v === "inf") c.f64Const(Infinity);
        else {
          c.i64Const(e.v === "snan" ? 0x7ff4000000000000n : 0x7ff8000000000000n);
          c.f64ReinterpretI64();
        }
        return "double";
      case "id": {
        const s = this.lookup(e.name, e.line);
        if (s.kind === "local") {
          c.localGet(s.idx);
          return s.t;
        }
        if (s.c.vals !== undefined) {
          c.globalGet(this.cc.tableGlobal(s.c));
          return s.c.t === "double" ? "fa" : "ia";
        }
        this.constPush(s.c.t, s.c.v!);
        return s.c.t;
      }
      case "comma":
        this.effect(e.a);
        return this.emit(e.b);
      case "asg":
        return this.assign(e, true);
      case "inc":
        return this.incr(e, true);
      case "cast": {
        this.emitAs(e.a, e.t);
        return e.t;
      }
      case "bitcast": {
        const from = this.emit(e.a);
        if (e.t === "u64" && from === "double") c.i64ReinterpretF64();
        else if (e.t === "double" && is64(from)) c.f64ReinterpretI64();
        else this.err(e.line, `bit_cast<${e.t}> of ${from}`);
        return e.t;
      }
      case "wrap": {
        // V8's overflowing-math.h: computed in the unsigned type, converted back
        if (e.t !== "int") this.err(e.line, "wraparound helper over a non-int32");
        if (e.op === "neg") {
          if (e.args.length !== 1) this.err(e.line, "NegateWithWraparound takes one argument");
          c.i32Const(0);
          this.emitAs(e.args[0]!, "int");
          c.i32Sub();
        } else {
          if (e.args.length !== 2) this.err(e.line, "SubWithWraparound takes two arguments");
          this.emitAs(e.args[0]!, "int");
          this.emitAs(e.args[1]!, "int");
          c.i32Sub();
        }
        return "int";
      }
      case "idx": {
        const at = this.emit(e.a);
        if (at === "ea") {
          const x = this.cc.need();
          this.emitIndex(e.i);
          if (x.packed) c.arrayGetU(x.arrayType);
          else c.arrayGet(x.arrayType);
          return "el";
        }
        if (at !== "fa" && at !== "ia") this.err(e.line, "subscript of a non-array");
        this.emitIndex(e.i);
        c.arrayGet(at === "fa" ? this.cc.fa : this.cc.ia);
        return at === "fa" ? "double" : "int";
      }
      case "cond": {
        const t = this.typeOf(e);
        this.cond(e.c);
        c.ifResult(this.cc.valType(t));
        this.emitAs(e.a, t);
        c.else_();
        this.emitAs(e.b, t);
        c.end();
        return t;
      }
      case "call":
        return this.call(e);
      case "un": {
        if (e.op === "!") {
          this.cond(e.a);
          c.i32Eqz();
          return "int";
        }
        const t = this.typeOf(e.a);
        if (e.op === "+") return this.emit(e.a);
        if (e.op === "-") {
          if (t === "double") {
            this.emit(e.a);
            c.f64Neg();
            return t;
          }
          if (!isInt(t)) this.err(e.line, "negation of an array");
          this.constPush(t, 0);
          this.emit(e.a);
          if (is64(t)) c.i64Sub();
          else c.i32Sub();
          return t;
        }
        // ~
        if (!isInt(t)) this.err(e.line, "~ of a non-integer");
        this.emit(e.a);
        this.constPush(t, -1);
        if (is64(t)) c.i64Xor();
        else c.i32Xor();
        return t;
      }
      case "bin":
        return this.binop(e);
    }
  },

  emitIndex(this: FnGen, i: Expr): void {
    const t = this.emit(i);
    if (t !== "int" && t !== "uint") this.err(i.line, "a non-int subscript");
  },
} satisfies ThisType<FnGen> & PartMethods;

declare module "../csubset.js" {
  interface FnGen {
    cond: (typeof fnGenExprsPart)["cond"];
    truth: (typeof fnGenExprsPart)["truth"];
    effect: (typeof fnGenExprsPart)["effect"];
    emit: (typeof fnGenExprsPart)["emit"];
    emitIndex: (typeof fnGenExprsPart)["emitIndex"];
  }
}

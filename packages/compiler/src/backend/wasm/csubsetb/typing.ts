/* FnGen part: the C type of an expression, conversions between the
 * subset's types, and constants.
 *
 * Installed on FnGen.prototype by installPart (csubset.ts). */
import type { CT, Expr } from "./ast.js";
import { isInt, is64, isUnsigned, usual } from "./codegen-support.js";
import type { FnGen } from "../csubset.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fnGenTypingPart = {
  /* ── expressions ── */

  typeOf(e: Expr): CT {
    switch (e.k) {
      case "num":
        return e.t;
      case "lim":
        return "double";
      case "id": {
        const s = this.lookup(e.name, e.line);
        if (s.kind === "local") return s.t;
        if (s.c.vals !== undefined) return s.c.t === "double" ? "fa" : "ia";
        return s.c.t;
      }
      case "bin":
        if (["==", "!=", "<", ">", "<=", ">=", "&&", "||"].includes(e.op)) return "int";
        if (e.op === "<<" || e.op === ">>") return this.typeOf(e.a);
        return usual(this.typeOf(e.a), this.typeOf(e.b), e.line);
      case "un":
        if (e.op === "!") return "int";
        return this.typeOf(e.a);
      case "asg":
      case "inc":
        return this.typeOf(e.a);
      case "cond": {
        const a = this.typeOf(e.a);
        const b = this.typeOf(e.b);
        return a === b ? a : usual(a, b, e.line);
      }
      case "call": {
        if (e.name === "fabs" || e.name === "sqrt" || e.name === "floor") return "double";
        if (e.name === "ea_new") return "ea";
        if (e.name === "ia_new") return "ia";
        if (e.name === "ea_copy" || e.name === "sort_threw" || e.name === "ia_len") return "int";
        const ext = this.cc.ext?.externs[e.name];
        if (ext !== undefined) return ext.ret;
        const f = this.unit.funcs.get(e.name);
        if (f === undefined) return this.err(e.line, `unknown function ${e.name}`);
        return f.ret;
      }
      case "idx": {
        const a = this.typeOf(e.a);
        if (a === "fa") return "double";
        if (a === "ia") return "int";
        if (a === "ea") return "el";
        return this.err(e.line, "subscript of a non-array");
      }
      case "cast":
      case "bitcast":
      case "wrap":
        return e.t;
      case "comma":
        return this.typeOf(e.b);
    }
  },

  /** Converts the value on the stack from `from` to `to` (C11 6.3.1). */
  conv(this: FnGen, from: CT, to: CT, line: number): void {
    const c = this.code;
    if (from === to) return;
    if (to === "double") {
      if (from === "int") c.f64ConvertI32S();
      else if (from === "uint") c.f64ConvertI32U();
      else if (from === "i64") c.f64ConvertI64S();
      else if (from === "u64") c.f64ConvertI64U();
      else this.err(line, `conversion of ${from} to double`);
      return;
    }
    if (from === "double") {
      if (to === "int") c.i32TruncF64S();
      else if (to === "uint") c.i32TruncF64U();
      else if (to === "i64") c.i64TruncF64S();
      else if (to === "u64") c.i64TruncF64U();
      else this.err(line, `conversion of double to ${to}`);
      return;
    }
    if (!isInt(from) || !isInt(to)) this.err(line, `conversion of ${from} to ${to}`);
    if (is64(from) && !is64(to)) c.i32WrapI64();
    else if (!is64(from) && is64(to)) {
      if (isUnsigned(from)) c.i64ExtendI32U();
      else c.i64ExtendI32S();
    }
  },

  emitAs(e: Expr, to: CT): void {
    const t = this.emit(e);
    this.conv(t, to, e.line);
  },

  constPush(t: CT, v: number | bigint): void {
    const c = this.code;
    if (t === "double") c.f64Const(Number(v));
    else if (t === "int" || t === "uint") c.i32Const(Number(BigInt.asIntN(32, BigInt(v))));
    else c.i64Const(BigInt.asIntN(64, BigInt(v)));
  },

  /** The value of an integer constant expression this subset can see through:
   * a literal, a static const scalar, unary minus, + - *. Null otherwise. */
  constInt(e: Expr): bigint | null {
    if (e.k === "num") return typeof e.v === "bigint" ? e.v : Number.isInteger(e.v) && e.t !== "double" ? BigInt(e.v) : null;
    if (e.k === "id") {
      const s = this.lookup(e.name, e.line);
      if (s.kind === "const" && s.c.v !== undefined && s.c.t !== "double") return BigInt(s.c.v);
      return null;
    }
    if (e.k === "un" && e.op === "-") {
      const a = this.constInt(e.a);
      return a === null ? null : -a;
    }
    if (e.k === "bin" && (e.op === "+" || e.op === "-" || e.op === "*")) {
      const a = this.constInt(e.a);
      const b = this.constInt(e.b);
      if (a === null || b === null) return null;
      return e.op === "+" ? a + b : e.op === "-" ? a - b : a * b;
    }
    return null;
  },
} satisfies ThisType<FnGen> & PartMethods;

declare module "../csubset.js" {
  interface FnGen {
    typeOf: (typeof fnGenTypingPart)["typeOf"];
    conv: (typeof fnGenTypingPart)["conv"];
    emitAs: (typeof fnGenTypingPart)["emitAs"];
    constPush: (typeof fnGenTypingPart)["constPush"];
    constInt: (typeof fnGenTypingPart)["constInt"];
  }
}

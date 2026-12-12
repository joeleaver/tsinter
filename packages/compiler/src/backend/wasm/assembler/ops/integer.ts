/* Assembler part: integer lowering (perf unit P1, i32.ts). Which
 * bindings live in i32 slots, an expression's exact-integer range,
 * and the i32 forms of int32-proven values, ToInt32, the bitwise
 * operators and `.length`.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrExpr } from "../../../../ir/nodes.js";
import { F64, I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { exprRange, inInt32, type Range } from "../../i32.js";
import { NO_I32 } from "../consts/env-flags.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const opsIntegerPart = {
  /* ── integer lowering (perf unit P1, i32.ts) ─────────────────────── */

  /** Is this binding (a local of the current function, or a global) held
   * in an i32 slot? */
  isI32Binding(localId: string): boolean {
    return this.fn.i32Locals.has(localId) || this.i32Plan.globals.has(localId);
  },

  /** The expression's exact-integer range (i32.ts), or null. */
  rangeOf(e: WExpr): Range | null {
    if (NO_I32) return null;
    return exprRange(e as IrExpr, this.i32Lookup);
  },

  /** Emits an f64 expression proven int32-valued (rangeOf within int32)
   * as that same value in an i32. */
  walkI32Exact(e: WExpr): void {
    const code = this.fn.code;
    const r = this.rangeOf(e);
    if (!inInt32(r)) throw new Error(`wasm emitter bug: walkI32Exact on an expression not proven int32 (${e.kind})`);
    switch (e.kind) {
      case "numLit":
        code.i32Const(e.value);
        return;
      case "varRef":
        if (this.isI32Binding(e.localId)) {
          const g = this.globalById.get(e.localId);
          if (g !== undefined) code.globalGet(this.globalIndex(g, e.loc));
          else code.localGet(this.localIndex(e.localId));
          return;
        }
        break;
      case "assignExpr":
        if (this.isI32Binding(e.localId)) {
          this.walkI32Exact(e.value);
          this.bindingSetValue(e.localId, e.loc, false, true);
          return;
        }
        break;
      case "ternary":
        this.walkCond(e.cond);
        this.openIfResult(I32);
        this.walkI32Exact(e.then);
        code.else_();
        this.walkI32Exact(e.else_);
        this.close();
        return;
      case "arrIntrinsic":
      case "strIntrinsic":
        if (e.method === "length" && this.emitLengthI32(e)) return;
        break;
      case "unary":
        if (e.op === "~") {
          this.walkI32(e.operand);
          code.i32Const(-1);
          code.i32Xor();
          return;
        }
        if (e.op === "-" && inInt32(this.rangeOf(e.operand))) {
          code.i32Const(0);
          this.walkI32Exact(e.operand);
          code.i32Sub();
          return;
        }
        break;
      case "bin":
        switch (e.op) {
          case "&":
          case "|":
          case "^":
          case "<<":
          case ">>":
          case ">>>":
            this.emitBitwiseI32(e);
            return;
          case "+":
          case "-":
          case "*":
          case "%":
            if (inInt32(this.rangeOf(e.left)) && inInt32(this.rangeOf(e.right))) {
              // The exact result is an int32 (its range): no wrap.
              this.walkI32Exact(e.left);
              this.walkI32Exact(e.right);
              if (e.op === "+") code.i32Add();
              else if (e.op === "-") code.i32Sub();
              else if (e.op === "*") code.i32Mul();
              else code.i32RemS(); // dividend ≥ 0, divisor ≥ 1 (the range)
              return;
            }
            break;
          default:
            break;
        }
        break;
      default:
        break;
    }
    // Any other int32-valued expression: its f64 truncates exactly.
    this.walkExpr(e);
    code.i32TruncSatF64S();
  },

  /** Emits ToInt32 of an f64 expression as an i32 (a bitwise operand). */
  walkI32(e: WExpr): void {
    const code = this.fn.code;
    const r = this.rangeOf(e);
    if (inInt32(r)) {
      this.walkI32Exact(e);
      return;
    }
    if (e.kind === "bin" && !NO_I32) {
      if (e.op === "&" || e.op === "|" || e.op === "^" || e.op === "<<" || e.op === ">>" || e.op === ">>>") {
        // the result's bits ARE its ToInt32 (>>>'s uint32 included)
        this.emitBitwiseI32(e);
        return;
      }
      if ((e.op === "+" || e.op === "-" || e.op === "*") && r !== null) {
        // Integer operands and an exact (≤ 2^53) result: ToInt32 of the
        // sum/difference/product is the wrapping i32 operation on the
        // operands' ToInt32 (arithmetic mod 2^32).
        this.walkI32(e.left);
        this.walkI32(e.right);
        if (e.op === "+") code.i32Add();
        else if (e.op === "-") code.i32Sub();
        else code.i32Mul();
        return;
      }
    }
    if (e.kind === "unary" && e.op === "~" && !NO_I32) {
      this.walkI32(e.operand);
      code.i32Const(-1);
      code.i32Xor();
      return;
    }
    this.walkExpr(e);
    this.emitToInt32();
  },

  /** ToInt32 of the f64 on the stack, inline: |x| < 2^63 (NaN fails)
   * truncates through i64 and wraps — exactly ToInt32's modular
   * truncation; anything else takes %w.toInt32. */
  emitToInt32(): void {
    const code = this.fn.code;
    if (NO_I32) {
      code.call(this.toInt32Helper());
      return;
    }
    const x = this.acquireScratch(F64);
    code.localTee(x);
    code.f64Abs();
    code.f64Const(9223372036854775808);
    code.f64Lt();
    this.openIfResult(I32);
    code.localGet(x);
    code.i64TruncSatF64S();
    code.i32WrapI64();
    code.else_();
    code.localGet(x);
    code.call(this.toInt32Helper());
    this.close();
    this.releaseScratch(F64, x);
  },

  /** A bitwise operator over its operands' ToInt32, as an i32 (the bits;
   * `>>>`'s are its uint32 value's). */
  emitBitwiseI32(e: Extract<IrExpr, { kind: "bin" }>): void {
    const code = this.fn.code;
    this.walkI32(e.left);
    this.walkI32(e.right);
    if (e.op === "&") code.i32And();
    else if (e.op === "|") code.i32Or();
    else if (e.op === "^") code.i32Xor();
    else if (e.op === "<<") code.i32Shl();
    else if (e.op === ">>") code.i32ShrS();
    else code.i32ShrU();
  },

  /** `.length` of an array or string as an i32 (no f64 round trip). */
  emitLengthI32(e: WExpr): boolean {
    const code = this.fn.code;
    if (e.kind === "arrIntrinsic") {
      const rt = e.receiver.type;
      if (rt.kind !== "array") return false;
      const info = this.vecInfoFor(rt, e.loc);
      if (info === null) return false;
      if (this.undefSlots) this.emitMarkedRecvCheck(e);
      this.walkExpr(e.receiver);
      code.structGet(info.struct, 0);
      return true;
    }
    if (e.kind === "strIntrinsic") {
      if (this.undefSlots) this.emitMarkedRecvCheck(e);
      this.emitStrValueLength(e.receiver);
      return true;
    }
    return false;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    isI32Binding: (typeof opsIntegerPart)["isI32Binding"];
    rangeOf: (typeof opsIntegerPart)["rangeOf"];
    walkI32Exact: (typeof opsIntegerPart)["walkI32Exact"];
    walkI32: (typeof opsIntegerPart)["walkI32"];
    emitToInt32: (typeof opsIntegerPart)["emitToInt32"];
    emitBitwiseI32: (typeof opsIntegerPart)["emitBitwiseI32"];
    emitLengthI32: (typeof opsIntegerPart)["emitLengthI32"];
  }
}

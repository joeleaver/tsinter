/* LlhttpBuilder part: the C-subset interpreter's expressions: the 64-bit
 * test, an expression as i32 or i64, the calls (llparse's and the c_*
 * helpers'), a match blob's offset and the right side of an assignment.
 *
 * Installed on LlhttpBuilder.prototype by installPart (http-llhttp.ts). */
import { I32, I64 } from "../module.js";
import { LL_HELPERS, type LlExpr } from "../llhttp-tables.js";
import { SPAN_CB } from "./constants.js";
import type { LlhttpBuilder } from "../http-llhttp.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const llExprsPart = {
  /** Is this expression 64-bit (content_length involved)? */
  is64(e: LlExpr): boolean {
    switch (e[0]) {
      case "f":
        return e[1] === "content_length";
      case "n64":
        return true;
      case "l":
        return e[1] === "need";
      case "bin":
        return this.is64(e[2] as LlExpr) || this.is64(e[3] as LlExpr);
      default:
        return false;
    }
  },

  /** Emit `e` as i32 (or as i64 when `as64`, widening an i32 operand the
   * way C's usual conversions do: an int sign-extends). */
  ex(e: LlExpr, as64 = false): void {
    const c = this.c!;
    const P = this.L["P"]!;
    const widen = (): void => {
      if (as64) c.i64ExtendI32S();
    };
    switch (e[0]) {
      case "n":
        if (as64) c.i64Const(BigInt(e[1] as number));
        else c.i32Const(e[1] as number);
        return;
      case "n64": {
        const v = BigInt(e[1] as string);
        c.i64Const(BigInt.asIntN(64, v));
        if (!as64) c.i32WrapI64();
        return;
      }
      case "p":
        c.localGet(this.L["p"]!);
        widen();
        return;
      case "endp":
        c.localGet(this.L["endp"]!);
        widen();
        return;
      case "null":
        c.i32Const(-1);
        return;
      case "byte":
        c.localGet(this.L["buf"]!);
        c.localGet(this.L["p"]!);
        c.arrayGetU(this.deps.bufType());
        widen();
        return;
      case "tbl": {
        c.globalGet(this.tableGlobal());
        c.i32Const(this.curTable * 256);
        this.ex(e[1] as LlExpr);
        c.i32Add();
        c.arrayGetU(this.i8Arr);
        widen();
        return;
      }
      case "f": {
        const name = e[1] as string;
        c.localGet(P);
        c.structGet(this.PT, this.fieldIdx(name));
        if (name === "content_length") {
          if (!as64) c.i32WrapI64();
        } else widen();
        return;
      }
      case "l": {
        const name = e[1] as string;
        const idx = this.L[name];
        if (idx === undefined) throw new Error(`llhttp: local ${name}`);
        c.localGet(idx);
        if (name === "need") {
          if (!as64) c.i32WrapI64();
        } else widen();
        return;
      }
      case "m": {
        const which = e[2] as string;
        c.localGet(which === "status" ? this.L["mss"]! : this.L["msc"]!);
        widen();
        return;
      }
      case "?:": {
        this.ex(e[1] as LlExpr);
        c.ifResult(as64 ? I64 : I32);
        this.ex(e[2] as LlExpr, as64);
        c.else_();
        this.ex(e[3] as LlExpr, as64);
        c.end();
        return;
      }
      case "un": {
        const op = e[1] as string;
        if (op === "-") {
          if (as64) {
            c.i64Const(0n);
            this.ex(e[2] as LlExpr, true);
            c.i64Sub();
          } else {
            c.i32Const(0);
            this.ex(e[2] as LlExpr);
            c.i32Sub();
          }
          return;
        }
        throw new Error(`llhttp: unary ${op}`);
      }
      case "bin": {
        const op = e[1] as string;
        const a = e[2] as LlExpr;
        const b = e[3] as LlExpr;
        const wide = this.is64(a) || this.is64(b);
        if (["==", "!=", "<", ">", "<=", ">="].includes(op)) {
          // C compares in the common type: unsigned 64 when either side is
          // content_length (uint64_t), else int (every narrow field
          // promotes to int).
          this.ex(a, wide);
          this.ex(b, wide);
          if (wide) {
            if (op === "==") c.i64Eq();
            else if (op === "!=") c.i64Ne();
            else if (op === "<") c.i64LtU();
            else if (op === ">") c.i64GtU();
            else if (op === "<=") c.i64LeU();
            else c.i64GeU();
          } else {
            if (op === "==") c.i32Eq();
            else if (op === "!=") c.i32Ne();
            else if (op === "<") c.i32LtS();
            else if (op === ">") c.i32GtS();
            else if (op === "<=") c.i32LeS();
            else c.i32GeS();
          }
          if (as64) c.i64ExtendI32U();
          return;
        }
        if (op === "&&" || op === "||") {
          this.ex(a);
          c.ifResult(I32);
          if (op === "&&") {
            this.ex(b);
            c.i32Const(0);
            c.i32Ne();
            c.else_();
            c.i32Const(0);
          } else {
            c.i32Const(1);
            c.else_();
            this.ex(b);
            c.i32Const(0);
            c.i32Ne();
          }
          c.end();
          if (as64) c.i64ExtendI32U();
          return;
        }
        const w = wide || as64;
        this.ex(a, w);
        this.ex(b, w);
        if (w) {
          if (op === "+") c.i64Add();
          else if (op === "-") c.i64Sub();
          else if (op === "*") c.i64Mul();
          else if (op === "/") c.i64DivU();
          else if (op === "&") c.i64And();
          else if (op === "|") c.i64Or();
          else throw new Error(`llhttp: binop ${op}`);
          if (!as64) c.i32WrapI64();
        } else {
          if (op === "+") c.i32Add();
          else if (op === "-") c.i32Sub();
          else if (op === "*") c.i32Mul();
          else if (op === "/") c.i32DivS();
          else if (op === "&") c.i32And();
          else if (op === "|") c.i32Or();
          else throw new Error(`llhttp: binop ${op}`);
        }
        return;
      }
      case "call":
        this.callExpr(e);
        widen();
        return;
      case "state":
        c.i32Const(e[1] as number);
        widen();
        return;
      default:
        throw new Error(`llhttp: expression ${String(e[0])}`);
    }
  },

  callExpr(e: LlExpr): void {
    const c = this.c!;
    const name = e[1] as string;
    const args = e[2] as LlExpr[];
    const P = this.L["P"]!;
    if (name.startsWith("llhttp__internal__c_")) {
      const h = this.helper(name);
      c.localGet(P);
      if (LL_HELPERS[name]!.match) this.ex(args[3]!);
      c.call(h);
      return;
    }
    if (name.startsWith("llparse__match_sequence_")) {
      const mode = name === "llparse__match_sequence_id" ? 0 : name === "llparse__match_sequence_to_lower" ? 1 : 2;
      const blob = (args[3] as LlExpr)[1] as number;
      const len = (args[4] as LlExpr)[1] as number;
      c.localGet(P);
      c.localGet(this.L["buf"]!);
      c.localGet(this.L["p"]!);
      c.localGet(this.L["endp"]!);
      c.i32Const(this.blobOff(blob));
      c.i32Const(len);
      c.i32Const(mode);
      c.call(this.matchSeqFn());
      return;
    }
    if (name === "llhttp__before_headers_complete") {
      c.localGet(P);
      c.call(this.beforeHeadersCompleteFn());
      return;
    }
    if (name === "llhttp__after_headers_complete") {
      c.localGet(P);
      c.call(this.afterHeadersCompleteFn());
      return;
    }
    if (name === "llhttp__after_message_complete") {
      c.localGet(P);
      c.call(this.afterMessageCompleteFn());
      return;
    }
    if (SPAN_CB[name] !== undefined) {
      // (st, start, p)
      const cb = this.deps.spanCb(name);
      if (cb === null) {
        c.i32Const(0);
        return;
      }
      c.localGet(P);
      c.localGet(this.L["buf"]!);
      this.ex(args[1]!);
      this.ex(args[2]!);
      c.call(cb);
      return;
    }
    if (name.startsWith("llhttp__on_")) {
      const cb = this.deps.plainCb(name);
      if (cb === null) {
        c.i32Const(0);
        return;
      }
      c.localGet(P);
      c.call(cb);
      return;
    }
    throw new Error(`llhttp: call ${name}`);
  },

  blobOff(i: number): number {
    this.blobGlobal();
    return this.blobOffsets[i]!;
  },

  /** The right side of a plain assignment: the pointer-ish and string
   * values have their own encodings. */
  rvalue(e: LlExpr, wide: boolean): void {
    const c = this.c!;
    switch (e[0]) {
      case "s":
        this.deps.pushStrLit(c, e[1] as string);
        return;
      case "fnref": {
        const id = SPAN_CB[e[1] as string];
        if (id === undefined) throw new Error(`llhttp: fnref ${String(e[1])}`);
        c.i32Const(id);
        return;
      }
      default:
        this.ex(e, wide);
    }
  },
} satisfies ThisType<LlhttpBuilder> & PartMethods;

declare module "../http-llhttp.js" {
  interface LlhttpBuilder {
    is64: (typeof llExprsPart)["is64"];
    ex: (typeof llExprsPart)["ex"];
    callExpr: (typeof llExprsPart)["callExpr"];
    blobOff: (typeof llExprsPart)["blobOff"];
    rvalue: (typeof llExprsPart)["rvalue"];
  }
}

/* Assembler part: the big.* libCalls (bigint.ts): operands in order,
 * then the helper.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { emptyUse } from "../../../../ir/empty-use.js";
import { F64, I64 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { emitBigRel } from "../code-helpers.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const opsBigintLibcallPart = {
  /** An operator's two bigints, on the stack, tested for their slot's
   * undefined where the lowering marked it (ir/empty-use.ts's undefMix):
   * V8's TypeError where one is undefined, the named fence where both
   * are. */
  emitBigMix(e: Extract<WExpr, { kind: "libCall" }>): void {
    const fence = emptyUse(e).undefMix;
    if (fence === undefined) return;
    const code = this.fn.code;
    const ref = this.big.bigRef();
    const l = this.acquireScratch(ref);
    const r = this.acquireScratch(ref);
    const empty = (local: number): void => {
      code.localGet(local);
      code.refIsNull();
    };
    code.localSet(r);
    code.localSet(l);
    empty(l);
    empty(r);
    code.i32Or();
    this.openIf();
    empty(l);
    empty(r);
    code.i32And();
    this.openIf();
    this.emitFenceFatalLit(fence);
    this.close();
    this.emitTypeErrorThunk("Cannot mix BigInt and other types, use explicit conversions");
    this.close();
    code.localGet(l);
    code.localGet(r);
    this.releaseScratch(ref, r);
    this.releaseScratch(ref, l);
  },

  /** The big.* libCalls (bigint.ts): operands in order, then the helper;
   * the throwing ones run the pending check. */
  emitBigLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!e.fn.startsWith("big.")) return false;
    const code = this.fn.code;
    const big = this.big;
    const args = (): void => {
      for (const a of e.args) this.walkExpr(a);
      this.emitBigMix(e);
    };
    const strArg = (i: number): string => {
      const a = e.args[i];
      if (a?.kind !== "strLit") throw new Error(`emitter bug: ${e.fn} argument ${i} is not a string literal`);
      return a.value;
    };
    const call = (idx: number, throws: boolean): true => {
      code.call(idx);
      if (throws) this.emitPendingCheck();
      return true;
    };
    switch (e.fn) {
      case "big.lit":
        code.globalGet(big.literal(BigInt(strArg(0))));
        return true;
      case "big.add":
      case "big.sub":
      case "big.mul":
        args();
        return call(big.arith(e.fn === "big.add" ? "add" : e.fn === "big.sub" ? "sub" : "mul"), e.fn === "big.mul");
      case "big.div":
      case "big.rem":
        args();
        return call(big.divRem(e.fn === "big.div" ? "div" : "rem"), true);
      case "big.pow":
        args();
        return call(big.pow(), true);
      case "big.and":
      case "big.or":
      case "big.xor":
        args();
        return call(big.bitop(e.fn === "big.and" ? 0 : e.fn === "big.or" ? 1 : 2), false);
      case "big.shl":
      case "big.sar":
        args();
        return call(big.shift(e.fn === "big.shl"), true);
      case "big.ushr":
        // both operands evaluate, then V8's TypeError
        args();
        code.drop();
        code.drop();
        this.emitSetCellError(code, "%TypeError", "TypeError", (c) => this.pushStrLitInto(c, "BigInts have no unsigned right shift, use >> instead"), null);
        this.emitUnwind();
        code.refNull(big.bigType);
        return true;
      case "big.neg":
        args();
        return call(big.neg(), false);
      case "big.not":
        args();
        return call(big.not(), false);
      case "big.eq":
        args();
        return call(big.eq(), false);
      case "big.cmp":
      case "big.cmpNum":
      case "big.numCmp": {
        const rel = strArg(2);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        let flip = false;
        if (e.fn === "big.numCmp") {
          // (number, bigint): evaluated in order, compared with the
          // relation mirrored
          const n = this.acquireScratch(F64);
          const b = this.acquireScratch(big.bigRef());
          code.localSet(b);
          code.localSet(n);
          code.localGet(b);
          code.localGet(n);
          this.releaseScratch(big.bigRef(), b);
          this.releaseScratch(F64, n);
          flip = true;
        }
        code.call(e.fn === "big.cmp" ? big.cmp() : big.cmpF64());
        // the order (-1/0/1, or 2 unordered) against the relation
        const r = flip ? ({ "<": ">", "<=": ">=", ">": "<", ">=": "<=" } as Record<string, string>)[rel]! : rel;
        emitBigRel(code, r);
        return true;
      }
      case "big.eqNum":
        args();
        code.call(big.cmpF64());
        code.i32Eqz();
        return true;
      case "big.truthy":
        args();
        return call(big.truthy(), false);
      case "big.toStr":
        args();
        code.i32Const(10);
        return call(big.toStr(), false);
      case "big.inspect":
        args();
        return call(big.inspect(), false);
      case "big.toStrRadix":
        args();
        return call(big.toStrRadix(), true);
      case "big.toLocale":
        args();
        return call(big.toStr(true), false);
      case "big.toNum":
        args();
        return call(big.toF64(), false);
      case "big.fromNum":
        args();
        return call(big.fromF64(), true);
      case "big.fromStr":
        args();
        return call(big.fromStr(), true);
      case "big.asIntN":
      case "big.asUintN":
        args();
        return call(big.asN(e.fn === "big.asIntN" ? 1 : 0), true);
      case "big.bufRead": {
        // (bytes, offset, kind): readDouble's 8-byte bounds ladder over raw bits
        const kind = strArg(2);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.call(this.bytesB.readNumFloatHelper(kind.endsWith("le") ? "f64le" : "f64be", true));
        this.emitPendingCheck();
        return call(big.fromBits(kind.startsWith("i")), false);
      }
      case "big.bufWrite": {
        // (bytes, value, offset, kind): both arguments evaluate, then the
        // value's range (Node's checkInt), then the bounds
        const kind = strArg(3);
        const recv = this.acquireScratch(this.bytesB.bytesRef());
        const off = this.acquireScratch(F64);
        const bits = this.acquireScratch(I64);
        this.walkExpr(e.args[0]!);
        code.localSet(recv);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.localSet(off);
        code.call(big.toBitsChecked(kind.startsWith("i")));
        code.localSet(bits);
        this.emitPendingCheck();
        code.localGet(recv);
        code.localGet(bits);
        code.localGet(off);
        code.call(this.bytesB.writeNumFloatHelper(kind.endsWith("le") ? "f64le" : "f64be", true));
        this.releaseScratch(I64, bits);
        this.releaseScratch(F64, off);
        this.releaseScratch(this.bytesB.bytesRef(), recv);
        this.emitPendingCheck();
        return true;
      }
      case "big.dvGet": {
        // (bytes, offset, le, "u" | "i"): getFloat64's DataView ladder
        const signed = strArg(3) === "i";
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.call(this.bytesB.dvGetFloatHelper("dvGetFloat64", true));
        this.emitPendingCheck();
        return call(big.fromBits(signed), false);
      }
      case "big.dvSet": {
        // (bytes, offset, value, le): ToBigUint64 wraps, then setFloat64's ladder
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.call(big.toBitsWrap());
        this.walkExpr(e.args[3]!);
        code.call(this.bytesB.dvSetFloatHelper("dvSetFloat64", true));
        this.emitPendingCheck();
        return true;
      }
      default:
        return false;
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitBigLibCall: (typeof opsBigintLibcallPart)["emitBigLibCall"];
    emitBigMix: (typeof opsBigintLibcallPart)["emitBigMix"];
  }
}

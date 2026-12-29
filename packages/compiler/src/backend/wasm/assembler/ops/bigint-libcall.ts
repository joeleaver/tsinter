/* Assembler part: the big.* libCalls (bigint.ts): operands in order,
 * then the helper.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { F64, I32, I64 } from "../../module.js";
import type { Code } from "../../code.js";
import type { WExpr } from "../../smb/wir.js";
import { emitBigRel } from "../code-helpers.js";
import { MISSING_TO_BIGINT_MSG, MIXED_BIGINT_MSG } from "../../bigintb/layout.js";
import { readMissing } from "../undef/present.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** Does ToIndex take the double in local `n` (else it throws a RangeError)? */
function emitIsIndex(code: Code, n: number): void {
  code.localGet(n);
  code.f64Const(-1);
  code.f64Le();
  code.localGet(n);
  code.f64Const(2 ** 53 - 1);
  code.f64Gt();
  code.i32Or();
  code.i32Eqz();
}

export const opsBigintLibcallPart = {
  /** BigInt.asIntN's and asUintN's operands stand on the stack and stay
   * there. For a missing value the helper throws, once ToIndex took the
   * width: without the shared checks emitMissingGate decides about it here. */
  emitAsNGate(): void {
    const code = this.fn.code;
    const big = this.big.bigRef();
    const value = this.acquireScratch(big);
    const width = this.acquireScratch(F64);
    code.localSet(value);
    code.localSet(width);
    code.localGet(value);
    code.refIsNull();
    this.openIf();
    emitIsIndex(code, width);
    this.openIf();
    // No bit of the value is asked for: 0n, whatever it is.
    code.localGet(width);
    code.f64Trunc();
    code.f64Const(0);
    code.f64Eq();
    if (this.fn.missingCaught) {
      code.globalGet(this.exc().kindG);
      code.i32And();
    }
    this.openIf();
    code.globalGet(this.big.literal(0n));
    code.localSet(value);
    code.else_();
    this.emitMissingGate(MISSING_TO_BIGINT_MSG);
    this.close();
    this.close();
    this.close();
    code.localGet(width);
    code.localGet(value);
    this.releaseScratch(F64, width);
    this.releaseScratch(big, value);
  },

  /** `x.toString(radix)`'s operands stand on the stack and stay there. The
   * helper refuses a radix out of range, and only then touches the value; the
   * early test handed a missing one on (backend/shared/missing/late-stops.ts). */
  emitRadixGate(): void {
    const code = this.fn.code;
    const big = this.big.bigRef();
    const value = this.acquireScratch(big);
    const radix = this.acquireScratch(F64);
    code.localSet(radix);
    code.localTee(value);
    code.refIsNull();
    code.localGet(radix);
    code.f64Const(2);
    code.f64Ge();
    code.i32And();
    code.localGet(radix);
    code.f64Const(37);
    code.f64Lt();
    code.i32And();
    this.openIf();
    code.call(this.missingStop(readMissing("toString")));
    code.unreachable();
    this.close();
    code.localGet(value);
    code.localGet(radix);
    this.releaseScratch(F64, radix);
    this.releaseScratch(big, value);
  },

  /** The big.* libCalls (bigint.ts): operands in order, then the helper;
   * the throwing ones run the pending check. */
  emitBigLibCall(e: Extract<WExpr, { kind: "libCall" }>): boolean {
    if (!e.fn.startsWith("big.")) return false;
    const code = this.fn.code;
    const big = this.big;
    const args = (refuses: ((right: number) => void) | null = null): void => {
      for (const a of e.args) this.walkExpr(a);
      if (e.checked !== undefined) this.emitMixedCheck(e.checked, big.bigRef(), refuses);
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
    const throwType = (message: string): void => {
      this.emitSetCellError(code, "%TypeError", "TypeError", (c) => this.pushStrLitInto(c, message), null);
      this.emitUnwind();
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
        args((right) => { // a zero divisor
          big.isZero(code, right);
        });
        return call(big.divRem(e.fn === "big.div" ? "div" : "rem"), true);
      case "big.pow":
        args((right) => { // a negative exponent, or zero
          big.isNeg(code, right);
          big.isZero(code, right);
          code.i32Or();
        });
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
        if (this.checksCalls) args();
        else for (const a of e.args) this.walkExpr(a);
        code.drop();
        code.drop();
        throwType("BigInts have no unsigned right shift, use >> instead");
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
        if (this.mayMiss.bigint === true && !this.checksCalls) this.emitRadixGate();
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
        if (this.mayMiss.bigint === true && !this.checksCalls) this.emitAsNGate();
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
        // value's range (Node's checkInt), then the bounds. A missing value
        // passes the range check, and throws after the bounds.
        const kind = strArg(3);
        const recv = this.acquireScratch(this.bytesB.bytesRef());
        const off = this.acquireScratch(F64);
        const bits = this.acquireScratch(I64);
        this.walkExpr(e.args[0]!);
        code.localSet(recv);
        this.walkExpr(e.args[1]!);
        this.walkExpr(e.args[2]!);
        code.localSet(off);
        if (this.mayMiss.bigint === true) {
          const value = this.acquireScratch(big.bigRef());
          code.localTee(value);
          code.refIsNull();
          this.openIf();
          this.emitMissingGate(MIXED_BIGINT_MSG);
          code.localGet(recv);
          code.localGet(off);
          code.call(this.bytesB.readNumFloatHelper(kind.endsWith("le") ? "f64le" : "f64be", true));
          code.drop();
          this.emitPendingCheck();
          throwType(MIXED_BIGINT_MSG);
          this.close();
          code.localGet(value);
          this.releaseScratch(big.bigRef(), value);
        }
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
        // (bytes, offset, value, le): ToIndex(offset), ToBigUint64 (which
        // wraps), then setFloat64's ladder. A missing value throws after
        // ToIndex, whose RangeError is the ladder's own.
        if (this.mayMiss.bigint !== true) {
          this.walkExpr(e.args[0]!);
          this.walkExpr(e.args[1]!);
          this.walkExpr(e.args[2]!);
          code.call(big.toBitsWrap());
          this.walkExpr(e.args[3]!);
          code.call(this.bytesB.dvSetFloatHelper("dvSetFloat64", true));
          this.emitPendingCheck();
          return true;
        }
        const off = this.acquireScratch(F64);
        const value = this.acquireScratch(big.bigRef());
        const le = this.acquireScratch(I32);
        this.walkExpr(e.args[0]!);
        this.walkExpr(e.args[1]!);
        code.localSet(off);
        this.walkExpr(e.args[2]!);
        code.localSet(value);
        this.walkExpr(e.args[3]!);
        code.localSet(le);
        code.localGet(value);
        code.refIsNull();
        this.openIfResult(I64);
        this.emitMissingGate(MISSING_TO_BIGINT_MSG);
        emitIsIndex(code, off);
        this.openIf();
        throwType(MISSING_TO_BIGINT_MSG);
        this.close();
        code.i64Const(0n);
        code.else_();
        code.localGet(value);
        code.call(big.toBitsWrap());
        this.close();
        const bits = this.acquireScratch(I64);
        code.localSet(bits);
        code.localGet(off);
        code.localGet(bits);
        code.localGet(le);
        this.releaseScratch(I64, bits);
        this.releaseScratch(I32, le);
        this.releaseScratch(big.bigRef(), value);
        this.releaseScratch(F64, off);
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
    emitRadixGate: (typeof opsBigintLibcallPart)["emitRadixGate"];
    emitAsNGate: (typeof opsBigintLibcallPart)["emitAsNGate"];
  }
}

/* Assembler part: the missing-value checks (GH #1199, SEMANTICS.md S119)
 * that backend/shared/missing/add-presence.ts and the lowering put in.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { goesOn, NUMBER_STOP, type IrType, type Missing, type SrcLoc } from "../../../../ir/nodes.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { setMissingHelper, writeMissingHelper } from "../../typed/missing-source.js";
import { MIXED_BIGINT_MSG } from "../../bigintb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** V8's message for reading a member of a missing value. */
const readMissing = (name: string): string => `Cannot read properties of undefined (reading '${name}')`;

/** What takes a missing value's place where the program goes on. */
function insteadOf({ why, type, loc }: Extract<WExpr, { kind: "present" }>): WExpr {
  if ("regex" in why) return { kind: "regexLit", pattern: why.regex, flags: why.flags, type, loc };
  if ("str" in why) return { kind: "strLit", value: why.str, type, loc };
  const count = "zeros" in why ? why.zeros : 0;
  const length: WExpr = { kind: "numLit", value: count, type: { kind: "f64" }, loc };
  switch (type.kind) {
    case "bytes":
      return { kind: "bytesNew", source: count === 0 ? null : length, bytesKind: "internal", type, loc };
    case "arraybuffer":
      return { kind: "libCall", fn: "ab.new", args: [length], type, loc };
    case "searchParams":
      return { kind: "libCall", fn: "sp.new", args: [], type, loc };
    default:
      throw new Error(`emitter bug: nothing stands for a missing ${type.kind}`);
  }
}

export const presentPart = {
  /** The value, left on the stack, after its test. */
  emitPresent(e: Extract<WExpr, { kind: "present" }>): void {
    const code = this.fn.code;
    this.walkExpr(e.value);
    const t = this.mapType(e.type, e.loc);
    if (t === null) return;
    if (t.kind !== "ref") throw new Error(`emitter bug: a missing-value check on a ${e.type.kind}`);
    const held = this.acquireScratch(t);
    code.localTee(held);
    code.refIsNull();
    this.openIf();
    if (goesOn(e.why)) {
      this.walkExpr(insteadOf(e));
      code.localSet(held);
    } else {
      this.emitMissing(e.why);
    }
    this.close();
    code.localGet(held);
    this.releaseScratch(t, held);
  },

  /** What a missing value does (the test has found one). */
  emitMissing(why: Extract<Missing, { read: string } | { text: string } | { stop: string } | { arg: string } | { after: string }>): void {
    const code = this.fn.code;
    if ("stop" in why) {
      code.call(this.undefThunk(why.stop, (c, text) => this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, text))));
      code.unreachable();
      return;
    }
    const text = "read" in why ? readMissing(why.read) : "text" in why ? why.text : "arg" in why ? why.arg : why.after;
    const errorCode = "arg" in why ? "ERR_INVALID_ARG_TYPE" : null;
    code.call(this.undefThunk(text, (c, message) =>
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, message), errorCode),
    ));
    this.emitUnwind();
  },

  /** Does what `why` says where the reference in `local` is missing. */
  emitMissingIf(local: number, why: Extract<Missing, { text: string } | { stop: string }>): void {
    const code = this.fn.code;
    code.localGet(local);
    code.refIsNull();
    this.openIf();
    this.emitMissing(why);
    this.close();
  },

  /** A record's keyed access: `obj` and `key`, and `value` for a write, left
   * on the stack once all have run and `obj` is tested. */
  emitKeyedOperands(obj: WExpr, key: WExpr, value: WExpr | null): void {
    const code = this.fn.code;
    const what = value === null ? "read" : "set";
    const t = this.mapType(obj.type, obj.loc);
    const v = value === null ? null : this.mapType(value.type, value.loc);
    if (t === null || (value !== null && v === null)) return code.unreachable();
    const [held, name] = [this.acquireScratch(t), this.acquireScratch(this.strRef)];
    const given = v === null ? -1 : this.acquireScratch(v);
    this.walkExpr(obj);
    code.localSet(held);
    this.walkExpr(key);
    code.localSet(name);
    if (value !== null) {
      this.walkExpr(value);
      code.localSet(given);
    }
    code.localGet(held);
    code.refIsNull();
    this.openIf();
    code.localGet(name);
    code.call(what === "read" ? this.undefKeyThrowHelper("undefined") : this.undefKeySetThrowHelper());
    this.emitUnwind();
    this.close();
    code.localGet(held);
    code.localGet(name);
    if (v !== null) {
      code.localGet(given);
      this.releaseScratch(v, given);
    }
    this.releaseScratch(this.strRef, name);
    this.releaseScratch(t, held);
  },

  /** An element access's test, once its operands have run: the typed array,
   * the index and, for a write, the value (`above`: 1) are on the stack and
   * left there. */
  emitElementCheck(what: "read" | "set", above: 0 | 1): void {
    const code = this.fn.code;
    const t = this.bytesB.bytesRef();
    const [held, index, value] = [this.acquireScratch(t), this.acquireScratch(F64), this.acquireScratch(F64)];
    if (above === 1) code.localSet(value);
    code.localSet(index);
    code.localTee(held);
    code.refIsNull();
    this.openIf();
    code.localGet(index);
    code.call(what === "read" ? this.undefIndexThrowHelper() : this.undefIndexSetThrowHelper());
    this.emitUnwind();
    this.close();
    code.localGet(held);
    code.localGet(index);
    if (above === 1) code.localGet(value);
    this.releaseScratch(F64, value);
    this.releaseScratch(F64, index);
    this.releaseScratch(t, held);
  },

  /** The test of what `d.set(source, offset)` takes from, both on the stack
   * and left there. */
  emitSetCheck(source: IrType, loc: SrcLoc): void {
    const code = this.fn.code;
    const t = this.mapType(source, loc)!;
    const [held, offset] = [this.acquireScratch(t), this.acquireScratch(F64)];
    code.localSet(offset);
    code.localTee(held);
    code.refIsNull();
    this.openIf();
    code.localGet(offset);
    code.call(setMissingHelper(this.bytesB));
    this.emitUnwind();
    this.close();
    code.localGet(held);
    code.localGet(offset);
    this.releaseScratch(F64, offset);
    this.releaseScratch(t, held);
  },

  /** The test of the string of `buf.write(string, offset, length)`, the four
   * on the stack and left there. */
  emitWriteCheck(): void {
    const code = this.fn.code;
    const [b, t] = [this.bytesB.bytesRef(), this.bytesB.strRefN()];
    const [buffer, held] = [this.acquireScratch(b), this.acquireScratch(t)];
    const [offset, length] = [this.acquireScratch(F64), this.acquireScratch(F64)];
    code.localSet(length);
    code.localSet(offset);
    code.localSet(held);
    code.localSet(buffer);
    code.localGet(held);
    code.refIsNull();
    this.openIf();
    code.localGet(buffer);
    code.localGet(offset);
    code.localGet(length);
    code.call(writeMissingHelper(this.bytesB));
    this.emitUnwind();
    this.close();
    code.localGet(buffer);
    code.localGet(held);
    code.localGet(offset);
    code.localGet(length);
    this.releaseScratch(F64, length);
    this.releaseScratch(F64, offset);
    this.releaseScratch(t, held);
    this.releaseScratch(b, buffer);
  },

  /** The test of `new T(buffer, offset, length)`, its four operands on the
   * stack and left there: without a buffer, those of an empty one. */
  emitViewCheck(loc: SrcLoc): void {
    const code = this.fn.code;
    const t = this.mapType({ kind: "arraybuffer" }, loc)!;
    const buffer = this.acquireScratch(t);
    const [offset, length] = [this.acquireScratch(F64), this.acquireScratch(F64)];
    const hasLength = this.acquireScratch(I32);
    code.localSet(length);
    code.localSet(hasLength);
    code.localSet(offset);
    code.localTee(buffer);
    code.refIsNull();
    this.openIf();
    code.f64Const(0);
    code.call(this.bytesB.abNewHelper());
    code.localSet(buffer);
    code.f64Const(0);
    code.localSet(offset);
    code.i32Const(0);
    code.localSet(hasLength);
    this.close();
    code.localGet(buffer);
    code.localGet(offset);
    code.localGet(hasLength);
    code.localGet(length);
    this.releaseScratch(I32, hasLength);
    this.releaseScratch(F64, length);
    this.releaseScratch(F64, offset);
    this.releaseScratch(t, buffer);
  },

  /** A bigint operator's test, both operands (type `t`) on the stack and
   * left there: `checked` lists those that may be missing. One missing is
   * V8's TypeError; both are a number in Node, a named stop here. */
  emitMixedCheck(checked: readonly number[], t: ValType): void {
    const code = this.fn.code;
    const right = this.acquireScratch(t);
    const left = this.acquireScratch(t);
    const missing = (i: number): void => {
      code.localGet(i === 0 ? left : right);
      code.refIsNull();
    };
    code.localSet(right);
    code.localSet(left);
    missing(checked[0]!);
    if (checked.length === 2) {
      missing(1);
      code.i32Or();
    }
    this.openIf();
    if (checked.length === 2) {
      missing(0);
      missing(1);
      code.i32And();
      this.openIf();
      this.emitMissing({ stop: NUMBER_STOP });
      this.close();
    }
    this.emitMissing({ text: MIXED_BIGINT_MSG });
    this.close();
    code.localGet(left);
    code.localGet(right);
    this.releaseScratch(t, left);
    this.releaseScratch(t, right);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitPresent: (typeof presentPart)["emitPresent"];
    emitMissing: (typeof presentPart)["emitMissing"];
    emitMissingIf: (typeof presentPart)["emitMissingIf"];
    emitKeyedOperands: (typeof presentPart)["emitKeyedOperands"];
    emitElementCheck: (typeof presentPart)["emitElementCheck"];
    emitSetCheck: (typeof presentPart)["emitSetCheck"];
    emitWriteCheck: (typeof presentPart)["emitWriteCheck"];
    emitViewCheck: (typeof presentPart)["emitViewCheck"];
    emitMixedCheck: (typeof presentPart)["emitMixedCheck"];
  }
}

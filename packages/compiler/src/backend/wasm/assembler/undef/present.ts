/* Assembler part: the missing-value checks (GH #1199, SEMANTICS.md S119)
 * that backend/shared/missing/add-presence.ts and the lowering put in.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { NUMBER_STOP, type Missing } from "../../../../ir/nodes.js";
import { F64, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { MIXED_BIGINT_MSG } from "../../bigintb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

/** V8's message for reading a member of a missing value. */
const readMissing = (name: string): string => `Cannot read properties of undefined (reading '${name}')`;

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
    if ("regex" in e.why) {
      this.walkExpr({ kind: "regexLit", pattern: e.why.regex, flags: e.why.flags, type: e.type, loc: e.loc });
      code.localSet(held);
    } else {
      this.emitMissing(e.why);
    }
    this.close();
    code.localGet(held);
    this.releaseScratch(t, held);
  },

  /** What a missing value does (the test has found one). */
  emitMissing(why: Exclude<Missing, { regex: string }>): void {
    const code = this.fn.code;
    if ("stop" in why) {
      code.call(this.undefThunk(why.stop, (c, text) => this.emitFenceFatal(c, (x) => this.pushStrLitInto(x, text))));
      code.unreachable();
      return;
    }
    const text = "read" in why ? readMissing(why.read) : why.text;
    code.call(this.undefThunk(text, (c, message) =>
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, message), null),
    ));
    this.emitUnwind();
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
    emitElementCheck: (typeof presentPart)["emitElementCheck"];
    emitMixedCheck: (typeof presentPart)["emitMixedCheck"];
  }
}

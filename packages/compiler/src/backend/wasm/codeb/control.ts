/* Code part: control flow (blocks, branches, if, return, unreachable),
 * calls, drop and select, and locals and globals.
 *
 * Installed on Code.prototype by installPart (code.ts). */
import type { ValType } from "../module.js";
import { emission } from "./state.js";
import type { Code } from "../code.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const codeControlPart = {
  unreachable(): void {
    if (emission.trapHook !== null && !this.noTrapHook) {
      this.w.u8(0x10);
      this.w.uleb(emission.trapHook);
    }
    this.w.u8(0x00);
  },

  loop(): void {
    if (this.tracksCalls) this.armFrom.push(this.openCalls.length);
    this.w.u8(0x03);
    this.w.u8(0x40); // void block type
  },

  block(): void {
    if (this.tracksCalls) this.armFrom.push(this.openCalls.length);
    this.w.u8(0x02);
    this.w.u8(0x40);
  },

  /** A block with one result of any value type (the if-result encoding). */
  blockResult(t: ValType): void {
    if (this.tracksCalls) this.armFrom.push(this.openCalls.length);
    this.w.u8(0x02);
    this.blockTypeOf(t);
  },

  /** br_on_null: branch where the reference is null (it is dropped), else
   * fall through with it, non-null. */
  brOnNull(depth: number): void {
    this.w.u8(0xd5);
    this.w.uleb(depth);
  },

  /** br_on_non_null: branch with the non-null reference, else fall
   * through with nothing left (the null is dropped). */
  brOnNonNull(depth: number): void {
    this.w.u8(0xd6);
    this.w.uleb(depth);
  },

  /** A block with one f64 result. */
  blockF64(): void {
    if (this.tracksCalls) this.armFrom.push(this.openCalls.length);
    this.w.u8(0x02);
    this.w.u8(0x7c);
  },

  /** select (untyped: both operands numeric), the i32 condition on top. */
  select(): void {
    this.w.u8(0x1b);
  },

  ifVoid(): void {
    if (this.tracksCalls) this.armFrom.push(this.openCalls.length);
    this.w.u8(0x04);
    this.w.u8(0x40);
  },

  /** if with one result — blocktype is the valtype encoding (allowed by
   * the blocktype grammar alongside 0x40 and s33 type indices). */
  ifResult(t: ValType): void {
    if (this.tracksCalls) this.armFrom.push(this.openCalls.length);
    this.w.u8(0x04);
    this.blockTypeOf(t);
  },

  blockTypeOf(t: ValType): void {
    switch (t.kind) {
      case "i32":
        this.w.u8(0x7f);
        break;
      case "i64":
        this.w.u8(0x7e);
        break;
      case "f64":
        this.w.u8(0x7c);
        break;
      case "ref":
        this.w.u8(t.nullable ? 0x63 : 0x64);
        this.w.sleb(t.typeIndex);
        break;
    }
  },

  else_(): void {
    if (this.tracksCalls) this.armFrom[this.armFrom.length - 1] = this.openCalls.length;
    this.w.u8(0x05);
  },

  end(): void {
    if (this.tracksCalls) this.armFrom.pop();
    this.w.u8(0x0b);
  },

  br(depth: number): void {
    this.w.u8(0x0c);
    this.w.uleb(depth);
  },

  brIf(depth: number): void {
    this.w.u8(0x0d);
    this.w.uleb(depth);
  },

  /** br_table — an indexed branch: the top-of-stack i32 selects an entry in
   * `labels` by position (out-of-range selects `defaultLabel`, per the
   * br_table spec — no separate bounds check needed at a call site). Every
   * label is a RAW relative depth, same convention as br/brIf above — the
   * regex interpreter's opcode dispatch is this method's first caller. */
  brTable(labels: number[], defaultLabel: number): void {
    this.w.u8(0x0e);
    this.w.uleb(labels.length);
    for (const l of labels) this.w.uleb(l);
    this.w.uleb(defaultLabel);
  },

  return_(): void {
    if (this.returnHook !== null) this.returnHook(this);
    this.w.u8(0x0f);
  },

  call(funcIndex: number): void {
    if (this.tracksCalls) this.openCalls.push(funcIndex);
    this.w.u8(0x10);
    this.w.uleb(funcIndex);
  },

  /** Indirect call through a typed function reference. */
  callRef(typeIndex: number): void {
    if (this.tracksCalls) this.openCalls.push(-1);
    this.w.u8(0x14);
    this.w.uleb(typeIndex);
  },

  drop(): void {
    this.w.u8(0x1a);
  },

  localGet(i: number): void {
    this.w.u8(0x20);
    this.w.uleb(i);
  },

  localSet(i: number): void {
    this.w.u8(0x21);
    this.w.uleb(i);
  },

  globalGet(i: number): void {
    this.w.u8(0x23);
    this.w.uleb(i);
  },

  globalSet(i: number): void {
    this.w.u8(0x24);
    this.w.uleb(i);
  },

  localTee(i: number): void {
    this.w.u8(0x22);
    this.w.uleb(i);
  },
} satisfies ThisType<Code> & PartMethods;

declare module "../code.js" {
  interface Code {
    unreachable: (typeof codeControlPart)["unreachable"];
    loop: (typeof codeControlPart)["loop"];
    block: (typeof codeControlPart)["block"];
    blockResult: (typeof codeControlPart)["blockResult"];
    brOnNull: (typeof codeControlPart)["brOnNull"];
    brOnNonNull: (typeof codeControlPart)["brOnNonNull"];
    blockF64: (typeof codeControlPart)["blockF64"];
    select: (typeof codeControlPart)["select"];
    ifVoid: (typeof codeControlPart)["ifVoid"];
    ifResult: (typeof codeControlPart)["ifResult"];
    blockTypeOf: (typeof codeControlPart)["blockTypeOf"];
    else_: (typeof codeControlPart)["else_"];
    end: (typeof codeControlPart)["end"];
    br: (typeof codeControlPart)["br"];
    brIf: (typeof codeControlPart)["brIf"];
    brTable: (typeof codeControlPart)["brTable"];
    return_: (typeof codeControlPart)["return_"];
    call: (typeof codeControlPart)["call"];
    callRef: (typeof codeControlPart)["callRef"];
    drop: (typeof codeControlPart)["drop"];
    localGet: (typeof codeControlPart)["localGet"];
    localSet: (typeof codeControlPart)["localSet"];
    globalGet: (typeof codeControlPart)["globalGet"];
    globalSet: (typeof codeControlPart)["globalSet"];
    localTee: (typeof codeControlPart)["localTee"];
  }
}

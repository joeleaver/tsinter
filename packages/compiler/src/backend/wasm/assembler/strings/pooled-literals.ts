/* Assembler part: pooled string literals (perf unit P1): one lazily
 * built array per distinct literal value, held in a module global,
 * and the SCRIPTC_WASM_LIT_CHECK=1 re-check of a pooled literal.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import { NO_LITPOOL, LIT_CHECK } from "../consts/env-flags.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stringsPooledLiteralsPart = {
  pushStrLit(value: string): void {
    this.pushStrLitInto(this.fn.code, value);
  },

  pushStrLitInto(c: Code, value: string): void {
    // UTF-16LE code units, raw — charCodeAt preserves lone surrogates
    // (TextEncoder would replace them and break identity, S002). The
    // array.new_data offset is in BYTES into the segment, the size in
    // ELEMENTS; every interned string is even-length so offsets stay
    // element-aligned.
    const units = new Uint8Array(value.length * 2);
    for (let i = 0; i < value.length; i++) {
      const u = value.charCodeAt(i);
      units[i * 2] = u & 0xff;
      units[i * 2 + 1] = u >> 8;
    }
    const offset = this.mb.internData(units);
    if (NO_LITPOOL) {
      c.i32Const(offset);
      c.i32Const(value.length);
      c.arrayNewData(this.strType, 0);
      return;
    }
    let g = this.litGlobals.get(value);
    if (g === undefined) {
      const strType = this.strType;
      g = this.mb.addGlobal({ kind: "ref", nullable: true, typeIndex: strType }, true, (w) => {
        w.u8(0xd0); // ref.null
        w.sleb(strType);
      });
      this.litGlobals.set(value, g);
    }
    // block (result (ref $chars)): the cached array, or build and cache it.
    c.blockResult({ kind: "ref", nullable: false, typeIndex: this.strType });
    c.globalGet(g);
    c.brOnNonNull(0);
    c.i32Const(offset);
    c.i32Const(value.length);
    c.arrayNewData(this.strType, 0);
    c.globalSet(g);
    c.globalGet(g);
    c.refAsNonNull();
    c.end();
    if (LIT_CHECK) {
      c.i32Const(offset);
      c.i32Const(value.length);
      c.call(this.litCheckHelper());
    }
  },

  /** SCRIPTC_WASM_LIT_CHECK=1: %w.litCheck(s, off, len) → s, trapping
   * unless the pooled array still holds the segment's units. */
  litCheckHelper(): number {
    if (this.litCheckFunc !== null) return this.litCheckFunc;
    const sref: ValType = { kind: "ref", nullable: false, typeIndex: this.strType };
    const idx = this.mb.declareFunc(this.mb.funcType([sref, I32, I32], [sref]), "%w.litCheck");
    this.litCheckFunc = idx;
    const c = new Code();
    c.localGet(1);
    c.localGet(2);
    c.arrayNewData(this.strType, 0);
    c.localGet(0);
    c.call(this.strEqHelper());
    c.i32Eqz();
    c.ifVoid();
    c.unreachable();
    c.end();
    c.localGet(0);
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    pushStrLit: (typeof stringsPooledLiteralsPart)["pushStrLit"];
    pushStrLitInto: (typeof stringsPooledLiteralsPart)["pushStrLitInto"];
    litCheckHelper: (typeof stringsPooledLiteralsPart)["litCheckHelper"];
  }
}

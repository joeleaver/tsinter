/* Assembler part: string values. The flatten crossing, a string's length
 * without flattening, and the plain-quotable test util.inspect renders
 * by.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { emitFlat, emitFlatInline, emitIfFlat } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32 } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { FLAT_CHECK } from "../consts/env-flags.js";
import { STR_VAL } from "../consts/layout.js";
import type { FnState } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const stringsValuesPart = {
  /** Flatten-if-needed: the value on the stack (any string value — eqref
   * or anyref storage, nullable) becomes a `(ref null $chars)`: a flat
   * array answers itself, a concatenation node (strings unit S2, ropes.ts)
   * is flattened once and caches the result in place (%w.str.flat). */
  emitFlat(this: Assembler, code: Code = this.fn.code): void {
    if (!this.nodesLive || (this.fn as FnState | undefined)?.code !== code) {
      emitFlat(code, this.strType);
      return;
    }
    // In a function body the flat test is inlined (a call per crossing
    // cost a field-comparing sort comparator ~25%; inline, ~10%): only a
    // node takes the call. (br_on_cast would make it one instruction;
    // wasm2c's whole-program subset does not translate it yet.)
    const t = this.acquireScratch(STR_VAL);
    emitFlatInline(code, this.strType, t);
    this.releaseScratch(STR_VAL, t);
  },

  /** A string expression's length as an i32 without flattening it
   * (strings unit S2): a binding with a filled flat shadow answers from
   * the shadow, anything else from the value (%w.str.len — a node stores
   * its length). */
  emitStrValueLength(e: WExpr): void {
    const code = this.fn.code;
    if (!this.nodesLive) {
      // Every string is flat: the length of the flat read.
      this.walkExpr(e);
      code.arrayLen();
      return;
    }
    const win = this.windowShadowOf(e);
    if (win !== undefined) {
      // The window shadow's length; unfilled (a rope, or null), the
      // value's own — %w.str.len never flattens, and traps on null.
      if (FLAT_CHECK) this.emitWindowEnsure(e as WExpr & { kind: "varRef" }, win);
      code.localGet(win.b);
      code.refIsNull();
      code.ifResult(I32);
      code.localGet(this.localIndex((e as WExpr & { kind: "varRef" }).localId));
      code.call(this.ropes.len());
      code.else_();
      code.localGet(win.len);
      code.end();
      return;
    }
    if (e.kind === "varRef") {
      const global = this.globalById.get(e.localId);
      const shadow = this.bindingShadow(e.localId, e.loc);
      if (shadow !== undefined) {
        const get = (i: number): void => (shadow.global ? code.globalGet(i) : code.localGet(i));
        const slot = global !== undefined ? this.globalIndex(global, e.loc) : this.localIndex(e.localId);
        if (this.bindingEager(e.localId)) {
          if (FLAT_CHECK) this.emitFlatCheck(shadow.slot, slot, shadow.global);
          get(shadow.slot);
          code.arrayLen();
          return;
        }
        get(shadow.slot);
        code.refIsNull();
        code.ifResult(I32);
        if (this.strViewsLive && !shadow.global) {
          // A lazy binding read only through window readers (strings
          // unit S3) never fills its shadow: test the value inline.
          emitIfFlat(code, this.strType, slot, I32, () => code.arrayLen(), () => code.call(this.ropes.len()));
        } else {
          get(slot);
          code.call(this.ropes.len());
        }
        code.else_();
        get(shadow.slot);
        code.arrayLen();
        code.end();
        return;
      }
    }
    if (this.isFlatStringExpr(e)) {
      this.walkExprValue(e);
      code.arrayLen();
      return;
    }
    this.walkValue(e);
    code.call(this.ropes.len());
  },

  /** %w.str.plainQuotable(s) → i32: every unit printable ASCII and none
   * of `'` and `\` — util.inspect renders such a string as `'s'`. */
  plainQuotableHelper(): number {
    if (this.plainQuotableFunc !== null) return this.plainQuotableFunc;
    const idx = this.mb.declareFunc(this.mb.funcType([this.strRef], [I32]), "%w.str.plainQuotable");
    this.plainQuotableFunc = idx;
    const c = new Code();
    const I = 1;
    const U = 2;
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(0);
    c.arrayLen();
    c.i32GeU();
    c.brIf(1);
    c.localGet(0);
    c.localGet(I);
    c.arrayGetU(this.strType);
    c.localTee(U);
    c.i32Const(0x20);
    c.i32LtU();
    c.localGet(U);
    c.i32Const(0x7e);
    c.i32GtU();
    c.i32Or();
    c.localGet(U);
    c.i32Const(0x27);
    c.i32Eq();
    c.i32Or();
    c.localGet(U);
    c.i32Const(0x5c);
    c.i32Eq();
    c.i32Or();
    c.ifVoid();
    c.i32Const(0);
    c.return_();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.i32Const(1);
    this.mb.setBody(idx, [I32, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitFlat: (typeof stringsValuesPart)["emitFlat"];
    emitStrValueLength: (typeof stringsValuesPart)["emitStrValueLength"];
    plainQuotableHelper: (typeof stringsValuesPart)["plainQuotableHelper"];
  }
}

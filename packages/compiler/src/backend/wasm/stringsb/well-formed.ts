/* StrBuilder part: isWellFormed and toWellFormed, real scans for lone
 * surrogates over the faithful UTF-16 storage.
 *
 * Installed on StrBuilder.prototype by installPart (strings.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { StrBuilder } from "../strings.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const strWellFormedPart = {
  /** %w.str.isWellFormed — (s) → i32: a REAL scan here (every surrogate
   * paired), where the C runtime's storage invariant let it answer a
   * constant. */
  isWellFormed(): number {
    return this.cached("isWellFormed", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([this.strRef()], [I32]), "%w.str.isWellFormed");
      const c = new Code();
      const S = 0, L = 1, I = 2, U = 3;
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.ifVoid();
      {
        // A high surrogate needs a low one right behind it.
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localGet(L);
        c.i32GeS();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(S);
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.arrayGetU(this.strType);
        c.localSet(U);
        c.localGet(U);
        c.i32Const(0xdc00);
        c.i32LtS();
        c.localGet(U);
        c.i32Const(0xdfff);
        c.i32GtS();
        c.i32Or();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(2);
        c.i32Add();
        c.localSet(I);
      }
      c.else_();
      {
        // A bare low surrogate is ill-formed on its own.
        c.localGet(U);
        c.i32Const(0xdc00);
        c.i32GeS();
        c.localGet(U);
        c.i32Const(0xdfff);
        c.i32LeS();
        c.i32And();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
      }
      c.end();
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      return idx;
    });
  },

  /** %w.str.toWellFormed — (s) → str: identity on well-formed input, else
   * a fresh copy with every UNPAIRED surrogate replaced by U+FFFD (paired
   * ones copy through) — the spec's algorithm over faithful storage. */
  toWellFormed(): number {
    return this.cached("toWellFormed", () => {
      const idx = this.mb.declareFunc(
        this.mb.funcType([this.strRef()], [this.strRef()]),
        "%w.str.toWellFormed",
      );
      const c = new Code();
      const S = 0, L = 1, I = 2, U = 3, R = 4;
      c.localGet(S);
      c.call(this.isWellFormed());
      c.ifVoid();
      c.localGet(S);
      c.return_();
      c.end();
      c.localGet(S);
      c.arrayLen();
      c.localSet(L);
      c.localGet(L);
      c.arrayNewDefault(this.strType);
      c.localSet(R);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.strType);
      c.localSet(U);
      // A high surrogate with its low half: both units copy through.
      c.localGet(U);
      c.i32Const(0xd800);
      c.i32GeS();
      c.localGet(U);
      c.i32Const(0xdbff);
      c.i32LeS();
      c.i32And();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(L);
      c.i32LtS();
      c.i32And();
      c.ifVoid();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.i32Const(0xfc00);
      c.i32And();
      c.i32Const(0xdc00);
      c.i32Eq();
      c.ifVoid();
      c.localGet(R);
      c.localGet(I);
      c.localGet(U);
      c.arraySet(this.strType);
      c.localGet(R);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(S);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(this.strType);
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(2);
      c.i32Add();
      c.localSet(I);
      c.br(2); // continue the copy loop (0 this if, 1 the outer if)
      c.end();
      c.end();
      // Anything else: the unit itself, or U+FFFD when it is a surrogate.
      c.localGet(R);
      c.localGet(I);
      c.localGet(U);
      c.i32Const(0xf800);
      c.i32And();
      c.i32Const(0xd800);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(0xfffd);
      c.else_();
      c.localGet(U);
      c.end();
      c.arraySet(this.strType);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<StrBuilder> & PartMethods;

declare module "../strings.js" {
  interface StrBuilder {
    isWellFormed: (typeof strWellFormedPart)["isWellFormed"];
    toWellFormed: (typeof strWellFormedPart)["toWellFormed"];
  }
}

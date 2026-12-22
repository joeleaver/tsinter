/* BigBuilder part: strings: BigInt(string), toString in any radix and
 * decimal ToString and inspect's `123n`.
 *
 * Installed on BigBuilder.prototype by installPart (bigint.ts). */
import { F64, I32 } from "../module.js";
import type { BigBuilder } from "../bigint.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bigStringsPart = {
  /** (string) -> ia of its code units. */
  strToIa(): number {
    return this.def("strToIa", [this.deps.strRef()], [this.iaRef()], [I32, this.iaRef()], (c) => {
      const N = 1;
      const A = 2;
      const I = 1; // reuse: counts down
      c.localGet(0);
      c.arrayLen();
      c.localTee(N);
      c.arrayNewDefault(this.cc.ia);
      c.localSet(A);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.localGet(A);
      c.localGet(I);
      c.localGet(0);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.arraySet(this.cc.ia);
      c.br(0);
      c.end();
      c.end();
      c.localGet(A);
    });
  },

  /** (ia of character codes) -> string. */
  iaToStr(): number {
    const S = this.deps.strRef();
    return this.def("iaToStr", [this.iaRef()], [S], [I32, S], (c) => {
      const I = 1;
      const R = 2;
      c.localGet(0);
      c.arrayLen();
      c.localTee(I);
      c.arrayNewDefault(this.deps.strType());
      c.localSet(R);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Eqz();
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.localGet(R);
      c.localGet(I);
      c.localGet(0);
      c.localGet(I);
      c.arrayGet(this.cc.ia);
      c.arraySet(this.deps.strType());
      c.br(0);
      c.end();
      c.end();
      c.localGet(R);
    });
  },

  /** StringToBigInt(string) -> the value, or null when the text is not a
   * StringIntegerLiteral (the spec's undefined: `1n < "1.5"` is false). */
  fromStrOrNull(): number {
    const S = this.deps.strRef();
    return this.def("fromStrOrNull", [S], [this.bigRef()], [this.iaRef()], (c) => {
      const R = 1;
      c.localGet(0);
      c.call(this.strToIa());
      c.localGet(0);
      c.arrayLen();
      c.call(this.c("bn_parse"));
      c.localTee(R);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(R);
      c.call(this.fromIa());
    });
  },

  /** BigInt(string): StringToBigInt, SyntaxError when it is not one. */
  fromStr(): number {
    const S = this.deps.strRef();
    return this.def("fromStr", [S], [this.bigRef()], [this.bigRef()], (c) => {
      const R = 1;
      c.localGet(0);
      c.call(this.fromStrOrNull());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      this.deps.throwError(c, "%SyntaxError", "SyntaxError", (c2) => {
        this.deps.lit(c2, "Cannot convert ");
        c2.localGet(0);
        c2.call(this.deps.concat());
        this.deps.lit(c2, " to a BigInt");
        c2.call(this.deps.concat());
      });
      c.refNull(this.bigType);
      c.return_();
      c.end();
      c.localGet(R);
    });
  },

  /** a.toString(radix) for an i32 radix already in [2, 36]; `group` gives
   * toLocaleString's en-US grouping (radix 10). */
  toStr(group = false): number {
    const S = this.deps.strRef();
    return this.def(group ? "toLocale" : "toStr", group ? [this.bigRef()] : [this.bigRef(), I32], [S], [], (c) => {
      c.localGet(0);
      c.call(this.toIa());
      if (group) c.i32Const(10);
      else c.localGet(1);
      c.i32Const(group ? 44 : 0);
      c.call(this.c("bn_digits"));
      c.call(this.iaToStr());
    });
  },

  /** (big) -> decimal string. */
  toStr10(): number {
    const S = this.deps.strRef();
    return this.def("toStr10", [this.bigRef()], [S], [], (c) => {
      c.localGet(0);
      c.i32Const(10);
      c.call(this.toStr());
    });
  },

  /** (big) -> an element's text in `join`: toStr10, "" for undefined. */
  joinText(): number {
    const S = this.deps.strRef();
    return this.def("joinText", [this.bigRef()], [S], [], (c) => {
      c.localGet(0);
      c.refIsNull();
      c.ifResult(S);
      this.deps.lit(c, "");
      c.else_();
      c.localGet(0);
      c.call(this.toStr10());
      c.end();
    });
  },

  /** (big) -> inspect's `123n`. */
  inspect(): number {
    const S = this.deps.strRef();
    return this.def("inspect", [this.bigRef()], [S], [], (c) => {
      // An empty slot's undefined (S119).
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "undefined");
      c.return_();
      c.end();
      c.localGet(0);
      c.call(this.toStr10());
      this.deps.lit(c, "n");
      c.call(this.deps.concat());
    });
  },

  /** a.toString(radix) for a number radix: ToIntegerOrInfinity, then the
   * RangeError outside [2, 36]. */
  toStrRadix(): number {
    const S = this.deps.strRef();
    return this.def("toStrRadix", [this.bigRef(), F64], [S], [F64], (c) => {
      const R = 2;
      c.localGet(1);
      c.f64Trunc();
      c.localTee(R);
      c.localGet(R);
      c.f64Eq(); // NaN -> 0 below
      c.ifResult(F64);
      c.localGet(R);
      c.else_();
      c.f64Const(0);
      c.end();
      c.localTee(R);
      c.f64Const(2);
      c.f64Lt();
      c.localGet(R);
      c.f64Const(36);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      this.throwRange(c, "toString() radix argument must be between 2 and 36");
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      c.localGet(0);
      c.localGet(R);
      c.i32TruncF64S();
      c.call(this.toStr());
    });
  },
} satisfies ThisType<BigBuilder> & PartMethods;

declare module "../bigint.js" {
  interface BigBuilder {
    strToIa: (typeof bigStringsPart)["strToIa"];
    iaToStr: (typeof bigStringsPart)["iaToStr"];
    fromStrOrNull: (typeof bigStringsPart)["fromStrOrNull"];
    fromStr: (typeof bigStringsPart)["fromStr"];
    toStr: (typeof bigStringsPart)["toStr"];
    toStr10: (typeof bigStringsPart)["toStr10"];
    joinText: (typeof bigStringsPart)["joinText"];
    inspect: (typeof bigStringsPart)["inspect"];
    toStrRadix: (typeof bigStringsPart)["toStrRadix"];
  }
}

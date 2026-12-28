/* BigBuilder part: the value's two forms: a literal's global, the
 * conversions between the fast form and the array form, ToBoolean and
 * the hash.
 *
 * Installed on BigBuilder.prototype by installPart (bigint.ts). */
import type { Code } from "../code.js";
import { I32 } from "../module.js";
import { MAG, MIN_I64 } from "./layout.js";
import type { BigBuilder } from "../bigint.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bigFormsPart = {
  /** The helper returns what `answer` pushes if the value in `local` is
   * missing (the slot's undefined: SEMANTICS.md S119). Nothing in a program
   * that can't hold one. */
  ifMissing(c: Code, local: number, answer: () => void): void {
    if (!this.deps.mayMiss) return;
    c.localGet(local);
    c.refIsNull();
    c.ifVoid();
    answer();
    c.return_();
    c.end();
  },

  /** The literal `<value>n`: an immutable global, built once per module per
   * value (a constant expression: struct.new / array.new_fixed). */
  literal(value: bigint): number {
    const key = value.toString();
    const got = this.lits.get(key);
    if (got !== undefined) return got;
    const big = this.bigType;
    const ia = this.cc.ia;
    const fits = value >= MIN_I64 && value < -MIN_I64;
    const g = this.mb.addGlobal({ kind: "ref", nullable: false, typeIndex: big }, false, (w) => {
      if (fits) {
        w.u8(0x42);
        w.sleb64(value);
        w.u8(0xd0);
        w.sleb(ia);
      } else {
        w.u8(0x42);
        w.sleb64(0n);
        let m = value < 0n ? -value : value;
        const limbs: number[] = [];
        while (m > 0n) {
          limbs.push(Number(m & 0xffffffffn) | 0);
          m >>= 32n;
        }
        w.u8(0x41);
        w.sleb(value < 0n ? 1 : 0);
        for (const l of limbs) {
          w.u8(0x41);
          w.sleb(l);
        }
        w.u8(0xfb);
        w.uleb(0x08);
        w.uleb(ia);
        w.uleb(limbs.length + 1);
      }
      w.u8(0xfb);
      w.uleb(0x00);
      w.uleb(big);
    });
    this.lits.set(key, g);
    return g;
  },

  /** (big) -> ia: the array form (a fresh array for a fast-form value). */
  toIa(): number {
    const B = this.bigRef();
    return this.def("toIa", [B], [this.iaRef()], [this.iaRef()], (c) => {
      c.localGet(0);
      c.structGet(this.bigType, MAG);
      c.localTee(1);
      c.refIsNull();
      c.ifResult(this.iaRef());
      c.localGet(0);
      this.v(c);
      c.call(this.c("bn_from_bits"));
      c.else_();
      c.localGet(1);
      c.end();
    });
  },

  /** (ia) -> big: canonicalize. */
  fromIa(): number {
    return this.def("fromIa", [this.iaRef()], [this.bigRef()], [], (c) => {
      c.localGet(0);
      c.call(this.c("bn_fits_i64"));
      c.ifResult(this.bigRef());
      c.localGet(0);
      c.call(this.c("bn_to_bits"));
      this.small(c);
      c.else_();
      c.i64Const(0n);
      c.localGet(0);
      c.structNew(this.bigType);
      c.end();
    });
  },

  /** ToBoolean: not 0n. */
  truthy(): number {
    return this.def("truthy", [this.bigRef()], [I32], [], (c) => {
      this.isSmall(c, 0);
      c.ifResult(I32);
      c.localGet(0);
      this.v(c);
      c.i64Const(0n);
      c.i64Ne();
      c.else_();
      c.i32Const(1);
      c.end();
    });
  },

  /** A hash of the value (equal values hash equal: the canonical form). A
   * missing one hashes as 0. */
  hash(): number {
    return this.def("hash", [this.bigRef()], [I32], [], (c) => {
      this.ifMissing(c, 0, () => c.i32Const(0));
      this.isSmall(c, 0);
      c.ifResult(I32);
      c.localGet(0);
      this.v(c);
      c.localGet(0);
      this.v(c);
      c.i64Const(32n);
      c.i64ShrU();
      c.i64Xor();
      c.i32WrapI64();
      c.i32Const(0x9e3779b1 | 0);
      c.i32Mul();
      c.else_();
      c.localGet(0);
      c.structGet(this.bigType, MAG);
      c.call(this.c("bn_hash"));
      c.end();
    });
  },
} satisfies ThisType<BigBuilder> & PartMethods;

declare module "../bigint.js" {
  interface BigBuilder {
    ifMissing: (typeof bigFormsPart)["ifMissing"];
    literal: (typeof bigFormsPart)["literal"];
    toIa: (typeof bigFormsPart)["toIa"];
    fromIa: (typeof bigFormsPart)["fromIa"];
    truthy: (typeof bigFormsPart)["truthy"];
    hash: (typeof bigFormsPart)["hash"];
  }
}

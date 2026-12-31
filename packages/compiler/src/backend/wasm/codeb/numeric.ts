/* Code part: numbers: constants, comparisons, arithmetic, conversions
 * and truncations, and library mode's NaN canonicalization.
 *
 * Installed on Code.prototype by installPart (code.ts). */
import { emission } from "./state.js";
import type { Code } from "../code.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const codeNumericPart = {
  /** [f64] → [f64] with a NaN made canonical (library mode only). */
  canonNaN(): void {
    if (emission.canonNaNFunc === null) return;
    this.w.u8(0x10);
    this.w.uleb(emission.canonNaNFunc);
  },

  /** i32.trunc_sat_f64_s — saturating (never traps; NaN gives 0). */
  i32TruncSatF64S(): void {
    this.w.u8(0xfc);
    this.w.uleb(2);
  },

  /** i64.trunc_sat_f64_s — saturating (never traps; NaN gives 0). */
  i64TruncSatF64S(): void {
    this.w.u8(0xfc);
    this.w.uleb(6);
  },

  /** i64.trunc_sat_f64_u — saturating (never traps). */
  i64TruncSatF64U(): void {
    this.w.u8(0xfc);
    this.w.uleb(7);
  },

  i32Const(n: number): void {
    this.w.u8(0x41);
    this.w.sleb(n);
  },

  i64Const(n: bigint): void {
    this.w.u8(0x42);
    this.w.sleb64(n);
  },

  f64Const(v: number): void {
    this.w.u8(0x44);
    this.w.f64(v);
  },

  i32Eqz(): void {
    this.w.u8(0x45);
  },

  i32Eq(): void {
    this.w.u8(0x46);
  },

  i32Ne(): void {
    this.w.u8(0x47);
  },

  i32LtS(): void {
    this.w.u8(0x48);
  },

  i32LtU(): void {
    this.w.u8(0x49);
  },

  i32GtS(): void {
    this.w.u8(0x4a);
  },

  i32GtU(): void {
    this.w.u8(0x4b);
  },

  i32LeS(): void {
    this.w.u8(0x4c);
  },

  i32LeU(): void {
    this.w.u8(0x4d);
  },

  i32GeS(): void {
    this.w.u8(0x4e);
  },

  i32GeU(): void {
    this.w.u8(0x4f);
  },

  i64Eqz(): void {
    this.w.u8(0x50);
  },

  i64Eq(): void {
    this.w.u8(0x51);
  },

  i64Ne(): void {
    this.w.u8(0x52);
  },

  i64LtS(): void {
    this.w.u8(0x53);
  },

  i64LtU(): void {
    this.w.u8(0x54);
  },

  i64GtU(): void {
    this.w.u8(0x56);
  },

  i64LeU(): void {
    this.w.u8(0x58);
  },

  i64GeS(): void {
    this.w.u8(0x59);
  },

  i64GtS(): void {
    this.w.u8(0x55);
  },

  i64DivS(): void {
    this.w.u8(0x7f);
  },

  i64RemS(): void {
    this.w.u8(0x81);
  },

  i64LeS(): void {
    this.w.u8(0x57);
  },

  i64GeU(): void {
    this.w.u8(0x5a);
  },

  f64Eq(): void {
    this.w.u8(0x61);
  },

  f64Ne(): void {
    this.w.u8(0x62);
  },

  f64Lt(): void {
    this.w.u8(0x63);
  },

  f64Gt(): void {
    this.w.u8(0x64);
  },

  f64Le(): void {
    this.w.u8(0x65);
  },

  f64Ge(): void {
    this.w.u8(0x66);
  },

  i32Add(): void {
    this.w.u8(0x6a);
  },

  i32Sub(): void {
    this.w.u8(0x6b);
  },

  i32Mul(): void {
    this.w.u8(0x6c);
  },

  i32DivS(): void {
    this.w.u8(0x6d);
  },

  i32RemS(): void {
    this.w.u8(0x6f);
  },

  i32DivU(): void {
    this.w.u8(0x6e);
  },

  i32RemU(): void {
    this.w.u8(0x70);
  },

  i32And(): void {
    this.w.u8(0x71);
  },

  i32Or(): void {
    this.w.u8(0x72);
  },

  i32Xor(): void {
    this.w.u8(0x73);
  },

  i32Clz(): void {
    this.w.u8(0x67);
  },

  i32Shl(): void {
    this.w.u8(0x74);
  },

  i32ShrS(): void {
    this.w.u8(0x75);
  },

  i32ShrU(): void {
    this.w.u8(0x76);
  },

  i64Add(): void {
    this.w.u8(0x7c);
  },

  i64Sub(): void {
    this.w.u8(0x7d);
  },

  i64Mul(): void {
    this.w.u8(0x7e);
  },

  i64DivU(): void {
    this.w.u8(0x80);
  },

  i64RemU(): void {
    this.w.u8(0x82);
  },

  i64And(): void {
    this.w.u8(0x83);
  },

  i64Or(): void {
    this.w.u8(0x84);
  },

  i64Xor(): void {
    this.w.u8(0x85);
  },

  i64Shl(): void {
    this.w.u8(0x86);
  },

  i64ShrS(): void {
    this.w.u8(0x87);
  },

  i64ShrU(): void {
    this.w.u8(0x88);
  },

  f64Abs(): void {
    this.w.u8(0x99);
  },

  f64Neg(): void {
    this.w.u8(0x9a);
  },

  f64Ceil(): void {
    this.w.u8(0x9b);
  },

  f64Floor(): void {
    this.w.u8(0x9c);
  },

  /** IEEE754-2008 roundToIntegralTiesToEven — round-HALF-TO-EVEN, NOT JS's
   * Math.round (half-toward-+Infinity). A naive port of Math.round onto
   * this instruction reddens on 2.5/-1.5 (INC-25 P1's own negative
   * control — see wasm-math.test.ts). */
  f64Nearest(): void {
    this.w.u8(0x9e);
  },

  f64Copysign(): void {
    this.w.u8(0xa6);
  },

  f64Sqrt(): void {
    this.w.u8(0x9f);
  },

  f64Add(): void {
    this.w.u8(0xa0);
  },

  f64Sub(): void {
    this.w.u8(0xa1);
  },

  f64Mul(): void {
    this.w.u8(0xa2);
  },

  f64Div(): void {
    this.w.u8(0xa3);
  },

  /** NaN-propagating, like `Math.min` — NOT C's `fmin`, which returns the
   * non-NaN operand. Node's layout math uses MathMin. */
  f64Min(): void {
    this.w.u8(0xa4);
  },

  /** NaN-propagating, like `Math.max` (see f64Min). */
  f64Max(): void {
    this.w.u8(0xa5);
  },

  i32WrapI64(): void {
    this.w.u8(0xa7);
  },

  i64ExtendI32S(): void {
    this.w.u8(0xac);
  },

  i64ExtendI32U(): void {
    this.w.u8(0xad);
  },

  f64ConvertI32S(): void {
    this.w.u8(0xb7);
  },

  f64ConvertI32U(): void {
    this.w.u8(0xb8);
  },

  f64ConvertI64S(): void {
    this.w.u8(0xb9);
  },

  f64ConvertI64U(): void {
    this.w.u8(0xba);
  },

  i64ReinterpretF64(): void {
    this.w.u8(0xbd);
  },

  f64ReinterpretI64(): void {
    this.w.u8(0xbf);
  },

  /** f32.demote_f64 — round-to-nearest-even, exactly Float32Array's
   * element-write coercion (the bytes runtime's f32 element store). */
  f32DemoteF64(): void {
    this.w.u8(0xb6);
  },

  /** f64.promote_f32 — exact (every f32 value is exactly representable in
   * f64), the bytes runtime's f32 element-read widen. */
  f64PromoteF32(): void {
    this.w.u8(0xbb);
  },

  /** i32.reinterpret_f32 — the f32 bit pattern as i32, for scattering an
   * f32 element into its 4 little-endian storage bytes. */
  i32ReinterpretF32(): void {
    this.w.u8(0xbc);
  },

  /** f32.reinterpret_i32 — the inverse: 4 assembled LE bytes' bit pattern
   * read back as f32 (then f64PromoteF32 widens). */
  f32ReinterpretI32(): void {
    this.w.u8(0xbe);
  },

  f64Trunc(): void {
    this.w.u8(0x9d);
  },

  /** Traps on NaN/out-of-range — callers bound-check first. */
  i32TruncF64S(): void {
    this.w.u8(0xaa);
  },

  /** Traps on NaN/negative/out-of-range — callers bound-check first (INC-25
   * P3's own arm (d): the ToInt32 radix conversion reduces to a NON-
   * NEGATIVE f64 remainder in [0, 2^32) before this call, which is exactly
   * this instruction's safe domain — i32TruncF64S would trap on any
   * remainder >= 2^31). */
  i32TruncF64U(): void {
    this.w.u8(0xab);
  },

  /** Traps on NaN/out-of-range — callers bound-check (or explicitly zero
   * NaN) first, same discipline as i32TruncF64S. */
  i64TruncF64S(): void {
    this.w.u8(0xb0);
  },

  /** Traps on NaN/negative/out-of-range — same discipline as i32TruncF64U. */
  i64TruncF64U(): void {
    this.w.u8(0xb1);
  },
} satisfies ThisType<Code> & PartMethods;

declare module "../code.js" {
  interface Code {
    canonNaN: (typeof codeNumericPart)["canonNaN"];
    i32TruncSatF64S: (typeof codeNumericPart)["i32TruncSatF64S"];
    i64TruncSatF64S: (typeof codeNumericPart)["i64TruncSatF64S"];
    i64TruncSatF64U: (typeof codeNumericPart)["i64TruncSatF64U"];
    i32Const: (typeof codeNumericPart)["i32Const"];
    i64Const: (typeof codeNumericPart)["i64Const"];
    f64Const: (typeof codeNumericPart)["f64Const"];
    i32Eqz: (typeof codeNumericPart)["i32Eqz"];
    i32Eq: (typeof codeNumericPart)["i32Eq"];
    i32Ne: (typeof codeNumericPart)["i32Ne"];
    i32LtS: (typeof codeNumericPart)["i32LtS"];
    i32LtU: (typeof codeNumericPart)["i32LtU"];
    i32GtS: (typeof codeNumericPart)["i32GtS"];
    i32GtU: (typeof codeNumericPart)["i32GtU"];
    i32LeS: (typeof codeNumericPart)["i32LeS"];
    i32LeU: (typeof codeNumericPart)["i32LeU"];
    i32GeS: (typeof codeNumericPart)["i32GeS"];
    i32GeU: (typeof codeNumericPart)["i32GeU"];
    i64Eqz: (typeof codeNumericPart)["i64Eqz"];
    i64Eq: (typeof codeNumericPart)["i64Eq"];
    i64Ne: (typeof codeNumericPart)["i64Ne"];
    i64LtS: (typeof codeNumericPart)["i64LtS"];
    i64LtU: (typeof codeNumericPart)["i64LtU"];
    i64GtU: (typeof codeNumericPart)["i64GtU"];
    i64LeU: (typeof codeNumericPart)["i64LeU"];
    i64GeS: (typeof codeNumericPart)["i64GeS"];
    i64GtS: (typeof codeNumericPart)["i64GtS"];
    i64DivS: (typeof codeNumericPart)["i64DivS"];
    i64RemS: (typeof codeNumericPart)["i64RemS"];
    i64LeS: (typeof codeNumericPart)["i64LeS"];
    i64GeU: (typeof codeNumericPart)["i64GeU"];
    f64Eq: (typeof codeNumericPart)["f64Eq"];
    f64Ne: (typeof codeNumericPart)["f64Ne"];
    f64Lt: (typeof codeNumericPart)["f64Lt"];
    f64Gt: (typeof codeNumericPart)["f64Gt"];
    f64Le: (typeof codeNumericPart)["f64Le"];
    f64Ge: (typeof codeNumericPart)["f64Ge"];
    i32Add: (typeof codeNumericPart)["i32Add"];
    i32Sub: (typeof codeNumericPart)["i32Sub"];
    i32Mul: (typeof codeNumericPart)["i32Mul"];
    i32DivS: (typeof codeNumericPart)["i32DivS"];
    i32RemS: (typeof codeNumericPart)["i32RemS"];
    i32DivU: (typeof codeNumericPart)["i32DivU"];
    i32RemU: (typeof codeNumericPart)["i32RemU"];
    i32And: (typeof codeNumericPart)["i32And"];
    i32Or: (typeof codeNumericPart)["i32Or"];
    i32Xor: (typeof codeNumericPart)["i32Xor"];
    i32Clz: (typeof codeNumericPart)["i32Clz"];
    i32Shl: (typeof codeNumericPart)["i32Shl"];
    i32ShrS: (typeof codeNumericPart)["i32ShrS"];
    i32ShrU: (typeof codeNumericPart)["i32ShrU"];
    i64Add: (typeof codeNumericPart)["i64Add"];
    i64Sub: (typeof codeNumericPart)["i64Sub"];
    i64Mul: (typeof codeNumericPart)["i64Mul"];
    i64DivU: (typeof codeNumericPart)["i64DivU"];
    i64RemU: (typeof codeNumericPart)["i64RemU"];
    i64And: (typeof codeNumericPart)["i64And"];
    i64Or: (typeof codeNumericPart)["i64Or"];
    i64Xor: (typeof codeNumericPart)["i64Xor"];
    i64Shl: (typeof codeNumericPart)["i64Shl"];
    i64ShrS: (typeof codeNumericPart)["i64ShrS"];
    i64ShrU: (typeof codeNumericPart)["i64ShrU"];
    f64Abs: (typeof codeNumericPart)["f64Abs"];
    f64Neg: (typeof codeNumericPart)["f64Neg"];
    f64Ceil: (typeof codeNumericPart)["f64Ceil"];
    f64Floor: (typeof codeNumericPart)["f64Floor"];
    f64Nearest: (typeof codeNumericPart)["f64Nearest"];
    f64Copysign: (typeof codeNumericPart)["f64Copysign"];
    f64Sqrt: (typeof codeNumericPart)["f64Sqrt"];
    f64Add: (typeof codeNumericPart)["f64Add"];
    f64Sub: (typeof codeNumericPart)["f64Sub"];
    f64Mul: (typeof codeNumericPart)["f64Mul"];
    f64Div: (typeof codeNumericPart)["f64Div"];
    f64Min: (typeof codeNumericPart)["f64Min"];
    f64Max: (typeof codeNumericPart)["f64Max"];
    i32WrapI64: (typeof codeNumericPart)["i32WrapI64"];
    i64ExtendI32S: (typeof codeNumericPart)["i64ExtendI32S"];
    i64ExtendI32U: (typeof codeNumericPart)["i64ExtendI32U"];
    f64ConvertI32S: (typeof codeNumericPart)["f64ConvertI32S"];
    f64ConvertI32U: (typeof codeNumericPart)["f64ConvertI32U"];
    f64ConvertI64S: (typeof codeNumericPart)["f64ConvertI64S"];
    f64ConvertI64U: (typeof codeNumericPart)["f64ConvertI64U"];
    i64ReinterpretF64: (typeof codeNumericPart)["i64ReinterpretF64"];
    f64ReinterpretI64: (typeof codeNumericPart)["f64ReinterpretI64"];
    f32DemoteF64: (typeof codeNumericPart)["f32DemoteF64"];
    f64PromoteF32: (typeof codeNumericPart)["f64PromoteF32"];
    i32ReinterpretF32: (typeof codeNumericPart)["i32ReinterpretF32"];
    f32ReinterpretI32: (typeof codeNumericPart)["f32ReinterpretI32"];
    f64Trunc: (typeof codeNumericPart)["f64Trunc"];
    i32TruncF64S: (typeof codeNumericPart)["i32TruncF64S"];
    i32TruncF64U: (typeof codeNumericPart)["i32TruncF64U"];
    i64TruncF64S: (typeof codeNumericPart)["i64TruncF64S"];
    i64TruncF64U: (typeof codeNumericPart)["i64TruncF64U"];
  }
}

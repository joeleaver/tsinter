/* The numeric instructions: constants, comparisons, arithmetic and
 * conversions over i32, i64, f32 and f64. */
import { type BodyTx, atom, merge, U, U64, S, S64 } from "./body-state.js";
import { cI32, cI64 } from "./c-literals.js";

/** Constants, comparisons, arithmetic and conversions over i32, i64, f32
 * and f64. Answers whether `op` is one of them. */
export function translateNumeric(tx: BodyTx, op: number): boolean {
  switch (op) {
    case 0x41:
      tx.stack.push(atom(cI32(tx.r.sleb()), "i32"));
      break;
    case 0x42:
      tx.stack.push(atom(cI64(tx.r.slebBig()), "i64"));
      break;
    case 0x43:
      tx.stack.push(atom(`W_F32C(0x${tx.r.u32le().toString(16)}u)`, "f32"));
      break;
    case 0x44:
      tx.stack.push(atom(`W_F64C(0x${tx.r.u64le().toString(16)}ull)`, "f64"));
      break;
    case 0x45: {
      const a = tx.pop();
      tx.pushPure(merge(`(${a.c} == 0)`, "i32", a));
      break;
    }
    case 0x46:
      tx.i32bin((a, b) => `(${a} == ${b})`);
      break;
    case 0x47:
      tx.i32bin((a, b) => `(${a} != ${b})`);
      break;
    case 0x48:
      tx.i32bin((a, b) => `(${a} < ${b})`);
      break;
    case 0x49:
      tx.i32bin((a, b) => `(${U(a)} < ${U(b)})`);
      break;
    case 0x4a:
      tx.i32bin((a, b) => `(${a} > ${b})`);
      break;
    case 0x4b:
      tx.i32bin((a, b) => `(${U(a)} > ${U(b)})`);
      break;
    case 0x4c:
      tx.i32bin((a, b) => `(${a} <= ${b})`);
      break;
    case 0x4d:
      tx.i32bin((a, b) => `(${U(a)} <= ${U(b)})`);
      break;
    case 0x4e:
      tx.i32bin((a, b) => `(${a} >= ${b})`);
      break;
    case 0x4f:
      tx.i32bin((a, b) => `(${U(a)} >= ${U(b)})`);
      break;
    // ── i64 comparisons
    case 0x50:
      tx.un("i32", (a) => `(${a} == 0)`);
      break;
    case 0x51:
      tx.bin("i32", (a, b) => `(${a} == ${b})`);
      break;
    case 0x52:
      tx.bin("i32", (a, b) => `(${a} != ${b})`);
      break;
    case 0x53:
      tx.bin("i32", (a, b) => `(${a} < ${b})`);
      break;
    case 0x54:
      tx.bin("i32", (a, b) => `(${U64(a)} < ${U64(b)})`);
      break;
    case 0x55:
      tx.bin("i32", (a, b) => `(${a} > ${b})`);
      break;
    case 0x56:
      tx.bin("i32", (a, b) => `(${U64(a)} > ${U64(b)})`);
      break;
    case 0x57:
      tx.bin("i32", (a, b) => `(${a} <= ${b})`);
      break;
    case 0x58:
      tx.bin("i32", (a, b) => `(${U64(a)} <= ${U64(b)})`);
      break;
    case 0x59:
      tx.bin("i32", (a, b) => `(${a} >= ${b})`);
      break;
    case 0x5a:
      tx.bin("i32", (a, b) => `(${U64(a)} >= ${U64(b)})`);
      break;
    // ── f32 / f64 comparisons (C's NaN rules are wasm's: every ordered
    // comparison with a NaN is false, != is true)
    case 0x5b:
    case 0x61:
      tx.bin("i32", (a, b) => `(${a} == ${b})`);
      break;
    case 0x5c:
    case 0x62:
      tx.bin("i32", (a, b) => `(${a} != ${b})`);
      break;
    case 0x5d:
    case 0x63:
      tx.bin("i32", (a, b) => `(${a} < ${b})`);
      break;
    case 0x5e:
    case 0x64:
      tx.bin("i32", (a, b) => `(${a} > ${b})`);
      break;
    case 0x5f:
    case 0x65:
      tx.bin("i32", (a, b) => `(${a} <= ${b})`);
      break;
    case 0x60:
    case 0x66:
      tx.bin("i32", (a, b) => `(${a} >= ${b})`);
      break;
    // ── i32 arithmetic
    case 0x67:
      tx.un("i32", (a) => `w_clz32(${a})`);
      break;
    case 0x68:
      tx.un("i32", (a) => `w_ctz32(${a})`);
      break;
    case 0x69:
      tx.un("i32", (a) => `w_popcnt32(${a})`);
      break;
    case 0x6a:
      tx.i32bin((a, b) => S(`${U(a)} + ${U(b)}`));
      break;
    case 0x6b:
      tx.i32bin((a, b) => S(`${U(a)} - ${U(b)}`));
      break;
    case 0x6c:
      tx.i32bin((a, b) => S(`${U(a)} * ${U(b)}`));
      break;
    case 0x6d:
      if (tx.whole) tx.effBin("i32", (a, b) => `w_div_s(${a}, ${b})`);
      else tx.i32bin((a, b) => `${tx.P}div_s(${a}, ${b})`);
      break;
    case 0x6e:
      if (tx.whole) tx.effBin("i32", (a, b) => `w_div_u(${a}, ${b})`);
      else tx.i32bin((a, b) => `${tx.P}div_u(${a}, ${b})`);
      break;
    case 0x6f:
      if (tx.whole) tx.effBin("i32", (a, b) => `w_rem_s(${a}, ${b})`);
      else tx.i32bin((a, b) => `${tx.P}rem_s(${a}, ${b})`);
      break;
    case 0x70:
      if (tx.whole) tx.effBin("i32", (a, b) => `w_rem_u(${a}, ${b})`);
      else tx.i32bin((a, b) => `${tx.P}rem_u(${a}, ${b})`);
      break;
    case 0x71:
      tx.i32bin((a, b) => `(${a} & ${b})`);
      break;
    case 0x72:
      tx.i32bin((a, b) => `(${a} | ${b})`);
      break;
    case 0x73:
      tx.i32bin((a, b) => `(${a} ^ ${b})`);
      break;
    case 0x74:
      tx.i32bin((a, b) => S(`${U(a)} << (${b} & 31)`));
      break;
    case 0x75:
      tx.i32bin((a, b) => `${tx.P}shr_s(${a}, ${b})`);
      break;
    case 0x76:
      tx.i32bin((a, b) => S(`${U(a)} >> (${b} & 31)`));
      break;
    case 0x77:
      tx.i32bin((a, b) => `w_rotl32(${a}, ${b})`);
      break;
    case 0x78:
      tx.i32bin((a, b) => `w_rotr32(${a}, ${b})`);
      break;
    // ── i64 arithmetic
    case 0x79:
      tx.un("i64", (a) => `w_clz64(${a})`);
      break;
    case 0x7a:
      tx.un("i64", (a) => `w_ctz64(${a})`);
      break;
    case 0x7b:
      tx.un("i64", (a) => `w_popcnt64(${a})`);
      break;
    case 0x7c:
      tx.bin("i64", (a, b) => S64(`${U64(a)} + ${U64(b)}`));
      break;
    case 0x7d:
      tx.bin("i64", (a, b) => S64(`${U64(a)} - ${U64(b)}`));
      break;
    case 0x7e:
      tx.bin("i64", (a, b) => S64(`${U64(a)} * ${U64(b)}`));
      break;
    case 0x7f:
      tx.effBin("i64", (a, b) => `w_div_s64(${a}, ${b})`);
      break;
    case 0x80:
      tx.effBin("i64", (a, b) => `w_div_u64(${a}, ${b})`);
      break;
    case 0x81:
      tx.effBin("i64", (a, b) => `w_rem_s64(${a}, ${b})`);
      break;
    case 0x82:
      tx.effBin("i64", (a, b) => `w_rem_u64(${a}, ${b})`);
      break;
    case 0x83:
      tx.bin("i64", (a, b) => `(${a} & ${b})`);
      break;
    case 0x84:
      tx.bin("i64", (a, b) => `(${a} | ${b})`);
      break;
    case 0x85:
      tx.bin("i64", (a, b) => `(${a} ^ ${b})`);
      break;
    case 0x86:
      tx.bin("i64", (a, b) => S64(`${U64(a)} << (${b} & 63)`));
      break;
    case 0x87:
      tx.bin("i64", (a, b) => `w_shr_s64(${a}, ${b})`);
      break;
    case 0x88:
      tx.bin("i64", (a, b) => S64(`${U64(a)} >> (${b} & 63)`));
      break;
    case 0x89:
      tx.bin("i64", (a, b) => `w_rotl64(${a}, ${b})`);
      break;
    case 0x8a:
      tx.bin("i64", (a, b) => `w_rotr64(${a}, ${b})`);
      break;
    // ── f32 arithmetic
    case 0x8b:
      tx.un("f32", (a) => `w_fabsf(${a})`);
      break;
    case 0x8c:
      tx.un("f32", (a) => `w_fnegf(${a})`);
      break;
    case 0x8d:
      tx.un("f32", (a) => `ceilf(${a})`);
      break;
    case 0x8e:
      tx.un("f32", (a) => `floorf(${a})`);
      break;
    case 0x8f:
      tx.un("f32", (a) => `truncf(${a})`);
      break;
    case 0x90:
      tx.un("f32", (a) => `nearbyintf(${a})`);
      break;
    case 0x91:
      tx.un("f32", (a) => `sqrtf(${a})`);
      break;
    case 0x92:
      tx.bin("f32", (a, b) => `(${a} + ${b})`);
      break;
    case 0x93:
      tx.bin("f32", (a, b) => `(${a} - ${b})`);
      break;
    case 0x94:
      tx.bin("f32", (a, b) => `(${a} * ${b})`);
      break;
    case 0x95:
      tx.bin("f32", (a, b) => `(${a} / ${b})`);
      break;
    case 0x96:
      tx.bin("f32", (a, b) => `w_fminf(${a}, ${b})`);
      break;
    case 0x97:
      tx.bin("f32", (a, b) => `w_fmaxf(${a}, ${b})`);
      break;
    case 0x98:
      tx.bin("f32", (a, b) => `w_copysignf(${a}, ${b})`);
      break;
    // ── f64 arithmetic
    case 0x99:
      tx.un("f64", (a) => `w_fabs(${a})`);
      break;
    case 0x9a:
      tx.un("f64", (a) => `w_fneg(${a})`);
      break;
    case 0x9b:
      tx.un("f64", (a) => `ceil(${a})`);
      break;
    case 0x9c:
      tx.un("f64", (a) => `floor(${a})`);
      break;
    case 0x9d:
      tx.un("f64", (a) => `trunc(${a})`);
      break;
    case 0x9e:
      tx.un("f64", (a) => `nearbyint(${a})`);
      break;
    case 0x9f:
      tx.un("f64", (a) => `sqrt(${a})`);
      break;
    case 0xa0:
      tx.bin("f64", (a, b) => `(${a} + ${b})`);
      break;
    case 0xa1:
      tx.bin("f64", (a, b) => `(${a} - ${b})`);
      break;
    case 0xa2:
      tx.bin("f64", (a, b) => `(${a} * ${b})`);
      break;
    case 0xa3:
      tx.bin("f64", (a, b) => `(${a} / ${b})`);
      break;
    case 0xa4:
      tx.bin("f64", (a, b) => `w_fmin(${a}, ${b})`);
      break;
    case 0xa5:
      tx.bin("f64", (a, b) => `w_fmax(${a}, ${b})`);
      break;
    case 0xa6:
      tx.bin("f64", (a, b) => `w_copysign(${a}, ${b})`);
      break;
    // ── conversions
    case 0xa7:
      tx.un("i32", (a) => `(int32_t)(uint32_t)(uint64_t)(${a})`);
      break;
    case 0xa8:
      tx.effUn("i32", (a) => `w_trunc_i32_f32(${a})`);
      break;
    case 0xa9:
      tx.effUn("i32", (a) => `w_trunc_u32_f32(${a})`);
      break;
    case 0xaa:
      tx.effUn("i32", (a) => `w_trunc_i32_f64(${a})`);
      break;
    case 0xab:
      tx.effUn("i32", (a) => `w_trunc_u32_f64(${a})`);
      break;
    case 0xac:
      tx.un("i64", (a) => `(int64_t)(${a})`);
      break;
    case 0xad:
      tx.un("i64", (a) => `(int64_t)(uint32_t)(${a})`);
      break;
    case 0xae:
      tx.effUn("i64", (a) => `w_trunc_i64_f32(${a})`);
      break;
    case 0xaf:
      tx.effUn("i64", (a) => `w_trunc_u64_f32(${a})`);
      break;
    case 0xb0:
      tx.effUn("i64", (a) => `w_trunc_i64_f64(${a})`);
      break;
    case 0xb1:
      tx.effUn("i64", (a) => `w_trunc_u64_f64(${a})`);
      break;
    case 0xb2:
      tx.un("f32", (a) => `(float)(${a})`);
      break;
    case 0xb3:
      tx.un("f32", (a) => `(float)(uint32_t)(${a})`);
      break;
    case 0xb4:
      tx.un("f32", (a) => `(float)(${a})`);
      break;
    case 0xb5:
      tx.un("f32", (a) => `(float)(uint64_t)(${a})`);
      break;
    case 0xb6:
      tx.un("f32", (a) => `(float)(${a})`);
      break;
    case 0xb7:
      tx.un("f64", (a) => `(double)(${a})`);
      break;
    case 0xb8:
      tx.un("f64", (a) => `(double)(uint32_t)(${a})`);
      break;
    case 0xb9:
      tx.un("f64", (a) => `(double)(${a})`);
      break;
    case 0xba:
      tx.un("f64", (a) => `(double)(uint64_t)(${a})`);
      break;
    case 0xbb:
      tx.un("f64", (a) => `(double)(${a})`);
      break;
    case 0xbc:
      tx.un("i32", (a) => `w_bits_f32(${a})`);
      break;
    case 0xbd:
      tx.un("i64", (a) => `w_bits_f64(${a})`);
      break;
    case 0xbe:
      tx.un("f32", (a) => `w_f32_of(${a})`);
      break;
    case 0xbf:
      tx.un("f64", (a) => `w_f64_of(${a})`);
      break;
    case 0xc0:
      tx.un("i32", (a) => `(int32_t)(int8_t)(${a})`);
      break;
    case 0xc1:
      tx.un("i32", (a) => `(int32_t)(int16_t)(${a})`);
      break;
    case 0xc2:
      tx.un("i64", (a) => `(int64_t)(int8_t)(${a})`);
      break;
    case 0xc3:
      tx.un("i64", (a) => `(int64_t)(int16_t)(${a})`);
      break;
    case 0xc4:
      tx.un("i64", (a) => `(int64_t)(int32_t)(${a})`);
      break;
    default:
      return false;
  }
  return true;
}

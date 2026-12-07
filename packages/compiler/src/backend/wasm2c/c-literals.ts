/* C spellings both profiles share: i32 and i64 constants (the minimum
 * written so it does not overflow) and a C identifier made from a wasm
 * name. */

export function cI32(v: number): string {
  v |= 0;
  return v === -2147483648 ? "(-2147483647 - 1)" : String(v);
}

export function cI64(v: bigint): string {
  v = BigInt.asIntN(64, v);
  return v === -(2n ** 63n) ? "(-9223372036854775807LL - 1)" : `${v}LL`;
}

export function cName(s: string): string {
  return s.replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
}

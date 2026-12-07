/* BigInt: the IrLibFn members from "big.lit" to "big.dvSet". One family of
 * the IrLibFn union (../lib-fn.ts), which is the union of its families, each
 * a contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. Member prefixes, in order of first appearance:
 * big. */

export type IrLibFnBigint =
  /** BigInt (the bigint kind; the WasmGC lanes only — backend/wasm/
   * bigint.ts). big.lit: the literal whose decimal spelling is its one
   * strLit argument. The operators take and answer bigint values with JS
   * semantics: div truncates, rem takes the dividend's sign, pow/shl/sar/
   * div/rem throw V8's RangeErrors, ushr always throws its TypeError.
   * big.eq is `===` (by value); big.cmp's third strLit argument is the
   * relation ("<", "<=", ">", ">="); big.cmpNum / big.numCmp compare a
   * bigint with a number (either order, NaN false), big.eqNum is `==`
   * between the two. Conversions: toStr (decimal), toStrRadix (number
   * radix, RangeError outside 2..36), toLocale (en-US grouping), inspect
   * ("123n"), toNum (Number(b)), fromNum (BigInt(n): RangeError for a
   * non-integer), fromStr (BigInt(s): SyntaxError), asIntN / asUintN
   * (number bits first). */
  | "big.lit"
  | "big.add"
  | "big.sub"
  | "big.mul"
  | "big.div"
  | "big.rem"
  | "big.pow"
  | "big.and"
  | "big.or"
  | "big.xor"
  | "big.shl"
  | "big.sar"
  | "big.ushr"
  | "big.neg"
  | "big.not"
  | "big.eq"
  | "big.cmp"
  | "big.cmpNum"
  | "big.numCmp"
  | "big.eqNum"
  | "big.truthy"
  | "big.toStr"
  | "big.toStrRadix"
  | "big.toLocale"
  | "big.inspect"
  | "big.toNum"
  | "big.fromNum"
  | "big.fromStr"
  | "big.asIntN"
  | "big.asUintN"
  /** Buffer's readBig(U)Int64(LE|BE) / writeBig(U)Int64(LE|BE) and
   * DataView's get/setBig(U)int64: (bytes, offset[, value], kind strLit
   * "u64le" | "u64be" | "i64le" | "i64be") for the Buffer pair, (bytes,
   * offset[, value], littleEndian, signed strLit "u" | "i") for DataView.
   * Node's bounds and value-range errors. */
  | "big.bufRead"
  | "big.bufWrite"
  | "big.dvGet"
  | "big.dvSet";

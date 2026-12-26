/* The runtime calls of IrLibFnBigint (ir/nodes/lib-fn/bigint.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnBigint } from "../../../ir/nodes/lib-fn/bigint.js";
import { THROWS, cannot, type RuntimeThrow } from "./entry.js";

/** Declared throwing because nobody has read it: no program of the corpus uses it. */
const UNREAD = THROWS;

export const BIGINT_THROWS = {
  "big.lit": cannot("reads the immutable global that holds the literal"),
  "big.add": cannot("adds or subtracts two bigints, with no size limit check"),
  "big.sub": cannot("adds or subtracts two bigints, with no size limit check"),
  // BigInt's RangeErrors/SyntaxErrors/TypeErrors (bigint.ts)
  "big.mul": THROWS,
  "big.div": THROWS,
  "big.rem": THROWS,
  "big.pow": THROWS,
  "big.and": cannot("combines the bits of two bigints"),
  "big.or": UNREAD,
  "big.xor": UNREAD,
  "big.shl": THROWS,
  "big.sar": THROWS,
  "big.ushr": THROWS,
  "big.neg": UNREAD,
  "big.not": UNREAD,
  "big.eq": cannot("compares two bigints by value"),
  "big.cmp": cannot("compares two bigints by value"),
  "big.cmpNum": UNREAD,
  "big.numCmp": UNREAD,
  "big.eqNum": UNREAD,
  "big.truthy": UNREAD,
  "big.toStr": UNREAD,
  "big.toStrRadix": THROWS,
  "big.toLocale": UNREAD,
  "big.inspect": cannot("writes a bigint's decimal digits and appends the letter n"),
  "big.toNum": cannot("converts a bigint to the nearest double"),
  "big.fromNum": THROWS,
  "big.fromStr": THROWS,
  "big.asIntN": THROWS,
  "big.asUintN": THROWS,
  "big.bufRead": THROWS,
  "big.bufWrite": THROWS,
  "big.dvGet": THROWS,
  "big.dvSet": THROWS,
} satisfies Readonly<Record<IrLibFnBigint, RuntimeThrow>>;

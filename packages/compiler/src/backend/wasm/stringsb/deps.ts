/* What strings.ts's StrBuilder needs from the module it builds into:
 * StrDeps. */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import type { VecInfo } from "../arrays.js";
import type { BytesElem } from "../typedarrays.js";

export interface StrDeps {
  /** The string[] vector machinery for split: the interned vec(str) info
   * plus %w.vec.push1's index (growth included). */
  vecStr: () => { info: VecInfo; push1: number };
  /** INC-25 P5: the interned vec(f64) info — string.fromCharCode's
   * packed-argument form (`String.fromCharCode(a, b, c)` and the plain
   * `[...codes]` spread both lower to `array<f64>`, validate.ts's
   * `argTypes: [null]` first arm). The SAME VecInfo math.maxArr/minArr's
   * own inline `vecInfoFor(arrayOf(F64), ...)` call interns under the
   * identical "vec(f64)" key — sharing the one struct/bufType, not
   * minting a second. */
  vecF64: () => VecInfo;
  /** %w.concat's index — INC-25 P5's string.raw needs it (piece-by-piece
   * accumulation, dyn.ts's own toStr() precedent: "the only string-
   * building primitive the tier has"). */
  concat: () => number;
  /** GH #93: repeat's RangeErrors, left pending in the cell. */
  repeatRange: (c: Code, countLocal: number) => void;
  repeatTooLong: (c: Code) => void;
  /** INC-25 P5's fromCharCodeBytes: typed/element.ts's own (bytes, f64
   * index) -> f64 element read (already widened/sign-extended per elem
   * kind — CP1 §10's enumeration, all four kinds validate.ts's `bytes`
   * arg type can carry), the elem-independent bytes struct ref, and the
   * elem-independent element-count reader. */
  bytesRef: () => ValType;
  bytesGet: (elem: BytesElem) => number;
  bytesLength: () => number;
  /** Strings unit S3: slices.ts %w.str.span — ($chars, i32 off, i32 cnt)
   * → a str value (a view at 13 units or more) — when the module holds
   * slice views; split's pieces are then values. Absent: flat copies. */
  span?: () => number;
}

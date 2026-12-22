/* The frame of %w.assert.cfValue's body: its Code, the dyn builder and type,
 * its locals and the shared append closures. inspb/cf-value.ts's cfValue
 * builds it once and hands it to each arm's emitter in cf-valueb/ (scalars,
 * func, bytes, arr, obj) in turn, then sets the body from its Code. Passed
 * explicitly, never a module-level singleton. */
import type { Code } from "../../code.js";
import type { DynBuilder } from "../../dyn.js";

/** The shared state of %w.assert.cfValue's body emitters. Parameters:
 * D = 0, INDENT = 1, RT = 2; the declared locals follow in setBody's order
 * (local 4 is unused). */
export interface CfValueFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The dyn builder (this.deps.dyn()). */
  readonly dyn: DynBuilder;
  /** The dyn box's struct type index. */
  readonly dynT: number;
  /** Param 0: the value to render. */
  readonly D: number;
  /** Param 1: the column this value's continuation lines start at. */
  readonly INDENT: number;
  /** Param 2: Node's recurseTimes. */
  readonly RT: number;
  /** Local 3: the value's kind. */
  readonly K: number;
  /** Local 5 (BYTES). */
  readonly BREF: number;
  /** Local 6 (BYTES). */
  readonly ISBUF: number;
  /** Local 7 (BYTES). */
  readonly BLEN: number;
  /** Local 8 (BYTES). */
  readonly BI: number;
  /** Local 9 (ARR). */
  readonly AVEC: number;
  /** Local 10 (ARR). */
  readonly ALEN: number;
  /** Local 11 (ARR). */
  readonly AI: number;
  /** Local 12 (OBJ). */
  readonly OP: number;
  /** Local 13 (OBJ). */
  readonly ONULLP: number;
  /** Local 14 (OBJ). */
  readonly OLEN: number;
  /** Local 15 (OBJ). */
  readonly OENTRIES: number;
  /** Local 16 (OBJ). */
  readonly OI: number;
  /** Local 17 (OBJ). */
  readonly OENTRY: number;
  /** Local 18 (OBJ). */
  readonly OMARK: number;
  /** Local 19 (OBJ). */
  readonly OSTRARR: number;
  /** Local 20 (OBJ sort). */
  readonly SJ: number;
  /** Local 21 (OBJ sort). */
  readonly SIDX: number;
  /** Local 22 (OBJ). */
  readonly STMP: number;
  /** Local 23 (FUNC): the render name. */
  readonly FNM: number;
  /** Local 24 (FUNC): FN_CLOS, the seen-stack key. */
  readonly FCLOS: number;
  /** Local 25 (FUNC): objWalk's boxed ARR result. */
  readonly FENTS: number;
  /** Local 26 (FUNC): FENTS's raw ARR payload. */
  readonly FVEC: number;
  /** Local 27 (FUNC). */
  readonly FLEN: number;
  /** Local 28 (FUNC). */
  readonly FI: number;
  /** Local 29 (FUNC): one [key,value] pair. */
  readonly FPAIR: number;
  /** Local 30 (FUNC): FPAIR's raw ARR payload. */
  readonly FPP: number;
  /** Local 31 (FUNC). */
  readonly FMARK: number;
  /** Local 32 (FUNC). */
  readonly FSTRARR: number;
  /** Local 33 (FUNC sort). */
  readonly FSJ: number;
  /** Local 34 (FUNC sort). */
  readonly FSIDX: number;
  /** Local 35 (FUNC). */
  readonly FSTMP: number;
  /** Local 36 (ARR): the hole-run end. */
  readonly AJ: number;
  /** Local 37: the value is a byte array whose prototype is now null; null in a module where none can be. */
  readonly NULLED: number | null;
  /** Local 38: the text before the braces of a byte array with a replaced prototype, or null; null where NULLED is. */
  readonly BYTES_NAME: number | null;
  /** Appends a literal string (this.deps.lit + ibPuts). */
  readonly putLit: (s: string) => void;
  /** Appends one character (ibPutc). */
  readonly putc: (ch: string) => void;
  /** Appends the count pushN pushes as spaces (ibSpaces). */
  readonly spaces: (pushN: () => void) => void;
}

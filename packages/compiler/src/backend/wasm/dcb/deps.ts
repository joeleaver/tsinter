/* What dc.ts's DcBuilder needs from the module it builds into: DcDeps
 * (the runtime fence, strings, the dyn vector, the exception cell, the
 * job queues and the promise machinery). */
import { Code } from "../code.js";
import type { VecInfo } from "../arrays.js";
import type { ValType } from "../module.js";

export interface DcDeps {
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  strRef: () => ValType;
  strType: () => number;
  lit: (c: Code, s: string) => void;
  concat: () => number;
  strEq: () => number;
  f64ToStr: () => number;
  /** The dyn vector (an ARR payload) and its push / new-with-length. */
  vec: () => VecInfo;
  vecPush: () => number;
  vecNewLen: () => number;
  /** Fill the exception cell with a builtin error instance. */
  setCellError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, code: string | null) => void;
  exc: () => { kindG: number; f64G: number; refG: number; preG: number; caughtT: number };
  cellClear: (c: Code) => void;
  /** () -> dyn: the PENDING exception as a dyn value (caughtToDyn's ladder
   * over the cell). */
  cellToDyn: () => number;
  voidClos: () => { clos: number; fn: number };
  nextTickEnqueue: () => number;
  /** (void closure) -> f64 — the immediate queue. */
  setImmediate: () => number;
  promRef: () => ValType;
  promT: () => number;
  mint: () => number;
  settle: () => number;
  /** (PROMISE box, handler vector, mode) -> the derived PROMISE box. */
  thenGo: () => number;
  thenMode: number;
  excRef: number;
  /** The module reaches AsyncLocalStorage: jobs capture the frame. */
  alsLive: boolean;
}

/* The ARR arm of `%w.dyn.invoke:<method>` (dyn.ts invokeRaw): a dyn
 * receiver that is an array, one arm per Array.prototype method this tier
 * answers. invokeRaw owns the helper's signature and its one local frame
 * (every method's locals at fixed indices, whichever arms a name grows);
 * this file names that frame and dispatches on the method, and the arms
 * live by responsibility in dyn-arr-mutators.ts, dyn-arr-copies.ts,
 * dyn-arr-search.ts, dyn-arr-callbacks.ts and dyn-arr-sort.ts. Moved out
 * of dyn.ts unchanged (GH #214 H0a). */
import type { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { emitArrGetLive, emitArrPresent } from "./dyn-array.js";
import { emitFill, emitPopShift, emitPush, emitReverse, emitSplice, emitUnshift } from "./dyn-arr-mutators.js";
import { emitAt, emitConcat, emitFlat, emitSlice, emitToReversed, emitWith } from "./dyn-arr-copies.js";
import { emitIndexSearch, emitJoin } from "./dyn-arr-search.js";
import { emitSort, emitToSorted } from "./dyn-arr-sort.js";
import { emitCallbackWalk, emitFindLast, emitReduce } from "./dyn-arr-callbacks.js";

/** What invokeRaw hands its ARR arm: the builder, the code being emitted,
 * the method name, invokeRaw's constants and its local indices (params 0
 * recv, 1 args, 2 what), and its helper closures. */
export interface ArrInvokeBase {
  readonly b: DynBuilder;
  readonly c: Code;
  readonly method: string;
  readonly dynT: number;
  readonly vecT: number;
  /** The string concat function's index. */
  readonly concat: number;
  readonly A: number;
  readonly N: number;
  readonly I: number;
  readonly ARGC: number;
  readonly OUT: number;
  readonly E: number;
  readonly R: number;
  readonly CB: number;
  readonly MSG: number;
  readonly S: number;
  readonly F0: number;
  readonly F1: number;
  readonly M: number;
  readonly J: number;
  readonly B: number;
  readonly A2: number;
  readonly R2S: number;
  /** Argument `i` as JS sees it: the value, or `undefined` past the end. */
  readonly argAt: (i: number) => void;
  /** Bail out of a sub-helper that may have thrown. */
  readonly bailIfPending: () => void;
  /** A counted forward loop `for (I = from; I < limitPush(); I++)`. */
  readonly forLoop: (pushLimit: () => void, body: () => void) => void;
  /** `local A = payload vector`, then `N = its length`. */
  readonly loadArr: () => void;
}

/** The frame every ARR arm emits into: the base plus the two element
 * readers the arms share. */
export interface ArrInvokeFrame extends ArrInvokeBase {
  /** `A[i]` for a loop cursor, one reader per accessor class (dyn-array.ts):
   * `elemGet` the element as a value (a hole reads `undefined`), `elemHas`
   * the slot for a presence test, `elemMove` the slot for a copy into
   * another vector that keeps holes. The vector struct is re-read every
   * step, so a `push` from inside a callback that REPLACED the buffer is
   * picked up (JS iterates the live array, and so does this). */
  readonly elemGet: (cursor: number) => void;
  readonly elemHas: (cursor: number) => void;
  readonly elemMove: (cursor: number) => void;
  /** `Get(O, k)` against the live array: `undefined` past its length. */
  readonly elemLive: (cursor: number) => void;
  /** i32: is there an element at a cursor below the live length. */
  readonly elemPresent: (cursor: number) => void;
  /** The live length, C's `recv->v.arr.len` read fresh. */
  readonly liveLen: () => void;
  /** What map and filter build when the receiver is no plain array
   * (dyn-bytes-invoke.ts); absent, a dynamic array. */
  readonly collect?: ArrCollect;
}

/** The result of map and filter over a receiver that is no plain array. */
export interface ArrCollect {
  /** map: makes the result, before the first call. */
  readonly mapBegin: () => void;
  /** map: stores the callback's answer (R) at I, converted. */
  readonly mapStore: () => void;
  /** map: the result as a value. */
  readonly mapEnd: () => void;
  /** filter: the kept elements (OUT, a dynamic vector) as a value. */
  readonly filterEnd: () => void;
}

/** Emits the ARR arm's body for `base.method`; every arm leaves the
 * call's result (or null with an exception pending) on the stack. */
export function emitArrInvoke(base: ArrInvokeBase): void {
  const { b, c, A } = base;
  base.loadArr();
  const elemGet = (cursor: number): void => b.arrGet(c, (x) => x.localGet(A), (x) => x.localGet(cursor));
  const elemHas = (cursor: number): void => b.arrHas(c, (x) => x.localGet(A), (x) => x.localGet(cursor));
  const elemMove = (cursor: number): void => b.arrMove(c, (x) => x.localGet(A), (x) => x.localGet(cursor));
  const liveLen = (): void => {
    b.arrLen(c, (x) => x.localGet(A));
  };
  const elemLive = (cursor: number): void => emitArrGetLive(b, c, (x) => x.localGet(A), (x) => x.localGet(cursor));
  const elemPresent = (cursor: number): void => emitArrPresent(b, c, (x) => x.localGet(A), (x) => x.localGet(cursor));
  const f: ArrInvokeFrame = { ...base, elemGet, elemHas, elemMove, elemLive, elemPresent, liveLen };
  switch (base.method) {
    case "push":
      emitPush(f);
      return;
    case "pop":
    case "shift":
      emitPopShift(f);
      return;
    case "unshift":
      emitUnshift(f);
      return;
    case "slice":
      emitSlice(f);
      return;
    case "flat":
      emitFlat(f);
      return;
    case "at":
      emitAt(f);
      return;
    case "indexOf":
    case "lastIndexOf":
    case "includes":
      emitIndexSearch(f);
      return;
    case "toString":
    case "join":
      emitJoin(f);
      return;
    case "concat":
      emitConcat(f);
      return;
    case "reverse":
      emitReverse(f);
      return;
    case "sort":
      emitSort(f);
      return;
    case "forEach":
    case "map":
    case "filter":
    case "some":
    case "every":
    case "find":
    case "findIndex":
    case "flatMap":
      emitCallbackWalk(f);
      return;
    // ── unit H: `any[]` IS the island array, so the methods a
    // static any[] answered through its own intrinsics now run
    // here — each arm is ECMA-262's algorithm over the dense
    // vector (elements read live, the length captured where the
    // spec captures it), Node-measured texts.
    case "reduce":
    case "reduceRight":
      emitReduce(f);
      return;
    case "findLast":
    case "findLastIndex":
      emitFindLast(f);
      return;
    case "toReversed":
      emitToReversed(f);
      return;
    case "toSorted":
      emitToSorted(f);
      return;
    case "with":
      emitWith(f);
      return;
    case "splice":
      emitSplice(f);
      return;
    case "fill":
      emitFill(f);
      return;
    default:
      // ARR_METHODS and this switch are one list; a name in the
      // set with no arm is an emitter bug, not a runtime one.
      throw new Error(`wasm emitter bug: no ARR arm for dyn invoke '${base.method}'`);
  }
}

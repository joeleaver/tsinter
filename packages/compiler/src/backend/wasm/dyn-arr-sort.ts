/* Sorting a dynamic array: the `sort` and `toSorted` arms of
 * `%w.dyn.invoke:<method>` (dyn.ts invokeRaw) and the dyn instance of
 * sort.ts's TimSort they run (its comparison, its element classes). Moved
 * out of dyn.ts unchanged (GH #214 H0a); the frame the arms emit into is
 * dyn-arr-invoke.ts's. */
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND, DYN_NUM } from "./dynb/layout.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";
import { Code } from "./code.js";
import { F64, I32 } from "./module.js";
import { emitNumberCompareDefault, type SortInstance } from "./sort.js";

/** invoke's ARR arm for `sort`. */
export function emitSort(f: ArrInvokeFrame): void {
  const { b, c, dynT, concat, A, N, CB, MSG, B, argAt } = f;
  const k = b.arrKit();
  argAt(0);
  c.localTee(CB);
  c.structGet(dynT, DYN_KIND);
  c.localSet(B);
  c.localGet(B);
  c.i32Const(DK.UNDEF);
  c.i32Ne();
  c.localGet(B);
  c.i32Const(DK.FUNC);
  c.i32Ne();
  c.i32And();
  c.ifVoid();
  // V8 folds the whole received VALUE in here — unlike the
  // callback gate above, which names its type. The image is
  // NOT `String(v)`: building a message must not run user
  // code, so an object renders "#<Object>" and an array
  // "[object Array]" (`v8Str`, measured against Node).
  k.deps.lit(c, "The comparison function must be either a function or undefined: ");
  c.localGet(CB);
  c.call(b.v8Str());
  c.call(concat);
  c.localSet(MSG);
  k.deps.throwTypeError(c, (x) => x.localGet(MSG));
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(N);
  c.i32Const(1);
  c.i32GtU();
  c.ifVoid();
  c.localGet(A);
  c.localGet(B);
  c.i32Const(DK.FUNC);
  c.i32Eq();
  c.ifResult(b.dynRef());
  c.localGet(CB);
  c.else_();
  c.refNull(dynT);
  c.end();
  c.call(sortArr(b));
  c.i32Eqz();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  c.end();
  c.localGet(0);
}

/** invoke's ARR arm for `toSorted`. */
export function emitToSorted(f: ArrInvokeFrame): void {
  const { b, c, dynT, concat, A, OUT, CB, MSG, B, argAt } = f;
  const k = b.arrKit();
  argAt(0);
  c.localTee(CB);
  c.structGet(dynT, DYN_KIND);
  c.localSet(B);
  c.localGet(B);
  c.i32Const(DK.UNDEF);
  c.i32Ne();
  c.localGet(B);
  c.i32Const(DK.FUNC);
  c.i32Ne();
  c.i32And();
  c.ifVoid();
  k.deps.lit(c, "The comparison function must be either a function or undefined: ");
  c.localGet(CB);
  c.call(b.v8Str());
  c.call(concat);
  c.localSet(MSG);
  k.deps.throwTypeError(c, (x) => x.localGet(MSG));
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(A);
  c.localGet(B);
  c.i32Const(DK.FUNC);
  c.i32Eq();
  c.ifResult(b.dynRef());
  c.localGet(CB);
  c.else_();
  c.refNull(dynT);
  c.end();
  c.call(toSortedArr(b));
  c.localTee(OUT);
  c.refIsNull();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** %w.dyn.sortCmp(cmp, x, y) → f64: one comparison of `Array.prototype.sort`
 * over elements the sort's pre-processing already rid of undefined. With a
 * comparator its answer is ToNumber's (NaN reads as 0 in the sort; a throw leaves
 * the exception pending, which the sort tests). A null `cmp` takes
 * SortCompareDefault: two numbers through their spellings, anything else as the
 * ToString images ordered by UTF-16 code unit. */
export function sortCmp(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("sortCmp", [b.dynRef(), b.dynRef(), b.dynRef()], [F64], (idx) => {
    const dynT = b.dynT();
    const c = new Code();
    const V = 3;
    const R = 4;
    const FX = 5;
    const FY = 6;
    const XI = 7;
    const YI = 8;
    const SX = 9;
    const SY = 10;
    c.localGet(0);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    b.pushNewArr(c);
    c.localSet(V);
    c.localGet(V);
    c.localGet(1);
    c.call(b.arrPush());
    c.localGet(V);
    c.localGet(2);
    c.call(b.arrPush());
    c.localGet(0);
    c.localGet(V);
    k.deps.lit(c, "comparefn");
    c.call(b.callFn());
    c.localTee(R);
    c.refIsNull();
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    c.localGet(R);
    c.call(k.deps.jsToNumber());
    c.return_();
    c.end();
    const isNum = (l: number): void => {
      c.localGet(l);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.NUM);
      c.i32Eq();
    };
    isNum(1);
    isNum(2);
    c.i32And();
    c.ifVoid();
    c.localGet(1);
    c.structGet(dynT, DYN_NUM);
    c.localSet(FX);
    c.localGet(2);
    c.structGet(dynT, DYN_NUM);
    c.localSet(FY);
    emitNumberCompareDefault(c, FX, FY, XI, YI, k.deps.arraySort().smiCompare(), () => k.deps.f64ToStr(), () => k.deps.strCmpU16());
    c.return_();
    c.end();
    // GH #134: each element's own conversion (x first, as V8's
    // SortCompareDefault); a member's throw answers 0 with the
    // exception pending, which the sort tests.
    c.localGet(1);
    c.call(b.toStrUser());
    c.localTee(SX);
    c.refIsNull();
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    c.localGet(2);
    c.call(b.toStrUser());
    c.localTee(SY);
    c.refIsNull();
    c.ifVoid();
    c.f64Const(0);
    c.return_();
    c.end();
    c.localGet(SX);
    c.localGet(SY);
    c.call(k.deps.strCmpU16());
    c.f64ConvertI32S();
    k.mb.setBody(idx, [b.arrRef(), b.dynRef(), F64, F64, I32, I32, k.deps.strRef(), k.deps.strRef()], c.bytes());
  });
}

/** %w.dyn.sortClass(d) → 0 an element, 1 undefined, 2 a hole (a null slot). */
function sortClass(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("sortClass", [b.dynRef()], [I32], (idx) => {
    const c = new Code();
    c.localGet(0);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(2);
    c.else_();
    c.localGet(0);
    c.structGet(b.dynT(), DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.end();
    k.mb.setBody(idx, [], c.bytes());
  });
}

function sortInstance(b: DynBuilder): SortInstance {
  const k = b.arrKit();
  const v = k.deps.arrVec();
  return {
    key: "dyn",
    elem: b.dynRef(),
    arrayType: v.bufType,
    packed: false,
    ctx: b.dynRef(),
    compare: sortCmp(b),
    classify: sortClass(b),
  };
}

/** %w.sort.dyn.vecSort(vec, cmp) → i32 ok: V8's TimSort over the dyn vector
 * (sort.ts). Answers 0 with the exception pending when a comparator threw. */
export function sortArr(b: DynBuilder): number {
  const k = b.arrKit();
  return k.deps.arraySort().vecSort(
    sortInstance(b),
    k.deps.arrVec(),
    (c) => c.globalGet(b.undefinedGlobal()),
    (c) => c.refNull(b.dynT()),
  );
}

/** %w.sort.dyn.vecToSorted(vec, cmp) → the sorted copy, null when a comparator
 * threw. */
export function toSortedArr(b: DynBuilder): number {
  const k = b.arrKit();
  return k.deps.arraySort().vecToSorted(sortInstance(b), k.deps.arrVec(), (c) => c.globalGet(b.undefinedGlobal()));
}

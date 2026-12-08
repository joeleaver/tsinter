/* The dynamic array's COPYING methods over a dyn receiver: slice, flat,
 * at, concat, toReversed and with — the arms of `%w.dyn.invoke:<method>`
 * (dyn.ts invokeRaw) that read the receiver and build a new array (or,
 * for `at`, answer one element) — plus `flat`'s FlattenIntoArray helper.
 * Moved out of dyn.ts unchanged (GH #214 H0a); the frame they emit into
 * is dyn-arr-invoke.ts's. */
import type { DynBuilder } from "./dyn.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";
import { Code } from "./code.js";
import { F64, I32 } from "./module.js";

/** invoke's ARR arm for `slice`. */
export function emitSlice(f: ArrInvokeFrame): void {
  const { b, c, N, I, OUT, F0, F1, J, bailIfPending, forLoop, elemMove } = f;
  c.localGet(1);
  c.i32Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F0);
  bailIfPending();
  // The END defaults to `len` and spells its undefined
  // case AS that default ("if end is undefined, let
  // relativeEnd be len"), so absent and undefined answer
  // the same thing here.
  c.localGet(1);
  c.i32Const(1);
  c.localGet(N);
  c.f64ConvertI32U();
  c.localGet(N);
  c.f64ConvertI32U();
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F1);
  bailIfPending();
  c.localGet(F0);
  c.localGet(N);
  c.call(b.relIdx());
  c.localSet(I);
  c.localGet(F1);
  c.localGet(N);
  c.call(b.relIdx());
  c.localSet(J);
  b.pushNewArr(c);
  c.localSet(OUT);
  forLoop(
    () => c.localGet(J),
    () => {
      c.localGet(OUT);
      elemMove(I);
      c.call(b.arrPush());
    },
  );
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** invoke's ARR arm for `flat`. */
export function emitFlat(f: ArrInvokeFrame): void {
  const { b, c, dynT, concat, A, OUT, MSG, F0, M, B, argAt, bailIfPending } = f;
  const k = b.arrKit();
  // Array.prototype.flat(depth): depthNum is 1 when depth is
  // undefined (absent or passed), else ToIntegerOrInfinity
  // (ToNumber, NaN to 0, truncate; ±Infinity kept), and a
  // negative depth flattens nothing (FlattenIntoArray only
  // descends while depth > 0). A fresh array, always.
  // An object depth would need ToPrimitive (valueOf/toString),
  // which %w.jsToNumber does not run: a loud fence, idxArg's
  // own text shape, never a silent NaN-to-0.
  argAt(0);
  c.localTee(M);
  c.structGet(dynT, DYN_KIND);
  c.localSet(B);
  c.localGet(B);
  c.i32Const(DK.NUM);
  c.i32Ne();
  c.localGet(B);
  c.i32Const(DK.STR);
  c.i32Ne();
  c.i32And();
  c.localGet(B);
  c.i32Const(DK.BOOL);
  c.i32Ne();
  c.i32And();
  c.localGet(B);
  c.i32Const(DK.NULL);
  c.i32Ne();
  c.i32And();
  c.localGet(B);
  c.i32Const(DK.UNDEF);
  c.i32Ne();
  c.i32And();
  c.ifVoid();
  c.localGet(2);
  k.deps.lit(c, ": non-primitive depth arguments on a dynamic receiver are not supported yet");
  c.call(concat);
  c.localSet(MSG);
  k.deps.fence(c, (x) => x.localGet(MSG));
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(M);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.UNDEF);
  c.i32Eq();
  c.ifResult(F64);
  c.f64Const(1);
  c.else_();
  c.localGet(M);
  c.call(k.deps.jsToNumber());
  c.localSet(F0);
  c.localGet(F0);
  c.localGet(F0);
  c.f64Ne();
  c.ifResult(F64);
  c.f64Const(0);
  c.else_();
  c.localGet(F0);
  c.f64Trunc();
  c.end();
  c.end();
  c.localSet(F0);
  bailIfPending();
  b.pushNewArr(c);
  c.localSet(OUT);
  c.localGet(OUT);
  c.localGet(A);
  c.localGet(F0);
  c.i32Const(0);
  c.call(flatInto(b));
  bailIfPending();
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** invoke's ARR arm for `at`. */
export function emitAt(f: ArrInvokeFrame): void {
  const { b, c, N, I, F0, bailIfPending, elemGet } = f;
  c.localGet(1);
  c.i32Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F0);
  bailIfPending();
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.ifVoid();
  c.localGet(N);
  c.f64ConvertI32U();
  c.localGet(F0);
  c.f64Add();
  c.localSet(F0);
  c.end();
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.localGet(F0);
  c.localGet(N);
  c.f64ConvertI32U();
  c.f64Ge();
  c.i32Or();
  c.ifVoid();
  c.globalGet(b.undefinedGlobal());
  c.return_();
  c.end();
  c.localGet(F0);
  c.i32TruncF64S();
  c.localSet(I);
  elemGet(I);
}

/** invoke's ARR arm for `concat`. */
export function emitConcat(f: ArrInvokeFrame): void {
  const { b, c, dynT, N, I, ARGC, OUT, E, J, A2, forLoop, elemMove } = f;
  b.pushNewArr(c);
  c.localSet(OUT);
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(OUT);
      elemMove(I);
      c.call(b.arrPush());
    },
  );
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(ARGC),
    () => {
      b.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.localTee(E);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      // An ARRAY argument spills its elements — one level,
      // JS's own concat depth.
      b.arrPayload(c, (x) => x.localGet(E));
      c.localSet(A2);
      c.i32Const(0);
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      b.arrLen(c, (x) => x.localGet(A2));
      c.i32GeU();
      c.brIf(1);
      c.localGet(OUT);
      b.arrMove(c, (x) => x.localGet(A2), (x) => x.localGet(J));
      c.call(b.arrPush());
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.else_();
      c.localGet(OUT);
      c.localGet(E);
      c.call(b.arrPush());
      c.end();
    },
  );
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** invoke's ARR arm for `toReversed`. */
export function emitToReversed(f: ArrInvokeFrame): void {
  const { b, c, N, I, OUT, J, forLoop, elemGet } = f;
  b.pushNewArr(c);
  c.localSet(OUT);
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      c.localSet(J);
      c.localGet(OUT);
      elemGet(J);
      c.call(b.arrPush());
    },
  );
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** invoke's ARR arm for `with`. */
export function emitWith(f: ArrInvokeFrame): void {
  const { b, c, dynT, concat, N, I, OUT, MSG, F0, J, argAt, bailIfPending, forLoop, elemGet } = f;
  const k = b.arrKit();
  c.localGet(1);
  c.i32Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F0);
  bailIfPending();
  // actualIndex = rel >= 0 ? rel : len + rel; out of
  // [0, len) is V8's RangeError over the argument's text.
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.ifVoid();
  c.localGet(F0);
  c.localGet(N);
  c.f64ConvertI32U();
  c.f64Add();
  c.localSet(F0);
  c.end();
  c.localGet(F0);
  c.f64Const(0);
  c.f64Lt();
  c.localGet(F0);
  c.localGet(N);
  c.f64ConvertI32U();
  c.f64Ge();
  c.i32Or();
  c.ifVoid();
  k.deps.lit(c, "Invalid index : ");
  argAt(0);
  c.call(b.toStr());
  c.call(concat);
  c.localSet(MSG);
  k.deps.throwError(c, "%RangeError", "RangeError", (x) => x.localGet(MSG));
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(F0);
  c.i32TruncF64S();
  c.localSet(J);
  b.pushNewArr(c);
  c.localSet(OUT);
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(OUT);
      c.localGet(I);
      c.localGet(J);
      c.i32Eq();
      c.ifResult(b.dynRef());
      argAt(1);
      c.else_();
      elemGet(I);
      c.end();
      c.call(b.arrPush());
    },
  );
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** How deep `flat`'s FlattenIntoArray recursion goes before it throws
 * the RangeError V8's own stack overflow throws there (SEMANTICS.md
 * S043's unit-P amendment). Node v24.18.1 overflows between 8000 and
 * 9000 levels, depending on the stack already in use; this tier stops
 * at a fixed depth the wasm stack always has room for. */
export const FLAT_MAX_NEST = 1000;

/** %w.dyn.flatInto(out, src, depth, nest) — ECMA-262's
 * FlattenIntoArray over a dyn vector: every element of `src` in order
 * onto `out`, an element that is itself an ARR flattened one level
 * deeper while `depth` (already ToIntegerOrInfinity'd, >= 0, possibly
 * +Infinity) is above 0. A null slot is a hole (HasProperty false) and
 * is skipped; the source length is read once and an index the array
 * has since shrunk past is skipped (the live vector is re-read each
 * step, as JS reads the live array). Past FLAT_MAX_NEST nested levels —
 * a cyclic array under `flat(Infinity)` among them — it leaves V8's
 * own "Maximum call stack size exceeded" RangeError in the cell; the
 * caller checks. Only DK.ARR flattens (IsArray): typed arrays, strings,
 * objects with a length push whole, as in JS. */
export function flatInto(b: DynBuilder): number {
  const k = b.arrKit();
  return k.cached("flatInto", [b.arrRef(), b.arrRef(), F64, I32], [], (idx) => {
    const dynT = b.dynT();
    const c = new Code();
    const OUT = 0, SRC = 1, DEPTH = 2, NEST = 3;
    const N = 4, I = 5, E = 6;
    b.arrLen(c, (x) => x.localGet(SRC));
    c.localSet(N);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(N);
    c.i32GeU();
    c.brIf(1);
    // Shrunk past: HasProperty is false from here on.
    c.localGet(I);
    b.arrLen(c, (x) => x.localGet(SRC));
    c.i32GeU();
    c.brIf(1);
    b.arrHas(c, (x) => x.localGet(SRC), (x) => x.localGet(I));
    c.localTee(E);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(DEPTH);
    c.f64Const(0);
    c.f64Gt();
    c.ifResult(I32);
    c.localGet(E);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.ARR);
    c.i32Eq();
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    c.localGet(NEST);
    c.i32Const(FLAT_MAX_NEST);
    c.i32GeU();
    c.ifVoid();
    k.deps.throwError(c, "%RangeError", "RangeError", (x) => k.deps.lit(x, "Maximum call stack size exceeded"));
    c.return_();
    c.end();
    c.localGet(OUT);
    b.arrPayload(c, (x) => x.localGet(E));
    c.localGet(DEPTH);
    c.f64Const(1);
    c.f64Sub();
    c.localGet(NEST);
    c.i32Const(1);
    c.i32Add();
    c.call(idx);
    c.globalGet(k.deps.excKind());
    c.ifVoid();
    c.return_();
    c.end();
    c.else_();
    c.localGet(OUT);
    c.localGet(E);
    c.call(b.arrPush());
    c.end();
    c.end();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    k.mb.setBody(idx, [I32, I32, b.dynRef()], c.bytes());
  });
}

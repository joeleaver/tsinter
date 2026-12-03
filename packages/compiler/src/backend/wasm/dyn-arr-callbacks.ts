/* The dynamic array's CALLBACK methods over a dyn receiver: forEach, map,
 * filter, some, every, find, findIndex, flatMap, reduce, reduceRight,
 * findLast and findLastIndex — the arms of `%w.dyn.invoke:<method>`
 * (dyn.ts invokeRaw) that call user code per element. Moved out of dyn.ts
 * unchanged (GH #214 H0a); the frame they emit into is
 * dyn-arr-invoke.ts's. */
import { DK, DYN_KIND } from "./dyn.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";

/** invoke's ARR arm for `forEach`, `map`, `filter`, `some`, `every`, `find`, `findIndex`, `flatMap`:
 * `flatMap` is UNREACHABLE today: the frontend's dispatch
 * allowlist does not carry the name, so no `dynInvoke` node
 * ever asks for this helper. The arm stays filled anyway,
 * on the S019 ERR_-arm precedent and the sequencing rule
 * this file runs on — an arm transcribed before its
 * producer exists is one that lands RIGHT when the producer
 * does. Adding the name to DYN_DISPATCH_METHODS is the
 * whole of its activation.
 */
export function emitCallbackWalk(f: ArrInvokeFrame): void {
  const { b, c, method, dynT, N, I, OUT, E, R, CB, J, B, A2, forLoop, elemGet, elemHas, liveLen } = f;
  // find/findIndex visit every index, a hole as `undefined` (G); the rest
  // skip a hole (H, the caller's presence test from H1).
  const walkElem = method === "find" || method === "findIndex" ? elemGet : elemHas;
  c.localGet(1);
  c.call(b.cbGate());
  c.i32Eqz();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
  c.localSet(CB);
  const collects = method === "map" || method === "filter" || method === "flatMap";
  if (collects) {
    b.pushNewArr(c);
    c.localSet(OUT);
  }
  if (method === "map") {
    // map binds `len` for its RESULT too (the spec builds
    // the output array at exactly that length before the
    // first step), so the output is pre-filled here and the
    // loop WRITES rather than appends. A step the shrink
    // guard below skips therefore leaves its slot at THE
    // undefined immortal, where Node leaves a HOLE: length,
    // `join`'s empty rendering and an indexed read all
    // agree, and only ENUMERATION parts company — the
    // padded-slot difference SEMANTICS.md S016 registers.
    c.i32Const(0);
    c.localSet(I);
    forLoop(
      () => c.localGet(N),
      () => {
        c.localGet(OUT);
        c.globalGet(b.undefinedGlobal());
        c.call(b.arrPush());
      },
    );
  }
  c.i32Const(0);
  c.localSet(I);
  // THE LENGTH IS CAPTURED ONCE — every method here reads
  // it before the first step and never again, so elements
  // the callback APPENDS are not visited. That is the
  // spec's shape (`len` is bound before the Repeat) and
  // Node's behavior, verified; the C runtime re-reads the
  // length as its limit and does visit them, which is a
  // bug this lane does not inherit. The elements
  // themselves stay live: each step re-reads `A[i]`, so an
  // in-place write IS seen, and an index the array has
  // since SHRUNK past is SKIPPED rather than called for —
  // JS skips it too (HasProperty is false there), and a
  // dense vector has nothing to read. `map`'s OUTPUT keeps
  // the captured length across that skip; the other
  // collectors are dense in Node too, so theirs simply
  // ends up shorter.
  /** What one surviving step does with the callback's
   * answer, once the shrink guard and the throw check are
   * behind it. */
  const consume = (): void => {
    if (method === "map") {
      // Into the slot this step OWNS — the output was
      // pre-sized above, so a skipped step leaves a gap
      // rather than closing it up.
      b.arrSet(
        c,
        (x) => x.localGet(OUT),
        (x) => x.localGet(I),
        (x) => x.localGet(R),
      );
      return;
    }
    if (method === "flatMap") {
      c.localGet(R);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.ARR);
      c.i32Eq();
      c.ifVoid();
      b.arrPayload(c, (x) => x.localGet(R));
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
      b.arrHas(c, (x) => x.localGet(A2), (x) => x.localGet(J));
      c.call(b.arrPush());
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.else_();
      // A non-array result stays whole — JS keeps it.
      c.localGet(OUT);
      c.localGet(R);
      c.call(b.arrPush());
      c.end();
      return;
    }
    c.localGet(R);
    c.call(b.truthy());
    c.localSet(B);
    if (method === "filter") {
      c.localGet(B);
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(E);
      c.call(b.arrPush());
      c.end();
      return;
    }
    if (method === "forEach") return;
    // The four that ANSWER from inside the loop.
    c.localGet(B);
    if (method === "every") c.i32Eqz();
    c.ifVoid();
    if (method === "some") b.boxBool(c, (x) => x.i32Const(1));
    else if (method === "every") b.boxBool(c, (x) => x.i32Const(0));
    else if (method === "find") c.localGet(E);
    else {
      b.boxNum(c, (x) => {
        x.localGet(I);
        x.f64ConvertI32U();
      });
    }
    c.return_();
    c.end();
  };
  forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(I);
      liveLen();
      c.i32LtU();
      c.ifVoid();
      walkElem(I);
      c.localSet(E);
      c.localGet(CB);
      c.localGet(E);
      c.localGet(I);
      c.localGet(0);
      c.call(b.callCb());
      c.localTee(R);
      c.refIsNull();
      c.ifVoid();
      c.refNull(dynT);
      c.return_();
      c.end();
      consume();
      c.end();
    },
  );
  if (collects) b.boxArr(c, (x) => x.localGet(OUT));
  else if (method === "some") b.boxBool(c, (x) => x.i32Const(0));
  else if (method === "every") b.boxBool(c, (x) => x.i32Const(1));
  else if (method === "findIndex") b.boxNum(c, (x) => x.f64Const(-1));
  else c.globalGet(b.undefinedGlobal()); // forEach, find
}

/** invoke's ARR arm for `reduce`, `reduceRight`. */
export function emitReduce(f: ArrInvokeFrame): void {
  const { b, c, method, dynT, N, I, ARGC, R, CB, A2, argAt, elemHas, liveLen } = f;
  const k = b.arrKit();
  const right = method === "reduceRight";
  c.localGet(1);
  c.call(b.cbGate());
  c.i32Eqz();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
  c.localSet(CB);
  if (right) {
    c.localGet(N);
    c.i32Const(1);
    c.i32Sub();
  } else {
    c.i32Const(0);
  }
  c.localSet(I);
  c.localGet(ARGC);
  c.i32Const(2);
  c.i32GeU();
  c.ifVoid();
  argAt(1);
  c.localSet(R);
  c.else_();
  c.localGet(N);
  c.i32Eqz();
  c.ifVoid();
  k.deps.throwTypeError(c, (x) => k.deps.lit(x, "Reduce of empty array with no initial value"));
  c.refNull(dynT);
  c.return_();
  c.end();
  elemHas(I);
  c.localSet(R);
  c.localGet(I);
  c.i32Const(right ? -1 : 1);
  c.i32Add();
  c.localSet(I);
  c.end();
  c.block();
  c.loop();
  // Forward: k < len (the captured length); backward: k >= 0.
  c.localGet(I);
  if (right) {
    c.i32Const(0);
    c.i32LtS();
  } else {
    c.localGet(N);
    c.i32GeU();
  }
  c.brIf(1);
  // An index the array has since shrunk past is absent
  // (HasProperty false) and skipped, as the spec skips it.
  c.localGet(I);
  liveLen();
  c.i32LtU();
  c.ifVoid();
  b.pushNewArr(c);
  c.localSet(A2);
  c.localGet(A2);
  c.localGet(R);
  c.call(b.arrPush());
  c.localGet(A2);
  elemHas(I);
  c.call(b.arrPush());
  c.localGet(A2);
  b.boxNum(c, (x) => {
    x.localGet(I);
    x.f64ConvertI32U();
  });
  c.call(b.arrPush());
  c.localGet(A2);
  c.localGet(0);
  c.call(b.arrPush());
  c.localGet(CB);
  c.localGet(A2);
  k.deps.lit(c, "callback");
  c.call(b.callFn());
  c.localTee(R);
  c.refIsNull();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  c.end();
  c.localGet(I);
  c.i32Const(right ? -1 : 1);
  c.i32Add();
  c.localSet(I);
  c.br(0);
  c.end();
  c.end();
  c.localGet(R);
}

/** invoke's ARR arm for `findLast`, `findLastIndex`. */
export function emitFindLast(f: ArrInvokeFrame): void {
  const { b, c, method, dynT, N, I, E, R, CB, elemGet, liveLen } = f;
  c.localGet(1);
  c.call(b.cbGate());
  c.i32Eqz();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
  c.localSet(CB);
  c.localGet(N);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(I);
  c.block();
  c.loop();
  c.localGet(I);
  c.i32Const(0);
  c.i32LtS();
  c.brIf(1);
  // Get(O, k) for every k — an index past a shrink reads
  // undefined (findLast does not skip absent indices).
  c.localGet(I);
  liveLen();
  c.i32LtU();
  c.ifResult(b.dynRef());
  elemGet(I);
  c.else_();
  c.globalGet(b.undefinedGlobal());
  c.end();
  c.localSet(E);
  c.localGet(CB);
  c.localGet(E);
  c.localGet(I);
  c.localGet(0);
  c.call(b.callCb());
  c.localTee(R);
  c.refIsNull();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  c.localGet(R);
  c.call(b.truthy());
  c.ifVoid();
  if (method === "findLast") {
    c.localGet(E);
  } else {
    b.boxNum(c, (x) => {
      x.localGet(I);
      x.f64ConvertI32U();
    });
  }
  c.return_();
  c.end();
  c.localGet(I);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(I);
  c.br(0);
  c.end();
  c.end();
  if (method === "findLast") c.globalGet(b.undefinedGlobal());
  else b.boxNum(c, (x) => x.f64Const(-1));
}

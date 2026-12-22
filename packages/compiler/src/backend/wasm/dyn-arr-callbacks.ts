/* The dynamic array's CALLBACK methods over a dyn receiver: forEach, map,
 * filter, some, every, find, findIndex, flatMap, reduce, reduceRight,
 * findLast and findLastIndex — the arms of `%w.dyn.invoke:<method>`
 * (dyn.ts invokeRaw) that call user code per element. Moved out of dyn.ts
 * unchanged (GH #214 H0a); the frame they emit into is
 * dyn-arr-invoke.ts's. Holes (GH #214 H1, design §3.1): find, findIndex,
 * findLast and findLastIndex visit every index, a hole as `undefined`;
 * the rest skip a hole (HasProperty false), map leaving the hole in its
 * output, reduce seeding from the first PRESENT element. */
import { DK, DYN_KIND } from "./dynb/layout.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";
import { I32 } from "./module.js";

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
  const { b, c, method, dynT, N, I, OUT, E, R, CB, J, B, A2, forLoop, elemHas, elemLive, liveLen, collect } = f;
  // find/findIndex visit every index below the captured length, a hole or
  // an index the array has shrunk past as `undefined` (Get, G); the rest
  // skip both (HasProperty false, H).
  const visitsAll = method === "find" || method === "findIndex";
  c.localGet(1);
  c.call(b.cbGate(method === "map" && collect !== undefined));
  c.i32Eqz();
  c.ifVoid();
  c.refNull(dynT);
  c.return_();
  c.end();
  b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
  c.localSet(CB);
  const collects = method === "map" || method === "filter" || method === "flatMap";
  if (collects && !(method === "map" && collect !== undefined)) {
    b.pushNewArr(c);
    c.localSet(OUT);
  }
  if (method === "map" && collect !== undefined) {
    collect.mapBegin();
  } else if (method === "map") {
    // map binds `len` for its RESULT too (ArraySpeciesCreate(O, len)
    // before the first step), so the output starts as `len` holes and
    // the loop WRITES rather than appends: a hole of the source stays a
    // hole of the output (design §3.1, "map keeps").
    c.localGet(N);
    c.f64ConvertI32U();
    c.call(b.arrKit().deps.arrNewLen());
    c.localSet(OUT);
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
    if (method === "map" && collect !== undefined) {
      collect.mapStore();
      return;
    }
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
      // FlattenIntoArray skips the result's holes (HasProperty).
      b.arrHas(c, (x) => x.localGet(A2), (x) => x.localGet(J));
      c.localTee(E);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(E);
      c.call(b.arrPush());
      c.end();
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
      b.boxSureNum(c, (x) => {
        x.localGet(I);
        x.f64ConvertI32U();
      });
    }
    c.return_();
    c.end();
  };
  /** One visited step over E: the callback, then its answer. */
  const step = (): void => {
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
  };
  forLoop(
    () => c.localGet(N),
    () => {
      if (visitsAll) {
        elemLive(I);
        c.localSet(E);
        step();
        return;
      }
      c.localGet(I);
      liveLen();
      c.i32LtU();
      c.ifVoid();
      elemHas(I);
      c.localTee(E);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      step();
      c.end();
      // An index the array has shrunk past: `map`'s output slot stays the
      // hole it was made as (arrNewLen), as Node leaves it (GH #214 H2).
      c.end();
    },
  );
  if (collect !== undefined && method === "map") collect.mapEnd();
  else if (collect !== undefined && method === "filter") collect.filterEnd();
  else if (collects) b.boxArr(c, (x) => x.localGet(OUT));
  else if (method === "some") b.boxBool(c, (x) => x.i32Const(0));
  else if (method === "every") b.boxBool(c, (x) => x.i32Const(1));
  else if (method === "findIndex") b.boxSureNum(c, (x) => x.f64Const(-1));
  else c.globalGet(b.undefinedGlobal()); // forEach, find
}

/** invoke's ARR arm for `reduce`, `reduceRight`. */
export function emitReduce(f: ArrInvokeFrame): void {
  const { b, c, method, dynT, N, I, ARGC, R, CB, A2, argAt, elemGet, elemHas, elemPresent, liveLen } = f;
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
  // The seed is the first PRESENT element in the walk's direction; none
  // (an empty array, or only holes) is the TypeError.
  c.block();
  c.loop();
  c.localGet(I);
  if (right) {
    c.i32Const(0);
    c.i32LtS();
  } else {
    c.localGet(N);
    c.i32GeU();
  }
  c.ifVoid();
  k.deps.throwTypeError(c, (x) => k.deps.lit(x, "Reduce of empty array with no initial value"));
  c.refNull(dynT);
  c.return_();
  c.end();
  elemHas(I);
  c.localTee(R);
  c.refIsNull();
  c.i32Eqz();
  c.brIf(1);
  c.localGet(I);
  c.i32Const(right ? -1 : 1);
  c.i32Add();
  c.localSet(I);
  c.br(0);
  c.end();
  c.end();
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
  // An index the array has since shrunk past, or a hole, is absent
  // (HasProperty false) and skipped, as the spec skips it.
  c.localGet(I);
  liveLen();
  c.i32LtU();
  c.ifResult(I32);
  elemPresent(I);
  c.else_();
  c.i32Const(0);
  c.end();
  c.ifVoid();
  b.pushNewArr(c);
  c.localSet(A2);
  c.localGet(A2);
  c.localGet(R);
  c.call(b.arrPush());
  c.localGet(A2);
  elemGet(I);
  c.call(b.arrPush());
  c.localGet(A2);
  b.boxSureNum(c, (x) => {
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
    b.boxSureNum(c, (x) => {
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
  else b.boxSureNum(c, (x) => x.f64Const(-1));
}

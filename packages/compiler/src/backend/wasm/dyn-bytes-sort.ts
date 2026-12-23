/* sort and toSorted of a dynamic byte array (dyn-bytes-invoke.ts
 * dispatches): V8's typed-array merge sort (TypedArrayMergeSort in
 * src/builtins/typed-array-sort.tq), so a comparator sees the pairs Node hands it, in
 * the same order. Without a comparator the order is numeric. */
import type { IrBytesKind } from "../../ir/nodes.js";
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import type { BytesFrame } from "./dyn-bytes-invoke.js";
import type { BytesMethodDeps } from "./dynb/deps.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import { F64, I32 } from "./module.js";

/** `%w.dyn.bytesMerge(src, from, to, dst, cmp)`: sorts [from, to) into dst;
 * both start as copies of the elements. A null `cmp` is numeric. A throw
 * is left pending. */
function mergeFn(b: DynBuilder, d: BytesMethodDeps): number {
  const buf = d.bytes.bufType();
  const bufRef = { kind: "ref", nullable: true, typeIndex: buf } as const;
  return b.cached("bytesMerge", [bufRef, I32, I32, bufRef, b.dynRef()], [], (idx) => {
    const c = new Code();
    const SRC = 0, FROM = 1, TO = 2, DST = 3, CMP = 4, MID = 5, L = 6, RI = 7, T = 8, X = 9, Y = 10, ARGS = 11, RES = 12, F = 13, LEFT = 14;
    const bail = (): void => {
      c.globalGet(b.deps.excKind());
      c.ifVoid();
      c.return_();
      c.end();
    };
    const half = (from: number, to: number): void => {
      c.localGet(to);
      c.localGet(from);
      c.i32Sub();
      c.i32Const(1);
      c.i32GtS();
      c.ifVoid();
      c.localGet(DST);
      c.localGet(from);
      c.localGet(to);
      c.localGet(SRC);
      c.localGet(CMP);
      c.call(idx);
      bail();
      c.end();
    };
    c.localGet(FROM);
    c.localGet(TO);
    c.localGet(FROM);
    c.i32Sub();
    c.i32Const(1);
    c.i32ShrU();
    c.i32Add();
    c.localSet(MID);
    half(FROM, MID);
    half(MID, TO);
    c.localGet(FROM);
    c.localSet(L);
    c.localGet(MID);
    c.localSet(RI);
    c.localGet(FROM);
    c.localSet(T);
    c.block();
    c.loop();
    c.localGet(T);
    c.localGet(TO);
    c.i32GeS();
    c.brIf(1);
    // LEFT: does the left run give the next element?
    c.localGet(L);
    c.localGet(MID);
    c.i32LtS();
    c.localSet(LEFT);
    c.localGet(LEFT);
    c.localGet(RI);
    c.localGet(TO);
    c.i32LtS();
    c.i32And();
    c.ifVoid();
    for (const [at, into] of [[L, X], [RI, Y]] as const) {
      c.localGet(SRC);
      c.localGet(at);
      c.arrayGetU(buf);
      c.localSet(into);
    }
    c.localGet(CMP);
    c.refIsNull();
    c.ifVoid();
    c.localGet(X);
    c.localGet(Y);
    c.i32LeU();
    c.localSet(LEFT);
    c.else_();
    b.pushNewArr(c);
    c.localSet(ARGS);
    for (const v of [X, Y]) {
      c.localGet(ARGS);
      b.boxSureNum(c, (x) => {
        x.localGet(v);
        x.f64ConvertI32U();
      });
      c.call(b.arrPush());
    }
    c.localGet(CMP);
    c.localGet(ARGS);
    b.deps.lit(c, "comparefn");
    c.call(b.callFn());
    c.localTee(RES);
    c.refIsNull();
    c.ifVoid();
    c.return_();
    c.end();
    c.localGet(RES);
    c.call(d.toNumber());
    c.localSet(F);
    bail();
    // NaN counts as 0, a tie, which keeps the left element.
    c.localGet(F);
    c.f64Const(0);
    c.f64Gt();
    c.i32Eqz();
    c.localSet(LEFT);
    c.end();
    c.end();
    c.localGet(DST);
    c.localGet(T);
    c.localGet(LEFT);
    c.ifResult(I32);
    c.localGet(SRC);
    c.localGet(L);
    c.arrayGetU(buf);
    c.localGet(L);
    c.i32Const(1);
    c.i32Add();
    c.localSet(L);
    c.else_();
    c.localGet(SRC);
    c.localGet(RI);
    c.arrayGetU(buf);
    c.localGet(RI);
    c.i32Const(1);
    c.i32Add();
    c.localSet(RI);
    c.end();
    c.arraySet(buf);
    c.localGet(T);
    c.i32Const(1);
    c.i32Add();
    c.localSet(T);
    c.br(0);
    c.end();
    c.end();
    b.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, b.arrRef(), b.dynRef(), F64, I32], c.bytes());
  });
}

export function emitBytesSort(f: BytesFrame): void {
  const { b, c, d, N, V, W, B, CB, I, MSG, concat, dynT, method, argAt, bailIfPending } = f;
  const bytesT = d.bytes.bytesType();
  const buf = d.bytes.bufType();
  argAt(0);
  c.localTee(CB);
  c.structGet(dynT, DYN_KIND);
  c.localSet(B);
  for (const k of [DK.UNDEF, DK.FUNC]) {
    c.localGet(B);
    c.i32Const(k);
    c.i32Ne();
  }
  c.i32And();
  c.ifVoid();
  b.deps.lit(c, "The comparison function must be either a function or undefined: ");
  c.localGet(CB);
  c.call(b.v8Str());
  c.call(concat);
  c.localSet(MSG);
  b.deps.throwTypeError(c, (x) => x.localGet(MSG));
  c.refNull(dynT);
  c.return_();
  c.end();
  if (method === "toSorted") {
    // The copy is what gets sorted and returned.
    copyOf(V, "Uint8Array");
    c.localSet(V);
  }
  c.localGet(N);
  c.i32Const(1);
  c.i32GtU();
  c.ifVoid();
  // Two work copies (their storage starts at 0); the second one ends sorted.
  copyOf(V, "internal");
  c.localSet(W);
  c.localGet(W);
  c.structGet(bytesT, 0);
  c.i32Const(0);
  c.localGet(N);
  copyOf(V, "internal");
  c.localTee(W);
  c.structGet(bytesT, 0);
  c.localGet(B);
  c.i32Const(DK.FUNC);
  c.i32Eq();
  c.ifResult(b.dynRef());
  c.localGet(CB);
  c.else_();
  c.refNull(dynT);
  c.end();
  c.call(mergeFn(b, d));
  bailIfPending();
  c.i32Const(0);
  c.localSet(I);
  c.localGet(V);
  c.structGet(bytesT, 0);
  c.localGet(V);
  c.structGet(bytesT, 1);
  c.localGet(W);
  c.structGet(bytesT, 0);
  c.i32Const(0);
  c.localGet(N);
  c.arrayCopy(buf, buf);
  c.end();
  if (method === "toSorted") f.box((x) => x.localGet(V), (x) => x.i32Const(0));
  else c.localGet(0);

  function copyOf(bytes: number, kind: IrBytesKind): void {
    c.localGet(bytes);
    c.f64Const(0);
    c.f64Const(Infinity);
    c.call(d.bytes.sliceHelper("u8", kind));
  }
}

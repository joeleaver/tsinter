/* The dynamic array's SEARCH and JOIN methods over a dyn receiver:
 * indexOf, lastIndexOf, includes, join and toString — the arms of
 * `%w.dyn.invoke:<method>` (dyn.ts invokeRaw) that scan the elements
 * without changing them. Moved out of dyn.ts unchanged (GH #214 H0a); the
 * frame they emit into is dyn-arr-invoke.ts's. */
import { JOIN_CYCLE, JOIN_TOO_DEEP } from "./dynb/array-text.js";
import { DK, DYN_KIND } from "./dynb/layout.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";
import { I32 } from "./module.js";

/** invoke's ARR arm for `indexOf`, `lastIndexOf`, `includes`. */
export function emitIndexSearch(f: ArrInvokeFrame): void {
  const { b, c, method, N, I, E, CB, F0, argAt, bailIfPending, forLoop, elemGet, elemHas } = f;
  // includes compares a hole as `undefined` (G); indexOf and lastIndexOf
  // skip it (H: HasProperty false, so never a match).
  const searchElem = (cursor: number): void => {
    if (method === "includes") {
      elemGet(cursor);
      c.localGet(CB);
      c.call(b.svZero());
      return;
    }
    elemHas(cursor);
    c.localTee(E);
    c.refIsNull();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(E);
    c.localGet(CB);
    c.call(b.strictEq());
    c.end();
  };
  argAt(0);
  c.localSet(CB);
  // Argument 1 is the fromIndex, and ARRAY's rule for it is
  // the RELATIVE one: a negative counts from the end,
  // ToIntegerOrInfinity sends NaN to 0. (The String arms
  // below clamp instead — see `strLastIdx`.) The C runtime
  // ignores this argument on both receivers, which is a
  // gap rather than a stance and is tracked as one — the
  // lanes therefore differ here, S023's closing note.
  // `indexOf` and
  // `includes` scan up from it, so `relIdx` says the whole
  // thing: its clamp at `len` leaves the loop with nothing
  // to do, which is the spec's `n >= len` answer.
  //
  // `lastIndexOf` needs its own normalization rather than
  // `relIdx`, because it defaults to the LAST index and its
  // negative does not clamp at zero: a start that lands
  // below zero scans nothing at all, where `relIdx` would
  // helpfully move it to 0 and find a match JS does not
  // ([1,2,3].lastIndexOf(1, -5) is -1, not 0).
  if (method === "lastIndexOf") {
    // The ONE index argument whose spec branches on
    // PRESENCE rather than on the value: absent takes
    // len - 1, but an explicit `undefined` is present and
    // ToIntegerOrInfinity's it to 0, which searches index
    // 0 alone. Hence the two different defaults — see
    // `idxArg`.
    c.localGet(1);
    c.i32Const(1);
    c.localGet(N);
    c.f64ConvertI32U();
    c.f64Const(1);
    c.f64Sub();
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
    // I is the countdown's EXCLUSIVE top, so the scan runs
    // over min(start, len - 1) down to 0 — or over nothing,
    // for a start still negative after the shift.
    c.localGet(F0);
    c.f64Const(0);
    c.f64Lt();
    c.ifResult(I32);
    c.i32Const(0);
    c.else_();
    c.localGet(F0);
    c.localGet(N);
    c.f64ConvertI32U();
    c.f64Const(1);
    c.f64Sub();
    c.f64Gt();
    c.ifResult(I32);
    c.localGet(N);
    c.else_();
    c.localGet(F0);
    c.i32TruncF64S();
    c.i32Const(1);
    c.i32Add();
    c.end();
    c.end();
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.i32Eqz();
    c.brIf(1);
    c.localGet(I);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(I);
    searchElem(I);
    c.ifVoid();
    b.boxSureNum(c, (x) => {
      x.localGet(I);
      x.f64ConvertI32U();
    });
    c.return_();
    c.end();
    c.br(0);
    c.end();
    c.end();
    b.boxSureNum(c, (x) => x.f64Const(-1));
    return;
  }
  c.localGet(1);
  c.i32Const(1);
  c.f64Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F0);
  bailIfPending();
  c.localGet(F0);
  c.localGet(N);
  c.call(b.relIdx());
  c.localSet(I);
  forLoop(
    () => c.localGet(N),
    () => {
      // `includes` matches NaN where the other two do not:
      // SameValueZero against strict equality, JS's own
      // split (`svZero`).
      searchElem(I);
      c.ifVoid();
      if (method === "includes") b.boxBool(c, (x) => x.i32Const(1));
      else {
        b.boxSureNum(c, (x) => {
          x.localGet(I);
          x.f64ConvertI32U();
        });
      }
      c.return_();
      c.end();
    },
  );
  if (method === "includes") b.boxBool(c, (x) => x.i32Const(0));
  else b.boxSureNum(c, (x) => x.f64Const(-1));
}

/** invoke's ARR arm for `toString`, `join`. */
export function emitJoin(f: ArrInvokeFrame): void {
  const { b, c, method, dynT, concat, N, I, ARGC, E, MSG, S, M, B, R2S, bailIfPending, forLoop, elemLive } = f;
  const k = b.arrKit();
  // Array.prototype.toString is join() with no separator
  // argument (unit H — the island array's own toString).
  if (method === "toString") {
    c.i32Const(0);
    c.localSet(ARGC);
  }
  // The separator: an explicit non-undefined argument's
  // TEXT, "," otherwise. Nested rather than `i32.and` —
  // the kind read below indexes the vector.
  k.deps.lit(c, ",");
  c.localSet(S);
  c.localGet(ARGC);
  c.ifVoid();
  b.arrOwn(c, (x) => x.localGet(1), (x) => x.i32Const(0), "arg");
  c.localTee(M);
  c.structGet(dynT, DYN_KIND);
  c.i32Const(DK.UNDEF);
  c.i32Ne();
  c.ifVoid();
  c.localGet(M);
  c.call(b.toStrUser());
  c.localSet(S);
  bailIfPending();
  c.end();
  c.end();
  k.deps.lit(c, "");
  c.localSet(MSG);
  // V8's join-stack cycle guard (GH #134 review): a join of
  // an array already being joined answers "".
  c.localGet(0);
  c.call(b.joinEnter());
  c.localTee(B);
  c.i32Const(JOIN_CYCLE);
  c.i32Eq();
  c.ifVoid();
  b.boxStr(c, (x) => x.localGet(MSG));
  c.return_();
  c.end();
  c.localGet(B);
  c.i32Const(JOIN_TOO_DEEP);
  c.i32Eq();
  c.ifVoid();
  b.throwTooDeep(c);
  c.refNull(dynT);
  c.return_();
  c.end();
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(I);
      c.ifVoid();
      c.localGet(MSG);
      c.localGet(S);
      c.call(concat);
      c.localSet(MSG);
      c.end();
      // A null or undefined ELEMENT contributes nothing —
      // Array.prototype.join's own rule, and toStr's array
      // arm says the same thing one level down. Get(O, k) of
      // the LIVE array: a hole, or an index an element's
      // conversion shrank the array past, is undefined (§3.2).
      elemLive(I);
      c.localTee(E);
      c.structGet(dynT, DYN_KIND);
      c.localSet(B);
      c.localGet(B);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.localGet(B);
      c.i32Const(DK.NULL);
      c.i32Eq();
      c.i32Or();
      c.i32Eqz();
      c.ifVoid();
      // GH #134: the element's own conversion (a toString /
      // valueOf member is called; its throw propagates).
      c.localGet(E);
      c.call(b.toStrUser());
      c.localSet(R2S);
      c.globalGet(k.deps.excKind());
      c.ifVoid();
      c.call(b.joinLeave());
      c.refNull(dynT);
      c.return_();
      c.end();
      c.localGet(MSG);
      c.localGet(R2S);
      c.call(concat);
      c.localSet(MSG);
      c.end();
    },
  );
  c.call(b.joinLeave());
  b.boxStr(c, (x) => x.localGet(MSG));
}

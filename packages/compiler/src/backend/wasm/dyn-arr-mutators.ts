/* The dynamic array's MUTATING methods over a dyn receiver: push, pop,
 * shift, unshift, reverse, splice and fill — the arms of
 * `%w.dyn.invoke:<method>` (dyn.ts invokeRaw) that change the receiver's
 * own vector in place. Moved out of dyn.ts unchanged (GH #214 H0a); the
 * frame they emit into is dyn-arr-invoke.ts's. Every slot a shrink
 * vacates is nulled (`arrTruncate`, GH #214 H1, design §2 rule 4); the
 * slides move slots, so a hole moves as a hole. */
import { arrTruncate } from "./dyn-array.js";
import type { ArrInvokeFrame } from "./dyn-arr-invoke.js";

/** invoke's ARR arm for `push`. */
export function emitPush(f: ArrInvokeFrame): void {
  const { b, c, A, I, ARGC, forLoop } = f;
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(ARGC),
    () => {
      c.localGet(A);
      b.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(b.arrPush());
    },
  );
  b.boxSureNum(c, (x) => {
    b.arrLen(x, (y) => y.localGet(A));
    x.f64ConvertI32U();
  });
}

/** invoke's ARR arm for `pop`, `shift`. */
export function emitPopShift(f: ArrInvokeFrame): void {
  const { b, c, method, A, N, I, E, J, forLoop, elemGet } = f;
  c.localGet(N);
  c.i32Eqz();
  c.ifVoid();
  c.globalGet(b.undefinedGlobal());
  c.return_();
  c.end();
  if (method === "pop") {
    c.localGet(N);
    c.i32Const(1);
    c.i32Sub();
    c.localSet(I);
    elemGet(I);
    c.localSet(E);
  } else {
    c.i32Const(0);
    c.localSet(I);
    elemGet(I);
    c.localSet(E);
    // The close-up. `array.copy` would say the same thing
    // in one instruction, but only over the raw buffers,
    // and the loop keeps every access going through the
    // one accessor pair the rest of this file uses.
    forLoop(
      () => {
        c.localGet(N);
        c.i32Const(1);
        c.i32Sub();
      },
      () => {
        b.arrSet(
          c,
          (x) => x.localGet(A),
          (x) => x.localGet(I),
          (x) => {
            x.localGet(I);
            x.i32Const(1);
            x.i32Add();
            x.localSet(J);
            b.arrMove(x, (y) => y.localGet(A), (y) => y.localGet(J));
          },
        );
      },
    );
  }
  c.localGet(A);
  c.localGet(N);
  c.i32Const(1);
  c.i32Sub();
  c.call(arrTruncate(b));
  c.localGet(E);
}

/** invoke's ARR arm for `unshift`. */
export function emitUnshift(f: ArrInvokeFrame): void {
  const { b, c, A, N, I, ARGC, J, forLoop } = f;
  // Grow first (the push path reallocates and takes the
  // capacity question with it), then rotate the old block
  // up and drop the new arguments into the front. The
  // rotation runs BACKWARD so it never reads a slot it has
  // already overwritten.
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(ARGC),
    () => {
      c.localGet(A);
      b.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(b.arrPush());
    },
  );
  c.localGet(N);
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
  c.localGet(I);
  c.localGet(ARGC);
  c.i32Add();
  c.localSet(J);
  b.arrSet(
    c,
    (x) => x.localGet(A),
    (x) => x.localGet(J),
    (x) => b.arrMove(x, (y) => y.localGet(A), (y) => y.localGet(I)),
  );
  c.br(0);
  c.end();
  c.end();
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => c.localGet(ARGC),
    () => {
      b.arrSet(
        c,
        (x) => x.localGet(A),
        (x) => x.localGet(I),
        (x) => b.arrOwn(x, (y) => y.localGet(1), (y) => y.localGet(I), "arg"),
      );
    },
  );
  b.boxSureNum(c, (x) => {
    b.arrLen(x, (y) => y.localGet(A));
    x.f64ConvertI32U();
  });
}

/** invoke's ARR arm for `reverse`. */
export function emitReverse(f: ArrInvokeFrame): void {
  const { b, c, A, N, I, E, J, forLoop, elemMove } = f;
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => {
      c.localGet(N);
      c.i32Const(1);
      c.i32ShrU();
    },
    () => {
      c.localGet(N);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(I);
      c.i32Sub();
      c.localSet(J);
      elemMove(I);
      c.localSet(E);
      b.arrSet(
        c,
        (x) => x.localGet(A),
        (x) => x.localGet(I),
        (x) => b.arrMove(x, (y) => y.localGet(A), (y) => y.localGet(J)),
      );
      b.arrSet(
        c,
        (x) => x.localGet(A),
        (x) => x.localGet(J),
        (x) => x.localGet(E),
      );
    },
  );
  // Reverse answers the RECEIVER, by identity.
  c.localGet(0);
}

/** invoke's ARR arm for `splice`. */
export function emitSplice(f: ArrInvokeFrame): void {
  const { b, c, A, N, I, ARGC, OUT, F0, F1, J, B, A2, bailIfPending, forLoop, elemMove } = f;
  // start (relative), then deleteCount: absent with no
  // start → 0, absent with a start → len - start, else
  // clamp(ToIntegerOrInfinity(dc), 0, len - start).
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
  c.localGet(N);
  c.call(b.relIdx());
  c.localSet(B);
  c.localGet(ARGC);
  c.i32Eqz();
  c.ifVoid();
  c.i32Const(0);
  c.localSet(J);
  c.else_();
  c.localGet(N);
  c.localGet(B);
  c.i32Sub();
  c.localSet(J);
  c.localGet(ARGC);
  c.i32Const(2);
  c.i32GeU();
  c.ifVoid();
  c.localGet(1);
  c.i32Const(1);
  c.f64Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F1);
  bailIfPending();
  c.localGet(F1);
  c.f64Const(0);
  c.f64Lt();
  c.ifVoid();
  c.f64Const(0);
  c.localSet(F1);
  c.end();
  c.localGet(F1);
  c.localGet(J);
  c.f64ConvertI32U();
  c.f64Lt();
  c.ifVoid();
  c.localGet(F1);
  c.i32TruncF64U();
  c.localSet(J);
  c.end();
  c.end();
  c.end();
  // The removed run, then the tail, then the rebuild:
  // truncate to start, the new items, the tail back on.
  b.pushNewArr(c);
  c.localSet(OUT);
  c.localGet(B);
  c.localSet(I);
  forLoop(
    () => {
      c.localGet(B);
      c.localGet(J);
      c.i32Add();
    },
    () => {
      c.localGet(OUT);
      elemMove(I);
      c.call(b.arrPush());
    },
  );
  b.pushNewArr(c);
  c.localSet(A2);
  c.localGet(B);
  c.localGet(J);
  c.i32Add();
  c.localSet(I);
  forLoop(
    () => c.localGet(N),
    () => {
      c.localGet(A2);
      elemMove(I);
      c.call(b.arrPush());
    },
  );
  // Truncated to the start, the vacated slots nulled: whatever the
  // rebuild does not refill is a hole-free tail, never a stale value.
  c.localGet(A);
  c.localGet(B);
  c.call(arrTruncate(b));
  c.i32Const(2);
  c.localSet(I);
  forLoop(
    () => c.localGet(ARGC),
    () => {
      c.localGet(A);
      b.arrOwn(c, (x) => x.localGet(1), (x) => x.localGet(I), "arg");
      c.call(b.arrPush());
    },
  );
  c.i32Const(0);
  c.localSet(I);
  forLoop(
    () => b.arrLen(c, (x) => x.localGet(A2)),
    () => {
      c.localGet(A);
      b.arrMove(c, (x) => x.localGet(A2), (x) => x.localGet(I));
      c.call(b.arrPush());
    },
  );
  b.boxArr(c, (x) => x.localGet(OUT));
}

/** invoke's ARR arm for `fill`. */
export function emitFill(f: ArrInvokeFrame): void {
  const { b, c, A, N, I, E, F0, F1, J, argAt, bailIfPending, forLoop } = f;
  c.localGet(1);
  c.i32Const(1);
  c.f64Const(0);
  c.f64Const(0);
  c.f64Const(0);
  c.localGet(2);
  c.call(b.idxArg());
  c.localSet(F0);
  bailIfPending();
  c.localGet(1);
  c.i32Const(2);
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
  argAt(0);
  c.localSet(E);
  forLoop(
    () => c.localGet(J),
    () => {
      b.arrSet(
        c,
        (x) => x.localGet(A),
        (x) => x.localGet(I),
        (x) => x.localGet(E),
      );
    },
  );
  c.localGet(0);
}

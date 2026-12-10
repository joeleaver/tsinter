/* %w.path.win32Resolve's first per-iteration step (pathb/win32-resolve.ts
 * runs it inside the scan loop): choose this iteration's path string. */
import { I32 } from "../../module.js";
import { CH_SLASH, CH_BACKSLASH, CH_DOT } from "../chars.js";
import type { PathBuilder } from "../../path.js";
import type { Win32ResolveFrame } from "./frame.js";

/** Picks this iteration's pathb: parts[i] for i >= 0; at i == -1 the cwd
 * snapshot (a fresh `/`→`\\` flipped copy returned at once on the fast
 * path), or the cwd again once a device is known. Leaves it in PATHB. */
export function emitPickPathb(this: PathBuilder, f: Win32ResolveFrame): void {
  const { c, strT, PARTS, N, I, DEV, PATHB, FAST, A0, EMPTYORDOT, J, K, NT } = f;
  c.localGet(I);
  c.i32Const(0);
  c.i32GeS();
  c.ifResult(this.strRef());
  c.localGet(PARTS);
  c.localGet(I);
  c.f64ConvertI32S();
  c.call(this.deps.stringVecGet());
  c.else_();
  c.localGet(DEV);
  c.arrayLen();
  c.i32Eqz();
  c.ifResult(this.strRef());
  c.call(this.cwdSnapshotHelper());
  c.localSet(PATHB);
  c.i32Const(0);
  c.localSet(FAST);
  c.localGet(N);
  c.i32Eqz();
  c.ifVoid();
  c.i32Const(1);
  c.localSet(FAST);
  c.end();
  c.localGet(FAST);
  c.i32Eqz();
  c.localGet(N);
  c.i32Const(1);
  c.i32Eq();
  c.i32And();
  c.ifVoid();
  c.localGet(PARTS);
  c.f64Const(0);
  c.call(this.deps.stringVecGet());
  c.localSet(A0);
  // empty_or_dot = a0.len==0 || (a0.len==1 && a0.data[0]=='.') — the
  // right disjunct's own right operand reads a0.data[0], OOB when
  // a0.len==0: nested if throughout, never a bare i32.or/i32.and
  // (audit: this is exactly the shape a bare AND/OR must not take).
  c.localGet(A0);
  c.arrayLen();
  c.i32Eqz();
  c.ifResult(I32);
  c.i32Const(1);
  c.else_();
  c.localGet(A0);
  c.arrayLen();
  c.i32Const(1);
  c.i32Eq();
  c.ifResult(I32);
  c.localGet(A0);
  c.i32Const(0);
  c.arrayGetU(strT);
  c.i32Const(CH_DOT);
  c.i32Eq();
  c.else_();
  c.i32Const(0);
  c.end();
  c.end();
  c.localSet(EMPTYORDOT);
  c.localGet(EMPTYORDOT);
  c.localGet(PATHB);
  c.arrayLen();
  c.i32Const(0);
  c.i32GtS();
  c.i32And();
  c.ifVoid();
  // both prior conjuncts already hold true (we're inside the if) —
  // FAST is simply this third term, no further AND needed.
  c.localGet(PATHB);
  c.i32Const(0);
  c.arrayGetU(strT);
  c.i32Const(1);
  c.call(this.isSepHelper());
  c.localSet(FAST);
  c.end();
  c.end();
  c.localGet(FAST);
  c.ifVoid();
  // build a FRESH flipped copy — PATHB here IS the cached cwd
  // snapshot's own array (cwdSnapshotHelper's shared global); it
  // must never be mutated in place, or every later cwd read in
  // this program would see the flip too. NT/J are reused as plain
  // scratch (both are free at this point in the function: NT's own
  // use is later, after this early return already fires when FAST).
  c.localGet(PATHB);
  c.arrayLen();
  c.arrayNewDefault(strT);
  c.localSet(NT);
  c.i32Const(0);
  c.localSet(K);
  c.block();
  c.loop();
  c.localGet(K);
  c.localGet(PATHB);
  c.arrayLen();
  c.i32GeS();
  c.brIf(1);
  c.localGet(NT);
  c.localGet(K);
  c.localGet(PATHB);
  c.localGet(K);
  c.arrayGetU(strT);
  c.localTee(J);
  c.i32Const(CH_SLASH);
  c.i32Eq();
  c.ifResult(I32);
  c.i32Const(CH_BACKSLASH);
  c.else_();
  c.localGet(J);
  c.end();
  c.arraySet(strT);
  c.localGet(K);
  c.i32Const(1);
  c.i32Add();
  c.localSet(K);
  c.br(0);
  c.end();
  c.end();
  c.localGet(NT);
  c.return_();
  c.end();
  c.localGet(PATHB);
  c.else_();
  c.call(this.cwdSnapshotHelper());
  c.end();
  c.end();
  // the OUTER if (i>=0 ? stringVecGet(i) : the dev.len==0/else block
  // above) leaves ITS result here — consumed exactly once, at this
  // scope, not nested one level too deep inside the dev.len==0 else.
  c.localSet(PATHB);
}

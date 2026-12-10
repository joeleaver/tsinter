/* %w.assert.shapeEnd's LCS table (assert/shape-end.ts runs it after
 * lines.ts, before walk.ts). */
import { I32 } from "../../../module.js";
import type { Assembler } from "../../../emitter.js";
import type { ShapeEndFrame } from "./frame.js";

/** Fills LTAB, the LCS table over alines/elines (both loops' control is its own). */
export function emitLcsTable(this: Assembler, f: ShapeEndFrame): void {
  const { c, strArrT, i32ArrT, ALINES, ELINES, AN, EN, LTAB, I, J, A1, A2 } = f;
  // ── the LCS table: L[i][j] over alines[i..an), elines[j..en) —
  // C's L[6][6], flattened to one 36-cell array (index i*6+j). ──
  c.i32Const(36);
  c.arrayNewDefault(i32ArrT);
  c.localSet(LTAB);
  c.localGet(AN);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(I);
  c.block(); // outer break
  c.loop(); // outer continue
  c.localGet(I);
  c.i32Const(0);
  c.i32LtS();
  c.brIf(1);
  c.localGet(EN);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(J);
  c.block(); // inner break
  c.loop(); // inner continue
  c.localGet(J);
  c.i32Const(0);
  c.i32LtS();
  c.brIf(1);
  c.localGet(ALINES);
  c.localGet(I);
  c.arrayGet(strArrT);
  c.localGet(ELINES);
  c.localGet(J);
  c.arrayGet(strArrT);
  c.call(this.strEqHelper());
  c.ifVoid();
  c.localGet(LTAB);
  c.localGet(I);
  c.i32Const(6);
  c.i32Mul();
  c.localGet(J);
  c.i32Add();
  c.localGet(LTAB);
  c.localGet(I);
  c.i32Const(1);
  c.i32Add();
  c.i32Const(6);
  c.i32Mul();
  c.localGet(J);
  c.i32Const(1);
  c.i32Add();
  c.i32Add();
  c.arrayGet(i32ArrT);
  c.i32Const(1);
  c.i32Add();
  c.arraySet(i32ArrT);
  c.else_();
  c.localGet(LTAB);
  c.localGet(I);
  c.i32Const(1);
  c.i32Add();
  c.i32Const(6);
  c.i32Mul();
  c.localGet(J);
  c.i32Add();
  c.arrayGet(i32ArrT);
  c.localSet(A1);
  c.localGet(LTAB);
  c.localGet(I);
  c.i32Const(6);
  c.i32Mul();
  c.localGet(J);
  c.i32Const(1);
  c.i32Add();
  c.i32Add();
  c.arrayGet(i32ArrT);
  c.localSet(A2);
  c.localGet(LTAB);
  c.localGet(I);
  c.i32Const(6);
  c.i32Mul();
  c.localGet(J);
  c.i32Add();
  c.localGet(A1);
  c.localGet(A2);
  c.i32GeS();
  c.ifResult(I32);
  c.localGet(A1);
  c.else_();
  c.localGet(A2);
  c.end();
  c.arraySet(i32ArrT);
  c.end();
  c.localGet(J);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(J);
  c.br(0);
  c.end();
  c.end();
  c.localGet(I);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(I);
  c.br(0);
  c.end();
  c.end();
}

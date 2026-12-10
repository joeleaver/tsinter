/* numfmt part: %w.ensureRyuTables, the lazy table/scratch init. */
import { Code } from "../code.js";
import { DOUBLE_POW5_INV_SPLIT, DOUBLE_POW5_SPLIT } from "../ryu-tables.js";
import type { NumfmtCtx } from "./ctx.js";

/** %w.ensureRyuTables() — the lazy one-time materialization of the two
 * power-of-five tables (gInv/gPow, which %w.d2d itself reads directly,
 * assuming them already populated) plus the digit/output scratch
 * (gDig/gOut, f64ToStr's own placement buffers). Factored out (INC-25
 * P4) so toExponential() — which calls %w.d2d DIRECTLY, never through
 * f64ToStr's body — can ensure the SAME tables exist before its first
 * call: f64ToStr's own inline check only ran when f64ToStr ITSELF
 * executed, which toExponential() never does (declaring/interning the
 * function is a compile-time link, not a runtime call). Every other
 * caller of d2d still goes through this ONE function; there is no
 * second materialization anywhere.
 *
 * Emits the body of the already-declared `ensureTables`. */
export function emitEnsureRyuTables(cx: NumfmtCtx, ensureTables: number): void {
  const { mb, strType, i64Arr, invOffset, powOffset, gInv, gPow, gDig, gOut } = cx;
  const c = new Code();
  c.globalGet(gInv);
  c.refIsNull();
  c.ifVoid();
  c.i32Const(invOffset);
  c.i32Const(DOUBLE_POW5_INV_SPLIT.length);
  c.arrayNewData(i64Arr, 0);
  c.globalSet(gInv);
  c.i32Const(powOffset);
  c.i32Const(DOUBLE_POW5_SPLIT.length);
  c.arrayNewData(i64Arr, 0);
  c.globalSet(gPow);
  c.i32Const(18);
  c.arrayNewDefault(strType);
  c.globalSet(gDig);
  c.i32Const(32);
  c.arrayNewDefault(strType);
  c.globalSet(gOut);
  c.end();
  mb.setBody(ensureTables, [], c.bytes());
}

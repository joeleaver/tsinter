/* numfmt part: %w.pow5Factor, the multiplicity of 5 in a u64. */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { NumfmtCtx } from "./ctx.js";

/** ── %w.pow5Factor(v) → i32 ────────────────────────────────────────────
 * d2s.c's pow5Factor: how many times 5 divides v. Each step multiplies
 * by 5⁻¹ mod 2⁶⁴; the product exceeds ⌊2⁶⁴/5⌋ exactly when v was not a
 * multiple of 5, which ends the count. Emits the body of the
 * already-declared `pow5Factor`. */
export function emitPow5Factor(cx: NumfmtCtx, pow5Factor: number): void {
  const { mb } = cx;
  const c = new Code();
  const V = 0;
  const COUNT = 1; // i32
  c.i32Const(0);
  c.localSet(COUNT);
  c.block();
  c.loop();
  c.localGet(V);
  c.i64Const(BigInt.asIntN(64, 14757395258967641293n)); // 5⁻¹ mod 2⁶⁴
  c.i64Mul();
  c.localSet(V);
  c.localGet(V);
  c.i64Const(3689348814741910323n); // ⌊2⁶⁴/5⌋
  c.i64GtU();
  c.brIf(1);
  c.localGet(COUNT);
  c.i32Const(1);
  c.i32Add();
  c.localSet(COUNT);
  c.br(0);
  c.end();
  c.end();
  c.localGet(COUNT);
  mb.setBody(pow5Factor, [I32], c.bytes());
}

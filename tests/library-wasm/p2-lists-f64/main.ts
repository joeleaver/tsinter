// Float64Array across the boundary (census item 11): list<f64> both ways,
// eight bytes an element, little-endian; every double kept exactly (no
// f32 rounding); a view sends only its own elements; NaN elements are
// canonical (S146); mem.copyF64 copies doubles out of linear memory.
import * as pw from "pw";
import { mem } from "tsinter:memory";

export function send(): void {
  const d = new Float64Array([0.1, -0, 5e-324, 1.7976931348623157e308, 16777217, -Infinity]);
  pw.put_f64s(d);
  pw.put_f64s(d.subarray(2, 4));
  pw.put_f64s(new Float64Array(0));
  pw.put_f64s(new Float64Array([Math.asin(2), -(0 / 0), 1 / 3]));
}

export function scale(b: Float64Array, k: number): Float64Array {
  const out = new Float64Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b[i]! * k;
  return out;
}

export function sum(b: Float64Array): number {
  let t = 0;
  for (const x of b) t += x;
  return t;
}

export function copies(): void {
  const p = mem.scratch(24);
  mem.setF64(p, 0.1);
  mem.setF64(p + 8, -2.5e-300);
  mem.setF64(p + 16, 9007199254740993);
  const c = mem.copyF64(p, 3);
  pw.note_f64(c.length);
  pw.note_f64(c[0]!);
  pw.note_f64(c[1]!);
  pw.note_f64(c[2]!);
  pw.note_f64(c.byteLength);
  pw.put_f64s(c.subarray(1));
  pw.put_f64s(mem.copyF64(p, 0));
}

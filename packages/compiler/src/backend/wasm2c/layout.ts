/* The whole-program profile's object model: C types of values and
 * storage, which references the collector traces, canonical
 * (iso-recursive) type ids, and struct field layout. */
import type { Comp, HeapType, Module, Storage, VT } from "../wasm-decode.js";

const WT: Record<VT, string> = { i32: "int32_t", i64: "int64_t", f32: "float", f64: "double", ref: "WObj *" };

export const wholeCType = (t: VT): string => WT[t];

export const STORAGE_CT: Record<Storage, string> = { i8: "uint8_t", i16: "uint16_t", i32: "int32_t", i64: "int64_t", f32: "float", f64: "double", ref: "WObj *" };

export const STORAGE_SIZE: Record<Storage, number> = { i8: 1, i16: 2, i32: 4, i64: 8, f32: 4, f64: 8, ref: 8 };

export const ACC: Record<Storage, string> = { i8: "i8", i16: "i16", i32: "i32", i64: "i64", f32: "f32", f64: "f64", ref: "ref" };

/** Is a reference of this heap type a GC object the collector traces? */
export function tracedHeap(m: Module, ht: HeapType | null): boolean {
  if (ht === null) return false;
  if (typeof ht === "number") return m.types[ht]?.kind !== "func";
  return ht === "any" || ht === "eq" || ht === "struct" || ht === "array" || ht === "none";
}

/** Canonical (iso-recursive) type ids: two structurally identical rec
 * groups are one type, so a cast across them succeeds as in the engine. */
export function canonicalize(m: Module): { cid: number[]; n: number; reps: number[] } {
  const cid = new Array<number>(m.types.length);
  const keys = new Map<string, number>();
  let next = 0;
  const reps: number[] = [];
  for (const [a, b] of m.recGroups) {
    const ref = (x: HeapType | null): string => (typeof x === "number" ? (x >= a && x < b ? `r${x - a}` : `c${cid[x]}`) : String(x));
    const parts: string[] = [];
    for (let i = a; i < b; i++) {
      const t = m.types[i]!;
      let s = `${t.final ? "F" : "O"}[${t.supers.map(ref).join(",")}]${t.kind}:`;
      if (t.kind === "func") {
        const vt = (k: VT, nn: boolean, ht: HeapType | null | undefined): string => (k === "ref" ? `${nn ? "!" : ""}${ref(ht ?? null)}` : k);
        s += `${t.ft.params.map((k, j) => vt(k, t.ft.paramNN[j]!, t.ft.paramHts?.[j])).join(",")}->${t.ft.results.map((k, j) => vt(k, t.ft.resultNN[j]!, t.ft.resultHts?.[j])).join(",")}`;
      }
      else if (t.kind === "struct") s += t.fields.map((f, k) => `${f}${t.fieldNN[k] ? "!" : ""}${ref(t.fieldHts[k]!)}${t.muts[k] ? "m" : "c"}`).join(",");
      else s += `${t.elem}${t.elemNN ? "!" : ""}${ref(t.elemHt)}${t.mut ? "m" : "c"}`;
      parts.push(s);
    }
    const key = parts.join("|");
    let base = keys.get(key);
    if (base === undefined) {
      base = next;
      next += b - a;
      keys.set(key, base);
      for (let i = a; i < b; i++) reps.push(i);
    }
    for (let i = a; i < b; i++) cid[i] = base + (i - a);
  }
  return { cid, n: next, reps };
}

export interface StructLayout {
  offs: number[];
  size: number;
}

export function structLayout(t: Extract<Comp, { kind: "struct" }>): StructLayout {
  let off = 8;
  const offs: number[] = [];
  for (const f of t.fields) {
    const sz = STORAGE_SIZE[f];
    off = (off + sz - 1) & ~(sz - 1);
    offs.push(off);
    off += sz;
  }
  return { offs, size: Math.max(8, (off + 7) & ~7) };
}

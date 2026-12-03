/* The value types of the WasmGC module builder (module.ts) and their
 * binary encodings: the valtype and packed-storage vocabulary every
 * emitter file builds signatures from, plus the interning keys the builder
 * dedups types by. */
import type { ByteWriter } from "./bytes.js";

export type ValType =
  | { kind: "i32" }
  | { kind: "i64" }
  | { kind: "f64" }
  /** Library mode only: an f32 import parameter or result (a host class). */
  | { kind: "f32" }
  | { kind: "ref"; nullable: boolean; typeIndex: number };

export const I32: ValType = { kind: "i32" };
/** No IR value maps to i64 — it exists for the emitted runtime helpers'
 * double-bit manipulation locals (toInt32, fmod). */
export const I64: ValType = { kind: "i64" };
export const F64: ValType = { kind: "f64" };
export const F32: ValType = { kind: "f32" };

/** Array element storage: a packed byte/code-unit or a full valtype. i16
 * is what strings use (UTF-16 code units — SEMANTICS.md S002), i8 the
 * output staging path; the valtype arm is ready for ref-element arrays. */
export type StorageType = "i8" | "i16" | ValType;

export function writeValType(w: ByteWriter, t: ValType): void {
  switch (t.kind) {
    case "i32":
      w.u8(0x7f);
      break;
    case "i64":
      w.u8(0x7e);
      break;
    case "f64":
      w.u8(0x7c);
      break;
    case "f32":
      w.u8(0x7d);
      break;
    case "ref":
      w.u8(t.nullable ? 0x63 : 0x64);
      w.sleb(t.typeIndex); // heap type: a non-negative s33 type index
      break;
  }
}

export function valTypeKey(t: ValType): string {
  return t.kind === "ref" ? `ref${t.nullable ? "?" : ""}:${t.typeIndex}` : t.kind;
}

export function storageKey(s: StorageType): string {
  return s === "i8" || s === "i16" ? s : valTypeKey(s);
}

export function writeStorage(w: ByteWriter, s: StorageType): void {
  if (s === "i8") w.u8(0x78);
  else if (s === "i16") w.u8(0x77);
  else writeValType(w, s);
}

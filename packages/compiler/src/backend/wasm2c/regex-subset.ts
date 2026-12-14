/* The regex profile's subset: the instructions it admits, the module
 * shapes it accepts (with each global's C initializer), and its C value
 * types. */
import { Reader, type Module, type VT } from "../wasm-decode.js";
import { cI32 } from "./c-literals.js";

/* ── the regex profile ─────────────────────────────────────────────────── */

export const REGEX_OPS = new Set([
  0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x1a, 0x20, 0x21, 0x22, 0x23, 0x24, 0x41, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a,
  0x4b, 0x4c, 0x4d, 0x4e, 0x4f, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70, 0x71, 0x72, 0x73, 0x74, 0x75, 0x76, 0xd0, 0xd1, 0xfb,
]);

export const REGEX_GC_OPS = new Set([0x00, 0x02, 0x07, 0x08, 0x09, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x11]);

/** The regex profile's subset, checked on the decoded module: i32 and
 * references only, no imports/tables/memories/start/elements, passive
 * data, function exports, single-constant global initializers. Answers
 * each global's C initializer. */
export function regexSubsetGlobals(m: Module): string[] {
  if (m.imports.length > 0) throw new Error("wasm2c: imports are outside the subset");
  if (m.tables.length > 0 || m.mems.length > 0 || m.elems.length > 0 || m.start !== null) throw new Error("wasm2c: tables, memories, elements and a start function are outside the subset");
  if (m.datas.some((d) => d.mode !== "passive")) throw new Error("wasm2c: only passive data segments are in the subset");
  if (m.allExports.some((e) => e.kind !== 0)) throw new Error("wasm2c: only function exports are in the subset");
  const vt = (t: VT): void => {
    if (t !== "i32" && t !== "ref") throw new Error(`wasm2c: value type ${t} is outside the subset`);
  };
  for (const t of m.types) {
    if (t.kind === "func") {
      t.ft.params.forEach(vt);
      t.ft.results.forEach(vt);
    } else if (t.kind === "array") {
      if (t.elem !== "i8" && t.elem !== "i16") vt(t.elem);
    } else {
      for (const f of t.fields) if (f !== "i8" && f !== "i16") vt(f);
    }
  }
  for (const b of m.bodies) b.locals.forEach(vt);
  return m.globals.map((g) => {
    vt(g.t);
    const r = new Reader(g.initCode);
    const op = r.u8();
    let init: string;
    if (op === 0x41) init = cI32(r.sleb());
    else if (op === 0xd0) {
      r.sleb();
      init = "0";
    } else throw new Error(`wasm2c: global initializer 0x${op.toString(16)} is outside the subset`);
    if (r.u8() !== 0x0b) throw new Error("wasm2c: global initializer is not a single constant");
    return init;
  });
}

export function regexCType(t: VT): string {
  return t === "i32" ? "int32_t" : "RxObj *";
}

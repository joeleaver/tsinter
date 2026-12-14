/* The regex profile's entry point, wasmToC: a module inside the regex
 * subset translated to C against the RxObj object model
 * (packages/runtime/src/scr_regex_engine.h is its checked-in output). */
import { decodeModule, type Comp, type FuncType, type Storage } from "../wasm-decode.js";
import { translateBody } from "./body.js";
import type { Ctx } from "./body-state.js";
import { cName } from "./c-literals.js";
import { preludeDecls, preludeImpl, gcMark, gcCollect } from "./regex-prelude.js";
import { regexSubsetGlobals, regexCType } from "./regex-subset.js";

export interface Wasm2cOptions {
  /** prefix for every emitted C identifier */
  prefix: string;
  /** C names for exported functions: export name → C function name */
  exportName: (name: string) => string;
}

export interface Wasm2cResult {
  /** the whole translation: prelude, types, data, globals, functions, GC */
  c: string;
  /** type index of each array/struct, for the host's layout macros */
  types: Comp[];
}

/** Translates `bytes` (a module inside the regex subset) to C. */
export function wasmToC(bytes: Uint8Array, opts: Wasm2cOptions): Wasm2cResult {
  const m = decodeModule(bytes);
  const inits = regexSubsetGlobals(m);
  const P = opts.prefix;
  const out: string[] = [];
  const fnName = new Map<number, string>();
  const used = new Set<string>();
  m.funcTypes.forEach((_, i) => {
    const exp = m.exports.get(i);
    let n = exp !== undefined ? opts.exportName(exp) : `${P}f_${cName(m.names.get(i) ?? `f${i}`)}`;
    if (used.has(n)) n = `${n}_${i}`;
    used.add(n);
    fnName.set(i, n);
  });
  const ftOf = (typeIdx: number): FuncType => {
    const t = m.types[typeIdx];
    if (t === undefined || t.kind !== "func") throw new Error(`wasm2c: type ${typeIdx} is not a function type`);
    return t.ft;
  };
  const multi = new Map<string, string>();
  const retType = (ft: FuncType): string => {
    if (ft.results.length === 0) return "void";
    if (ft.results.length === 1) return regexCType(ft.results[0]!);
    const key = ft.results.map((t) => (t === "i32" ? "i" : "r")).join("");
    let n = multi.get(key);
    if (n === undefined) {
      n = `${P}res_${key}`;
      multi.set(key, n);
    }
    return n;
  };
  const sig = (i: number): string => {
    const ft = ftOf(m.funcTypes[i]!);
    const params = ft.params.map((t, k) => (t === "i32" ? `int32_t p${k}` : `RxObj *p${k}`)).join(", ");
    return `${m.exports.has(i) ? API : "static"} ${retType(ft)} ${fnName.get(i)!}(${params.length > 0 ? params : "void"})`;
  };
  const API = `${P.toUpperCase()}API`;
  const DECLS = `${P.toUpperCase()}DECLS_ONLY`;
  // Pre-compute every function's return type so the multi-result structs
  // are known before the bodies.
  m.funcTypes.forEach((t) => retType(ftOf(t)));

  const elemSize = (e: Storage): string => (e === "i8" ? "1" : e === "i16" ? "2" : e === "i32" ? "4" : "sizeof(RxObj *)");

  // ── the host's view: the object model, the checked accessors, the
  // entry points (exports) and the collector's controls. A host that links
  // the engine as its own object defines DECLS_ONLY (and API as extern)
  // before including; the engine's own unit defines API empty; a host
  // including everything in one unit defines neither (all static).
  out.push(preludeDecls(P));
  for (const [key, n] of multi) {
    out.push(`typedef struct { ${[...key].map((ch, k) => `${ch === "i" ? "int32_t" : "RxObj *"} v${k};`).join(" ")} } ${n};`);
  }
  for (const i of m.exports.keys()) out.push(`${sig(i)};`);
  out.push("");
  out.push(`#ifndef ${DECLS}`);
  out.push(preludeImpl(P));
  // ── type table for the marker: kind (0 function, 1 array of scalars,
  // 2 array of references, 3 struct) and a struct's reference-field mask
  out.push(`static const unsigned char ${P}type_kind[${m.types.length}] = {${m.types.map((t) => (t.kind === "func" ? 0 : t.kind === "array" ? (t.elem === "ref" ? 2 : 1) : 3)).join(", ")}};`);
  for (const t of m.types) {
    if (t.kind === "struct" && t.fields.length > 32) throw new Error("wasm2c: a struct of more than 32 fields is outside the subset");
  }
  out.push(
    `static const uint32_t ${P}struct_refs[${m.types.length}] = {${m.types
      .map((t) => (t.kind === "struct" ? `0x${t.fields.reduce((acc, f, k) => (f === "ref" ? acc + 2 ** k : acc), 0).toString(16)}u` : "0"))
      .join(", ")}};`,
  );
  out.push(gcMark(P));
  out.push("");

  // ── data
  m.datas.forEach((d, i) => {
    const seg = d.bytes;
    const lines: string[] = [];
    for (let k = 0; k < seg.length; k += 24) lines.push("  " + Array.from(seg.subarray(k, k + 24), (b) => `${b},`).join(""));
    out.push(`static const uint8_t ${P}data${i}[${Math.max(seg.length, 1)}] = {\n${seg.length > 0 ? lines.join("\n") : "  0"}\n};`);
  });
  out.push("");

  // ── globals
  m.globals.forEach((g, i) => out.push(`static ${regexCType(g.t)}${g.t === "ref" ? "" : " "}${P}g${i} = ${inits[i]};`));
  out.push("");

  // ── prototypes (the exports' are above)
  m.funcTypes.forEach((_, i) => {
    if (!m.exports.has(i)) out.push(`${sig(i)};`);
  });
  out.push("");

  // ── bodies
  const cx: Ctx = { P, fnName, ftOf, retType, elemSize, cType: regexCType, w: null };
  m.bodies.forEach((body, i) => {
    out.push(translateBody(m, i, body, sig(i), cx));
    out.push("");
  });

  // ── the collector's roots
  const refGlobals = m.globals.map((g, i) => (g.t === "ref" ? i : -1)).filter((i) => i >= 0);
  out.push(`static void ${P}mark_roots(void) {`);
  for (const i of refGlobals) out.push(`  ${P}mark(${P}g${i});`);
  out.push(`}`);
  // ── every global back to its initial value (free_all's second half)
  out.push(`static void ${P}reset_globals(void) {`);
  m.globals.forEach((g, i) => out.push(`  ${P}g${i} = ${inits[i]};`));
  out.push(`}`);
  out.push(gcCollect(P));
  out.push(`#endif /* ${DECLS} */`);
  return { c: out.join("\n"), types: m.types };
}

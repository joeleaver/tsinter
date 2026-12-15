/* The whole-program profile's entry point, wasmModuleToC: a WasmGC
 * program module translated to one C file for the native runner (type
 * tables, memories, tables, data, globals, bodies, instantiation and the
 * runner's exports), and the host-import refusal it throws. */
import { decodeModule, readHeapType, Reader, type FuncType, type Global, type Storage, type VT } from "../wasm-decode.js";
import { translateBody } from "./body.js";
import type { Ctx } from "./body-state.js";
import { cI32, cI64, cName } from "./c-literals.js";
import { canonicalize, wholeCType, type StructLayout, structLayout, tracedHeap, STORAGE_SIZE } from "./layout.js";

/* ── the whole-program profile ─────────────────────────────────────────── */

/** A host import the runner provides: its abi.ts name and its wasm
 * signature, which the module's import must match exactly. */
export interface HostImportSig {
  params: VT[];
  results: VT[];
}

export interface WholeOptions {
  /** the runner's host imports, by abi.ts name (module "tsinter") */
  hostImports: ReadonlyMap<string, HostImportSig>;
  /** the module the imports come from (default "tsinter"; undici's llhttp,
   * which the runner's fetch links, imports its callbacks from "env") */
  importModule?: string;
  /** function exports to expose as `<prefix><name>` beside the runner's
   * entry points (each must exist) */
  exportFunctions?: { prefix: string; names: readonly string[] };
}

/** A module import the runner's host does not provide (or provides with
 * another signature): a refusal, never a link-time surprise. `name` is the
 * census key. */
export class Wasm2cHostImportError extends Error {
  constructor(
    readonly importName: string,
    message: string,
  ) {
    super(message);
    this.name = "Wasm2cHostImportError";
  }
}

/** C string literal for a data segment (octal escapes: fixed width, so no
 * escape can swallow a following digit). */
function cBytes(b: Uint8Array): string {
  if (b.length === 0) return "{0}";
  const lines: string[] = [];
  let cur = "";
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!;
    if (x >= 0x20 && x < 0x7f && x !== 0x22 && x !== 0x5c && x !== 0x3f) cur += String.fromCharCode(x);
    else cur += `\\${x.toString(8).padStart(3, "0")}`;
    if (cur.length >= 120) {
      lines.push(`"${cur}"`);
      cur = "";
    }
  }
  if (cur.length > 0) lines.push(`"${cur}"`);
  return lines.join("\n");
}

/** The runner's entry points (abi.ts): each translation defines
 * `w_export_<name>` and `w_has_<name>` for every one, a stub that traps
 * when the module does not export it. [name, C result, C params, wasm
 * signature]. A second translation linked into the same executable (the
 * fetch parser, backend/wasm-native.ts) renames all of them. */
export const RUNNER_ENTRIES: readonly (readonly [string, string, string, string])[] = [
  ["_start", "void", "void", "->"],
  ["_tick", "double", "double a0", "f64->f64"],
  ["_loop", "double", "double a0", "f64->f64"],
  ["_status", "int32_t", "void", "->i32"],
  ["_fenced", "int32_t", "void", "->i32"],
];

/** Translates a whole program module (the WasmGC backend's artifact) to one
 * C file for the native runner. Throws on anything outside the
 * whole-program subset; throws Wasm2cHostImportError for an import the
 * runner's host does not provide. */
export function wasmModuleToC(bytes: Uint8Array, opts: WholeOptions): string {
  const m = decodeModule(bytes);
  const P = "w_";
  const nImp = m.imports.length;
  const ftOf = (typeIdx: number): FuncType => {
    const t = m.types[typeIdx];
    if (t === undefined || t.kind !== "func") throw new Error(`wasm2c: type ${typeIdx} is not a function type`);
    return t.ft;
  };
  // ── imports: every one must be a host import the runner provides, with
  // the same signature.
  for (const im of m.imports) {
    if (im.module !== (opts.importModule ?? "tsinter")) throw new Wasm2cHostImportError(`${im.module}.${im.name}`, `wasm2c: import ${im.module}.${im.name} has no native host`);
    const want = opts.hostImports.get(im.name);
    if (want === undefined) throw new Wasm2cHostImportError(im.name, `wasm2c: the native host does not provide import tsinter.${im.name} yet`);
    const ft = ftOf(im.type);
    if (ft.params.join(",") !== want.params.join(",") || ft.results.join(",") !== want.results.join(",")) {
      throw new Wasm2cHostImportError(im.name, `wasm2c: import tsinter.${im.name} has signature (${ft.params.join(",")})->(${ft.results.join(",")}), the native host's is (${want.params.join(",")})->(${want.results.join(",")})`);
    }
  }
  const C = canonicalize(m);
  const fnName = new Map<number, string>();
  m.funcTypes.forEach((_, i) => fnName.set(i, i < nImp ? `host_${m.imports[i]!.name}` : `f${i}`));
  const multi = new Map<string, string>();
  const LETTER: Record<VT, string> = { i32: "i", i64: "j", f32: "f", f64: "d", ref: "r" };
  const retType = (ft: FuncType): string => {
    if (ft.results.length === 0) return "void";
    if (ft.results.length === 1) return wholeCType(ft.results[0]!);
    const key = ft.results.map((t) => LETTER[t]).join("");
    let n = multi.get(key);
    if (n === undefined) {
      n = `${P}res_${key}`;
      multi.set(key, n);
    }
    return n;
  };
  const fnPtrType = (ft: FuncType): string => `${retType(ft)} (*)(${ft.params.length > 0 ? ft.params.map(wholeCType).join(", ") : "void"})`;
  const paramList = (ft: FuncType, pfx: string): string => (ft.params.length > 0 ? ft.params.map((t, k) => `${wholeCType(t)} ${pfx}${k}`).join(", ") : "void");
  const sig = (i: number): string => `static ${retType(ftOf(m.funcTypes[i]!))} ${fnName.get(i)!}(${paramList(ftOf(m.funcTypes[i]!), "p")})`;
  for (const t of m.types) if (t.kind === "func") retType(t.ft);

  const layouts = new Map<number, StructLayout>();
  m.types.forEach((t, i) => {
    if (t.kind === "struct") layouts.set(i, structLayout(t));
  });

  const out: string[] = [];
  out.push(`/* GENERATED by tsinter's wasm2c (whole-program profile) from a WasmGC module. */`);
  out.push(`#include "wn_rt.h"`);
  out.push("");
  for (const [key, n] of multi) {
    out.push(`typedef struct { ${[...key].map((ch, k) => `${wholeCType(Object.entries(LETTER).find(([, l]) => l === ch)![0] as VT)} v${k};`).join(" ")} } ${n};`);
  }

  // ── type tables, by canonical id: kind (0 func, 1 struct, 2 array),
  // whether array elements are traced, element size, struct size, the
  // subtype display (depth + ancestors) and the traced field offsets.
  const depth = new Array<number>(C.n).fill(0);
  const disp: number[] = [];
  const dispOff = new Array<number>(C.n).fill(0);
  const refOffs: number[] = [];
  const typeRows: string[] = [];
  const chainOf = (c: number): number[] => {
    const ti = C.reps[c]!;
    const t = m.types[ti]!;
    if (t.supers.length > 1) throw new Error("wasm2c: multiple supertypes are outside the subset");
    return t.supers.length === 0 ? [c] : [...chainOf(C.cid[t.supers[0]!]!), c];
  };
  for (let c = 0; c < C.n; c++) {
    const ti = C.reps[c]!;
    const t = m.types[ti]!;
    const chain = chainOf(c);
    depth[c] = chain.length - 1;
    dispOff[c] = disp.length;
    disp.push(...chain);
    let kind = 0;
    let elemRef = 0;
    let esz = 0;
    let size = 0;
    const refStart = refOffs.length;
    if (t.kind === "struct") {
      kind = 1;
      const L = layouts.get(ti)!;
      size = L.size;
      t.fields.forEach((f, k) => {
        if (f === "ref" && tracedHeap(m, t.fieldHts[k]!)) refOffs.push(L.offs[k]!);
      });
    } else if (t.kind === "array") {
      kind = 2;
      esz = STORAGE_SIZE[t.elem];
      elemRef = t.elem === "ref" && tracedHeap(m, t.elemHt) ? 1 : 0;
    }
    typeRows.push(`  {${kind}, ${elemRef}, ${esz}, 0, ${size}, ${depth[c]}, ${dispOff[c]}, ${refOffs.length - refStart}, ${refStart}}`);
  }
  out.push(`const WType w_types[${Math.max(1, C.n)}] = {\n${typeRows.length > 0 ? typeRows.join(",\n") : "  {0}"}\n};`);
  out.push(`const uint32_t w_ntypes = ${C.n};`);
  out.push(`const uint32_t w_disp[${Math.max(1, disp.length)}] = {${disp.length > 0 ? disp.join(",") : "0"}};`);
  out.push(`const uint32_t w_refoffs[${Math.max(1, refOffs.length)}] = {${refOffs.length > 0 ? refOffs.join(",") : "0"}};`);
  out.push("");

  // ── memories
  m.mems.forEach((mem, k) => {
    out.push(`static uint8_t *w_mem${k}; static uint32_t w_mem${k}_pages; static uint64_t w_mem${k}_len;`);
    void mem;
  });
  // ── data segments (their live length: a dropped segment reads as empty)
  m.datas.forEach((d, k) => {
    out.push(`static const unsigned char w_data${k}[${Math.max(1, d.bytes.length)}] = ${cBytes(d.bytes)};`);
    out.push(`static uint32_t w_dlen${k} = ${d.mode === "passive" ? d.bytes.length : 0};`);
  });
  // ── tables (funcref only; fixed size — table.grow is outside the subset)
  m.tables.forEach((t, k) => {
    if (!(t.ht === "func" || (typeof t.ht === "number" && m.types[t.ht]?.kind === "func"))) throw new Error("wasm2c: a non-function table is outside the subset");
    out.push(`static void *w_tbl${k}[${Math.max(1, t.min)}]; static int32_t w_tblt${k}[${Math.max(1, t.min)}];`);
  });
  // ── import declarations (the host defines them with these exact types)
  m.imports.forEach((im) => {
    const ft = ftOf(im.type);
    out.push(`extern ${retType(ft)} host_${im.name}(${ft.params.length > 0 ? ft.params.map(wholeCType).join(", ") : "void"});`);
  });
  // ── globals
  const trivialInit = (g: Global): string | null => {
    const r = new Reader(g.initCode);
    const op = r.u8();
    let v: string;
    if (op === 0x41) v = cI32(r.sleb());
    else if (op === 0x42) v = cI64(r.slebBig());
    else if (op === 0x43) v = `W_F32C(0x${r.u32le().toString(16)}u)`;
    else if (op === 0x44) v = `W_F64C(0x${r.u64le().toString(16)}ull)`;
    else if (op === 0xd0) {
      readHeapType(r);
      v = "0";
    } else return null;
    return r.u8() === 0x0b && r.pos === g.initCode.length ? v : null;
  };
  const gInits = m.globals.map(trivialInit);
  m.globals.forEach((g, k) => {
    const v = gInits[k];
    out.push(`static ${wholeCType(g.t)} w_g${k}${v !== null && g.t !== "f32" && g.t !== "f64" ? ` = ${v}` : ""};`);
  });
  const refGlobals = m.globals.map((g, k) => (g.t === "ref" && tracedHeap(m, g.ht) ? k : -1)).filter((k) => k >= 0);
  out.push(`WObj **const w_gc_roots[${Math.max(1, refGlobals.length)}] = {${refGlobals.length > 0 ? refGlobals.map((k) => `&w_g${k}`).join(", ") : "0"}};`);
  out.push(`const uint32_t w_gc_nroots = ${refGlobals.length};`);
  // the stack-depth count (translateBody; SEMANTICS.md S117 (b))
  out.push(`static uint32_t w_depth;`);
  out.push("");

  // ── prototypes
  for (let i = nImp; i < m.funcTypes.length; i++) out.push(`${sig(i)};`);
  out.push("");

  const elemSize = (e: Storage): string => String(STORAGE_SIZE[e]);
  const cx: Ctx = {
    P,
    fnName,
    ftOf,
    retType,
    elemSize,
    cType: wholeCType,
    w: { m, C, layouts, fnPtrType, depth, nImp },
  };

  // ── bodies
  m.bodies.forEach((body, k) => {
    const fi = nImp + k;
    const nm = m.names.get(fi);
    if (nm !== undefined) out.push(`/* ${nm.replace(/\*\//g, "* /")} */`);
    out.push(translateBody(m, fi, body, sig(fi), cx));
    out.push("");
  });

  // ── global initializers that are more than one constant
  m.globals.forEach((g, k) => {
    if (gInits[k] !== null) return;
    const ft: FuncType = { params: [], results: [g.t], paramNN: [], resultNN: [g.nn] };
    out.push(translateBody(m, -1, { locals: [], localNN: [], code: g.initCode }, `static ${wholeCType(g.t)} w_ginit${k}(void)`, cx, ft));
  });
  const offsetFn = (code: Uint8Array, name: string): void => {
    const ft: FuncType = { params: [], results: ["i32"], paramNN: [], resultNN: [false] };
    out.push(translateBody(m, -1, { locals: [], localNN: [], code }, `static int32_t ${name}(void)`, cx, ft));
  };
  m.elems.forEach((e, k) => {
    if (e.mode === "active") offsetFn(e.offCode!, `w_eoff${k}`);
  });
  m.datas.forEach((d, k) => {
    if (d.mode === "active") offsetFn(d.offCode!, `w_doff${k}`);
  });

  // ── instantiation: memories, globals (in order), active element and
  // data segments, the start function.
  const init: string[] = [];
  m.mems.forEach((mem, k) => init.push(`  w_mem${k} = w_mem_reserve(${mem.min}); w_mem${k}_pages = ${mem.min}; w_mem${k}_len = (uint64_t)${mem.min} << 16;`));
  // the host reads and writes the exported memory (abi.ts: "where write's
  // bytes live"); its base never moves
  const memExport = m.allExports.find((e) => e.kind === 2 && e.name === "memory");
  if (memExport !== undefined) init.push(`  w_hostmem = w_mem${memExport.idx};`);
  m.globals.forEach((g, k) => {
    if (gInits[k] !== null && g.t !== "f32" && g.t !== "f64") return;
    init.push(`  w_g${k} = ${gInits[k] !== null ? gInits[k] : `w_ginit${k}()`};`);
  });
  m.elems.forEach((e, k) => {
    if (e.mode !== "active") return;
    const t = m.tables[e.table];
    if (t === undefined) throw new Error("wasm2c: an element segment names a missing table");
    init.push(`  { uint32_t o = (uint32_t)w_eoff${k}(); if ((uint64_t)o + ${e.funcs.length} > ${t.min}) w_trap(W_TRAP_TABLE);`);
    e.funcs.forEach((f, j) => {
      init.push(f < 0 ? `    w_tbl${e.table}[o + ${j}] = 0;` : `    w_tbl${e.table}[o + ${j}] = (void *)&${fnName.get(f)!}; w_tblt${e.table}[o + ${j}] = ${C.cid[m.funcTypes[f]!]};`);
    });
    init.push(`  }`);
  });
  m.datas.forEach((d, k) => {
    if (d.mode !== "active") return;
    init.push(`  { uint32_t o = (uint32_t)w_doff${k}(); w_mem_check(w_mem${d.mem}_pages, o, ${d.bytes.length}u); memcpy(w_mem${d.mem} + o, w_data${k}, ${d.bytes.length}); }`);
  });
  if (m.start !== null) init.push(`  ${fnName.get(m.start)!}();`);
  out.push(`void w_init(void) {\n${init.join("\n")}\n}`);
  out.push("");

  // ── exports: the runner's entry points (abi.ts) and the memory
  const entry = RUNNER_ENTRIES;
  const has = new Set<string>();
  for (const e of m.allExports) {
    if (e.kind === 0) {
      const want = entry.find(([n]) => n === e.name);
      if (want === undefined) continue;
      const ft = ftOf(m.funcTypes[e.idx]!);
      if (`${ft.params.join(",")}->${ft.results.join(",")}` !== want[3]) throw new Error(`wasm2c: export ${e.name} has an unexpected signature`);
      const args = ft.params.map((_, k) => `a${k}`).join(", ");
      out.push(`${retType(ft)} w_export_${e.name}(${paramList(ft, "a")}) { ${ft.results.length > 0 ? "return " : ""}${fnName.get(e.idx)!}(${args}); }`);
      has.add(e.name);
    } else if (e.kind === 2 && e.name === "memory") {
      out.push(`uint8_t *w_export_memory(void) { return w_mem${e.idx}; }`);
      has.add(e.name);
    }
  }
  for (const [name, ret, params] of entry) {
    out.push(`const int w_has_${name} = ${has.has(name) ? 1 : 0};`);
    if (!has.has(name)) out.push(`${ret} w_export_${name}(${params}) { ${params === "void" ? "" : "(void)a0; "}w_trap(W_TRAP_UNREACHABLE); }`);
  }
  if (!has.has("memory")) out.push(`uint8_t *w_export_memory(void) { return 0; }`);
  for (const name of opts.exportFunctions?.names ?? []) {
    const e = m.allExports.find((x) => x.kind === 0 && x.name === name);
    if (e === undefined) throw new Error(`wasm2c: the module exports no function ${name}`);
    const ft = ftOf(m.funcTypes[e.idx]!);
    const args = ft.params.map((_, k) => `a${k}`).join(", ");
    out.push(`${retType(ft)} ${opts.exportFunctions!.prefix}${cName(name)}(${paramList(ft, "a")}) { ${ft.results.length > 0 ? "return " : ""}${fnName.get(e.idx)!}(${args}); }`);
  }
  return out.join("\n") + "\n";
}

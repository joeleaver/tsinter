/* The WasmGC binary decoder: the module's sections (types incl. rec
 * groups and subtyping, imports, functions, tables, memories, globals,
 * exports, the start function, element and data segments, the name
 * section) and an instruction walker over function bodies. Shared by the
 * C translator (wasm2c.ts) and the library-mode passes over a finished
 * module (wasm/lib-passes.ts: the recursion audit and the budget meter).
 * Anything outside the subsets the emitter produces throws by name. */

export type VT = "i32" | "i64" | "f32" | "f64" | "ref";
export type Storage = VT | "i8" | "i16";
export type AbsHeap = "func" | "extern" | "any" | "eq" | "i31" | "struct" | "array" | "none" | "noextern" | "nofunc" | "exn" | "noexn";
export type HeapType = number | AbsHeap;

export interface ValType {
  k: VT;
  ht: HeapType | null;
  /** a non-nullable reference */
  nn: boolean;
}

export interface FuncType {
  params: VT[];
  results: VT[];
  paramNN: boolean[];
  resultNN: boolean[];
  /** reference params'/results' heap types (null for numbers): a function
   * type's identity, which call_indirect's signature check compares */
  paramHts?: (HeapType | null)[];
  resultHts?: (HeapType | null)[];
}

export type Comp =
  | { kind: "func"; ft: FuncType; supers: number[]; final: boolean }
  | { kind: "array"; elem: Storage; elemHt: HeapType | null; elemNN: boolean; mut: boolean; supers: number[]; final: boolean }
  | { kind: "struct"; fields: Storage[]; fieldHts: (HeapType | null)[]; fieldNN: boolean[]; muts: boolean[]; supers: number[]; final: boolean };

export interface Global {
  t: VT;
  ht: HeapType | null;
  nn: boolean;
  mut: boolean;
  /** the constant expression, its `end` included */
  initCode: Uint8Array;
}

export interface Body {
  locals: VT[];
  localNN: boolean[];
  code: Uint8Array;
}

export interface Import {
  module: string;
  name: string;
  type: number;
}

export interface Table {
  ht: HeapType;
  min: number;
  max: number | null;
}

export interface Memory {
  min: number;
  max: number | null;
}

export interface Elem {
  mode: "active" | "passive" | "declare";
  table: number;
  offCode: Uint8Array | null;
  /** function indices; -1 = ref.null */
  funcs: number[];
}

export interface Data {
  mode: "active" | "passive";
  mem: number;
  offCode: Uint8Array | null;
  bytes: Uint8Array;
}

export interface Module {
  types: Comp[];
  recGroups: [number, number][];
  imports: Import[];
  /** every function's type index: imports first, then the defined ones */
  funcTypes: number[];
  tables: Table[];
  mems: Memory[];
  globals: Global[];
  /** function exports: function index → export name */
  exports: Map<number, string>;
  /** every export, in order */
  allExports: { name: string; kind: number; idx: number }[];
  start: number | null;
  elems: Elem[];
  datas: Data[];
  bodies: Body[];
  names: Map<number, string>;
}

export class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  u8(): number {
    if (this.pos >= this.b.length) throw new Error("wasm2c: unexpected end of input");
    return this.b[this.pos++]!;
  }
  uleb(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = this.u8();
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if ((byte & 0x80) === 0) return result;
    }
  }
  slebBig(): bigint {
    let result = 0n;
    let shift = 0n;
    let byte: number;
    do {
      byte = this.u8();
      result |= BigInt(byte & 0x7f) << shift;
      shift += 7n;
    } while (byte & 0x80);
    if (byte & 0x40) result -= 1n << shift;
    return result;
  }
  sleb(): number {
    return Number(this.slebBig());
  }
  bytes(n: number): Uint8Array {
    const out = this.b.subarray(this.pos, this.pos + n);
    if (out.length !== n) throw new Error("wasm2c: unexpected end of input");
    this.pos += n;
    return out;
  }
  u32le(): number {
    const v = this.b[this.pos]! | (this.b[this.pos + 1]! << 8) | (this.b[this.pos + 2]! << 16) | (this.b[this.pos + 3]! << 24);
    this.bytes(4);
    return v >>> 0;
  }
  u64le(): bigint {
    const lo = BigInt(this.u32le());
    const hi = BigInt(this.u32le());
    return (hi << 32n) | lo;
  }
  name(): string {
    return new TextDecoder().decode(this.bytes(this.uleb()));
  }
}

export const ABS_HEAP: Record<number, AbsHeap> = {
  0x70: "func",
  0x6f: "extern",
  0x6e: "any",
  0x6d: "eq",
  0x6c: "i31",
  0x6b: "struct",
  0x6a: "array",
  0x71: "none",
  0x72: "noextern",
  0x73: "nofunc",
  0x69: "exn",
  0x74: "noexn",
};

export function readHeapType(r: Reader): HeapType {
  const b = r.b[r.pos]!;
  const abs = ABS_HEAP[b];
  if (abs !== undefined) {
    r.pos++;
    return abs;
  }
  const v = r.sleb();
  if (v < 0) throw new Error(`wasm2c: heap type ${v} is outside the subset`);
  return v;
}

export function readValType(r: Reader): ValType {
  const b = r.u8();
  switch (b) {
    case 0x7f:
      return { k: "i32", ht: null, nn: false };
    case 0x7e:
      return { k: "i64", ht: null, nn: false };
    case 0x7d:
      return { k: "f32", ht: null, nn: false };
    case 0x7c:
      return { k: "f64", ht: null, nn: false };
    case 0x63:
      return { k: "ref", ht: readHeapType(r), nn: false };
    case 0x64:
      return { k: "ref", ht: readHeapType(r), nn: true };
    default: {
      const abs = ABS_HEAP[b];
      if (abs !== undefined) return { k: "ref", ht: abs, nn: false };
      throw new Error(`wasm2c: value type 0x${b.toString(16)} is outside the subset`);
    }
  }
}

export function readStorage(r: Reader): { s: Storage; ht: HeapType | null; nn: boolean } {
  const b = r.b[r.pos]!;
  if (b === 0x78) {
    r.pos++;
    return { s: "i8", ht: null, nn: false };
  }
  if (b === 0x77) {
    r.pos++;
    return { s: "i16", ht: null, nn: false };
  }
  const v = readValType(r);
  return { s: v.k, ht: v.ht, nn: v.nn };
}

export function readFuncType(r: Reader): FuncType {
  const params: VT[] = [];
  const paramNN: boolean[] = [];
  const paramHts: (HeapType | null)[] = [];
  for (let n = r.uleb(); n > 0; n--) {
    const v = readValType(r);
    params.push(v.k);
    paramNN.push(v.nn);
    paramHts.push(v.ht);
  }
  const results: VT[] = [];
  const resultNN: boolean[] = [];
  const resultHts: (HeapType | null)[] = [];
  for (let n = r.uleb(); n > 0; n--) {
    const v = readValType(r);
    results.push(v.k);
    resultNN.push(v.nn);
    resultHts.push(v.ht);
  }
  return { params, results, paramNN, resultNN, paramHts, resultHts };
}

export function readComp(r: Reader): Comp {
  let form = r.u8();
  let final = true;
  const supers: number[] = [];
  if (form === 0x50 || form === 0x4f) {
    final = form === 0x4f;
    const n = r.uleb();
    for (let i = 0; i < n; i++) supers.push(r.uleb());
    form = r.u8();
  }
  if (form === 0x60) return { kind: "func", ft: readFuncType(r), supers, final };
  if (form === 0x5e) {
    const e = readStorage(r);
    const mut = r.u8() === 1;
    return { kind: "array", elem: e.s, elemHt: e.ht, elemNN: e.nn, mut, supers, final };
  }
  if (form === 0x5f) {
    const fields: Storage[] = [];
    const fieldHts: (HeapType | null)[] = [];
    const fieldNN: boolean[] = [];
    const muts: boolean[] = [];
    for (let n = r.uleb(); n > 0; n--) {
      const f = readStorage(r);
      fields.push(f.s);
      fieldHts.push(f.ht);
      fieldNN.push(f.nn);
      muts.push(r.u8() === 1);
    }
    return { kind: "struct", fields, fieldHts, fieldNN, muts, supers, final };
  }
  throw new Error(`wasm2c: type form 0x${form.toString(16)} is outside the subset`);
}

/** Reads a constant expression through its `end`, answering its bytes. */
export function readExpr(r: Reader): Uint8Array {
  const start = r.pos;
  let depth = 0;
  for (;;) {
    const op = r.u8();
    if (op === 0x0b) {
      if (depth === 0) return r.b.subarray(start, r.pos);
      depth--;
      continue;
    }
    if (op === 0x02 || op === 0x03 || op === 0x04) {
      readBlockType(r);
      depth++;
      continue;
    }
    skipImmediates(op, r, true);
  }
}

/** A block type: no value, one value, or a function type index. */
export type BlockType = { kind: "val"; vt: ValType | null } | { kind: "idx"; idx: number };
export function readBlockType(r: Reader): BlockType {
  const b = r.b[r.pos]!;
  if (b === 0x40) {
    r.pos++;
    return { kind: "val", vt: null };
  }
  if (b === 0x7f || b === 0x7e || b === 0x7d || b === 0x7c || b === 0x63 || b === 0x64 || ABS_HEAP[b] !== undefined) {
    return { kind: "val", vt: readValType(r) };
  }
  return { kind: "idx", idx: r.sleb() };
}

export function decodeModule(bytes: Uint8Array): Module {
  const r = new Reader(bytes);
  const magic = r.bytes(8);
  if (magic[0] !== 0 || magic[1] !== 0x61) throw new Error("wasm2c: not a wasm module");
  const m: Module = {
    types: [],
    recGroups: [],
    imports: [],
    funcTypes: [],
    tables: [],
    mems: [],
    globals: [],
    exports: new Map(),
    allExports: [],
    start: null,
    elems: [],
    datas: [],
    bodies: [],
    names: new Map(),
  };
  while (r.pos < bytes.length) {
    const id = r.u8();
    const size = r.uleb();
    const end = r.pos + size;
    switch (id) {
      case 0: {
        const name = r.name();
        if (name === "name") {
          while (r.pos < end) {
            const sub = r.u8();
            const subEnd = r.uleb() + r.pos;
            if (sub === 1) {
              for (let n = r.uleb(); n > 0; n--) {
                const idx = r.uleb();
                m.names.set(idx, r.name());
              }
            }
            r.pos = subEnd;
          }
        }
        r.pos = end;
        break;
      }
      case 1:
        for (let n = r.uleb(); n > 0; n--) {
          const start = m.types.length;
          if (r.b[r.pos] === 0x4e) {
            r.pos++;
            for (let k = r.uleb(); k > 0; k--) m.types.push(readComp(r));
          } else m.types.push(readComp(r));
          m.recGroups.push([start, m.types.length]);
        }
        break;
      case 2:
        for (let n = r.uleb(); n > 0; n--) {
          const module = r.name();
          const name = r.name();
          const kind = r.u8();
          if (kind !== 0) throw new Error(`wasm2c: a non-function import (${module}.${name}) is outside the subset`);
          const type = r.uleb();
          m.imports.push({ module, name, type });
          m.funcTypes.push(type);
        }
        break;
      case 3:
        for (let n = r.uleb(); n > 0; n--) m.funcTypes.push(r.uleb());
        break;
      case 4:
        for (let n = r.uleb(); n > 0; n--) {
          if (r.b[r.pos] === 0x40) throw new Error("wasm2c: a table with an initializer is outside the subset");
          const vt = readValType(r);
          const flags = r.u8();
          const min = r.uleb();
          const max = flags & 1 ? r.uleb() : null;
          m.tables.push({ ht: vt.ht!, min, max });
        }
        break;
      case 5:
        for (let n = r.uleb(); n > 0; n--) {
          const flags = r.u8();
          if (flags & ~1) throw new Error(`wasm2c: memory flags 0x${flags.toString(16)} (shared/memory64) are outside the subset`);
          const min = r.uleb();
          const max = flags & 1 ? r.uleb() : null;
          m.mems.push({ min, max });
        }
        break;
      case 6:
        for (let n = r.uleb(); n > 0; n--) {
          const vt = readValType(r);
          const mut = r.u8() === 1;
          m.globals.push({ t: vt.k, ht: vt.ht, nn: vt.nn, mut, initCode: readExpr(r) });
        }
        break;
      case 7:
        for (let n = r.uleb(); n > 0; n--) {
          const name = r.name();
          const kind = r.u8();
          const idx = r.uleb();
          m.allExports.push({ name, kind, idx });
          if (kind === 0) m.exports.set(idx, name);
        }
        break;
      case 8:
        m.start = r.uleb();
        break;
      case 9:
        for (let n = r.uleb(); n > 0; n--) {
          const flags = r.uleb();
          const exprs = (flags & 4) !== 0;
          let table = 0;
          let offCode: Uint8Array | null = null;
          let mode: Elem["mode"];
          if ((flags & 1) === 0) {
            mode = "active";
            if (flags & 2) table = r.uleb();
            offCode = readExpr(r);
          } else mode = flags & 2 ? "declare" : "passive";
          if (flags & 3) {
            // elemkind (0x00 = funcref) or a reftype
            if (exprs) readValType(r);
            else if (r.u8() !== 0) throw new Error("wasm2c: an element kind other than funcref is outside the subset");
          }
          const funcs: number[] = [];
          for (let k = r.uleb(); k > 0; k--) {
            if (!exprs) {
              funcs.push(r.uleb());
              continue;
            }
            const e = new Reader(readExpr(r));
            const op = e.u8();
            if (op === 0xd2) funcs.push(e.uleb());
            else if (op === 0xd0) {
              readHeapType(e);
              funcs.push(-1);
            } else throw new Error(`wasm2c: element expression 0x${op.toString(16)} is outside the subset`);
            if (e.u8() !== 0x0b) throw new Error("wasm2c: element expression is not a single constant");
          }
          m.elems.push({ mode, table, offCode, funcs });
        }
        break;
      case 10:
        for (let n = r.uleb(); n > 0; n--) {
          const bodyEnd = r.uleb() + r.pos;
          const locals: VT[] = [];
          const localNN: boolean[] = [];
          for (let runs = r.uleb(); runs > 0; runs--) {
            const count = r.uleb();
            const t = readValType(r);
            for (let k = 0; k < count; k++) {
              locals.push(t.k);
              localNN.push(t.nn);
            }
          }
          m.bodies.push({ locals, localNN, code: r.b.subarray(r.pos, bodyEnd) });
          r.pos = bodyEnd;
        }
        break;
      case 11:
        for (let n = r.uleb(); n > 0; n--) {
          const flags = r.uleb();
          if (flags === 1) m.datas.push({ mode: "passive", mem: 0, offCode: null, bytes: r.bytes(r.uleb()) });
          else if (flags === 0 || flags === 2) {
            const mem = flags === 2 ? r.uleb() : 0;
            const offCode = readExpr(r);
            m.datas.push({ mode: "active", mem, offCode, bytes: r.bytes(r.uleb()) });
          } else throw new Error(`wasm2c: data segment flags ${flags} are outside the subset`);
        }
        break;
      case 12:
        r.uleb();
        break;
      default:
        throw new Error(`wasm2c: section ${id} is outside the subset`);
    }
    r.pos = end;
  }
  return m;
}

/** Skips an instruction's immediates (unreachable code and constant
 * expressions are decoded, never translated). `whole`: the whole-program
 * instruction set; otherwise the regex subset's. */
export function skipImmediates(op: number, r: Reader, whole: boolean): void {
  const memarg = (): void => {
    const a = r.uleb();
    if (a & 0x40) r.uleb();
    r.uleb();
  };
  switch (op) {
    case 0x0c:
    case 0x0d:
    case 0x10:
    case 0x20:
    case 0x21:
    case 0x22:
    case 0x23:
    case 0x24:
      r.uleb();
      return;
    case 0x0e: {
      const n = r.uleb();
      for (let k = 0; k <= n; k++) r.uleb();
      return;
    }
    case 0x41:
      r.sleb();
      return;
    case 0xd0:
      if (whole) readHeapType(r);
      else r.sleb();
      return;
    case 0xfb: {
      const sub = r.uleb();
      switch (sub) {
        case 0x00:
        case 0x01:
        case 0x06:
        case 0x07:
        case 0x0b:
        case 0x0c:
        case 0x0d:
        case 0x0e:
        case 0x10:
          r.uleb();
          return;
        case 0x0f:
          return;
        case 0x02:
        case 0x03:
        case 0x04:
        case 0x05:
        case 0x08:
        case 0x09:
        case 0x0a:
        case 0x11:
        case 0x12:
        case 0x13:
          r.uleb();
          r.uleb();
          return;
        case 0x14:
        case 0x15:
        case 0x16:
        case 0x17:
          if (!whole) break;
          readHeapType(r);
          return;
        default:
          break;
      }
      throw new Error(`wasm2c: GC instruction 0xfb ${sub} is outside the subset`);
    }
    default:
      if ((op >= 0x45 && op <= 0x76) || op === 0x00 || op === 0x01 || op === 0x0f || op === 0x1a || op === 0xd1) return;
      if (!whole) throw new Error(`wasm2c: instruction 0x${op.toString(16)} is outside the subset`);
  }
  // the whole-program set's remaining immediates
  switch (op) {
    case 0x11:
      r.uleb();
      r.uleb();
      return;
    case 0x14:
    case 0x25:
    case 0x26:
    case 0xd2:
    case 0xd5:
    case 0xd6:
    case 0x3f:
    case 0x40:
      r.uleb();
      return;
    case 0x1b:
    case 0xd3:
    case 0xd4:
      return;
    case 0x1c: {
      const n = r.uleb();
      for (let k = 0; k < n; k++) readValType(r);
      return;
    }
    case 0x42:
      r.slebBig();
      return;
    case 0x43:
      r.bytes(4);
      return;
    case 0x44:
      r.bytes(8);
      return;
    case 0xfc: {
      const sub = r.uleb();
      if (sub <= 7) return;
      if (sub === 8 || sub === 10) {
        r.uleb();
        r.uleb();
        return;
      }
      if (sub === 9 || sub === 11) {
        r.uleb();
        return;
      }
      throw new Error(`wasm2c: instruction 0xfc ${sub} is outside the subset`);
    }
    default:
      if (op >= 0x28 && op <= 0x3e) {
        memarg();
        return;
      }
      if (op >= 0x77 && op <= 0xc4) return;
      throw new Error(`wasm2c: instruction 0x${op.toString(16)} is outside the subset`);
  }
}

/** The functions a function body calls directly (`call`), for library
 * mode's recursion audit (wasm/lib-passes.ts countRecursion): every instruction
 * the whole-program set has is decoded, so a body outside it throws. */
export function directCallees(code: Uint8Array): number[] {
  const r = new Reader(code);
  const out: number[] = [];
  while (r.pos < code.length) {
    const op = r.u8();
    if (op === 0x10) {
      out.push(r.uleb());
      continue;
    }
    if (op === 0x02 || op === 0x03 || op === 0x04) {
      readBlockType(r);
      continue;
    }
    if (op === 0x05 || op === 0x0b) continue;
    skipImmediates(op, r, true);
  }
  return out;
}

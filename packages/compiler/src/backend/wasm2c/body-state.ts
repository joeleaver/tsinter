/* One function body's translation state (BodyTx: the symbolic operand
 * stack, the control frames, the emitted lines and temporaries, the
 * reader) and the helpers every instruction group shares. */
import { readBlockType, Reader, type Body, type Comp, type FuncType, type HeapType, type Module, type Storage, type VT } from "../wasm-decode.js";
import type { StructLayout } from "./layout.js";

/** A value on the symbolic operand stack: a C expression, the locals it
 * reads, and whether it reads globals or GC memory (the hazards a write
 * must flush). `nn`: a reference statically known non-null (whole-program
 * profile; skips the null check a read would otherwise carry). */
export interface SE {
  c: string;
  t: VT;
  locals: ReadonlySet<number>;
  glob: boolean;
  mem: boolean;
  nn?: boolean;
}

export const NO_LOCALS: ReadonlySet<number> = new Set();

export interface Frame {
  kind: "block" | "loop" | "if" | "func";
  id: number;
  height: number;
  results: VT[];
  resultNN: boolean[];
  resultVars: string[];
  hasElse: boolean;
  dead: boolean;
}

/* ── the shared per-function translation ───────────────────────────────── */

interface WholeCtx {
  m: Module;
  C: { cid: number[]; n: number; reps: number[] };
  layouts: Map<number, StructLayout>;
  fnPtrType: (ft: FuncType) => string;
  depth: number[];
  nImp: number;
}

export interface Ctx {
  P: string;
  fnName: Map<number, string>;
  ftOf: (t: number) => FuncType;
  retType: (ft: FuncType) => string;
  elemSize: (e: Storage) => string;
  cType: (t: VT) => string;
  /** the whole-program profile's context; null = the regex profile */
  w: WholeCtx | null;
}

const TEMP_LETTER: Record<VT, string> = { i32: "t", ref: "r", i64: "j", f32: "f", f64: "d" };

/** A return's placeholder for the depth count's decrement (translateBody). */
export const DEPTH_LEAVE = "\u0001";

export const atom = (c: string, t: VT, nn?: boolean): SE => (nn ? { c, t, locals: NO_LOCALS, glob: false, mem: false, nn: true } : { c, t, locals: NO_LOCALS, glob: false, mem: false });

export const merge = (c: string, t: VT, ...xs: SE[]): SE => {
  const locals = new Set<number>();
  for (const x of xs) for (const l of x.locals) locals.add(l);
  return { c, t, locals, glob: xs.some((x) => x.glob), mem: xs.some((x) => x.mem) };
};

/** The label a branch to frame f jumps to. */
const target = (f: Frame): string => (f.kind === "loop" ? `L${f.id}` : `E${f.id}x`);

export const U = (x: string): string => `(uint32_t)(${x})`;

export const S = (x: string): string => `(int32_t)(${x})`;

export const U64 = (x: string): string => `(uint64_t)(${x})`;

export const S64 = (x: string): string => `(int64_t)(${x})`;

/** whole-program: the null-checked form of a reference operand */
export const nnc = (e: SE): string => (e.nn ? e.c : `w_nn(${e.c})`);

/** the width, in bytes, of each linear-memory access (by its accessor's
 * suffix: w_ld_u8 → u8) */
const ACCESS_BYTES: Record<string, number> = { u8: 1, i8: 1, u16: 2, i16: 2, i32: 4, f32: 4, i64: 8, f64: 8 };

/** One function body's translation state: the symbolic operand stack, the
 * control frames, the emitted lines and their temporaries' declarations,
 * and the reader over the code, with the helpers that work on them.
 * translateBody drives it; the instruction groups (translateControl,
 * translateVariablesMemory, translateNumeric, translateReference and the
 * two GC profiles) are module-level functions over it. */
export class BodyTx {
  readonly P: string;
  readonly W: WholeCtx | null;
  readonly whole: boolean;
  readonly ft: FuncType;
  readonly localTypes: VT[];
  readonly localNN: boolean[];
  readonly decls: string[] = [];
  readonly lines: string[] = [];
  readonly labelUses = new Map<string, number>();
  tempN = 0;
  readonly where: string;
  readonly stack: SE[] = [];
  readonly frames: Frame[] = [];
  frameN = 0;
  readonly r: Reader;
  /** the function's end was unreachable (set at its `end`) */
  lastDead = false;
  /** the body calls a translated function (it is a counted frame) */
  calls = false;

  /** `fi` is the body's function index (-1: a constant expression,
   * translated as a nullary function with `ftOverride`). */
  constructor(
    readonly m: Module,
    readonly fi: number,
    readonly body: Body,
    readonly cx: Ctx,
    ftOverride?: FuncType,
  ) {
    this.P = cx.P;
    this.W = cx.w;
    this.whole = this.W !== null;
    this.ft = ftOverride ?? cx.ftOf(m.funcTypes[fi]!);
    this.localTypes = [...this.ft.params, ...body.locals];
    this.localNN = [...(this.ft.paramNN ?? this.ft.params.map(() => false)), ...body.localNN];
    for (let k = this.ft.params.length; k < this.localTypes.length; k++) this.decls.push(`  ${cx.cType(this.localTypes[k]!)}${this.localTypes[k] === "ref" ? "" : " "}l${k} = 0;`);
    this.where = fi >= 0 ? `function ${fi}` : "a constant expression";
    this.frames.push({ kind: "func", id: this.frameN++, height: 0, results: this.ft.results, resultNN: this.ft.resultNN ?? this.ft.results.map(() => false), resultVars: [], hasElse: false, dead: false });
    this.r = new Reader(body.code);
  }

  lname(k: number): string {
    return k < this.ft.params.length ? `p${k}` : `l${k}`;
  }

  temp(t: VT): string {
    const n = `${TEMP_LETTER[t]}${this.tempN++}`;
    this.decls.push(`  ${this.cx.cType(t)}${t === "ref" ? "" : " "}${n};`);
    return n;
  }

  multiTemp(ty: string): string {
    const n = `m${this.tempN++}`;
    this.decls.push(`  ${ty} ${n};`);
    return n;
  }

  emit(s: string): void {
    this.lines.push(`  ${s}`);
  }

  goto(l: string): string {
    this.labelUses.set(l, (this.labelUses.get(l) ?? 0) + 1);
    return `goto ${l};`;
  }

  outside(what: string): never {
    throw new Error(`wasm2c: ${what} is outside the subset (${this.where})`);
  }

  pop(): SE {
    const v = this.stack.pop();
    if (v === undefined) throw new Error(`wasm2c: operand stack underflow in function ${this.fi}`);
    return v;
  }

  materialize(e: SE): SE {
    if (/^[trmjfd]\d+$/.test(e.c) || /^-?\d+$/.test(e.c)) return { ...e, locals: NO_LOCALS, glob: false, mem: false };
    const n = this.temp(e.t);
    this.emit(`${n} = ${e.c};`);
    return atom(n, e.t, e.nn);
  }

  flushIf(pred: (e: SE) => boolean): void {
    for (let k = 0; k < this.stack.length; k++) if (pred(this.stack[k]!)) this.stack[k] = this.materialize(this.stack[k]!);
  }

  spillAll(): void {
    this.flushIf(() => true);
  }

  /** whole-program: a folded expression that grew long becomes a temp */
  pushPure(e: SE): void {
    this.stack.push(this.whole && e.c.length > 300 ? this.materialize(e) : e);
  }

  pushEffect(c: string, t: VT, nn?: boolean): void {
    const n = this.temp(t);
    this.emit(`${n} = ${c};`);
    this.stack.push(atom(n, t, nn));
  }

  blockSig(r: Reader): { params: VT[]; results: VT[]; resultNN: boolean[] } {
    const bt = readBlockType(r);
    if (bt.kind === "val") {
      if (bt.vt === null) return { params: [], results: [], resultNN: [] };
      if (!this.whole && bt.vt.k !== "i32" && bt.vt.k !== "ref") throw new Error(`wasm2c: value type ${bt.vt.k} is outside the subset`);
      return { params: [], results: [bt.vt.k], resultNN: [bt.vt.nn] };
    }
    const t = this.cx.ftOf(bt.idx);
    return { params: t.params, results: t.results, resultNN: t.resultNN };
  }

  top(): Frame {
    return this.frames[this.frames.length - 1]!;
  }

  assignResults(f: Frame): void {
    // the top f.results.length values → the frame's result variables
    const vals = f.results.map(() => this.pop()).reverse();
    vals.forEach((v, k) => this.emit(`${f.resultVars[k]} = ${v.c};`));
  }

  returnStmt(): void {
    const vals = this.ft.results.map(() => this.pop()).reverse();
    // DEPTH_LEAVE marks every return: a counted frame leaves the depth
    // count there (resolved once the body is known to call)
    if (vals.length === 0) this.emit(`${DEPTH_LEAVE}return;`);
    else if (vals.length === 1) this.emit(`${DEPTH_LEAVE}return ${vals[0]!.c};`);
    else this.emit(`${DEPTH_LEAVE}return (${this.cx.retType(this.ft)}){${vals.map((v) => v.c).join(", ")}};`);
  }

  branch(depth: number): void {
    const f = this.frames[this.frames.length - 1 - depth];
    if (f === undefined) throw new Error("wasm2c: branch depth out of range");
    if (f.kind === "func") {
      // The values stay on the stack for a br_if's fall-through (a br or
      // br_table truncates after); the caller materialized them.
      const vals = f.results.map(() => this.pop()).reverse();
      vals.forEach((v) => this.stack.push(v));
      this.returnStmt();
      vals.forEach((v) => this.stack.push(v));
      return;
    }
    if (f.kind === "loop") {
      this.emit(this.goto(target(f)));
      return;
    }
    if (f.results.length > 0) {
      const vals = f.results.map(() => this.pop()).reverse();
      vals.forEach((v, k) => this.emit(`${f.resultVars[k]} = ${v.c};`));
      vals.forEach((v) => this.stack.push(v));
    }
    this.emit(this.goto(target(f)));
  }

  i32bin(op: (a: string, b: string) => string): void {
    const b = this.pop();
    const a = this.pop();
    this.pushPure(merge(op(a.c, b.c), "i32", a, b));
  }

  bin(t: VT, op: (a: string, b: string) => string): void {
    const b = this.pop();
    const a = this.pop();
    this.pushPure(merge(op(a.c, b.c), t, a, b));
  }

  un(t: VT, op: (a: string) => string): void {
    const a = this.pop();
    this.pushPure(merge(op(a.c), t, a));
  }

  effBin(t: VT, op: (a: string, b: string) => string): void {
    const b = this.pop();
    const a = this.pop();
    this.pushEffect(op(a.c, b.c), t);
  }

  effUn(t: VT, op: (a: string) => string): void {
    const a = this.pop();
    this.pushEffect(op(a.c), t);
  }

  arrElem(ti: number): Storage {
    const t = this.m.types[ti];
    if (t === undefined || t.kind !== "array") throw new Error(`wasm2c: type ${ti} is not an array type`);
    return t.elem;
  }

  arrType(ti: number): Extract<Comp, { kind: "array" }> {
    const t = this.m.types[ti];
    if (t === undefined || t.kind !== "array") throw new Error(`wasm2c: type ${ti} is not an array type`);
    return t;
  }

  structType(ti: number): Extract<Comp, { kind: "struct" }> {
    const t = this.m.types[ti];
    if (t === undefined || t.kind !== "struct") throw new Error(`wasm2c: type ${ti} is not a struct type`);
    return t;
  }

  /** whole-program: the C test that non-null `x` is of heap type `ht` */
  castTest(ht: HeapType, x: string): string {
    if (typeof ht === "number") {
      const t = this.m.types[ht];
      if (t === undefined) throw new Error("wasm2c: cast to a missing type");
      if (t.kind === "func") this.outside("a cast to a function type");
      const c = this.W!.C.cid[ht]!;
      return `w_tsub(W_TID(${x}), ${c}u, ${this.W!.depth[c]}u)`;
    }
    switch (ht) {
      case "any":
      case "eq":
        return "1";
      case "struct":
        return `(w_types[W_TID(${x})].kind == 1)`;
      case "array":
        return `(w_types[W_TID(${x})].kind == 2)`;
      case "none":
        return "0";
      default:
        return this.outside(`a cast to ${ht}`);
    }
  }

  ldMem(r2: Reader): { mem: number; off: number } {
    let align = r2.uleb();
    let mem = 0;
    if (align & 0x40) {
      align &= ~0x40;
      mem = r2.uleb();
    }
    const off = r2.uleb();
    if (this.W !== null && this.W.m.mems[mem] === undefined) throw new Error("wasm2c: an access to a missing memory");
    return { mem, off };
  }

  /** an access's address, bounds-checked where wasm performs it (wn_rt.h
   * w_addr: never left to a guard-page fault, which C's UB rules let the
   * compiler delete or move) */
  addr(a: SE, ma: { mem: number; off: number }, fn: string): string {
    return `w_addr(w_mem${ma.mem}, w_mem${ma.mem}_len, ${a.c}, ${ma.off}ull, ${ACCESS_BYTES[fn.slice(5)]!})`;
  }

  load(t: VT, fn: string, cast: (x: string) => string = (x) => x): void {
    const ma = this.ldMem(this.r);
    const a = this.pop();
    this.pushEffect(cast(`${fn}(${this.addr(a, ma, fn)})`), t);
  }

  store(fn: string): void {
    const ma = this.ldMem(this.r);
    const v = this.pop();
    const a = this.pop();
    this.flushIf((x) => x.mem);
    this.emit(`${fn}(${this.addr(a, ma, fn)}, ${v.c});`);
  }

  callResults(cft: FuncType, call: string): void {
    if (cft.results.length === 0) this.emit(`${call};`);
    else if (cft.results.length === 1) this.pushEffect(call, cft.results[0]!, cft.resultNN?.[0]);
    else {
      const mt = this.multiTemp(this.cx.retType(cft));
      this.emit(`${mt} = ${call};`);
      cft.results.forEach((t, k) => this.stack.push(atom(`${mt}.v${k}`, t)));
      // keep each result its own temp (a later call reuses nothing, but
      // a result read after a second call of the same callee must not
      // see the newer struct)
      for (let k = this.stack.length - cft.results.length; k < this.stack.length; k++) {
        const n = this.temp(this.stack[k]!.t);
        this.emit(`${n} = ${this.stack[k]!.c};`);
        this.stack[k] = atom(n, this.stack[k]!.t, cft.resultNN?.[k - (this.stack.length - cft.results.length)]);
      }
    }
  }
}

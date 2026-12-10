/* The frame of %w.powCore's body: its Code, its locals, and the emit helpers
 * every step of the body shares. openCoreFrame builds it once, before any of the
 * body is emitted; pow.ts's buildPowCore hands it to each step's emitter in
 * powb/ (special-inputs, log-inline, exp-inline) in turn, and finally sets the
 * body from its Code and locals. Passed explicitly, never a module-level
 * singleton. */
import { Code } from "../code.js";
import { F64, I32, I64, type ValType } from "../module.js";
import { f64Of } from "./consts.js";
import type { PowTables } from "./tables.js";

/** %w.powCore's locals, every one allocated up front in this fixed order: the
 * parameters x = 0 and y = 1, then the declared locals from index 2. */
function allocCoreLocals(local: (t: ValType) => number) {
  return {
    X: 0,
    Y: 1,
    IX: local(I64), IY: local(I64), TMP: local(I64), IZ: local(I64), KI: local(I64), SBITS: local(I64),
    TOPX: local(I32), TOPY: local(I32), SIGNB: local(I32), YINT: local(I32), IDX: local(I32), ABSTOP: local(I32), E: local(I32),
    Z: local(F64), KD: local(F64), INVC: local(F64), LOGC: local(F64), LOGCTAIL: local(F64), R: local(F64),
    T1: local(F64), T2: local(F64), LO1: local(F64), LO2: local(F64), AR: local(F64), AR2: local(F64), AR3: local(F64),
    HI: local(F64), LO3: local(F64), LO4: local(F64), Q12: local(F64), Q34: local(F64), Q56: local(F64), Q36: local(F64),
    Q: local(F64), SUM: local(F64), LO: local(F64), LY: local(F64), LTAIL: local(F64), EHI: local(F64), XTAIL: local(F64),
    ZK: local(F64), KD2: local(F64), RR: local(F64), ER: local(F64), R2: local(F64), TAIL: local(F64), C23: local(F64),
    C45: local(F64), T: local(F64), R4: local(F64), ETMP: local(F64), SC: local(F64), YK: local(F64), ONE: local(F64),
    LOK: local(F64), HIK: local(F64), X2: local(F64),
  };
}

/** The local indices of %w.powCore, by name. */
export type CoreLocals = Readonly<ReturnType<typeof allocCoreLocals>>;

/** A thunk that pushes one operand. */
export type Push = () => void;

/** The shared state of %w.powCore's body emitters. */
export interface CoreFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The declared locals' types, in index order (for setBody). */
  readonly locals: readonly ValType[];
  readonly L: CoreLocals;
  readonly tables: PowTables;
  /** %w.fmaExact's function index. */
  readonly fmaFn: number;
  /** An i64.const from a u64 bit pattern (the encoder takes the signed range). */
  readonly i64k: (v: bigint) => void;
  /** An operand thunk: local.get l. */
  readonly get: (l: number) => Push;
  /** An operand thunk: f64.const v. */
  readonly k: (v: number) => Push;
  /** A site glibc's FMA build fuses: push a, b, c; call the exact fma. */
  readonly emitFmaAt: (site: number, a: Push, b: Push, cc: Push) => void;
  /** A site glibc's FMA build leaves unfused: a*b rounded, then + c. */
  readonly emitMulAdd: (site: number, a: Push, b: Push, cc: Push) => void;
  /** An operand thunk: f's operand, negated. */
  readonly neg: (f: Push) => Push;
  /** (neg ? -2^769 : 2^769) * 2^769 -- an overflow to the signed infinity. */
  readonly emitOflow: (negFlag: Push) => void;
  /** (neg ? -2^-767 : 2^-767) * 2^-767 -- an underflow to the signed zero. */
  readonly emitUflow: (negFlag: Push) => void;
  /** Pushes element `idx` of the table in global `g`. */
  readonly tabGet: (g: number, idx: Push) => void;
}

/** A fresh frame for %w.powCore's body, with every local allocated. */
export function openCoreFrame(tables: PowTables, fmaFn: number): CoreFrame {
  const c = new Code();
  const locals: ValType[] = [];
  const local = (t: ValType): number => {
    locals.push(t);
    return 1 + locals.length;
  };
  const L = allocCoreLocals(local);
  const { i64Arr } = tables;
  /** An i64.const from a u64 bit pattern (the encoder takes the signed range). */
  const i64k = (v: bigint): void => c.i64Const(BigInt.asIntN(64, v));
  const get = (l: number) => (): void => c.localGet(l);
  const k = (v: number) => (): void => c.f64Const(v);
  /** A site glibc's FMA build fuses: push a, b, c; call the exact fma. */
  const emitFmaAt = (_site: number, a: () => void, b: () => void, cc: () => void): void => {
    a();
    b();
    cc();
    c.call(fmaFn);
  };
  /** A site glibc's FMA build leaves unfused: a*b rounded, then + c. */
  const emitMulAdd = (_site: number, a: () => void, b: () => void, cc: () => void): void => {
    a();
    b();
    c.f64Mul();
    cc();
    c.f64Add();
  };
  const neg = (f: () => void) => (): void => {
    f();
    c.f64Neg();
  };
  /** (neg ? -2^769 : 2^769) * 2^769 -- an overflow to the signed infinity. */
  const emitOflow = (negFlag: () => void): void => {
    negFlag();
    c.ifResult(F64);
    c.f64Const(-f64Of(BigInt(769 + 1023) << 52n));
    c.else_();
    c.f64Const(f64Of(BigInt(769 + 1023) << 52n));
    c.end();
    c.f64Const(f64Of(BigInt(769 + 1023) << 52n));
    c.f64Mul();
  };
  /** (neg ? -2^-767 : 2^-767) * 2^-767 -- an underflow to the signed zero. */
  const emitUflow = (negFlag: () => void): void => {
    negFlag();
    c.ifResult(F64);
    c.f64Const(-f64Of(BigInt(-767 + 1023) << 52n));
    c.else_();
    c.f64Const(f64Of(BigInt(-767 + 1023) << 52n));
    c.end();
    c.f64Const(f64Of(BigInt(-767 + 1023) << 52n));
    c.f64Mul();
  };
  const tabGet = (g: number, idx: () => void): void => {
    c.globalGet(g);
    idx();
    c.arrayGet(i64Arr);
  };
  return { c, locals, L, tables, fmaFn, i64k, get, k, emitFmaAt, emitMulAdd, neg, emitOflow, emitUflow, tabGet };
}

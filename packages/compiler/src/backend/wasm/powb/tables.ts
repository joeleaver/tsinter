/* The data tables of the WebAssembly `**` core (%w.powCore): POW_LOG_TAB and
 * EXP_TAB (pow-tables.ts), each a passive data segment materialised into an
 * (array i64) global on the core's first call. */
import type { Code } from "../code.js";
import { I64, type ModuleBuilder, type ValType } from "../module.js";
import { EXP_TAB, POW_LOG_TAB } from "../pow-tables.js";

/** The core's tables as declared in the module. Built once by declarePowTables,
 * before any function body, and passed explicitly to the body emitters (never a
 * module-level singleton), so one compiler process can build any number of
 * modules. */
export interface PowTables {
  /** (array i64): the materialised tables' type. */
  readonly i64Arr: number;
  /** Passive-data offsets of POW_LOG_TAB and EXP_TAB. */
  readonly logOffset: number;
  readonly expOffset: number;
  /** The two lazily materialised tables (null until the core's first call). */
  readonly gLog: number;
  readonly gExp: number;
}

/** The table bytes for a passive data segment: each u64 little-endian. */
function tableBytes(entries: readonly bigint[]): Uint8Array {
  const bytes = new Uint8Array(entries.length * 8);
  entries.forEach((v, i) => {
    for (let b = 0; b < 8; b++) bytes[i * 8 + b] = Number((v >> BigInt(b * 8)) & 0xffn);
  });
  return bytes;
}

/** Declares the table type, interns POW_LOG_TAB then EXP_TAB, and adds the gLog
 * then gExp globals, in that order. */
export function declarePowTables(mb: ModuleBuilder): PowTables {
  const i64Arr = mb.arrayType(I64, false);
  const tabRef: ValType = { kind: "ref", nullable: true, typeIndex: i64Arr };
  const logOffset = mb.internData(tableBytes(POW_LOG_TAB));
  const expOffset = mb.internData(tableBytes(EXP_TAB));
  const gLog = mb.addGlobal(tabRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(i64Arr);
  });
  const gExp = mb.addGlobal(tabRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(i64Arr);
  });
  return { i64Arr, logOffset, expOffset, gLog, gExp };
}

/** The tables, materialised on first use: if gLog is still null, both arrays are
 * built from their data segments. */
export function emitMaterializeTables(c: Code, tables: PowTables): void {
  const { i64Arr, logOffset, expOffset, gLog, gExp } = tables;
  c.globalGet(gLog);
  c.refIsNull();
  c.ifVoid();
  c.i32Const(logOffset);
  c.i32Const(POW_LOG_TAB.length);
  c.arrayNewData(i64Arr, 0);
  c.globalSet(gLog);
  c.i32Const(expOffset);
  c.i32Const(EXP_TAB.length);
  c.arrayNewData(i64Arr, 0);
  c.globalSet(gExp);
  c.end();
}

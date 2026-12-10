/* Shared state of the %w.f64ToStr family. buildF64ToStr (numfmt.ts)
 * declares the table type, interns the two power-of-five tables, and
 * adds the four globals ONCE, before any function body is emitted, then
 * hands this record to each body emitter in numfmtb/. Passed explicitly
 * (never a module-level singleton), so one compiler process can build
 * any number of modules. */
import type { ModuleBuilder, ValType } from "../module.js";

export interface NumfmtCtx {
  readonly mb: ModuleBuilder;
  /** The caller's string storage array type and its nullable ref. */
  readonly strType: number;
  readonly strRef: ValType;
  /** (array i64): the materialized power-of-five tables' type. */
  readonly i64Arr: number;
  /** Passive-data offsets of DOUBLE_POW5_INV_SPLIT and DOUBLE_POW5_SPLIT. */
  readonly invOffset: number;
  readonly powOffset: number;
  /** The two lazily materialized tables (gInv/gPow) and f64ToStr's digit
   * and output scratch (gDig: 18 digit slots; gOut: 32 covers the
   * longest JS rendering, 24 chars, plus slack). */
  readonly gInv: number;
  readonly gPow: number;
  readonly gDig: number;
  readonly gOut: number;
}

/* JS-exact double → string, emitted as wasm: the Ryū digit core (a port
 * of the vendored packages/runtime/vendor/ryu/d2s.c — same tables, same
 * branch structure, so the two lanes cannot drift apart silently) plus
 * the ECMA-262 placement rules from the deleted C runtime. The port takes the
 * plain-C shapes: umul128 by 32-bit halves, mulShiftAll64 as three
 * mulShift64 calls, and native i64 division/remainder where the C dodges
 * them for 32-bit-platform performance only.
 *
 * Layout: the two power-of-five tables live in the module's passive data
 * blob and materialize ONCE into immutable (array i64) globals on the
 * first call; digits and the composed string build in two module-global
 * scratch arrays (single-threaded, and nothing here re-enters), then
 * copy into an exact-length result. All output characters are ASCII, so
 * the result is ordinary UTF-16 string storage.
 *
 * Code layout: this file declares the types, the pow5 table data, the
 * globals and the functions in one fixed order; each function's body is
 * emitted by its own module in numfmtb/, which gets the shared
 * declarations as a NumfmtCtx (numfmtb/ctx.ts). f64ToStr's literal
 * strings are interned by its body emitter (numfmtb/f64-to-str.ts) as the
 * body is generated.
 *
 * Correctness bar: byte-exact against Node — S001's fuzz gate pins the
 * emitted formatter over 10^5 doubles plus the edge corpus in the wasm
 * emitter unit test, and every claimed corpus program re-checks it. */
import { F64, I32, I64, ModuleBuilder, type ValType } from "./module.js";
import { DOUBLE_POW5_INV_SPLIT, DOUBLE_POW5_SPLIT } from "./ryu-tables.js";
import type { NumfmtCtx } from "./numfmtb/ctx.js";
import { emitEnsureRyuTables } from "./numfmtb/ensure-tables.js";
import { emitMulShift64 } from "./numfmtb/mul-shift64.js";
import { emitPow5Factor } from "./numfmtb/pow5-factor.js";
import { emitD2d } from "./numfmtb/d2d.js";
import { emitF64ToStr } from "./numfmtb/f64-to-str.js";

function tableBytes(entries: readonly bigint[]): Uint8Array {
  const bytes = new Uint8Array(entries.length * 8);
  entries.forEach((v, i) => {
    for (let b = 0; b < 8; b++) bytes[i * 8 + b] = Number((v >> BigInt(b * 8)) & 0xffn);
  });
  return bytes;
}

/** Declares and emits the %w.f64ToStr(f64) → (ref null str) family into
 * `mb`, returning f64ToStr's function index (UNCHANGED return shape —
 * wasm-numfmt.test.ts calls this directly and expects a plain number).
 * `extrasOut`, if given, is filled with %w.d2d's index and %w.
 * ensureRyuTables's index (INC-25 P4: toExponential() reuses d2d
 * directly — the shortest round-trip digit core — rather than running a
 * second digit algorithm; f64ToStr's own "d2d_small_int" fast path is a
 * SPEED optimization for exact small integers, whose digits d2d itself
 * already produces identically, so toExponential calls d2d
 * unconditionally and skips that shortcut; ensureRyuTables is the lazy
 * pow5-table init d2d itself assumes already ran, factored out of
 * f64ToStr's own body so a caller that never runs f64ToStr's BODY at
 * runtime — only toExponential's own d2d call — can still trigger it).
 * Call at most once per module (the emitter caches). */
export function buildF64ToStr(
  mb: ModuleBuilder,
  strType: number,
  strRef: ValType,
  extrasOut?: { d2d: number; ensureTables: number },
): number {
  const i64Arr = mb.arrayType(I64, false);
  const tableRef: ValType = { kind: "ref", nullable: true, typeIndex: i64Arr };

  const invOffset = mb.internData(tableBytes(DOUBLE_POW5_INV_SPLIT));
  const powOffset = mb.internData(tableBytes(DOUBLE_POW5_SPLIT));

  const gInv = mb.addGlobal(tableRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(i64Arr);
  });
  const gPow = mb.addGlobal(tableRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(i64Arr);
  });
  // 18 digit slots; 32 covers the longest JS rendering (24 chars) + slack.
  const gDig = mb.addGlobal(strRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(strType);
  });
  const gOut = mb.addGlobal(strRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(strType);
  });
  const cx: NumfmtCtx = { mb, strType, strRef, i64Arr, invOffset, powOffset, gInv, gPow, gDig, gOut };

  // Each function is declared, then its body emitted, in exactly this
  // order: function indices, interned func types and f64ToStr's literal
  // data all follow ModuleBuilder call order, so reordering any of these
  // pairs would change the emitted module.
  // %w.ensureRyuTables() — numfmtb/ensure-tables.ts.
  const ensureTables = mb.declareFunc(mb.funcType([], []), "%w.ensureRyuTables");
  emitEnsureRyuTables(cx, ensureTables);
  // %w.mulShift64(m, mulLo, mulHi, j) → i64 — numfmtb/mul-shift64.ts.
  const mulShift64 = mb.declareFunc(mb.funcType([I64, I64, I64, I32], [I64]), "%w.mulShift64");
  emitMulShift64(cx, mulShift64);
  // %w.pow5Factor(v) → i32 — numfmtb/pow5-factor.ts.
  const pow5Factor = mb.declareFunc(mb.funcType([I64], [I32]), "%w.pow5Factor");
  emitPow5Factor(cx, pow5Factor);
  // %w.d2d(ieeeMantissa, ieeeExponent) → [mantissa, exponent] — numfmtb/d2d.ts.
  const d2d = mb.declareFunc(mb.funcType([I64, I32], [I64, I32]), "%w.d2d");
  emitD2d(cx, { d2d, mulShift64, pow5Factor });
  // %w.f64ToStr(x) → (ref null str) — numfmtb/f64-to-str.ts.
  const f64ToStr = mb.declareFunc(mb.funcType([F64], [strRef]), "%w.f64ToStr");
  emitF64ToStr(cx, { f64ToStr, ensureTables, d2d });

  if (extrasOut) {
    extrasOut.d2d = d2d;
    extrasOut.ensureTables = ensureTables;
  }
  return f64ToStr;
}

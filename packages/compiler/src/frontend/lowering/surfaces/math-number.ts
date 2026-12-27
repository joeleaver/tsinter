/* The static Math and Number surfaces: the Math functions lowered to
 * libCalls (STATIC_MATH_FNS), the Math constants, and the static Number
 * methods. */
import { IrLibFn } from "../../../ir/nodes.js";

/** Node 24's Math object, every member STATIC on every lane (no island,
 * no --dynamic; SEMANTICS.md S100): each call is one libCall that IS the
 * JS operation, at the tabled arity -- or, for `variadic` members, at any
 * plain (non-spread) arity: min/max nest the two-argument fold (zero
 * arguments answer its ∓Infinity seed, island/method-calls.ts), hypot is one
 * n-ary call; with a spread among the arguments each is one call over a
 * number[] (island/math-spread.ts). Arguments are ToNumber'd first (number arguments as they
 * are, `any` ones by ToNumber -- board #263). Per member:
 *  - floor/trunc/ceil/abs are the C functions / wasm instructions, round
 *    is scr_math_round's ECMA rule, min/max the NaN-poisoning ±0-ordered
 *    folds, random arc4random-backed on native and V8's xorshift128+ on
 *    wasm (the per-lane sequence split is S068);
 *  - the twenty transcendentals are V8 13.6's src/base/ieee754.cc, vendored
 *    once (the WasmGC tier compiles it, ieee754.ts);
 *  - pow is `**` (V8's math::pow, S079), hypot V8's math.tq MathHypot,
 *    and sqrt/sign/fround/f16round/clz32/imul V8's one-operation builtins.
 * Read without a call, a fixed-arity method is a function value
 * (builtins/math-values.ts); a variadic one is refused by name, but for a
 * const that is only called (builtins/math-consts.ts). */
export const STATIC_MATH_FNS: Record<string, { fn: IrLibFn; arity: number; variadic?: true } | undefined> = {
  floor: { fn: "math.floor", arity: 1 },
  abs: { fn: "math.abs", arity: 1 },
  round: { fn: "math.round", arity: 1 },
  // trunc/ceil joined the static table with ask 4: they are the
  // integer-boundary inference's wholeness-discharge operators (C
  // trunc()/ceil() ARE the JS operations, like floor).
  trunc: { fn: "math.trunc", arity: 1 },
  ceil: { fn: "math.ceil", arity: 1 },
  min: { fn: "math.min", arity: 2, variadic: true },
  max: { fn: "math.max", arity: 2, variadic: true },
  random: { fn: "math.random", arity: 0 },
  acos: { fn: "math.acos", arity: 1 },
  acosh: { fn: "math.acosh", arity: 1 },
  asin: { fn: "math.asin", arity: 1 },
  asinh: { fn: "math.asinh", arity: 1 },
  atan: { fn: "math.atan", arity: 1 },
  atanh: { fn: "math.atanh", arity: 1 },
  atan2: { fn: "math.atan2", arity: 2 },
  cbrt: { fn: "math.cbrt", arity: 1 },
  cos: { fn: "math.cos", arity: 1 },
  cosh: { fn: "math.cosh", arity: 1 },
  exp: { fn: "math.exp", arity: 1 },
  expm1: { fn: "math.expm1", arity: 1 },
  log: { fn: "math.log", arity: 1 },
  log1p: { fn: "math.log1p", arity: 1 },
  log2: { fn: "math.log2", arity: 1 },
  log10: { fn: "math.log10", arity: 1 },
  sin: { fn: "math.sin", arity: 1 },
  sinh: { fn: "math.sinh", arity: 1 },
  tan: { fn: "math.tan", arity: 1 },
  tanh: { fn: "math.tanh", arity: 1 },
  pow: { fn: "math.pow", arity: 2 },
  hypot: { fn: "math.hypot", arity: 2, variadic: true },
  sqrt: { fn: "math.sqrt", arity: 1 },
  sign: { fn: "math.sign", arity: 1 },
  fround: { fn: "math.fround", arity: 1 },
  f16round: { fn: "math.f16round", arity: 1 },
  clz32: { fn: "math.clz32", arity: 1 },
  imul: { fn: "math.imul", arity: 2 },
};

/** Math's eight value properties (ECMA-262 21.3.1): each the correctly
 * rounded binary64 value the spec names -- the same bits on every engine,
 * so a read folds to the number at compile time on every lane. */
export const MATH_CONSTANTS: Record<string, number | undefined> = {
  E: Math.E, LN10: Math.LN10, LN2: Math.LN2, LOG10E: Math.LOG10E,
  LOG2E: Math.LOG2E, PI: Math.PI, SQRT1_2: Math.SQRT1_2, SQRT2: Math.SQRT2,
};

/** Number prototype methods with dedicated STATIC lowering paths; the
 * arity range is the surface manifest's support claim. */
export const STATIC_NUMBER_METHODS: Record<string, { minArgs: number; maxArgs: number } | undefined> = {
  toFixed: { minArgs: 0, maxArgs: 1 },
};

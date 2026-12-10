/* The C subset's numeric literals (csubset.ts): integer literals typed as C
 * types them, and floating literals read exactly (the preprocessor's #if
 * and the parser both read them). */
import type { CT, Expr } from "./ast.js";
import { CSubsetError } from "./error.js";

export function intLiteral(text: string, line: number): { t: CT; v: number | bigint } {
  const m = /^(0[xX][0-9a-fA-F']+|[0-9']+)([uUlL]*)$/.exec(text);
  if (!m) throw new CSubsetError(`line ${line}: bad integer literal ${text}`);
  const digits = m[1]!.replace(/'/g, "");
  const suffix = m[2]!.toLowerCase();
  const v = BigInt(digits);
  const hex = /^0x/i.test(digits);
  const unsigned = suffix.includes("u");
  const long = suffix.includes("l");
  if (digits.length > 1 && digits[0] === "0" && !hex) throw new CSubsetError(`line ${line}: octal literals are outside the subset`);
  // C11 6.4.4.1: the first type in the literal's list that holds the value
  const fitsInt = v <= 0x7fffffffn;
  const fitsUint = v <= 0xffffffffn;
  const fitsLong = v <= 0x7fffffffffffffffn;
  if (v > 0xffffffffffffffffn) throw new CSubsetError(`line ${line}: literal ${text} out of range`);
  if (!long && !unsigned && fitsInt) return { t: "int", v: Number(v) };
  if (!long && unsigned && fitsUint) return { t: "uint", v: Number(v) };
  if (!long && !unsigned && hex && fitsUint) return { t: "uint", v: Number(v) };
  if (!unsigned && fitsLong) return { t: "i64", v };
  if (unsigned || hex) return { t: "u64", v };
  throw new CSubsetError(`line ${line}: literal ${text} has no type in the subset`);
}

/** 2^e as a double, exactly, for -1074 <= e <= 1023. */
export function pow2(e: number): number {
  const f = new Float64Array(1);
  const u = new BigUint64Array(f.buffer);
  if (e >= -1022) u[0] = BigInt(e + 1023) << 52n;
  else u[0] = 1n << BigInt(e + 1074);
  return f[0]!;
}

export function floatLiteral(text: string, line: number): number {
  const t = text.replace(/'/g, "");
  if (/[fFlL]$/.test(t)) throw new CSubsetError(`line ${line}: float suffixes are outside the subset (${text})`);
  const hx = /^0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?[pP]([+-]?[0-9]+)$/.exec(t);
  if (hx) {
    const int = hx[1] ?? "";
    const frac = hx[2] ?? "";
    const mant = BigInt("0x" + (int + frac || "0"));
    if (mant >= 1n << 53n) throw new CSubsetError(`line ${line}: hex float ${text} has more than 53 significant bits`);
    const e = Number(hx[3]) - 4 * frac.length;
    if (mant === 0n) return 0;
    // mant * 2^e, exact: mant < 2^53 and the result is a normal number here
    const r = Number(mant) * pow2(e);
    if (!Number.isFinite(r) || r < pow2(-1022)) throw new CSubsetError(`line ${line}: hex float ${text} out of the normal range`);
    return r;
  }
  if (!/^([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(t)) throw new CSubsetError(`line ${line}: bad floating literal ${text}`);
  // Number() rounds a decimal literal correctly (to nearest, ties to even), as
  // C requires of a conforming compiler and as clang does.
  return Number(t);
}

export function numLiteral(text: string, line: number): Expr {
  const t = text.replace(/'/g, "");
  const isFloat = /^0[xX]/.test(t) ? /[pP]/.test(t) : /[.eE]/.test(t);
  if (isFloat) return { k: "num", t: "double", v: floatLiteral(text, line), line };
  const r = intLiteral(text, line);
  return { k: "num", t: r.t, v: r.v, line };
}

/* The util inspect/format spoke's shared pieces: IR construction
 * shorthand (string/number/boolean literals, string concatenation) and
 * the compile-time renderings of strings and property names
 * (inspectQuote, inspectKey). */
import { BOOL, F64, IrExpr, STRING, SrcLoc } from "../../../ir/nodes.js";
import { pureReemittable } from "../exprs/operands.js";
import { isLengthConstant } from "../tuple-length.js";
import { inPlaceOf } from "../exprs/carried-tests.js";

/* ── IR construction shorthand ───────────────────────────────────────── */

export const str = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });

export const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

export const boolLit = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });

/** A constant conversion result whose operand the conversion never reads:
 * the operand still evaluates for its effects (literals and pure reads
 * fold away). */
export function constAfter(value: IrExpr, text: string, loc: SrcLoc): IrExpr {
  const result = str(text, loc);
  if (pureReemittable(value) || isLengthConstant(value) || value.kind === "unitLit" || value.kind === "numLit" ||
      value.kind === "strLit" || value.kind === "boolLit") {
    return inPlaceOf(value, result);
  }
  return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: value, loc }], result, type: STRING, loc };
}

export function concatAll(parts: IrExpr[], loc: SrcLoc): IrExpr {
  if (parts.length === 0) return str("", loc);
  let out = parts[0]!;
  for (let i = 1; i < parts.length; i++) {
    out = { kind: "strConcat", left: out, right: parts[i]!, type: STRING, loc };
  }
  return out;
}

/* ── property-name rendering (compile-time keys) ─────────────────────── */

/** strEscape's quote ladder over a COMPILE-TIME string (record field
 * names, format-string chunks never pass through here — only keys).
 * Mirrors the deleted C runtime's inspect quoting byte-for-byte. */
export function inspectQuote(s: string): string {
  const hasSingle = s.includes("'");
  const quote = !hasSingle ? "'" : !s.includes('"') ? '"' : !s.includes("`") && !s.includes("${") ? "`" : "'";
  let body = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20) {
      const meta = ["\\b", "\\t", "\\n", undefined, "\\f", "\\r"][c - 8];
      body += c >= 8 && c <= 13 && meta !== undefined ? meta : `\\x${c.toString(16).toUpperCase().padStart(2, "0")}`;
    } else if (c === 0x27 && quote === "'") {
      body += "\\'";
    } else if (c === 0x5c) {
      body += "\\\\";
    } else if (c >= 0x7f && c <= 0x9f) {
      body += `\\x${c.toString(16).toUpperCase().padStart(2, "0")}`;
    } else if (c >= 0xd800 && c <= 0xdfff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        body += s[i]! + s[i + 1]!;
        i++;
      } else {
        body += `\\u${c.toString(16)}`;
      }
    } else {
      body += s[i]!;
    }
  }
  return quote + body + quote;
}

/** formatProperty's key rendering: bare identifiers stay bare
 * ('__proto__' excepted), everything else quotes. */
export function inspectKey(name: string): string {
  if (name === "__proto__") return "['__proto__']";
  return /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name) ? name : inspectQuote(name);
}

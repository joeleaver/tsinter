/* The C subset's lexer (csubset.ts): source text to tokens. */
import { CSubsetError } from "./error.js";

/* ── lexer ─────────────────────────────────────────────────────────────────── */

export interface Tok {
  k: "id" | "num" | "p" | "str" | "nl";
  v: string;
  line: number;
  /** whitespace (or a comment) precedes this token on its line */
  sp: boolean;
  /** macro names this token must not be expanded as again (the hide set) */
  hide?: ReadonlySet<string>;
}

export const PUNCS = [
  "<<=", ">>=", "...",
  "::", "->", "++", "--", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||",
  "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "##",
  "(", ")", "[", "]", "{", "}", ";", ",", "?", ":", "=", "<", ">", "+", "-", "*", "/",
  "%", "&", "|", "^", "~", "!", ".", "#",
];

export function lex(src: string): Tok[] {
  const text = src.replace(/\\\r?\n/g, ""); // line splicing (lines shift; only diagnostics care)
  const out: Tok[] = [];
  let line = 1;
  let i = 0;
  let sp = false;
  const n = text.length;
  while (i < n) {
    const ch = text[i]!;
    if (ch === "\n") {
      out.push({ k: "nl", v: "\n", line, sp });
      line++;
      i++;
      sp = false;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v") {
      i++;
      sp = true;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
      sp = true;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new CSubsetError(`line ${line}: unterminated comment`);
      for (let j = i; j < end; j++) if (text[j] === "\n") line++;
      i = end + 2;
      sp = true;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(text[j]!)) j++;
      out.push({ k: "id", v: text.slice(i, j), line, sp });
      i = j;
      sp = false;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
      // a pp-number: digits, letters, '.', digit separators, and an exponent sign
      let j = i + 1;
      while (j < n) {
        const c = text[j]!;
        if (/[A-Za-z0-9_.']/.test(c)) j++;
        else if ((c === "+" || c === "-") && /[eEpP]/.test(text[j - 1]!)) j++; // C11 6.4.8
        else break;
      }
      out.push({ k: "num", v: text.slice(i, j), line, sp });
      i = j;
      sp = false;
      continue;
    }
    if (ch === '"') {
      // only #include's operand; the parser refuses a string anywhere else
      const end = text.indexOf('"', i + 1);
      if (end < 0 || text.slice(i, end).includes("\n")) throw new CSubsetError(`line ${line}: unterminated string`);
      out.push({ k: "str", v: text.slice(i, end + 1), line, sp });
      i = end + 1;
      sp = false;
      continue;
    }
    if (ch === "'") throw new CSubsetError(`line ${line}: character literals are outside the subset`);
    const p = PUNCS.find((q) => text.startsWith(q, i));
    if (p === undefined) throw new CSubsetError(`line ${line}: unexpected character ${JSON.stringify(ch)}`);
    out.push({ k: "p", v: p, line, sp });
    i += p.length;
    sp = false;
  }
  out.push({ k: "nl", v: "\n", line, sp });
  return out;
}

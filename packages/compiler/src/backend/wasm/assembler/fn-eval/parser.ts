/* The Function-eval recognizer's parser: the plan types and the parser
 * over the compiler's own synthesized `new Function` bodies. */

/* ── increment 21 stage B, gate 3: the Function-eval recognizer ──────────
 * (design note: scratchpad/function-helper-decision.md, Option A —
 * approved). `construct(globalGet("Function"), ...strLit-marshals)` is
 * the compiler's OWN synthesis (lowering/stmts/jsval-patterns.ts's destructuring
 * helpers and lowering/island/dynamic-import.ts's trap-fn producer) for a CLOSED, fully-derivable grammar — every
 * leaf is a fixed keyword, a JSON.stringify-quoted string, or a digit-
 * indexed `__N`/`__dN` identifier. Since every arg here is a compile-
 * time strLit constant (never a runtime value), this parser is ORDINARY
 * TypeScript string parsing over the IR's own literal text — no wasm
 * bytecode, no runtime cost, and it runs ONCE per call site at emission
 * time. A string that does not match this EXACT grammar refuses named,
 * loudly — this recognizer NEVER attempts to interpret arbitrary
 * `new Function(...)` source (a user's own dynamic eval, which the
 * frontend never routes through these two synthesis sites at all, so
 * this parser structurally never encounters non-compiler-generated
 * text). PARSE SUCCESS ≠ SEMANTIC SUPPORT: a plan node type this file's
 * emitter does not yet implement still refuses named, distinctly from a
 * parse failure — see emitFnEvalPlan's own per-kind coverage. */

export type FnEvalValue =
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "bool"; value: boolean }
  | { kind: "null" }
  | { kind: "undefined" }
  | { kind: "arrayLit"; items: (FnEvalValue | null)[] }
  | { kind: "objectLit"; props: { key: string; value: FnEvalValue }[] }
  | { kind: "temp"; n: number }
  | { kind: "extra"; n: number }
  | { kind: "call"; callee: FnEvalValue; args: FnEvalValue[] };

export type FnEvalSub = { kind: "temp"; n: number } | { kind: "nested"; pattern: FnEvalPattern };

export type FnEvalKey = { kind: "lit"; value: string } | { kind: "extra"; n: number } | { kind: "call"; callee: FnEvalValue; args: FnEvalValue[] };

export type FnEvalElem = { rest: boolean; sub: FnEvalSub; default: FnEvalValue | null };

type FnEvalProp =
  | { rest: false; key: FnEvalKey; sub: FnEvalSub; default: FnEvalValue | null }
  | { rest: true; sub: FnEvalSub };

export type FnEvalPattern = { kind: "array"; elems: (FnEvalElem | null)[] } | { kind: "object"; props: FnEvalProp[] };

export type FnEvalPlan =
  | { kind: "trap"; message: string }
  | { kind: "pattern"; numExtras: number; numTemps: number; pattern: FnEvalPattern };

/** A tiny cursor-based recursive-descent parser over ONE synthesized
 * body string. Every `parseX` either advances `pos` and returns a
 * value, or returns `null` and leaves `pos` UNSPECIFIED (the caller
 * always treats null as "the whole parse failed", never resumes). */
class FnEvalBodyParser {
  pos = 0;
  binds: number[] = []; // just a count tracker; the "boundBefore" ordering rule doesn't need re-checking here (the frontend already enforced it when it built this text; the parser only needs to know which __N are IN RANGE at each point, and the closed grammar means the temp numbering is always 0..n-1 in first-bind order, which literal-matching the digits already verifies)
  constructor(
    private readonly s: string,
    private readonly numExtras: number,
  ) {}

  private eof(): boolean {
    return this.pos >= this.s.length;
  }
  private peek(): string {
    return this.s[this.pos] ?? "";
  }
  private lit(text: string): boolean {
    if (this.s.startsWith(text, this.pos)) {
      this.pos += text.length;
      return true;
    }
    return false;
  }
  /** `__N` — a temp reference already bound (N < the current bind
   * count). Returns null on no match OR an out-of-range/malformed
   * index — the grammar's own digit-only, no-leading-zero convention
   * (`__0`, `__1`, ... `__10`) is exactly `\d+`, no ambiguity with a
   * later multi-digit temp. */
  private tryTemp(maxExclusive: number): number | null {
    if (!this.s.startsWith("__", this.pos)) return null;
    let i = this.pos + 2;
    // `__d0` is a DIFFERENT token (an extra) — a temp never has a 'd'
    // right after the double underscore.
    if (this.s[i] === "d") return null;
    const start = i;
    while (i < this.s.length && this.s[i]! >= "0" && this.s[i]! <= "9") i++;
    if (i === start) return null;
    const n = Number(this.s.slice(start, i));
    if (n >= maxExclusive) return null;
    this.pos = i;
    return n;
  }
  /** `__dN` — a compiled-scope extra, N < numExtras. */
  private tryExtra(): number | null {
    if (!this.s.startsWith("__d", this.pos)) return null;
    const start = this.pos + 3;
    let i = start;
    while (i < this.s.length && this.s[i]! >= "0" && this.s[i]! <= "9") i++;
    if (i === start) return null;
    const n = Number(this.s.slice(start, i));
    if (n >= this.numExtras) return null;
    this.pos = i;
    return n;
  }
  /** A JSON string literal at `pos` — `JSON.parse` over the LONGEST
   * balanced `"..."` span found by scanning for the closing quote
   * (respecting `\"` escapes), then re-serialize-checked so a decode
   * that JSON permits but our own `JSON.stringify` would never PRODUCE
   * (the grammar's own promise: every string leaf came from
   * `JSON.stringify`) cannot silently pass. */
  private tryJsonString(): string | null {
    if (this.peek() !== '"') return null;
    let i = this.pos + 1;
    while (i < this.s.length) {
      if (this.s[i] === "\\") {
        i += 2;
        continue;
      }
      if (this.s[i] === '"') break;
      i++;
    }
    if (i >= this.s.length) return null;
    const raw = this.s.slice(this.pos, i + 1);
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
    if (typeof value !== "string" || JSON.stringify(value) !== raw) return null;
    this.pos = i + 1;
    return value;
  }
  /** An unsigned integer literal (digits only, per `NumericLiteral.text`
   * for the synthesized default forms — the grammar never emits a `+`
   * sign, and a fraction like "3.14" is exactly `\d+\.\d+`, both
   * covered by treating the WHOLE numeric run — digits and at most one
   * '.' — as one Number() parse). */
  private tryUnsignedNum(): number | null {
    const start = this.pos;
    let i = this.pos;
    let sawDigit = false;
    let sawDot = false;
    while (i < this.s.length) {
      const c = this.s[i]!;
      if (c >= "0" && c <= "9") {
        sawDigit = true;
        i++;
      } else if (c === "." && !sawDot) {
        sawDot = true;
        i++;
      } else break;
    }
    if (!sawDigit) return null;
    this.pos = i;
    return Number(this.s.slice(start, i));
  }

  /** `Callable := Sub-shaped '__'N | '__d'N` — the callee of a computed-
   * key or default CallText (exprText's own rule: the callee resolves
   * through the SAME temp/extra grammar as any other identifier leaf,
   * never a nested call or a literal). */
  private parseCallableAsValue(): FnEvalValue | null {
    const t = this.tryTemp(this.binds.length);
    if (t !== null) return { kind: "temp", n: t };
    const ex = this.tryExtra();
    if (ex !== null) return { kind: "extra", n: ex };
    return null;
  }

  /** `Default := NumLit | '-'NumLit | JSONString | 'true' | 'false' |
   * 'null' | '(void 0)' | ArrayLit | ObjectLit | '__'N | '__d'N |
   * CallText` — also KEY's grammar for a computed, non-foldable name
   * (exprText serves both positions identically). */
  private parseValue(): FnEvalValue | null {
    if (this.lit("(void 0)")) return { kind: "undefined" };
    if (this.lit("true")) return { kind: "bool", value: true };
    if (this.lit("false")) return { kind: "bool", value: false };
    if (this.lit("null")) return { kind: "null" };
    if (this.peek() === "-") {
      const save = this.pos;
      this.pos++;
      const n = this.tryUnsignedNum();
      if (n !== null) return { kind: "num", value: -n };
      this.pos = save;
    }
    {
      const save = this.pos;
      const n = this.tryUnsignedNum();
      if (n !== null) return { kind: "num", value: n };
      this.pos = save;
    }
    {
      const save = this.pos;
      const s = this.tryJsonString();
      if (s !== null) return { kind: "str", value: s };
      this.pos = save;
    }
    if (this.peek() === "[") return this.parseArrayLit();
    if (this.peek() === "{") return this.parseObjectLit();
    {
      const save = this.pos;
      const callee = this.parseCallableAsValue();
      if (callee !== null) {
        if (this.peek() === "(") {
          this.pos++;
          const args: FnEvalValue[] = [];
          if (this.peek() !== ")") {
            for (;;) {
              const a = this.parseValue();
              if (a === null) return null;
              args.push(a);
              if (this.lit(",")) continue;
              break;
            }
          }
          if (!this.lit(")")) return null;
          return { kind: "call", callee, args };
        }
        return callee;
      }
      this.pos = save;
    }
    return null;
  }

  private parseArrayLit(): FnEvalValue | null {
    if (!this.lit("[")) return null;
    const items: (FnEvalValue | null)[] = [];
    if (this.peek() !== "]") {
      for (;;) {
        if (this.peek() === "," || this.peek() === "]") {
          items.push(null); // a hole (transportableDefaultText's own "" element)
        } else {
          const v = this.parseValue();
          if (v === null) return null;
          items.push(v);
        }
        if (this.lit(",")) continue;
        break;
      }
    }
    if (!this.lit("]")) return null;
    return { kind: "arrayLit", items };
  }

  private parseObjectLit(): FnEvalValue | null {
    if (!this.lit("{")) return null;
    const props: { key: string; value: FnEvalValue }[] = [];
    if (this.peek() !== "}") {
      for (;;) {
        if (!this.lit("[")) return null;
        const key = this.tryJsonString();
        if (key === null) return null;
        if (!this.lit("]")) return null;
        if (!this.lit(":")) return null;
        const value = this.parseValue();
        if (value === null) return null;
        props.push({ key, value });
        if (this.lit(",")) continue;
        break;
      }
    }
    if (!this.lit("}")) return null;
    return { kind: "objectLit", props };
  }

  /** `Sub := '__'N | Pattern` — a bind target: either the NEXT fresh
   * temp (assigns it, growing `binds`) or a nested pattern. The
   * grammar's own invariant (enginePatternSpec's `binds.push`) is that
   * a fresh `__N` at a Sub position is ALWAYS the next sequential
   * index — checked here, not merely assumed, so a hand-edited or
   * future-drifted synthesis that skips/reorders indices refuses
   * instead of silently mis-binding. */
  private parseSub(): FnEvalSub | null {
    if (this.peek() === "[" || this.peek() === "{") {
      const pattern = this.parsePattern();
      if (pattern === null) return null;
      return { kind: "nested", pattern };
    }
    const n = this.tryTemp(this.binds.length + 1);
    if (n === null || n !== this.binds.length) return null;
    this.binds.push(n);
    return { kind: "temp", n };
  }

  private parseArrayPattern(): FnEvalPattern | null {
    if (!this.lit("[")) return null;
    const elems: (FnEvalElem | null)[] = [];
    if (this.peek() !== "]") {
      for (;;) {
        if (this.peek() === "," || this.peek() === "]") {
          elems.push(null); // a hole
        } else if (this.lit("...")) {
          const sub = this.parseSub();
          if (sub === null) return null;
          elems.push({ rest: true, sub, default: null });
        } else {
          const sub = this.parseSub();
          if (sub === null) return null;
          let def: FnEvalValue | null = null;
          if (this.lit("=")) {
            def = this.parseValue();
            if (def === null) return null;
          }
          elems.push({ rest: false, sub, default: def });
        }
        if (this.lit(",")) continue;
        break;
      }
    }
    if (!this.lit("]")) return null;
    return { kind: "array", elems };
  }

  private parseObjectPattern(): FnEvalPattern | null {
    if (!this.lit("{")) return null;
    const props: FnEvalProp[] = [];
    if (this.peek() !== "}") {
      for (;;) {
        if (this.lit("...")) {
          const sub = this.parseSub();
          if (sub === null) return null;
          props.push({ rest: true, sub });
        } else {
          let key: FnEvalKey;
          if (this.lit("[")) {
            const save = this.pos;
            const litKey = this.tryJsonString();
            if (litKey !== null && this.peek() === "]") {
              key = { kind: "lit", value: litKey };
            } else {
              this.pos = save;
              const ex = this.tryExtra();
              if (ex !== null && this.peek() === "]") {
                key = { kind: "extra", n: ex };
              } else {
                this.pos = save;
                const callVal = this.parseValue();
                if (callVal === null || callVal.kind !== "call") return null;
                key = { kind: "call", callee: callVal.callee, args: callVal.args };
              }
            }
            if (!this.lit("]")) return null;
          } else return null;
          // The CHAIN-pattern producer site (lowerJsvalDestructuringChain)
          // spells this "]: __N" (a space after the colon); the DECL-
          // pattern producer (enginePatternSpec's `build`) spells it
          // "]:__N" (no space) — measured, both real (scratchpad/
          // function-helper-decision.md §2). Try the more specific
          // (space) form first so it isn't swallowed as part of `sub`.
          if (!this.lit(": ") && !this.lit(":")) return null;
          const sub = this.parseSub();
          if (sub === null) return null;
          let def: FnEvalValue | null = null;
          if (this.lit("=")) {
            def = this.parseValue();
            if (def === null) return null;
          }
          props.push({ rest: false, key, sub, default: def });
        }
        if (this.lit(",")) continue;
        break;
      }
    }
    if (!this.lit("}")) return null;
    return { kind: "object", props };
  }

  private parsePattern(): FnEvalPattern | null {
    if (this.peek() === "[") return this.parseArrayPattern();
    if (this.peek() === "{") return this.parseObjectPattern();
    return null;
  }

  /** The whole body: `"use strict";` (`var __0,...;`)? `(<pattern> = v)
   * ;return [<temps>];`. The declared `var` list and the final `return`
   * list are BOTH re-derived from `binds` as the pattern parses (never
   * trusted from the text) and compared against what's actually
   * written, so a drifted synthesis (wrong temp order, a skipped
   * index) refuses instead of silently mis-numbering. */
  parseFull(): FnEvalPattern | null {
    if (!this.lit('"use strict";')) return null;
    const pattern = this.tryParseWithVarPrefix();
    if (pattern === null) return null;
    if (!this.lit(`;return [${this.binds.map((_, i) => `__${i}`).join(",")}];`)) return null;
    if (!this.eof()) return null;
    return pattern;
  }

  private tryParseWithVarPrefix(): FnEvalPattern | null {
    // The `var` prefix appears IFF the pattern binds at least one temp.
    // Its EXACT temp-list text can only be verified AFTER the pattern
    // parses (bind count isn't known until then, but the var-list comes
    // FIRST in the text) — so this skips past it speculatively (its own
    // terminating ';' is unambiguous: nothing between "var " and it can
    // itself contain a ';'), then compares the SAVED span verbatim
    // against a reconstruction from the now-known `binds`.
    const varStart = this.pos;
    const hasVarKeyword = this.s.startsWith("var ", this.pos);
    let varEnd = varStart;
    if (hasVarKeyword) {
      const semi = this.s.indexOf(";", this.pos);
      if (semi < 0) return null;
      varEnd = semi + 1;
      this.pos = varEnd;
    }
    if (!this.lit("(")) return null;
    const pattern = this.parsePattern();
    if (pattern === null) return null;
    if (!this.lit(" = v)")) return null;
    // The ';' between '(<pattern> = v)' and 'return [...]' belongs to
    // parseFull's own "`;return [...]`" check below — NOT consumed
    // here, or it would be double-counted against that leading ';'.
    if (hasVarKeyword !== this.binds.length > 0) return null;
    if (hasVarKeyword) {
      const expectedVarDecl = `var ${this.binds.map((_, i) => `__${i}`).join(",")};`;
      if (this.s.slice(varStart, varEnd) !== expectedVarDecl) return null;
    }
    return pattern;
  }
}

/** Recognizes ONE `construct(globalGet("Function"), ...)` call — see
 * this section's own header. `paramTexts` are the compile-time strLit
 * values of every arg AFTER the `globalGet("Function")` callee, in
 * order (the last one is always the body; the rest are param names). */
export function parseFnEvalConstruct(paramTexts: string[]): FnEvalPlan | null {
  if (paramTexts.length === 0) return null;
  const body = paramTexts[paramTexts.length - 1]!;
  const paramNames = paramTexts.slice(0, -1);
  if (paramNames.length === 0) {
    // Trap form: islandTrapFnValue's `throw new TypeError(${JSON.stringify(message)})`.
    const prefix = "throw new TypeError(";
    if (!body.startsWith(prefix) || !body.endsWith(")")) return null;
    const inner = body.slice(prefix.length, -1);
    let message: unknown;
    try {
      message = JSON.parse(inner);
    } catch {
      return null;
    }
    if (typeof message !== "string" || JSON.stringify(message) !== inner) return null;
    return { kind: "trap", message };
  }
  if (paramNames[0] !== "v") return null;
  for (let i = 1; i < paramNames.length; i++) {
    if (paramNames[i] !== `__d${i - 1}`) return null;
  }
  const numExtras = paramNames.length - 1;
  const parser = new FnEvalBodyParser(body, numExtras);
  const pattern = parser.parseFull();
  if (pattern === null) return null;
  return { kind: "pattern", numExtras, numTemps: parser.binds.length, pattern };
}

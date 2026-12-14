/* DynBuilder part: String.prototype.replace and replaceAll over a
 * dynamic receiver, and GetSubstitution.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynStrReplacePart = {
  /** %w.strReplace{Once,All}(s, pat, repl) → str. */
  strReplaceHelper(all: boolean): number {
    const cached = all ? this.strReplaceAllFunc : this.strReplaceOnceFunc;
    if (cached !== null) return cached;
    const strRef = this.deps.strRef();
    const idx = this.mb.declareFunc(
      this.mb.funcType([strRef, strRef, strRef], [strRef]),
      all ? "%w.strReplaceAll" : "%w.strReplaceOnce",
    );
    if (all) this.strReplaceAllFunc = idx;
    else this.strReplaceOnceFunc = idx;
    const c = new Code();
    const S = 0, PAT = 1, REPL = 2;
    const L = 3, NL = 4, POS = 5, AT = 6, OUT = 7;
    const indexOf = this.deps.strIndexOf();
    const slice = this.deps.strSlice();
    const concat = this.deps.concat();
    c.localGet(S);
    c.arrayLen();
    c.localSet(L);
    c.localGet(PAT);
    c.arrayLen();
    c.localSet(NL);
    if (!all) {
      // Single replace: one match (or none) — the empty pattern matches
      // at position 0 only (strIndexOf's own "empty needle found at the
      // clamped position" rule, clamped from fromIndex=0).
      c.localGet(S);
      c.localGet(PAT);
      c.f64Const(0);
      c.call(indexOf);
      c.localSet(POS);
      c.localGet(POS);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(strRef);
      c.localGet(S);
      c.else_();
      {
        c.localGet(S);
        c.i32Const(0);
        c.f64ConvertI32S();
        c.localGet(POS);
        c.call(slice);
        // GetSubstitution (SB5, review round 1): $$/$&/$`/$' now expand
        // against the match at [POS, POS+NL) — a raw REPL concat used to
        // pass every `$`-form through as literal text.
        c.localGet(S);
        c.localGet(POS);
        c.localGet(NL);
        c.f64ConvertI32S();
        c.localGet(REPL);
        c.call(this.getSubstitutionHelper());
        c.call(concat);
        c.localGet(S);
        c.localGet(POS);
        c.localGet(NL);
        c.f64ConvertI32S();
        c.f64Add();
        c.localGet(L);
        c.f64ConvertI32S();
        c.call(slice);
        c.call(concat);
      }
      c.end();
      this.mb.setBody(idx, [I32, I32, F64], c.bytes());
      return idx;
    }
    // replaceAll, non-empty pattern: scan left to right, advancing past
    // each match's SOURCE span (never into `repl`'s own text — matches
    // are found in the ORIGINAL string, `strIndexOf` never sees `repl`).
    // Empty pattern: NL===0 forces `strIndexOf` to answer POS itself
    // every time, so the generic loop below would spin forever advancing
    // by 0 — the empty-pattern case is walked explicitly instead, one
    // unit at a time, `repl` between and at both ends.
    c.localGet(NL);
    c.i32Eqz();
    c.ifResult(strRef);
    {
      this.deps.lit(c, "");
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(AT);
      c.block();
      c.loop();
      // GetSubstitution (SB5): the empty-pattern insertion's own "match"
      // is zero-length AT this position — $&/$`/$' still expand against
      // it (measured: `"ab".replaceAll("", "[$`-$&-$\'']")` sees a real,
      // if empty, $& at every insertion point).
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(AT);
      c.f64ConvertI32S();
      c.f64Const(0);
      c.localGet(REPL);
      c.call(this.getSubstitutionHelper());
      c.call(concat);
      c.localSet(OUT);
      c.localGet(AT);
      c.localGet(L);
      c.i32GeS();
      c.brIf(1);
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(AT);
      c.f64ConvertI32S();
      c.localGet(AT);
      c.i32Const(1);
      c.i32Add();
      c.f64ConvertI32S();
      c.call(slice);
      c.call(concat);
      c.localSet(OUT);
      c.localGet(AT);
      c.i32Const(1);
      c.i32Add();
      c.localSet(AT);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
    }
    c.else_();
    {
      this.deps.lit(c, "");
      c.localSet(OUT);
      c.i32Const(0);
      c.localSet(POS);
      c.block();
      c.loop();
      c.localGet(S);
      c.localGet(PAT);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.call(indexOf);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.localGet(L);
      c.f64ConvertI32S();
      c.call(slice);
      c.call(concat);
      c.localSet(OUT);
      c.br(2);
      c.end();
      c.localGet(S);
      c.localGet(PAT);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.call(indexOf);
      c.i32TruncF64S();
      c.localSet(AT);
      c.localGet(OUT);
      c.localGet(S);
      c.localGet(POS);
      c.f64ConvertI32S();
      c.localGet(AT);
      c.f64ConvertI32S();
      c.call(slice);
      c.call(concat);
      // GetSubstitution (SB5): the match found at AT, length NL.
      c.localGet(S);
      c.localGet(AT);
      c.f64ConvertI32S();
      c.localGet(NL);
      c.f64ConvertI32S();
      c.localGet(REPL);
      c.call(this.getSubstitutionHelper());
      c.call(concat);
      c.localSet(OUT);
      c.localGet(AT);
      c.localGet(NL);
      c.i32Add();
      c.localSet(POS);
      c.br(0);
      c.end();
      c.end();
      c.localGet(OUT);
    }
    c.end();
    this.mb.setBody(idx, [I32, I32, I32, I32, strRef], c.bytes());
    return idx;
  },

  /** %w.getSubstitution(s, mStart, mLen, repl) → str — ECMA-262
   * GetSubstitution, the STRING-PATTERN subset (no capture groups exist
   * for a plain-string `replace`/`replaceAll` pattern, so `$1`-`$9`/`$<name>`
   * are never special — Node's own answer, oracle-measured:
   * `"abc".replace("b","$1")` → `"a$1c"`, the `$` and digit both literal).
   * `$$` → one `$`; `$&` → the matched substring `s.slice(mStart,
   * mStart+mLen)`; `` $` `` → the prefix `s.slice(0, mStart)`; `$'` → the
   * suffix `s.slice(mStart+mLen, s.length)`; a `$` with no recognized
   * following character (including a TRAILING `$`) passes through as a
   * literal `$`, consuming only itself — oracle-measured (review round
   * 1, SB5): `"abc".replace("b","$")` → `"a$c"`, `"abc".replace("b","$x")`
   * → `"a$xc"`. */
  getSubstitutionHelper(): number {
    if (this.getSubstitutionFunc !== null) return this.getSubstitutionFunc;
    const strRef = this.deps.strRef();
    const strType = this.deps.strType();
    const idx = this.mb.declareFunc(this.mb.funcType([strRef, F64, F64, strRef], [strRef]), "%w.getSubstitution");
    this.getSubstitutionFunc = idx;
    const c = new Code();
    const S = 0, MSTART = 1, MLEN = 2, REPL = 3;
    const RL = 4, SL = 5, I = 6, OUT = 7, C1 = 8, APPEND = 9, SKIP = 10;
    const slice = this.deps.strSlice();
    const concat = this.deps.concat();
    c.localGet(REPL);
    c.arrayLen();
    c.localSet(RL);
    c.localGet(S);
    c.arrayLen();
    c.localSet(SL);
    this.deps.lit(c, "");
    c.localSet(OUT);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(RL);
    c.i32GeS();
    c.brIf(1);
    // Default: one literal character, advance by 1.
    c.localGet(REPL);
    c.localGet(I);
    c.f64ConvertI32S();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.f64ConvertI32S();
    c.call(slice);
    c.localSet(APPEND);
    c.i32Const(1);
    c.localSet(SKIP);
    c.localGet(REPL);
    c.localGet(I);
    c.arrayGetU(strType);
    c.i32Const(0x24); // '$'
    c.i32Eq();
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localGet(RL);
    c.i32LtS();
    c.i32And();
    c.ifVoid();
    {
      c.localGet(REPL);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(strType);
      c.localSet(C1);
      c.localGet(C1);
      c.i32Const(0x24); // '$'
      c.i32Eq();
      c.ifVoid();
      this.deps.lit(c, "$");
      c.localSet(APPEND);
      c.i32Const(2);
      c.localSet(SKIP);
      c.else_();
      {
        c.localGet(C1);
        c.i32Const(0x26); // '&'
        c.i32Eq();
        c.ifVoid();
        c.localGet(S);
        c.localGet(MSTART);
        c.localGet(MSTART);
        c.localGet(MLEN);
        c.f64Add();
        c.call(slice);
        c.localSet(APPEND);
        c.i32Const(2);
        c.localSet(SKIP);
        c.else_();
        {
          c.localGet(C1);
          c.i32Const(0x60); // '`'
          c.i32Eq();
          c.ifVoid();
          c.localGet(S);
          c.f64Const(0);
          c.localGet(MSTART);
          c.call(slice);
          c.localSet(APPEND);
          c.i32Const(2);
          c.localSet(SKIP);
          c.else_();
          {
            c.localGet(C1);
            c.i32Const(0x27); // "'"
            c.i32Eq();
            c.ifVoid();
            c.localGet(S);
            c.localGet(MSTART);
            c.localGet(MLEN);
            c.f64Add();
            c.localGet(SL);
            c.f64ConvertI32S();
            c.call(slice);
            c.localSet(APPEND);
            c.i32Const(2);
            c.localSet(SKIP);
            c.else_();
            // '$' with no recognized follower: literal '$', consume 1.
            this.deps.lit(c, "$");
            c.localSet(APPEND);
            c.i32Const(1);
            c.localSet(SKIP);
            c.end();
          }
          c.end();
        }
        c.end();
      }
      c.end();
    }
    c.end();
    c.localGet(OUT);
    c.localGet(APPEND);
    c.call(concat);
    c.localSet(OUT);
    c.localGet(I);
    c.localGet(SKIP);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(OUT);
    this.mb.setBody(idx, [I32, I32, I32, strRef, I32, strRef, I32], c.bytes());
    return idx;
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    strReplaceHelper: (typeof dynStrReplacePart)["strReplaceHelper"];
    getSubstitutionHelper: (typeof dynStrReplacePart)["getSubstitutionHelper"];
  }
}

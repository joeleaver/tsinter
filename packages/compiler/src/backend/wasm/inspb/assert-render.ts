/* InspectBuilder part: assert's failure-message renderer around cfValue:
 * its entry sort's array type, its entry point (cfInspect), and the
 * diff's line split and line compare (splitLines, linesEq).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const inspAssertRenderPart = {
  /** The scratch array type for the OBJ arm's entry sort (A.4) — a plain
   * `array (mut ref null $str)`, allocated fresh per rendered object,
   * holding each entry's ALREADY-FORMATTED text (`key + ": " + value`)
   * before `%w.strCmpU16` sorts it into Node's own full-ENTRY-TEXT
   * UTF-16 order — NOT a key-only sort (A.4's own ndse-51 measurement:
   * the value participates, because the comparator sees the whole
   * rendered line, colon and all). */
  cfEntryStrArr(): number {
    this.cfEntryStrArrType ??= this.mb.arrayType(this.deps.strRef(), true);
    return this.cfEntryStrArrType;
  },

  /** `%w.assert.cfInspect(d) -> strref` — A.1's entry point: mark, render
   * from the top (`indent`/`rt` both 0), take. The whole of `assert.
   * eqDyn`'s failure-message renderer funnels through this one call. */
  cfInspect(): number {
    const dyn = this.deps.dyn();
    return this.cached("cfInspect", [dyn.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const D = 0;
      const MARK = 1;
      this.pushMark(c);
      c.localSet(MARK);
      c.localGet(D);
      c.i32Const(0);
      c.i32Const(0);
      c.call(this.cfValue());
      c.localGet(MARK);
      c.call(this.ibTake());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.assert.splitLines(s) -> (offsets, n)` (design-p2.txt C.1) —
   * Node does `StringPrototypeSplit(inspected, '\n')`; N newlines give
   * N+1 pieces. WASM LAYOUT: no substrings — `offsets` holds n+1 START
   * positions (`offsets[0] = 0`; `offsets[n] = len+1` is a SENTINEL),
   * so line i spans `[offsets[i], offsets[i+1]-1)`. Two passes: count
   * newlines, then fill. Every downstream consumer (`linesEq`, the
   * printer's own line emission, notIdentical's 50-line slice, neq's
   * 47-line collapse) wants a (str, from, to) triple computed from two
   * adjacent offsets — this function hands back the RAW offsets array
   * and count, not materialized substrings, per C.1's own layout. */
  splitLines(): number {
    const offsetsRefT = this.i32ArrRef();
    return this.cached("splitLines", [this.deps.strRef()], [offsetsRefT, I32], (idx) => {
      const strT = this.deps.strType();
      const c = new Code();
      const S = 0;
      const LEN = 1;
      const I = 2;
      const NL = 3;
      const OFFSETS = 4;
      const OI = 5;
      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      // Pass 1: count newlines.
      c.i32Const(0);
      c.localSet(NL);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(10); // '\n'
      c.i32Eq();
      c.ifVoid();
      c.localGet(NL);
      c.i32Const(1);
      c.i32Add();
      c.localSet(NL);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      // Allocate offsets[0..NL+1] — NL+2 entries (n = NL+1 lines, plus
      // the sentinel).
      c.localGet(NL);
      c.i32Const(2);
      c.i32Add();
      c.arrayNewDefault(this.i32Arr());
      c.localSet(OFFSETS);
      c.localGet(OFFSETS);
      c.i32Const(0);
      c.i32Const(0);
      c.arraySet(this.i32Arr());
      // Pass 2: fill offsets[1..NL] with the position right after each
      // newline.
      c.i32Const(1);
      c.localSet(OI);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(10);
      c.i32Eq();
      c.ifVoid();
      c.localGet(OFFSETS);
      c.localGet(OI);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.arraySet(this.i32Arr());
      c.localGet(OI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(OI);
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      // Sentinel: offsets[NL+1] = len+1.
      c.localGet(OFFSETS);
      c.localGet(NL);
      c.i32Const(1);
      c.i32Add();
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Add();
      c.arraySet(this.i32Arr());
      c.localGet(OFFSETS);
      c.localGet(NL);
      c.i32Const(1);
      c.i32Add();
      // Locals beyond the 1 param (S=0): LEN=1, I=2, NL=3 (all i32),
      // OFFSETS=4 (the array REF — own first-pass bug, caught by
      // running this function's own pin: declared as I32 here
      // originally, which a validator rejects the moment
      // `array.new_default`'s result tries to `local.set` into it),
      // OI=5 (i32).
      this.mb.setBody(idx, [I32, I32, I32, offsetsRefT, I32], c.bytes());
    });
  },

  /** `%w.assert.linesEq(sa, fa, ta, sb, fb, tb, comma) -> i32` — C.2's
   * port of `areLinesEqual` (myers_diff.js:24-31): `a === b || (comma
   * && ((a+',') === b || a === (b+',')))`, as a range compare over the
   * SAME shared rendered string(s) `sa`/`sb` (which may be the SAME
   * string ref for two lines of one side, or different refs across
   * actual/expected) at `[fX, tX)`. HAZARD (own re-derivation of C.2's
   * own warning, confirmed against dyn.ts:3514-3517's `iterPack`
   * precedent): the three-way conjunction MUST nest as `if` blocks —
   * `i32.and` does not short-circuit, so `len-1 == other && s[t-1] ==
   * ','` evaluated flat would `array.get` at index -1 on a
   * zero-length line and TRAP. */
  linesEq(): number {
    return this.cached(
      "linesEq",
      [this.deps.strRef(), I32, I32, this.deps.strRef(), I32, I32, I32],
      [I32],
      (idx) => {
        const strT = this.deps.strType();
        const c = new Code();
        const SA = 0;
        const FA = 1;
        const TA = 2;
        const SB = 3;
        const FB = 4;
        const TB = 5;
        const COMMA = 6;
        const LA = 7;
        const LB = 8;
        const I = 9;
        c.localGet(TA);
        c.localGet(FA);
        c.i32Sub();
        c.localSet(LA);
        c.localGet(TB);
        c.localGet(FB);
        c.i32Sub();
        c.localSet(LB);
        // a === b: same length, same units.
        c.localGet(LA);
        c.localGet(LB);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LA);
        c.i32GeS();
        c.brIf(1);
        c.localGet(SA);
        c.localGet(FA);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(strT);
        c.localGet(SB);
        c.localGet(FB);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(strT);
        c.i32Ne();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(1);
        c.return_();
        c.end();
        c.localGet(COMMA);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        // (a+',') === b: LA+1 == LB, b's last unit is ',', and the
        // shared prefix (length LA) is equal.
        c.localGet(LA);
        c.i32Const(1);
        c.i32Add();
        c.localGet(LB);
        c.i32Eq();
        c.ifVoid();
        c.localGet(SB);
        c.localGet(TB);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGetU(strT);
        c.i32Const(44); // ','
        c.i32Eq();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LA);
        c.i32GeS();
        c.brIf(1);
        c.localGet(SA);
        c.localGet(FA);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(strT);
        c.localGet(SB);
        c.localGet(FB);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(strT);
        c.i32Ne();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(1);
        c.return_();
        c.end();
        c.end();
        // a === (b+','): LB+1 == LA, a's last unit is ',', shared
        // prefix (length LB) equal.
        c.localGet(LB);
        c.i32Const(1);
        c.i32Add();
        c.localGet(LA);
        c.i32Eq();
        c.ifVoid();
        c.localGet(SA);
        c.localGet(TA);
        c.i32Const(1);
        c.i32Sub();
        c.arrayGetU(strT);
        c.i32Const(44);
        c.i32Eq();
        c.ifVoid();
        c.i32Const(0);
        c.localSet(I);
        c.block();
        c.loop();
        c.localGet(I);
        c.localGet(LB);
        c.i32GeS();
        c.brIf(1);
        c.localGet(SA);
        c.localGet(FA);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(strT);
        c.localGet(SB);
        c.localGet(FB);
        c.localGet(I);
        c.i32Add();
        c.arrayGetU(strT);
        c.i32Ne();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
        c.localGet(I);
        c.i32Const(1);
        c.i32Add();
        c.localSet(I);
        c.br(0);
        c.end();
        c.end();
        c.i32Const(1);
        c.return_();
        c.end();
        c.end();
        c.i32Const(0);
        this.mb.setBody(idx, [I32, I32, I32], c.bytes());
      },
    );
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    cfEntryStrArr: (typeof inspAssertRenderPart)["cfEntryStrArr"];
    cfInspect: (typeof inspAssertRenderPart)["cfInspect"];
    splitLines: (typeof inspAssertRenderPart)["splitLines"];
    linesEq: (typeof inspAssertRenderPart)["linesEq"];
  }
}

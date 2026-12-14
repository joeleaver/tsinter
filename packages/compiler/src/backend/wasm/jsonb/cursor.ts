/* JsonBuilder part: the parser's state (the source, position and depth
 * globals), the number parser's entry into it, the cursor reads
 * (length, the unit at a position, the current unit, bump, more
 * input?) and the build cache (cached).
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbCursorPart = {
  /* ── parser state ───────────────────────────────────────────────────── */

  src(): number {
    this.srcG ??= this.mb.addGlobal(this.deps.strRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.deps.strType());
    });
    return this.srcG;
  },

  pos(): number {
    this.posG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.posG;
  },

  depth(): number {
    this.depthG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.depthG;
  },

  /** PUBLIC: point the number-parsing machinery's own input global at a
   * caller-supplied string, for reuse OUTSIDE a `JSON.parse` call —
   * StringToNumber (emitter.ts's decimalWhole/decimalPrefix) borrows
   * `sdc()`'s correctly-rounded Simple-Decimal-Conversion fallback this
   * way rather than re-deriving arbitrary-precision decimal-to-binary
   * conversion a second time (10^k for k in [0,22] is exactly
   * representable, so — same Clinger argument as the fast path above —
   * ONE division is the only rounding step, and IEEE gives it correctly
   * rounded; past that, or past 15 significant digits, `sdc`'s
   * arbitrary-precision path is exact by construction).
   *
   * NARROWED (review round 2, rider R-a — the prior wording here, "no
   * suspension point crosses a JSON.parse/sdc call on this tier," is no
   * longer the true reason this is safe): `src`/`pos`/`depth` have NO
   * save/restore, so what actually protects them is that `JSON.parse`
   * itself calls no user code while they are live — the reviver
   * argument, the one thing that could reenter mid-parse, is
   * FRONTEND-fenced (lowering/builtins/json.ts, "JSON.parse with a reviver") and
   * never reaches this backend. `JSON.stringify`'s `toJSON` callback DOES
   * call arbitrary user code now (review round 2, N1), which is why
   * `putDyn` carries its own save/restore for jbBuf/seen/seenLen/
   * jbDepth/circHit — but toJSON never touches `src`/`pos`/`depth`, so
   * that reentrancy never reaches this bridge. THE DAY a reviver is
   * implemented and allowed to run user code mid-parse, this bridge
   * becomes UNSOUND: a reviver calling back into `JSON.parse`,
   * `Number(str)`, or `parseFloat` would clobber the outer parse's
   * position with no way to recover it. Whoever lands revivers must add
   * save/restore for `src`/`pos`/`depth` here too, the same shape
   * `putDyn` already has.
   *
   * INC-25 P4 EXTENDS THIS: the formatters (toFixed/toFixed0/
   * toPrecision) call `sdcAssignF64`/`sdcRoundInBuffer` on the SAME
   * exact-decimal buffer this bridge's own `sdc()` uses, and a
   * formatter's round is DESTRUCTIVE (in-place, carry-propagating) — so
   * the reentrancy hazard above is now bigger than `src`/`pos`/`depth`:
   * a reviver calling `(x).toFixed(f)` (or `.toPrecision`) mid-parse
   * would ALSO clobber the outer parse's digit buffer (`sdcBuf`, `nd`,
   * `dp`, `trunc`, `neg`), not just its position. Whoever lands
   * revivers must save/restore that whole buffer too — a deep copy of
   * the 800-byte array plus the four scalars, `putDyn`'s own precedent
   * again. Still unreachable today, same fence. */
  setSrcForNumberParse(c: Code, pushStr: (c: Code) => void): void {
    pushStr(c);
    c.globalSet(this.src());
  },

  /** The input's length, as an i32. */
  pushLen(c: Code): void {
    c.globalGet(this.src());
    c.arrayLen();
  },

  /** The code unit at index `i` (pushed by the caller). Unchecked — every
   * caller has already compared against the length. */
  pushAt(c: Code, pushIndex: (c: Code) => void): void {
    c.globalGet(this.src());
    pushIndex(c);
    c.arrayGetU(this.deps.strType());
  },

  /** The unit at the current position. */
  pushCur(c: Code): void {
    this.pushAt(c, (x) => x.globalGet(this.pos()));
  },

  /** The unit at `pos`, or 0 when the input is exhausted. Wasm evaluates
   * both operands of `i32.and` eagerly, so the natural spelling of
   * `pos < len && src[pos] == c` reads out of bounds at the end of input —
   * this is the short-circuit, and 0 is a safe sentinel because NUL is
   * never a structural JSON character and inside a string it fails the
   * control-character check anyway. */
  pushCurOr0(c: Code): void {
    this.pushHasMore(c);
    c.ifResult(I32);
    this.pushCur(c);
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** pos += n. */
  bump(c: Code, n: number): void {
    c.globalGet(this.pos());
    c.i32Const(n);
    c.i32Add();
    c.globalSet(this.pos());
  },

  /** pos < len. */
  pushHasMore(c: Code): void {
    c.globalGet(this.pos());
    this.pushLen(c);
    c.i32LtU();
  },

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.json.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    src: (typeof jbCursorPart)["src"];
    pos: (typeof jbCursorPart)["pos"];
    depth: (typeof jbCursorPart)["depth"];
    setSrcForNumberParse: (typeof jbCursorPart)["setSrcForNumberParse"];
    pushLen: (typeof jbCursorPart)["pushLen"];
    pushAt: (typeof jbCursorPart)["pushAt"];
    pushCur: (typeof jbCursorPart)["pushCur"];
    pushCurOr0: (typeof jbCursorPart)["pushCurOr0"];
    bump: (typeof jbCursorPart)["bump"];
    pushHasMore: (typeof jbCursorPart)["pushHasMore"];
    cached: (typeof jbCursorPart)["cached"];
  }
}

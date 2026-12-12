/* DateBuilder part: the scanning primitives both grammars of
 * date.parseGetTime share: a run of digits, a character (raw or
 * bounds-checked), a literal separator and a two-digit field.
 *
 * Installed on DateBuilder.prototype by installPart (date.ts). */
import { Code } from "../code.js";
import { I32, type ValType } from "../module.js";
import type { DateBuilder } from "../date.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dateScanPart = {
  /* ── date.parseGetTime (scr_date_parse_get_time + scr_date_ms_of,
   * ~3324) — see this file's own header comment for why the control
   * flow is NOT a port of the C's. ── */

  /** `%w.date.readDigits(s, pos, n) -> (newPos, value)` — reads EXACTLY
   * `n` ASCII decimal digits starting at `pos`; on success, `newPos =
   * pos+n` and `value` is the parsed non-negative integer. On failure
   * (fewer than `n` characters remain, or a non-digit appears within the
   * window), `newPos = pos` (UNCHANGED — the caller must not use it) and
   * `value = -1` (a safe sentinel: every real parsed value is >= 0).
   * scr_date_digits's own contract, translated from `bool` + out-params
   * to wasm's multi-value return. */
  readDigitsHelper(): number {
    return this.cached("readDigits", [this.strRef(), I32, I32], [I32, I32], (idx) => {
      const strType = this.strType();
      const c = new Code();
      const S = 0, POS = 1, N = 2; // params
      const LEN = 3, V = 4, I = 5, CH = 6;
      const locals: ValType[] = [I32, I32, I32, I32];

      c.localGet(S);
      c.arrayLen();
      c.localSet(LEN);
      // not enough characters left -> fail.
      c.localGet(POS);
      c.localGet(N);
      c.i32Add();
      c.localGet(LEN);
      c.i32GtS();
      c.ifVoid();
      c.localGet(POS);
      c.i32Const(-1);
      c.return_();
      c.end();

      c.i32Const(0);
      c.localSet(V);
      c.i32Const(0);
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(S);
      c.localGet(POS);
      c.localGet(I);
      c.i32Add();
      c.arrayGetU(strType);
      c.localSet(CH);
      c.localGet(CH);
      c.i32Const(0x30);
      c.i32LtS();
      c.localGet(CH);
      c.i32Const(0x39);
      c.i32GtS();
      c.i32Or();
      c.ifVoid();
      c.localGet(POS);
      c.i32Const(-1);
      c.return_();
      c.end();
      c.localGet(V);
      c.i32Const(10);
      c.i32Mul();
      c.localGet(CH);
      c.i32Const(0x30);
      c.i32Sub();
      c.i32Add();
      c.localSet(V);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();

      c.localGet(POS);
      c.localGet(N);
      c.i32Add();
      c.localGet(V);
      this.mb.setBody(idx, locals, c.bytes());
    });
  },

  /** Pushes the character at `s[pos]` (both already-pushed-value locals).
   * The CALLER must have already checked `pos < len` — this is a raw
   * `array.get_u`, which traps on an out-of-bounds index. */
  pushCharAt(c: Code, strType: number, sLocal: number, posLocal: number): void {
    c.localGet(sLocal);
    c.localGet(posLocal);
    c.arrayGetU(strType);
  },

  /** Pushes 1 (i32) if `pos < len` AND `s[pos] == ch`, else 0 — leaves
   * exactly one i32 on the stack, consuming nothing but reading `s[pos]`
   * only when the bounds check passes (guarded, never traps). */
  /** Pushes ONE i32: 1 if `pos < len && s[pos] == ch`, else 0.
   * Self-contained — pushes its own bounds check, so the char read only
   * ever happens when it is safe. */
  pushCharAtGuarded(
    c: Code,
    strType: number,
    sLocal: number,
    posLocal: number,
    lenLocal: number,
    ch: number,
  ): void {
    c.localGet(posLocal);
    c.localGet(lenLocal);
    c.i32LtS();
    c.ifResult(I32);
    this.pushCharAt(c, strType, sLocal, posLocal);
    c.i32Const(ch);
    c.i32Eq();
    c.else_();
    c.i32Const(0);
    c.end();
  },

  /** `if (pos>=len || s[pos]!=ch) { onFail(); } pos++;` — the shared
   * shape of every single-literal-separator check in grammar 1/2. */
  expectChar(
    c: Code,
    strType: number,
    sLocal: number,
    lenLocal: number,
    posLocal: number,
    ch: number,
    onFail: () => void,
  ): void {
    c.localGet(posLocal);
    c.localGet(lenLocal);
    c.i32GeS();
    c.ifResult(I32);
    c.i32Const(1);
    c.else_();
    this.pushCharAt(c, strType, sLocal, posLocal);
    c.i32Const(ch);
    c.i32Ne();
    c.end();
    c.ifVoid();
    onFail();
    c.end();
    c.localGet(posLocal);
    c.i32Const(1);
    c.i32Add();
    c.localSet(posLocal);
  },

  /** `(pos, value) = readDigits(s, pos, 2); if (value==-1) onFail();` —
   * the shared two-digit-field shape (hh/mi/ss/oh/om). */
  readTwoDigits(
    c: Code,
    strType: number,
    sLocal: number,
    posLocal: number,
    outLocal: number,
    onFail: () => void,
  ): void {
    void strType;
    c.localGet(sLocal);
    c.localGet(posLocal);
    c.i32Const(2);
    c.call(this.readDigitsHelper());
    // stack: (newPos, value) — value on top.
    const NEWPOS_SCRATCH = outLocal; // reuse outLocal as scratch briefly
    c.localSet(NEWPOS_SCRATCH);
    c.localGet(NEWPOS_SCRATCH);
    c.i32Const(-1);
    c.i32Eq();
    c.ifVoid();
    onFail();
    c.end();
    // outLocal currently holds VALUE (we just checked); now consume
    // newPos (still on the stack) into posLocal.
    c.localSet(posLocal);
  },
} satisfies ThisType<DateBuilder> & PartMethods;

declare module "../date.js" {
  interface DateBuilder {
    readDigitsHelper: (typeof dateScanPart)["readDigitsHelper"];
    pushCharAt: (typeof dateScanPart)["pushCharAt"];
    pushCharAtGuarded: (typeof dateScanPart)["pushCharAtGuarded"];
    expectChar: (typeof dateScanPart)["expectChar"];
    readTwoDigits: (typeof dateScanPart)["readTwoDigits"];
  }
}

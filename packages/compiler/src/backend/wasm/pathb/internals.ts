/* PathBuilder part: the internals posix and win32 share (scr_path.c's
 * own): the separator test (isSep) and normalizeString, the
 * dot-segment walk.
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CH_SLASH, CH_BACKSLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathInternalsPart = {
  /* ── shared internals (mirror scr_path.c's own shared internals) ─────── */

  /** `%w.path.isSep(code, win32) -> i32 bool` — scr_path_is_sep/
   * scr_path_w32_is_sep: win32 recognizes both slashes, posix only '/'. */
  isSepHelper(): number {
    return this.cached("isSep", [I32, I32], [I32], (idx) => {
      const c = new Code();
      const CODE = 0;
      const WIN32 = 1;
      c.localGet(WIN32);
      c.ifResult(I32);
      c.localGet(CODE);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.localGet(CODE);
      c.i32Const(CH_BACKSLASH);
      c.i32Eq();
      c.i32Or();
      c.else_();
      c.localGet(CODE);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `%w.path.normalizeString(path, allowAboveRoot, win32) -> str` —
   * scr_path_normalize_string, Node's own normalizeString (lib/path.js),
   * shared by both families. `res` in the C is a PathBuf that starts
   * EMPTY at every one of the four call sites (normalize_raw/w32_
   * normalize_raw/resolve/win32_resolve all pass a freshly pb_init'd
   * buffer) — so this port's own SCRATCH always starts at O=0 too, no
   * pre-populated-input case to model.
   * CONSERVATIVE BOUND: output length <= input length + 1. Every append
   * either copies a substring already consumed from `path` (a retained
   * segment), or writes a literal ".." that mirrors two dot characters
   * just consumed, or writes ONE separator per retained segment — the
   * single case that can exceed a strict input-length bound is the
   * synthetic end-of-string separator (the `i == len` iteration can
   * inject one separator not present in `path`), bounded at +1.
   * SHORT-CIRCUIT AUDIT (findings-p2.txt cites each by scr_path.c line):
   * the `POPPED` flag below unifies the C's two `continue` statements
   * (scr_path.c ~L125/~L132) with the res->len==0 fall-through into ONE
   * shape (set POPPED, then gate the `..`-append on `!POPPED`) — this is
   * a MEANING-PRESERVING restructuring, not a short-circuit translation
   * choice: `continue` in C's `for` loop still runs the increment, and
   * this port's manual loop increments I unconditionally at the bottom
   * exactly once per iteration either way, so the rewrite changes no
   * observable behaviour. */
  normalizeStringHelper(): number {
    return this.cached("normalizeString", [this.strRef(), I32, I32], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const ALLOW = 1;
      const WIN32 = 2;
      const LEN = 3;
      const SEP = 4;
      const LSL = 5; // last_segment_length
      const LAST_SLASH = 6; // signed, -1 sentinel
      const DOTS = 7;
      const CODE = 8;
      const I = 9;
      const SCRATCH = 10;
      const O = 11; // res->len
      const POPPED = 12; // did the dots==2 branch already pop/reset? (skip the .. append)
      const J = 13;
      const LSI = 14; // last_slash_index
      const PS = 15; // prev_slash
      const SEGSTART = 16;
      const SEGLEN = 17;
      const BREAK_OUTER = 18;
      const TMP = 19;

      const strT = this.strType();

      // LEN = path.length; SEP = win32 ? '\\' : '/'
      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(WIN32);
      c.ifResult(I32);
      c.i32Const(CH_BACKSLASH);
      c.else_();
      c.i32Const(CH_SLASH);
      c.end();
      c.localSet(SEP);
      // last_segment_length=0; last_slash=-1; dots=0; code=0;
      c.i32Const(0);
      c.localSet(LSL);
      c.i32Const(-1);
      c.localSet(LAST_SLASH);
      c.i32Const(0);
      c.localSet(DOTS);
      c.i32Const(0);
      c.localSet(CODE);
      // SCRATCH = new array(LEN+1); O = 0
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(SCRATCH);
      c.i32Const(0);
      c.localSet(O);
      // I = 0
      c.i32Const(0);
      c.localSet(I);

      c.block(); // OUTER_BREAK
      c.loop(); // OUTER_CONTINUE
      c.localGet(I);
      c.localGet(LEN);
      c.i32GtS();
      c.brIf(1); // for (; i <= len; ...) -- stop once i > len

      // if (i < len) code = path[i]; else { if (isSep(code)) break; else code = '/'; }
      c.i32Const(0);
      c.localSet(BREAK_OUTER);
      c.localGet(I);
      c.localGet(LEN);
      c.i32LtS();
      c.ifVoid();
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(CODE);
      c.else_();
      c.localGet(CODE);
      c.localGet(WIN32);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(1);
      c.localSet(BREAK_OUTER);
      c.else_();
      c.i32Const(CH_SLASH);
      c.localSet(CODE);
      c.end();
      c.end();
      c.localGet(BREAK_OUTER);
      c.brIf(1); // break the outer loop (shallow check, not a deep br)

      c.localGet(CODE);
      c.localGet(WIN32);
      c.call(this.isSepHelper());
      c.ifVoid();
      // ── separator branch ──────────────────────────────────────────
      c.localGet(LAST_SLASH);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.i32Eq();
      c.localGet(DOTS);
      c.i32Const(1);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      // NOOP — nothing to do
      c.else_();
      c.localGet(DOTS);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      // ── ".." branch ──────────────────────────────────────────────
      c.i32Const(0);
      c.localSet(POPPED);
      // needsPopOrEmpty = O<2 || lsl!=2 || scratch[O-1]!='.' || scratch[O-2]!='.'
      c.localGet(O);
      c.i32Const(2);
      c.i32LtS();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(LSL);
      c.i32Const(2);
      c.i32Ne();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.i32Const(CH_DOT);
      c.i32Ne();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(2);
      c.i32Sub();
      c.arrayGetU(strT);
      c.i32Const(CH_DOT);
      c.i32Ne();
      c.end();
      c.end();
      c.end();
      c.ifVoid();
      c.localGet(O);
      c.i32Const(2);
      c.i32GtS();
      c.ifVoid();
      // pop the last segment: find the last SEP in scratch[0,O)
      c.i32Const(-1);
      c.localSet(LSI);
      c.localGet(O);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(SCRATCH);
      c.localGet(J);
      c.arrayGetU(strT);
      c.localGet(SEP);
      c.i32Eq();
      c.ifVoid();
      c.localGet(J);
      c.localSet(LSI);
      c.br(2);
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(LSI);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(LSL);
      c.else_();
      c.localGet(LSI);
      c.localSet(O);
      // prev_slash: last SEP in scratch[0, O)
      c.i32Const(-1);
      c.localSet(PS);
      c.localGet(O);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(J);
      c.block();
      c.loop();
      c.localGet(J);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(SCRATCH);
      c.localGet(J);
      c.arrayGetU(strT);
      c.localGet(SEP);
      c.i32Eq();
      c.ifVoid();
      c.localGet(J);
      c.localSet(PS);
      c.br(2);
      c.end();
      c.localGet(J);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(O);
      c.i32Const(1);
      c.i32Sub();
      c.localGet(PS);
      c.i32Sub();
      c.localSet(LSL);
      c.end();
      c.i32Const(1);
      c.localSet(POPPED);
      c.else_();
      c.localGet(O);
      c.i32Const(0);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(O);
      c.i32Const(0);
      c.localSet(LSL);
      c.i32Const(1);
      c.localSet(POPPED);
      c.end();
      c.end();
      c.end(); // end needsPopOrEmpty ifVoid
      c.localGet(POPPED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ALLOW);
      c.ifVoid();
      c.localGet(O);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.localGet(SEP);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.localSet(O);
      c.end();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(SCRATCH);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(2);
      c.i32Add();
      c.localSet(O);
      c.i32Const(2);
      c.localSet(LSL);
      c.end();
      c.end();
      c.else_();
      // ── normal segment branch ──────────────────────────────────────
      c.localGet(LAST_SLASH);
      c.i32Const(1);
      c.i32Add();
      c.localSet(SEGSTART);
      c.localGet(I);
      c.localGet(SEGSTART);
      c.i32Sub();
      c.localSet(SEGLEN);
      c.localGet(O);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.localGet(SEP);
      c.arraySet(strT);
      c.localGet(O);
      c.i32Const(1);
      c.i32Add();
      c.localSet(O);
      c.end();
      c.localGet(SCRATCH);
      c.localGet(O);
      c.localGet(PATH);
      c.localGet(SEGSTART);
      c.localGet(SEGLEN);
      c.arrayCopy(strT, strT);
      c.localGet(O);
      c.localGet(SEGLEN);
      c.i32Add();
      c.localSet(O);
      c.localGet(SEGLEN);
      c.localSet(LSL);
      c.end(); // end IF-C (dots==2 / normal-segment split)
      c.end(); // end IF-B (NOOP-cond split) -- the NOOP arm falls through to here too
      // last_slash = i; dots = 0; -- UNCONDITIONAL tail: runs for the NOOP
      // arm, the dots==2 arm and the normal-segment arm alike (matches the
      // C exactly: this statement sits AFTER the whole if/elif/else chain,
      // not nested inside any one arm — a bug caught and fixed in this
      // same pass, see CP2 findings).
      c.localGet(I);
      c.localSet(LAST_SLASH);
      c.i32Const(0);
      c.localSet(DOTS);
      c.else_(); // IF-A's else: code is NOT a separator
      // code == '.' && dots != -1 ? ++dots : dots = -1
      c.localGet(CODE);
      c.i32Const(CH_DOT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(DOTS);
      c.i32Const(-1);
      c.i32Ne();
      c.ifVoid();
      c.localGet(DOTS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(DOTS);
      c.end();
      c.else_();
      c.i32Const(-1);
      c.localSet(DOTS);
      c.end();
      c.end(); // end isSep(code) ifVoid

      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end(); // end loop
      c.end(); // end block

      // shrink SCRATCH[0, O) into a fresh, exactly-sized result
      c.localGet(O);
      c.arrayNewDefault(strT);
      c.localSet(TMP);
      c.localGet(TMP);
      c.i32Const(0);
      c.localGet(SCRATCH);
      c.i32Const(0);
      c.localGet(O);
      c.arrayCopy(strT, strT);
      c.localGet(TMP);

      this.mb.setBody(
        idx,
        // 3 LEN,4 SEP,5 LSL,6 LAST_SLASH,7 DOTS,8 CODE,9 I,10 SCRATCH,
        // 11 O,12 POPPED,13 J,14 LSI,15 PS,16 SEGSTART,17 SEGLEN,
        // 18 BREAK_OUTER,19 TMP
        [
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          this.strRef(),
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          I32,
          this.strRef(),
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    isSepHelper: (typeof pathInternalsPart)["isSepHelper"];
    normalizeStringHelper: (typeof pathInternalsPart)["normalizeStringHelper"];
  }
}

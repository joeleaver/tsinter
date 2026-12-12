/* PathBuilder part: posix isAbsolute, dirname, extname and basename,
 * and toNamespacedPath (the identity on posix).
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CH_SLASH, CH_DOT } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathPosixComponentsPart = {
  /* ── posix (one-for-one with scr_path_*) ──────────────────────────────── */

  /** `%w.path.isAbsolute(path) -> i32 bool` — scr_path_is_absolute:
   * `path->len > 0 && path->data[0] == '/'`. The right operand INDEXES a
   * buffer (audit: scr_path.c:279) — nested `if`, never `i32.and`. */
  isAbsoluteHelper(): number {
    return this.cached("isAbsolute", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      const PATH = 0;
      const strT = this.strType();
      c.localGet(PATH);
      c.arrayLen();
      c.i32Const(0);
      c.i32GtS();
      c.ifResult(I32);
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.else_();
      c.i32Const(0);
      c.end();
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },

  /** `%w.path.dirname(path) -> str` — scr_path_dirname, byte-for-byte. */
  dirnameHelper(): number {
    return this.cached("dirname", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const LEN = 1;
      const HASROOT = 2;
      const END = 3;
      const MATCHED = 4;
      const I = 5;
      const FOUND = 6;
      const RESULT = 7;
      const strT = this.strType();
      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.localGet(LEN);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.localSet(HASROOT);
      c.i32Const(-1);
      c.localSet(END);
      c.i32Const(1);
      c.localSet(MATCHED);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(1);
      c.i32LtS();
      c.brIf(1);
      c.i32Const(0);
      c.localSet(FOUND);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(MATCHED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.localSet(END);
      c.i32Const(1);
      c.localSet(FOUND);
      c.end();
      c.else_();
      c.i32Const(0);
      c.localSet(MATCHED);
      c.end();
      c.localGet(FOUND);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(HASROOT);
      c.ifVoid();
      c.i32Const(CH_SLASH);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.else_();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.end();
      c.end();
      c.localGet(HASROOT);
      c.ifVoid();
      c.localGet(END);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(CH_SLASH);
      c.i32Const(CH_SLASH);
      c.arrayNewFixed(strT, 2);
      c.return_();
      c.end();
      c.end();
      c.localGet(END);
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(PATH);
      c.i32Const(0);
      c.localGet(END);
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },

  /** `%w.path.extname(path) -> str` — scr_path_extname, byte-for-byte.
   * The final disqualify test (scr_path.c:385-386, audit: all four
   * operands PURE) is a bare `i32.or`/`i32.and` chain, matching the
   * audit's own disposition for that occurrence set. */
  extnameHelper(): number {
    return this.cached("extname", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const LEN = 1;
      const STARTDOT = 2;
      const STARTPART = 3;
      const END = 4;
      const MATCHED = 5;
      const PREDOT = 6;
      const I = 7;
      const CODE = 8;
      const BRK = 9;
      const RESULT = 10;
      const strT = this.strType();
      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.i32Const(-1);
      c.localSet(STARTDOT);
      c.i32Const(0);
      c.localSet(STARTPART);
      c.i32Const(-1);
      c.localSet(END);
      c.i32Const(1);
      c.localSet(MATCHED);
      c.i32Const(0);
      c.localSet(PREDOT);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(CODE);
      c.i32Const(0);
      c.localSet(BRK);
      c.localGet(CODE);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(MATCHED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(STARTPART);
      c.i32Const(1);
      c.localSet(BRK);
      c.end();
      c.else_();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(MATCHED);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(END);
      c.end();
      c.localGet(CODE);
      c.i32Const(CH_DOT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(STARTDOT);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localSet(STARTDOT);
      c.else_();
      c.localGet(PREDOT);
      c.i32Const(1);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(1);
      c.localSet(PREDOT);
      c.end();
      c.end();
      c.else_();
      c.localGet(STARTDOT);
      c.i32Const(-1);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(-1);
      c.localSet(PREDOT);
      c.end();
      c.end();
      c.end();
      c.localGet(BRK);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      // disqualify = start_dot==-1 || end==-1 || pre_dot_state==0 ||
      //   (pre_dot_state==1 && start_dot==end-1 && start_dot==start_part+1)
      // (scr_path.c:385-386 — all four operands PURE per the audit)
      c.localGet(STARTDOT);
      c.i32Const(-1);
      c.i32Eq();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.i32Or();
      c.localGet(PREDOT);
      c.i32Const(0);
      c.i32Eq();
      c.i32Or();
      c.localGet(PREDOT);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(STARTDOT);
      c.localGet(END);
      c.i32Const(1);
      c.i32Sub();
      c.i32Eq();
      c.i32And();
      c.localGet(STARTDOT);
      c.localGet(STARTPART);
      c.i32Const(1);
      c.i32Add();
      c.i32Eq();
      c.i32And();
      c.i32Or();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();
      c.localGet(END);
      c.localGet(STARTDOT);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(PATH);
      c.localGet(STARTDOT);
      c.localGet(END);
      c.localGet(STARTDOT);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      // 1 LEN,2 STARTDOT,3 STARTPART,4 END,5 MATCHED,6 PREDOT,7 I,8 CODE,
      // 9 BRK,10 RESULT
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32, I32, I32, this.strRef()], c.bytes());
      return idx;
    });
  },

  /** `%w.path.basename(path, suffix) -> str` — scr_path_basename. The
   * lowering always supplies BOTH arguments (design §5.2/M-09: the
   * frontend completes an omitted suffix to `str("")`), so this port
   * needs only the 2-ary shape — matching the C's own single entry
   * point (`ScrStr *suffix`, never NULL). */
  basenameHelper(): number {
    return this.cached("basename", [this.strRef(), this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const SUFFIX = 1;
      const LEN = 2;
      const START = 3;
      const END = 4;
      const MATCHED = 5;
      const SUFFIXLEN = 6;
      const HASSUFFIX = 7;
      const EXTIDX = 8;
      const FNSE = 9; // first_non_slash_end
      const I = 10;
      const CODE = 11;
      const BRK = 12;
      const RESULT = 13;
      const strT = this.strType();

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      c.i32Const(0);
      c.localSet(START);
      c.i32Const(-1);
      c.localSet(END);
      c.i32Const(1);
      c.localSet(MATCHED);
      c.localGet(SUFFIX);
      c.arrayLen();
      c.localSet(SUFFIXLEN);
      // hasSuffix = suffix.len > 0 && suffix.len <= path.len (both PURE
      // field-length reads — scr_path.c:309 — bare i32.and is safe)
      c.localGet(SUFFIXLEN);
      c.i32Const(0);
      c.i32GtS();
      c.localGet(SUFFIXLEN);
      c.localGet(LEN);
      c.i32LeS();
      c.i32And();
      c.localSet(HASSUFFIX);

      c.localGet(HASSUFFIX);
      c.ifVoid();
      // suffix.len == path.len && memcmp(...)==0 -> "" (CALL on the
      // right, scr_path.c:310 — nested if mandatory)
      c.localGet(SUFFIXLEN);
      c.localGet(LEN);
      c.i32Eq();
      c.ifVoid();
      c.localGet(PATH);
      c.localGet(SUFFIX);
      c.call(this.deps.strEq());
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();
      c.end();
      c.localGet(SUFFIXLEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(EXTIDX);
      c.i32Const(-1);
      c.localSet(FNSE);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.localSet(CODE);
      c.i32Const(0);
      c.localSet(BRK);
      c.localGet(CODE);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(MATCHED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(START);
      c.i32Const(1);
      c.localSet(BRK);
      c.end();
      c.else_();
      c.localGet(FNSE);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(MATCHED);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(FNSE);
      c.end();
      c.localGet(EXTIDX);
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(CODE);
      c.localGet(SUFFIX);
      c.localGet(EXTIDX);
      c.arrayGetU(strT);
      c.i32Eq();
      c.ifVoid();
      c.localGet(EXTIDX);
      c.i32Const(1);
      c.i32Sub();
      c.localTee(EXTIDX);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(I);
      c.localSet(END);
      c.end();
      c.else_();
      c.i32Const(-1);
      c.localSet(EXTIDX);
      c.localGet(FNSE);
      c.localSet(END);
      c.end(); // closes E (code==suffix[extidx])
      c.end(); // closes D (ext_idx>=0)
      c.end(); // closes A (code=='/' vs else)
      c.localGet(BRK);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(START);
      c.localGet(END);
      c.i32Eq();
      c.ifVoid();
      c.localGet(FNSE);
      c.localSet(END);
      c.else_();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(LEN);
      c.localSet(END);
      c.end();
      c.end();
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(PATH);
      c.localGet(START);
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();

      // no usable suffix: the shorter loop (no ext tracking)
      c.i32Const(-1);
      c.localSet(END);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(1);
      c.i32Const(0);
      c.localSet(BRK);
      c.localGet(PATH);
      c.localGet(I);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifVoid();
      c.localGet(MATCHED);
      c.i32Eqz();
      c.ifVoid();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(START);
      c.i32Const(1);
      c.localSet(BRK);
      c.end();
      c.else_();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.localSet(MATCHED);
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(END);
      c.end();
      c.end();
      c.localGet(BRK);
      c.brIf(1);
      c.localGet(I);
      c.i32Const(1);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(END);
      c.i32Const(-1);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.return_();
      c.end();
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(PATH);
      c.localGet(START);
      c.localGet(END);
      c.localGet(START);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      // 2 LEN,3 START,4 END,5 MATCHED,6 SUFFIXLEN,7 HASSUFFIX,8 EXTIDX,
      // 9 FNSE,10 I,11 CODE,12 BRK,13 RESULT
      this.mb.setBody(
        idx,
        [I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, I32, this.strRef()],
        c.bytes(),
      );
      return idx;
    });
  },

  /** `%w.path.toNamespacedPath(path) -> str` — scr_path_to_namespaced_
   * path: identity on posix (`scr_str_retain(path)`; a GC ref needs no
   * manual retain). */
  toNamespacedPathHelper(): number {
    return this.cached("toNamespacedPath", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    isAbsoluteHelper: (typeof pathPosixComponentsPart)["isAbsoluteHelper"];
    dirnameHelper: (typeof pathPosixComponentsPart)["dirnameHelper"];
    extnameHelper: (typeof pathPosixComponentsPart)["extnameHelper"];
    basenameHelper: (typeof pathPosixComponentsPart)["basenameHelper"];
    toNamespacedPathHelper: (typeof pathPosixComponentsPart)["toNamespacedPathHelper"];
  }
}

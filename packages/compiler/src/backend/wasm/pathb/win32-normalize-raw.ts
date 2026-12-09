/* PathBuilder part: win32 normalize's core (w32NormalizeRaw).
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CH_SLASH, CH_BACKSLASH, CH_DOT, CH_COLON, CH_QUESTION } from "./chars.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../assembler/install-part.js";

export const pathWin32NormalizeRawPart = {
  /** `%w.path.w32NormalizeRaw(path) -> str` — scr_path_w32_normalize_raw,
   * the most intricate function in this file (UNC/device-root parsing,
   * the reserved-name and CVE-2024-36139 guards). Each of the C's
   * `return;` statements becomes a `return_()` here, in the same order,
   * so the control-flow shape stays traceable against the source. `dev`
   * is built as a plain string local wherever it is a slice of `path`
   * (the drive-letter and reserved-name cases) and via a small bounded
   * scratch (len+8: "\\\\", a UNC/device-root component of the input,
   * plus a handful of literal separators/prefixes) only in the UNC
   * cases, which are the only ones that append PIECE BY PIECE. */
  w32NormalizeRawHelper(): number {
    return this.cached("w32NormalizeRaw", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const PATH = 0;
      const LEN = 1;
      const ROOTEND = 2;
      const HASDEV = 3;
      const ISABS = 4;
      const CODE = 5;
      const J = 6;
      const LAST = 7;
      const FPSTART = 8;
      const FPLEN = 9;
      const DEV = 10;
      const CI = 11;
      const PDLEN = 12;
      const DEVSCRATCH = 13;
      const TAIL = 15;
      const NORM = 16;
      const RESULT = 17;
      const INDEX = 18;
      const OUTLEN = 19;
      const POS = 20;
      const strT = this.strType();

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(LEN);
      // len==0 -> "." (scr_path.c:552-555). THE 3D THREE-WAY ORACLE
      // CAUGHT A REAL BUG HERE: this pushed CH_BACKSLASH ('\\') instead
      // of CH_DOT ('.'), so path.win32.normalize("") answered "\\"
      // instead of Node's "." — none of the 9-program differential tier
      // nor the committed path-cases.txt fuzz corpus calls normalize on
      // a bare empty string (the len==1 case right below, "a single
      // FORWARD slash normalizes", is a different branch entirely and
      // was already correct).
      c.localGet(LEN);
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(CH_DOT);
      c.arrayNewFixed(strT, 1);
      c.return_();
      c.end();
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Eq();
      c.ifVoid();
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.i32Const(CH_SLASH);
      c.i32Eq();
      c.ifResult(this.strRef());
      c.i32Const(CH_BACKSLASH);
      c.arrayNewFixed(strT, 1);
      c.else_();
      c.localGet(PATH);
      c.end();
      c.return_();
      c.end();

      c.i32Const(0);
      c.localSet(ROOTEND);
      c.i32Const(0);
      c.localSet(HASDEV);
      c.i32Const(0);
      c.localSet(ISABS);
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.localSet(DEV);
      c.localGet(PATH);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.localSet(CODE);

      c.localGet(CODE);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      // ── possible UNC root ──────────────────────────────────────────
      c.i32Const(1);
      c.localSet(ISABS);
      c.localGet(PATH);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(2);
      c.localSet(J);
      c.i32Const(2);
      c.localSet(LAST);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(J);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.brIf(1);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(J);
      c.localGet(LEN);
      c.i32LtS();
      c.localGet(J);
      c.localGet(LAST);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      c.localGet(LAST);
      c.localSet(FPSTART);
      c.localGet(J);
      c.localGet(LAST);
      c.i32Sub();
      c.localSet(FPLEN);
      c.localGet(J);
      c.localSet(LAST);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(J);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.i32Eqz();
      c.brIf(1);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(J);
      c.localGet(LEN);
      c.i32LtS();
      c.localGet(J);
      c.localGet(LAST);
      c.i32Ne();
      c.i32And();
      c.ifVoid();
      c.localGet(J);
      c.localSet(LAST);
      c.block();
      c.loop();
      c.localGet(J);
      c.localGet(LEN);
      c.i32GeS();
      c.brIf(1);
      c.localGet(PATH);
      c.localGet(J);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.brIf(1);
      c.localGet(J);
      c.i32Const(1);
      c.i32Add();
      c.localSet(J);
      c.br(0);
      c.end();
      c.end();
      c.localGet(J);
      c.localGet(LEN);
      c.i32Eq();
      c.localGet(J);
      c.localGet(LAST);
      c.i32Ne();
      c.i32Or();
      c.ifVoid();
      c.localGet(FPLEN);
      c.i32Const(1);
      c.i32Eq();
      c.localGet(PATH);
      c.localGet(FPSTART);
      c.arrayGetU(strT);
      c.i32Const(CH_DOT);
      c.i32Eq();
      c.localGet(PATH);
      c.localGet(FPSTART);
      c.arrayGetU(strT);
      c.i32Const(CH_QUESTION);
      c.i32Eq();
      c.i32Or();
      c.i32And();
      c.ifVoid();
      // a device root (\\.\ or \\?\)
      c.i32Const(4);
      c.localGet(FPLEN);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(DEVSCRATCH);
      c.localGet(DEVSCRATCH);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEVSCRATCH);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEVSCRATCH);
      c.i32Const(2);
      c.localGet(PATH);
      c.localGet(FPSTART);
      c.localGet(FPLEN);
      c.arrayCopy(strT, strT);
      c.i32Const(2);
      c.localGet(FPLEN);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(DEV);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(DEVSCRATCH);
      c.i32Const(0);
      c.localGet(DEV);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.i32Const(1);
      c.localSet(HASDEV);
      c.i32Const(4);
      c.localSet(ROOTEND);
      c.localGet(PATH);
      c.i32Const(0);
      c.call(this.w32ColonIndexHelper());
      c.localSet(CI);
      c.localGet(CI);
      c.i32Const(4);
      c.i32GeS();
      c.ifVoid();
      c.localGet(CI);
      c.i32Const(1);
      c.i32Add();
      c.i32Const(4);
      c.i32Sub();
      c.localSet(PDLEN);
      c.i32Const(4);
      c.localGet(PDLEN);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(DEVSCRATCH);
      c.localGet(DEVSCRATCH);
      c.i32Const(0);
      c.localGet(PATH);
      c.i32Const(4);
      c.localGet(PDLEN);
      c.arrayCopy(strT, strT);
      c.localGet(DEVSCRATCH);
      c.localGet(PDLEN);
      c.i32Const(1);
      c.i32Sub();
      c.call(this.w32IsReservedHelper());
      c.ifVoid();
      c.i32Const(4);
      c.localGet(PDLEN);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(DEV);
      c.localGet(DEV);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEV);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEV);
      c.i32Const(2);
      c.i32Const(CH_QUESTION);
      c.arraySet(strT);
      c.localGet(DEV);
      c.i32Const(3);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEV);
      c.i32Const(4);
      c.localGet(PATH);
      c.i32Const(4);
      c.localGet(PDLEN);
      c.arrayCopy(strT, strT);
      c.i32Const(4);
      c.localGet(PDLEN);
      c.i32Add();
      c.localSet(ROOTEND);
      c.end();
      c.end();
      c.else_();
      c.localGet(J);
      c.localGet(LEN);
      c.i32Eq();
      c.ifVoid();
      // a UNC root only — normalized, nothing left to process
      // length = 2 ("\\\\") + fp_len + 1 ('\\') + (len-last) + 1 ('\\')
      c.i32Const(4);
      c.localGet(FPLEN);
      c.i32Add();
      c.localGet(LEN);
      c.localGet(LAST);
      c.i32Sub();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.localGet(PATH);
      c.localGet(FPSTART);
      c.localGet(FPLEN);
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.localGet(FPLEN);
      c.i32Add();
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(3);
      c.localGet(FPLEN);
      c.i32Add();
      c.localGet(PATH);
      c.localGet(LAST);
      c.localGet(LEN);
      c.localGet(LAST);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.i32Const(3);
      c.localGet(FPLEN);
      c.i32Add();
      c.localGet(LEN);
      c.localGet(LAST);
      c.i32Sub();
      c.i32Add();
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.return_();
      c.else_();
      // a UNC root with leftovers
      c.i32Const(3);
      c.localGet(FPLEN);
      c.i32Add();
      c.localGet(J);
      c.localGet(LAST);
      c.i32Sub();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(DEVSCRATCH);
      c.localGet(DEVSCRATCH);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEVSCRATCH);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEVSCRATCH);
      c.i32Const(2);
      c.localGet(PATH);
      c.localGet(FPSTART);
      c.localGet(FPLEN);
      c.arrayCopy(strT, strT);
      c.localGet(DEVSCRATCH);
      c.i32Const(2);
      c.localGet(FPLEN);
      c.i32Add();
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(DEVSCRATCH);
      c.i32Const(3);
      c.localGet(FPLEN);
      c.i32Add();
      c.localGet(PATH);
      c.localGet(LAST);
      c.localGet(J);
      c.localGet(LAST);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(DEVSCRATCH);
      c.localSet(DEV);
      c.i32Const(1);
      c.localSet(HASDEV);
      c.localGet(J);
      c.localSet(ROOTEND);
      c.end();
      c.end();
      c.end();
      c.end();
      c.else_();
      c.i32Const(1);
      c.localSet(ROOTEND);
      c.end();
      c.end();
      c.else_();
      // ── not a leading separator: colon-based device/reserved check ──
      c.localGet(PATH);
      c.i32Const(0);
      c.call(this.w32ColonIndexHelper());
      c.localSet(CI);
      c.localGet(CI);
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(CODE);
      c.call(this.w32IsDeviceRootHelper());
      c.localGet(CI);
      c.i32Const(1);
      c.i32Eq();
      c.i32And();
      c.ifVoid();
      c.i32Const(2);
      c.arrayNewDefault(strT);
      c.localSet(DEV);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(PATH);
      c.i32Const(0);
      c.i32Const(2);
      c.arrayCopy(strT, strT);
      c.i32Const(1);
      c.localSet(HASDEV);
      c.i32Const(2);
      c.localSet(ROOTEND);
      // len>2 && is_sep(path[2]) — the right operand INDEXES path[2],
      // unsafe when len<=2 (e.g. the bare "C:" input): nested if, not
      // a bare i32.and (the exact audit-flagged shape, design §5.4).
      c.localGet(LEN);
      c.i32Const(2);
      c.i32GtS();
      c.ifVoid();
      c.localGet(PATH);
      c.i32Const(2);
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.i32Const(1);
      c.localSet(ISABS);
      c.i32Const(3);
      c.localSet(ROOTEND);
      c.end();
      c.end();
      c.else_();
      c.localGet(PATH);
      c.localGet(CI);
      c.call(this.w32IsReservedHelper());
      c.ifVoid();
      c.localGet(CI);
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(DEV);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(PATH);
      c.i32Const(0);
      c.localGet(CI);
      c.i32Const(1);
      c.i32Add();
      c.arrayCopy(strT, strT);
      c.i32Const(1);
      c.localSet(HASDEV);
      c.localGet(CI);
      c.i32Const(1);
      c.i32Add();
      c.localSet(ROOTEND);
      c.end();
      c.end();
      c.end();
      c.end();

      // tail = root_end<len ? normalizeString(path[root_end,len), !is_absolute, true) : ""
      c.i32Const(0);
      c.arrayNewDefault(strT);
      c.localSet(TAIL);
      c.localGet(ROOTEND);
      c.localGet(LEN);
      c.i32LtS();
      c.ifVoid();
      c.localGet(LEN);
      c.localGet(ROOTEND);
      c.i32Sub();
      c.arrayNewDefault(strT);
      c.localSet(NORM);
      c.localGet(NORM);
      c.i32Const(0);
      c.localGet(PATH);
      c.localGet(ROOTEND);
      c.localGet(LEN);
      c.localGet(ROOTEND);
      c.i32Sub();
      c.arrayCopy(strT, strT);
      c.localGet(NORM);
      c.localGet(ISABS);
      c.i32Eqz();
      c.i32Const(1);
      c.call(this.normalizeStringHelper());
      c.localSet(TAIL);
      c.end();

      c.localGet(TAIL);
      c.arrayLen();
      c.i32Eqz();
      c.localGet(ISABS);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.i32Const(1);
      c.arrayNewDefault(strT);
      c.localSet(TAIL);
      c.localGet(TAIL);
      c.i32Const(0);
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.end();
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Const(0);
      c.i32GtS();
      c.ifVoid();
      c.localGet(PATH);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.ifVoid();
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(NORM);
      c.localGet(NORM);
      c.i32Const(0);
      c.localGet(TAIL);
      c.i32Const(0);
      c.localGet(TAIL);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(NORM);
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(NORM);
      c.localSet(TAIL);
      c.end();
      c.end();

      // CVE-2024-36139 guard
      c.localGet(ISABS);
      c.i32Eqz();
      c.localGet(HASDEV);
      c.i32Eqz();
      c.i32And();
      c.ifVoid();
      c.localGet(PATH);
      c.i32Const(0);
      c.call(this.w32ColonIndexHelper());
      c.i32Const(0);
      c.i32GeS();
      c.ifVoid();
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Const(2);
      c.i32GeS();
      c.ifVoid(); // len>=2 guards tail[0]/tail[1] below (audit: nested if)
      c.localGet(TAIL);
      c.i32Const(0);
      c.arrayGetU(strT);
      c.call(this.w32IsDeviceRootHelper());
      c.ifVoid();
      c.localGet(TAIL);
      c.i32Const(1);
      c.arrayGetU(strT);
      c.i32Const(CH_COLON);
      c.i32Eq();
      c.ifVoid();
      c.i32Const(2);
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.localGet(TAIL);
      c.i32Const(0);
      c.localGet(TAIL);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end(); // closes "tail[1]==':'"
      c.end(); // closes "isDeviceRoot(tail[0])"
      c.end(); // closes "tail.len>=2"
      c.localGet(PATH);
      c.i32Const(0);
      c.call(this.w32ColonIndexHelper());
      c.localSet(INDEX);
      c.block();
      c.loop();
      c.localGet(INDEX);
      c.i32Const(-1);
      c.i32Eq();
      c.brIf(1);
      // index==len-1 || is_sep(path[index+1]) — the right operand reads
      // path[index+1], OOB exactly when index==len-1 (audit: nested if,
      // never a bare i32.or, since the left disjunct being true is
      // precisely the case that makes the right unsafe to evaluate).
      c.localGet(INDEX);
      c.localGet(LEN);
      c.i32Const(1);
      c.i32Sub();
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.localGet(PATH);
      c.localGet(INDEX);
      c.i32Const(1);
      c.i32Add();
      c.arrayGetU(strT);
      c.i32Const(1);
      c.call(this.isSepHelper());
      c.end();
      c.ifVoid();
      c.i32Const(2);
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.localGet(TAIL);
      c.i32Const(0);
      c.localGet(TAIL);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();
      c.localGet(PATH);
      c.localGet(INDEX);
      c.i32Const(1);
      c.i32Add();
      c.call(this.w32ColonIndexHelper());
      c.localSet(INDEX);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.end();

      // the reserved-name device-less prefix
      c.localGet(PATH);
      c.i32Const(0);
      c.call(this.w32ColonIndexHelper());
      c.localSet(CI);
      c.localGet(PATH);
      c.localGet(CI);
      c.call(this.w32IsReservedHelper());
      c.ifVoid();
      c.i32Const(2);
      c.localGet(DEV);
      c.arrayLen();
      c.i32Add();
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_DOT);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(DEV);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.i32Const(2);
      c.localGet(DEV);
      c.arrayLen();
      c.i32Add();
      c.localGet(TAIL);
      c.i32Const(0);
      c.localGet(TAIL);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.return_();
      c.end();

      c.localGet(HASDEV);
      c.i32Eqz();
      c.ifResult(this.strRef());
      c.localGet(ISABS);
      c.ifResult(this.strRef());
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Const(1);
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(RESULT);
      c.i32Const(1);
      c.localGet(TAIL);
      c.i32Const(0);
      c.localGet(TAIL);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.else_();
      c.localGet(TAIL);
      c.end();
      c.else_();
      c.localGet(ISABS);
      c.localSet(OUTLEN); // borrow OUTLEN as a plain i32 (0/1) accumulator
      c.localGet(DEV);
      c.arrayLen();
      c.localGet(OUTLEN);
      c.i32Add();
      c.localGet(TAIL);
      c.arrayLen();
      c.i32Add();
      c.arrayNewDefault(strT);
      c.localSet(RESULT);
      c.localGet(RESULT);
      c.i32Const(0);
      c.localGet(DEV);
      c.i32Const(0);
      c.localGet(DEV);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.i32Const(0);
      c.localSet(POS);
      c.localGet(DEV);
      c.arrayLen();
      c.localSet(POS);
      c.localGet(ISABS);
      c.ifVoid();
      c.localGet(RESULT);
      c.localGet(POS);
      c.i32Const(CH_BACKSLASH);
      c.arraySet(strT);
      c.localGet(POS);
      c.i32Const(1);
      c.i32Add();
      c.localSet(POS);
      c.end();
      c.localGet(RESULT);
      c.localGet(POS);
      c.localGet(TAIL);
      c.i32Const(0);
      c.localGet(TAIL);
      c.arrayLen();
      c.arrayCopy(strT, strT);
      c.localGet(RESULT);
      c.end();

      this.mb.setBody(
        idx,
        [
          I32, // 1 LEN
          I32, // 2 ROOTEND
          I32, // 3 HASDEV
          I32, // 4 ISABS
          I32, // 5 CODE
          I32, // 6 J
          I32, // 7 LAST
          I32, // 8 FPSTART
          I32, // 9 FPLEN
          this.strRef(), // 10 DEV
          I32, // 11 CI
          I32, // 12 PDLEN
          this.strRef(), // 13 DEVSCRATCH
          I32, // 14 DEVO (unused directly; kept for index-plan parity)
          this.strRef(), // 15 TAIL
          this.strRef(), // 16 NORM
          this.strRef(), // 17 RESULT
          I32, // 18 INDEX
          I32, // 19 OUTLEN
          I32, // 20 POS
        ],
        c.bytes(),
      );
      return idx;
    });
  },
} satisfies ThisType<PathBuilder> & PartMethods;

declare module "../path.js" {
  interface PathBuilder {
    w32NormalizeRawHelper: (typeof pathWin32NormalizeRawPart)["w32NormalizeRawHelper"];
  }
}

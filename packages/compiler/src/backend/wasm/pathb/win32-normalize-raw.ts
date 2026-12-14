/* PathBuilder part: win32 normalize's core (w32NormalizeRaw).
 *
 * w32NormalizeRawHelper holds the locals and runs the body's steps in order;
 * each step's emitter lives in win32-normalize-rawb/ (prelude: the short
 * inputs and the root state; unc-root and device-root: the root; tail: the
 * normalized tail; guards: the CVE-2024-36139 and reserved-name returns;
 * finish: the joined result) and reads the shared state from one
 * Win32NormalizeRawFrame (win32-normalize-rawb/frame.ts).
 *
 * Installed on PathBuilder.prototype by installPart (path.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { Win32NormalizeRawFrame } from "./win32-normalize-rawb/frame.js";
import { emitShortPath, emitRootReset } from "./win32-normalize-rawb/prelude.js";
import { emitSepLedScan, emitUncRoot } from "./win32-normalize-rawb/unc-root.js";
import { emitDeviceRoot, emitColonRoot } from "./win32-normalize-rawb/device-root.js";
import { emitNormalizeTail, emitTailFixups } from "./win32-normalize-rawb/tail.js";
import { emitCveGuard, emitReservedPrefix } from "./win32-normalize-rawb/guards.js";
import { emitJoinResult } from "./win32-normalize-rawb/finish.js";
import type { PathBuilder } from "../path.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const pathWin32NormalizeRawPart = {
  /** `%w.path.w32NormalizeRaw(path) -> str` — scr_path_w32_normalize_raw,
   * the most intricate function in this file (UNC/device-root parsing,
   * the reserved-name and CVE-2024-36139 guards). Each of the C's
   * `return;` statements becomes a `return_()` in the steps, in the same order,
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
      const f: Win32NormalizeRawFrame = {
        c, strT, PATH, LEN, ROOTEND, HASDEV, ISABS, CODE, J, LAST, FPSTART, FPLEN, DEV, CI, PDLEN, DEVSCRATCH, TAIL,
        NORM, RESULT, INDEX, OUTLEN, POS,
      };

      emitShortPath.call(this, f);
      emitRootReset.call(this, f);
      emitSepLedScan.call(this, f);
      emitDeviceRoot.call(this, f);
      emitUncRoot.call(this, f);
      emitColonRoot.call(this, f);
      emitNormalizeTail.call(this, f);
      emitTailFixups.call(this, f);
      emitCveGuard.call(this, f);
      emitReservedPrefix.call(this, f);
      emitJoinResult.call(this, f);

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

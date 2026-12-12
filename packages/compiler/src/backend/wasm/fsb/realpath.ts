/* FsBuilder part: realpathSync and realpathSync.native (op 4).
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { OP_TABLE } from "./tables.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsRealpathPart = {
  /** `%w.fs.realpathSync(path) -> str` (op 4) — B-3/B-4/E-P5-2: the ONE op
   * whose error path is a HOST FACT (the argument resolved — symlinks
   * replaced, `.` dropped, `..` applied, relative absolutized — then
   * truncated at the first failing component under ENOENT, or reported
   * WHOLE under ENOTDIR), never `pathALocal`. THE WIRE PROTOCOL: the
   * brief's own abi.ts line originally read "ON FAILURE returns -errno
   * AND WRITES THE ERROR PATH INTO SLOT B (length in `y`)" — but `y` is
   * an INPUT-only fsCall parameter (a host import cannot mutate a
   * module-owned local through it), so a length literally riding `y`
   * back to the module was not mechanically possible; `fsCall` returns
   * exactly one i32. RULED (INC-26 P5 3C-2, brief-p5-delta-3c.txt
   * 0c29d591, over this file's own first NUL-terminated draft): a u16
   * LENGTH PREFIX — the OVERSHOOT-RETRY mechanism stays exactly what
   * `buildReadLengthOp` already has ("the answer exceeds capacity,
   * nothing is written, the true length comes back positive, retry"),
   * covering the FAILURE case too (the host returns the NEEDED size —
   * prefix unit included — as a positive overshoot signal, indistinguish-
   * able at that moment from an oversized SUCCESS answer, until CAP is
   * sufficient); but ONCE THE HOST COMMITS to failure (status<0), slot B
   * holds the error path's own u16 CODE-UNIT COUNT at its base, then the
   * UTF-16 payload at base+2 — read via `emitReadLengthPrefixedStrAt`
   * below (no scan loop, no content assumption), never `pathALocal` the
   * way every other op's message does. */
  realpathSyncHelper(): number {
    return this.buildRealpath(false);
  },

  /** `%w.fs.realpathNative(path) -> str` — fs.promises.realpath, which Node
   * serves with the native realpath(3) rather than realpathSync's JS lstat
   * walk: the same resolution (host op 4), but a failure names syscall
   * `realpath` and the path AS GIVEN (`ENOENT: no such file or directory,
   * realpath '<path>'`), and the empty path fails with ENOENT instead of
   * resolving to the working directory. */
  realpathNativeHelper(): number {
    return this.buildRealpath(true);
  },

  buildRealpath(native: boolean): number {
    return this.cached(native ? "realpathNative" : "realpathSync", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", (c2) => c2.refNull(this.strType()));
      const PATH = 0;
      const A_LEN = 1;
      const A_BASE = 2;
      const B_BASE = 3;
      const CAP = 4;
      const STATUS = 5;
      const RESULT = 6;
      const I = 7;
      const MATCHED = 8;
      const N = 9;
      const ELEN = 10;
      const PBASE = 11;

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      c.i32Const(64);
      c.localSet(CAP);
      if (native) {
        // realpath(3) of "" is ENOENT (code 1).
        c.localGet(A_LEN);
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(-1);
        c.localSet(STATUS);
        this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, "realpath", "one", {});
        c.refNull(this.strType());
        c.return_();
        c.end();
      }

      // B_OUTER { B_MIDDLE { L_RETRY { ...; brIf(2) on a COMMITTED failure
      // (status<0 — the host only returns this once CAP already covered
      // the error path's own u16 length prefix PLUS its payload, so slot
      // B is ready to read); brIf(1) on a committed success (0<=status<=
      // CAP); else status was an OVERSHOOT SIGNAL (status>CAP, success OR
      // failure alike, the host has written NOTHING yet) — retry with
      // that much room } } — EXACTLY buildReadLengthOp's own shape; only
      // the FAILURE payload source differs (slot B's length-prefixed
      // form, never `pathALocal`). */
      c.block(); // B_OUTER
      c.block(); // B_MIDDLE
      c.loop(); // L_RETRY
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.localGet(CAP);
        c.i32Const(2);
        c.i32Mul();
        c.i32Add();
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(A_BASE);
      c.localGet(PATH);
      c.localGet(A_BASE);
      c.call(this.stageStrUtf16AtHelper());
      c.drop();
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.i32Const(2);
      c.i32Mul();
      this.emitRoundUp2(c);
      c.i32Add();
      c.localSet(B_BASE);
      c.i32Const(4); // op
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.localGet(CAP);
      c.i32Const(0); // x unused
      c.i32Const(0); // y unused (see the wire-protocol note above)
      c.call(this.deps.fsCallFunc(4));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(2); // committed failure -> past B_MIDDLE and B_OUTER
      c.localGet(STATUS);
      c.localGet(CAP);
      c.i32LeS();
      c.brIf(1); // committed success (fits) -> past the loop only
      c.localGet(STATUS);
      c.localSet(CAP); // overshoot signal (either eventual outcome) -> retry
      c.br(0);
      c.end(); // L_RETRY
      c.end(); // B_MIDDLE (reached via brIf(1), success)
      this.emitReadStrAt(c, B_BASE, STATUS, RESULT, I);
      c.end(); // B_OUTER (fallthrough from success, OR via brIf(2) failure)

      c.localGet(STATUS);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(this.strRef());
      c.localGet(RESULT);
      c.else_();
      // FAILURE: slot B holds a u16 code-unit COUNT at its base, then the
      // error path's own UTF-16 payload at base+2 (3C-2's ruling) — read
      // it back instead of PATH.
      if (native) {
        this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, "realpath", "one", {});
      } else {
        this.emitReadLengthPrefixedStrAt(c, B_BASE, RESULT, ELEN, PBASE, I);
        const op4Entry = OP_TABLE.find((e) => e.op === 4)!; // never a duplicated literal — OP_TABLE is the ONE source fs-errno-rows.test.ts's own cross-check reads
        this.emitThrowFromStatus(c, STATUS, RESULT, MATCHED, N, op4Entry.syscall, "one", op4Entry.codeOverrides);
      }
      c.refNull(this.strType());
      c.end();

      // locals 1..11: A_LEN,A_BASE,B_BASE,CAP,STATUS (I32×5), RESULT
      // (strRef), I,MATCHED,N,ELEN,PBASE (I32×5) — PATH (local 0) is the
      // param.
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, this.strRef(), I32, I32, I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    realpathSyncHelper: (typeof fsRealpathPart)["realpathSyncHelper"];
    realpathNativeHelper: (typeof fsRealpathPart)["realpathNativeHelper"];
    buildRealpath: (typeof fsRealpathPart)["buildRealpath"];
  }
}

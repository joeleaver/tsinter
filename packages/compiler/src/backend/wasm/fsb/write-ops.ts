/* FsBuilder part: the write-shaped ops: writeFileSync (op 9, with a mode,
 * exclusive, as bytes) and appendFileSync (op 10).
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsWriteOpsPart = {
  /* ── write-shaped ops: writeFileSync (op 9), appendFileSync (op 10) ──── */

  /** `%w.fs.<name>(path, content) -> void` — the TWO-SLOT staging: slot A
   * (path) at the cursor, slot B (content) at
   * `cursor + roundUp(aLenBytes, 2)`, ONE `ensureCapacity` for the
   * combined size, neither slot moves the cursor. */
  /** `hasMode` (P5, writeFileModeSync only): a THIRD, real I32 param
   * (mode), forwarded as `x` instead of P4's hardcoded inert 0 — abi.ts's
   * own op-9 doc already names `mode=x`; P4's writeFileSync just never
   * had a caller needing a real value. */
  /** `y` (op 9 only): the flag bits the host reads — bit 0 is the bytes
   * payload (writeFileSyncBytes' own), bit 1 the EXCLUSIVE create
   * (flag "wx": O_CREAT|O_EXCL, EEXIST when the path exists). */
  buildWriteOp(name: string, op: number, defaultSyscall: string, hasMode = false, y = 0): number {
    return this.cached(name, hasMode ? [this.strRef(), this.strRef(), I32] : [this.strRef(), this.strRef()], [], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", () => {});
      const PATH = 0;
      const CONTENT = 1;
      const MODE = 2; // only meaningful when hasMode
      const base = hasMode ? 3 : 2;
      const A_LEN = base;
      const A_BASE = base + 1;
      const B_LEN = base + 2;
      const B_BASE = base + 3;
      const STATUS = base + 4;
      const MATCHED = base + 5;
      const N = base + 6;

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      c.localGet(CONTENT);
      c.arrayLen();
      c.localSet(B_LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.localGet(B_LEN);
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
      c.localGet(CONTENT);
      c.localGet(B_BASE);
      c.call(this.stageStrUtf16AtHelper());
      c.drop();
      c.i32Const(op);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.localGet(B_LEN);
      if (hasMode) {
        // delta-3db d7e1c3db, B-1 (rev-26 3D read, BLOCKING): x rides
        // mode+1, NEVER the raw mode — x===0 already means "absent" for
        // every mode-less key sharing this op row, so an UNBIASED x
        // would make an explicit, representable mode 0 indistinguishable
        // from "no mode" (board #142's collision rebuilt on x; measured
        // before choosing the unbiased form: Node's own {mode:0} is a
        // REAL, different mode — EACCES on the SAME process's own
        // immediate re-read). x=0 stays "absent" (the mode-less keys'
        // own unchanged literal); x=1 is mode 0; x=N+1 is mode N.
        c.localGet(MODE);
        c.i32Const(1);
        c.i32Add(); // x: mode + 1
      } else {
        c.i32Const(0);
      }
      c.i32Const(y); // y: the flag bits (0 but for writeFileExclModeSync)
      c.call(this.deps.fsCallFunc(op));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, defaultSyscall, "one", {});
      c.end();

      // Seven locals beyond the params either way (A_LEN..N) — hasMode
      // only shifts WHERE they start (base=3 vs base=2), never the count.
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },

  writeFileSyncHelper(): number {
    return this.buildWriteOp("writeFileSync", 9, "open");
  },

  /** writeFileModeSync (op 9, a real mode) — P5's own key. */
  writeFileModeSyncHelper(): number {
    return this.buildWriteOp("writeFileModeSync", 9, "open", true);
  },

  /** writeFileExclModeSync (op 9, flag "wx"): a real mode (Node's 0o666
   * when the options omit it) and y's exclusive-create bit. */
  writeFileExclModeSyncHelper(): number {
    return this.buildWriteOp("writeFileExclModeSync", 9, "open", true, 2);
  },

  /** `%w.fs.writeFileSyncBytes(path, bytes) -> void` (op 9, SAME row as
   * writeFileSync — the content slot carries RAW BYTES, never UTF-16).
   * `buildWriteOp`'s own two-slot staging, with `emitWriteBytesAt`
   * replacing the content's `stageStrUtf16AtHelper` call — THE FIRST BYTE
   * PAYLOAD IN SLOT B (P4's own R-3 axis). ERRATUM E-P5-4
   * (des/ERRATA-design-v7-p3.txt): `emitRoundUp2` is NOT exercised by
   * this payload — it only ever rounds slot A's own byte length (code
   * units × 2, unconditionally even), an identity on every input. */
  writeFileSyncBytesHelper(): number {
    return this.cached("writeFileSyncBytes", [this.strRef(), this.deps.bytesRef()], [], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", () => {});
      const PATH = 0;
      const CONTENT = 1;
      const A_LEN = 2;
      const A_BASE = 3;
      const B_LEN = 4;
      const B_BASE = 5;
      const STATUS = 6;
      const MATCHED = 7;
      const N = 8;
      const I = 9;

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      c.localGet(CONTENT);
      c.call(this.deps.bytesLength());
      c.i32TruncF64U();
      c.localSet(B_LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.localGet(B_LEN); // bytes, no ×2 (a byte-payload slot needs no
        c.i32Add(); // stricter alignment than 1, abi.ts)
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
      this.emitWriteBytesAt(c, CONTENT, B_BASE, B_LEN, I);
      c.i32Const(9); // op
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.localGet(B_LEN);
      c.i32Const(0); // x: mode — NOT free on op 9 (writeFileModeSync
      // already spends it), so the bytes flag CANNOT ride x here
      // (delta-3d a3c02af9's correction to this pass's own proposal).
      c.i32Const(1); // y: 1 = the BYTES flag (op 9's own y is the inert
      // 0 everywhere else) — the host's op-9 case branches on y to read
      // slot B as RAW BYTES (bLen in bytes, no ×2) instead of UTF-16 CODE
      // UNITS; writeFileSync/writeFileModeSync/fsp.writeFile all keep
      // y=0 (their own text-key row asserts it, ruling (3)).
      c.call(this.deps.fsCallFunc(9));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, "open", "one", {});
      c.end();

      // locals 2..9: A_LEN,A_BASE,B_LEN,B_BASE,STATUS,MATCHED,N,I (I32×8).
      this.mb.setBody(idx, [I32, I32, I32, I32, I32, I32, I32, I32], c.bytes());
    });
  },

  appendFileSyncHelper(): number {
    return this.buildWriteOp("appendFileSync", 10, "open");
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    buildWriteOp: (typeof fsWriteOpsPart)["buildWriteOp"];
    writeFileSyncHelper: (typeof fsWriteOpsPart)["writeFileSyncHelper"];
    writeFileModeSyncHelper: (typeof fsWriteOpsPart)["writeFileModeSyncHelper"];
    writeFileExclModeSyncHelper: (typeof fsWriteOpsPart)["writeFileExclModeSyncHelper"];
    writeFileSyncBytesHelper: (typeof fsWriteOpsPart)["writeFileSyncBytesHelper"];
    appendFileSyncHelper: (typeof fsWriteOpsPart)["appendFileSyncHelper"];
  }
}

/* FsBuilder part: the synchronous fd ops: fsyncSync (op 28), openSync
 * (op 21), closeSync (op 18), readSync (op 6), readFdSync (op 5) and
 * readFdSyncBytes.
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsFdSyncPart = {
  /** `%w.fs.fsyncSync(fd) -> void` (op 28, y = 0): shape "no". */
  fsyncSyncHelper(): number {
    return this.cached("fsyncSync", [I32], [], (idx) => {
      const c = new Code();
      const FD = 0;
      const STATUS = 1;
      const MATCHED = 2;
      const N = 3;
      c.i32Const(28);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(FD);
      c.i32Const(0);
      c.call(this.deps.fsCallFunc(28));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitThrowFromStatus(c, STATUS, FD, MATCHED, N, "fsync", "no", {});
      c.end();
      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },

  /* ── HANDLE-SHAPED / fd-based ops (P5): open (21), close (18), read (6),
   * readFd ENCODED (5), readFdSyncBytes's two internal stages (22, 23) ─── */

  /** `%w.fs.openSync(path, flagsInt) -> f64` (op 21). `flagsInt` is
   * CONVERTED FROM THE FLAGS STRING AT THE CALL SITE (accessSync's own
   * "never inside this file" precedent) — Node's own flag strings ('r',
   * 'w', 'wx', 'a', ...) map to a small fixed POSIX-flags integer set,
   * looked up at COMPILE TIME since every corpus use is a literal (an
   * unrecognized literal, e.g. "zz", is the call site's own compile-time-
   * known ERR_INVALID_ARG_VALUE throw, 1640's own row). `y` (mode) is
   * ALWAYS the compile-time constant 0o666 — validate.ts's own [STRING,
   * STRING] signature carries no mode argument, so this tier's openSync
   * never takes one, matching Node's own default. On success, STATUS
   * (>=0) IS the fd, returned as f64 directly — no retry loop (open never
   * "retries for more room", it either gets an fd or an errno). */
  openSyncHelper(withMode = false): number {
    return this.cached(withMode ? "openSyncMode" : "openSync", withMode ? [this.strRef(), I32, I32] : [this.strRef(), I32], [{ kind: "f64" }], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", (c2) => c2.f64Const(-1));
      const PATH = 0;
      const FLAGS = 1;
      const o = withMode ? 1 : 0; // openSyncMode's third param: the mode
      const A_LEN = 2 + o;
      const A_BASE = 3 + o;
      const STATUS = 4 + o;
      const MATCHED = 5 + o;
      const N = 6 + o;

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(A_BASE);
      c.localGet(PATH);
      c.localGet(A_BASE);
      c.call(this.stageStrUtf16AtHelper());
      c.drop();
      c.i32Const(21);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.i32Const(0); // bPtr unused
      c.i32Const(0); // bLen unused
      c.localGet(FLAGS); // x: flags
      if (withMode) c.localGet(2); // y: the program's mode
      else c.i32Const(0o666); // y: mode (Node's default)
      c.call(this.deps.fsCallFunc(21));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult({ kind: "f64" });
      this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, "open", "one", {});
      c.f64Const(0); // placeholder, never read (emitPendingCheck branches first)
      c.else_();
      c.localGet(STATUS);
      c.f64ConvertI32S();
      c.end();

      this.mb.setBody(idx, [I32, I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.fs.closeSync(fd) -> void` (op 18) — fd-only, no path, shape
   * "no" (EBADF carries no path, measured). */
  closeSyncHelper(): number {
    return this.cached("closeSync", [I32], [], (idx) => {
      const c = new Code();
      const FD = 0;
      const STATUS = 1;
      const MATCHED = 2;
      const N = 3;

      c.i32Const(18);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(FD); // x: fd
      c.i32Const(0); // y unused
      c.call(this.deps.fsCallFunc(18));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifVoid();
      this.emitThrowFromStatus(c, STATUS, FD /* unused, shape "no" never reads it */, MATCHED, N, "close", "no", {});
      c.end();

      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },

  /** `%w.fs.readSync(fd, offset, length) -> f64` (op 6) — reads INTO the
   * shared staging region at slot B (aPtr/aLen unused — no path), NOT
   * into the caller's own BYTES_U8 buffer: copying the staged bytes into
   * the program's buffer at `offset` needs `this.bytesB` (emitter.ts's
   * own dependency, unavailable inside fs.ts — FsDeps carries no bytes-
   * array surface, by design, matching the "code.ts is not PERMIT" split:
   * this file stays the fsCall/errno-table specialist). The CALL SITE
   * (emitter.ts's own dispatch arm) does the copy, using `stageCursor()`
   * directly (the SAME global this helper reads B_BASE from — see the
   * dispatch arm's own comment for why the value is still valid there:
   * nothing re-stages between this call returning and the copy loop
   * running). Returns the byte COUNT on success (`status`, f64), throws
   * internally on failure (shape "no" — EBADF carries no path). */
  readSyncHelper(): number {
    return this.cached("readSync", [I32, I32], [{ kind: "f64" }], (idx) => {
      const c = new Code();
      const FD = 0;
      const LENGTH = 1;
      const B_BASE = 2;
      const STATUS = 3;
      const MATCHED = 4;
      const N = 5;

      this.deps.ensureCapacity(c, () => {
        c.localGet(LENGTH);
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(B_BASE);
      c.i32Const(6);
      c.i32Const(0); // aPtr unused
      c.i32Const(0); // aLen unused
      c.localGet(B_BASE);
      c.localGet(LENGTH); // bLen: capacity offered
      c.localGet(FD); // x: fd
      c.i32Const(0); // y unused
      c.call(this.deps.fsCallFunc(6));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult({ kind: "f64" });
      this.emitThrowFromStatus(c, STATUS, FD, MATCHED, N, "read", "no", {});
      c.f64Const(0);
      c.else_();
      c.localGet(STATUS);
      c.f64ConvertI32S();
      c.end();

      this.mb.setBody(idx, [I32, I32, I32, I32], c.bytes());
    });
  },

  /** `%w.fs.readFdSync(fd, enc) -> str` (op 5, ENCODED form only — design
   * §2: syscall is ALWAYS `read`). `enc` is evaluated at the call site
   * for JS-exact side-effect order and otherwise ignored here (this
   * tier's own single-encoding stance, `readFileSync`'s own args[1]
   * precedent) — the DECODE itself is `emitReadStrAt`'s ordinary UTF-16
   * path (P5's own scope: the corpus's own readFdSync use is UTF-16-
   * compatible content; a non-UTF-16-safe encoding is out of tier). Uses
   * `buildReadLengthOp`'s own retry contract (aPtr/aLen unused — no path;
   * `x`=fd). */
  readFdSyncHelper(): number {
    return this.cached("readFdSync", [I32], [this.strRef()], (idx) => {
      const c = new Code();
      const FD = 0;
      const B_BASE = 1;
      const CAP = 2;
      const STATUS = 3;
      const RESULT = 4;
      const I = 5;
      const MATCHED = 6;
      const N = 7;

      c.i32Const(64);
      c.localSet(CAP);
      c.block(); // B_OUTER
      c.block(); // B_MIDDLE
      c.loop(); // L_RETRY
      this.deps.ensureCapacity(c, () => {
        c.localGet(CAP);
        c.i32Const(2);
        c.i32Mul();
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(B_BASE);
      c.i32Const(5);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(B_BASE);
      c.localGet(CAP);
      c.localGet(FD); // x: fd
      c.i32Const(0);
      c.call(this.deps.fsCallFunc(5));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(2);
      c.localGet(STATUS);
      c.localGet(CAP);
      c.i32LeS();
      c.brIf(1);
      c.localGet(STATUS);
      c.localSet(CAP);
      c.br(0);
      c.end(); // L_RETRY
      c.end(); // B_MIDDLE
      this.emitReadStrAt(c, B_BASE, STATUS, RESULT, I);
      c.end(); // B_OUTER

      c.localGet(STATUS);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(this.strRef());
      c.localGet(RESULT);
      c.else_();
      this.emitThrowFromStatus(c, STATUS, FD, MATCHED, N, "read", "no", {});
      c.refNull(this.strType());
      c.end();

      // locals 1..7: B_BASE,CAP,STATUS (I32×3), RESULT (strRef),
      // I,MATCHED,N (I32×3).
      this.mb.setBody(idx, [I32, I32, I32, this.strRef(), I32, I32, I32], c.bytes());
    });
  },

  /** `%w.fs.readFdSyncBytes(fd) -> bytes(u8)` — readFdSyncBytes's TWO
   * INTERNAL STAGES, ONE combined wasm function (design: "22 then 23,
   * reporting the FAILING stage's own literal"): op 22 (`fstatFd`)
   * answers the byte SIZE to allocate; op 23 (`readFdInto`) does the
   * actual read into the shared staging region, then `emitReadBytesAt`
   * builds the final array — matching every other op's own "one fs.ts
   * helper, one call site" shape (a SEPARATE stage-1-then-stage-2 split
   * across TWO named wasm functions would need the call site to
   * distinguish "genuine failure" from "a real size of 0" from stage 1's
   * OWN f64 return alone, which it cannot: `emitThrowFromStatus` writes
   * the pending cell but still returns a PLACEHOLDER value indistinguish-
   * able from a legitimate 0 — so BOTH stages' `STATUS` checks must
   * happen HERE, before either placeholder substitution, never at a
   * caller working from a return value only). Each stage throws citing
   * its OWN syscall literal (`fstat`/`read`) if IT fails; stage 2 never
   * runs if stage 1 already failed. */
  readFdSyncBytesHelper(): number {
    return this.cached("readFdSyncBytes", [I32], [this.deps.bytesRef()], (idx) => {
      const c = new Code();
      const FD = 0;
      const SIZE = 1;
      const B_BASE = 2;
      const STATUS = 3;
      const MATCHED = 4;
      const N = 5;
      const RESULT = 6;
      const I = 7;

      // Stage 1: op 22 (fstatFd) -> SIZE, or failure (reports `fstat`).
      c.i32Const(22);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(FD);
      c.i32Const(0);
      c.call(this.deps.fsCallFunc(22));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult(this.deps.bytesRef());
      this.emitThrowFromStatus(c, STATUS, FD, MATCHED, N, "fstat", "no", {});
      c.refNull(this.deps.bytesType());
      c.else_();
      // Stage 2: op 23 (readFdInto), capacity = stage 1's own SIZE.
      c.localGet(STATUS);
      c.localSet(SIZE);
      this.deps.ensureCapacity(c, () => {
        c.localGet(SIZE);
      });
      c.globalGet(this.deps.stageCursor());
      c.localSet(B_BASE);
      c.i32Const(23);
      c.i32Const(0);
      c.i32Const(0);
      c.localGet(B_BASE);
      c.localGet(SIZE);
      c.localGet(FD);
      c.i32Const(0);
      c.call(this.deps.fsCallFunc(23));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.ifResult(this.deps.bytesRef());
      this.emitThrowFromStatus(c, STATUS, FD, MATCHED, N, "read", "no", {});
      c.refNull(this.deps.bytesType());
      c.else_();
      this.emitReadBytesAt(c, B_BASE, STATUS, RESULT, I);
      c.localGet(RESULT);
      c.end();
      c.end();

      this.mb.setBody(idx, [I32, I32, I32, I32, I32, this.deps.bytesRef(), I32], c.bytes());
    });
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    fsyncSyncHelper: (typeof fsFdSyncPart)["fsyncSyncHelper"];
    openSyncHelper: (typeof fsFdSyncPart)["openSyncHelper"];
    closeSyncHelper: (typeof fsFdSyncPart)["closeSyncHelper"];
    readSyncHelper: (typeof fsFdSyncPart)["readSyncHelper"];
    readFdSyncHelper: (typeof fsFdSyncPart)["readFdSyncHelper"];
    readFdSyncBytesHelper: (typeof fsFdSyncPart)["readFdSyncBytesHelper"];
  }
}

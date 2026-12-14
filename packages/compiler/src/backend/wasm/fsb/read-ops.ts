/* FsBuilder part: the read-length ops: readFileSync (op 1, as a string
 * and as bytes), readdirSync (op 2), mkdtempSync (op 3) and
 * readlinkSync (op 34).
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { FsCodeOverrides } from "./tables.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsReadOpsPart = {
  /* ── read-length ops: readFileSync (op 1), readdirSync (op 2, raw JSON
   * string — the emitter's OWN arm parses it), mkdtempSync (op 3) ────── */

  /** `%w.fs.<name>(path) -> str` for a LENGTH-RETURNING op. `needsXXXXXX`
   * builds mkdtemp's own TEMPLATE (prefix + "XXXXXX") BEFORE staging —
   * the SAME string is then what appears in a failure message, for free
   * (trap (c)'s own fix). Stages the (possibly templated) path at the
   * cursor, offers a modest initial output capacity at slot B (design
   * §2.6's "modest stack buffer, pay a second call only on long values"),
   * retries with the host's own reported length on an under-sized answer
   * (hostStr's retry contract, reused verbatim), and on failure renders
   * the error and returns a null placeholder (never read — the caller's
   * `emitPendingCheck()` branches away first).
   *
   * BLOCK STRUCTURE (verified by hand, no branch ever crosses an `if`):
   * B_OUTER { B_MIDDLE { L_RETRY { ...; brIf(2) on failure (skips BOTH
   * B_MIDDLE and B_OUTER's bodies, landing right after B_OUTER's own
   * `end`); brIf(1) on a sized fit (skips the loop only, landing right
   * after B_MIDDLE's `end`, BEFORE the result-building code); else set
   * CAP and br(0) to retry } } ; <build RESULT — success path only,
   * reached by falling through after brIf(1)> } ; <STATUS check again,
   * decides RESULT vs throw — reached by EITHER convergence>. */
  buildReadLengthOp(name: string, op: number, defaultSyscall: string, codeOverrides: FsCodeOverrides, needsXXXXXX: boolean, xFlag = 0): number {
    return this.cached(name, [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, name === "mkdtempSync" ? "prefix" : "path", (c2) => c2.refNull(this.strType()));
      const PATH = 0;
      const STAGE_STR = 1;
      const A_LEN = 2;
      const A_BASE = 3;
      const B_BASE = 4;
      const CAP = 5;
      const STATUS = 6;
      const RESULT = 7;
      const I = 8;
      const MATCHED = 9;
      const N = 10;

      if (needsXXXXXX) {
        c.localGet(PATH);
        this.deps.pushStrLit(c, "XXXXXX");
        c.call(this.deps.concat());
        c.localSet(STAGE_STR);
      } else {
        c.localGet(PATH);
        c.localSet(STAGE_STR);
      }
      c.localGet(STAGE_STR);
      c.arrayLen();
      c.localSet(A_LEN);
      c.i32Const(64);
      c.localSet(CAP);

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
      c.localGet(STAGE_STR);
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
      c.i32Const(op);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.localGet(CAP);
      c.i32Const(xFlag); // x: 0 for readFileSync/mkdtempSync/readdirSync; 1 for readdirTypesSync (D-6/D-8, ruling 3) — readdirTypesSync is a SECOND key on THIS SAME op-2 row, never a new op; the default stays 0 so it is a DELIBERATE literal here, not an uninitialized one (a forced-host row asserts ops 1/3 still send x=0, §9)
      c.i32Const(0); // y unused by every op that reaches this helper
      c.call(this.deps.fsCallFunc(op));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32LtS();
      c.brIf(2); // failure -> past B_MIDDLE and B_OUTER
      c.localGet(STATUS);
      c.localGet(CAP);
      c.i32LeS();
      c.brIf(1); // fits -> past the loop only
      c.localGet(STATUS);
      c.localSet(CAP);
      c.br(0); // retry
      c.end(); // L_RETRY
      c.end(); // B_MIDDLE (reached via brIf(1))
      // success-only: build RESULT from slot B
      this.emitReadStrAt(c, B_BASE, STATUS, RESULT, I);
      c.end(); // B_OUTER (reached by falling through above, OR via brIf(2))

      c.localGet(STATUS);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(this.strRef());
      c.localGet(RESULT);
      c.else_();
      this.emitThrowFromStatus(c, STATUS, STAGE_STR, MATCHED, N, defaultSyscall, "one", codeOverrides);
      c.refNull(this.strType());
      c.end();

      this.mb.setBody(idx, [this.strRef(), I32, I32, I32, I32, I32, this.strRef(), I32, I32, I32], c.bytes());
    });
  },

  /** `%w.fs.readFileSync(path) -> str` (op 1). EISDIR is `read`/NO-PATH,
   * the ONE exception in the whole table (op 1's own read-stage). */
  readFileSyncHelper(): number {
    return this.buildReadLengthOp("readFileSync", 1, "open", { EISDIR: { syscall: "read", shape: "no" } }, false);
  },

  /** `%w.fs.readFileSyncBytes(path) -> bytes(u8)` (op 1, SAME row as
   * readFileSync — a byte-for-byte read, never UTF-16 decoded). Mirrors
   * `buildReadLengthOp`'s own retry-loop shape exactly (op 1's own
   * EISDIR/read/no-path override applies here too — measured: the errno
   * TEXT does not depend on which key reads the bytes), swapping
   * `emitReadStrAt` for `emitReadBytesAt` at the one result-building
   * site. */
  readFileSyncBytesHelper(): number {
    return this.cached("readFileSyncBytes", [this.strRef()], [this.deps.bytesRef()], (idx) => {
      const c = new Code();
      this.emitNulGuard(c, 0, "path", (c2) => c2.refNull(this.deps.bytesType()));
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

      c.localGet(PATH);
      c.arrayLen();
      c.localSet(A_LEN);
      c.i32Const(64);
      c.localSet(CAP);

      c.block(); // B_OUTER
      c.block(); // B_MIDDLE
      c.loop(); // L_RETRY
      this.deps.ensureCapacity(c, () => {
        c.localGet(A_LEN);
        c.i32Const(2);
        c.i32Mul();
        this.emitRoundUp2(c);
        c.localGet(CAP); // bytes, not code units — no ×2 (a byte-payload
        c.i32Add(); // slot needs no stricter alignment than 1, abi.ts)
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
      c.i32Const(1); // op
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.localGet(B_BASE);
      c.localGet(CAP);
      c.i32Const(1); // x: 1 = the BYTES flag (delta-3d a3c02af9 — op 1's x
      // is free, readFileSync's own text-key row keeps it at 0; the SAME
      // flag serves readFileSyncBytes and fsp.readFileBytes, since the
      // latter calls THIS SAME helper) — the host's op-1 case branches on
      // x to pick RAW BYTES (bLen in bytes, no ×2, Uint8Array) over
      // UTF-16 CODE UNITS (bLen in units, Uint16Array); the shared wire
      // shape before this flag existed was genuinely ambiguous (this
      // pass's own STOP-AND-REPORT + rev-26's delta-3d ruling).
      c.i32Const(0); // y unused
      c.call(this.deps.fsCallFunc(1));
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
      this.emitReadBytesAt(c, B_BASE, STATUS, RESULT, I);
      c.end(); // B_OUTER

      c.localGet(STATUS);
      c.i32Const(0);
      c.i32GeS();
      c.ifResult(this.deps.bytesRef());
      c.localGet(RESULT);
      c.else_();
      this.emitThrowFromStatus(c, STATUS, PATH, MATCHED, N, "open", "one", { EISDIR: { syscall: "read", shape: "no" } });
      c.refNull(this.deps.bytesType());
      c.end();

      this.mb.setBody(idx, [I32, I32, I32, I32, I32, this.deps.bytesRef(), I32, I32, I32], c.bytes());
    });
  },

  /** `%w.fs.readdirSyncRaw(path) -> str` (op 2) — the RAW JSON document;
   * the emitter's own dispatch arm parses it via `json.parse()` and walks
   * the result into a `string[]` vec (verify NO json/dyn surface widens —
   * A-9's own rule; the parser is FORBID here, used as-is). */
  readdirSyncRawHelper(): number {
    return this.buildReadLengthOp("readdirSyncRaw", 2, "scandir", {}, false, 0);
  },

  /** `%w.fs.readdirTypesSyncRaw(path) -> str` (op 2, x=1) — D-6/D-8/ruling
   * (3): the SAME op-2 row and errno rows readdirSync shares (measured
   * byte-identical text across both), distinguished by `x` ONLY — the
   * host answers a Dirent-shaped JSON document (names + file-type bits)
   * instead of a plain name array. The call site's own `json.parse()`
   * walk differs (parses into the {%dtype,name,parentPath} record array,
   * never the plain string[] vec) — this file stays agnostic to that
   * shape, exactly like readdirSyncRawHelper's own raw-JSON stance. */
  readdirTypesSyncRawHelper(): number {
    return this.buildReadLengthOp("readdirTypesSyncRaw", 2, "scandir", {}, false, 1);
  },

  /** `%w.fs.mkdtempSync(prefix) -> str` (op 3) — the template rule (A-10):
   * the string STAGED and the string SHOWN ON FAILURE are both
   * `prefix + "XXXXXX"`, never the bare prefix. */
  mkdtempSyncHelper(): number {
    return this.buildReadLengthOp("mkdtempSync", 3, "mkdtemp", {}, true);
  },

  /** `%w.fs.readlinkSync(path) -> str` (op 34): the link's target text. */
  readlinkSyncHelper(): number {
    return this.buildReadLengthOp("readlinkSync", 34, "readlink", {}, false);
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    buildReadLengthOp: (typeof fsReadOpsPart)["buildReadLengthOp"];
    readFileSyncHelper: (typeof fsReadOpsPart)["readFileSyncHelper"];
    readFileSyncBytesHelper: (typeof fsReadOpsPart)["readFileSyncBytesHelper"];
    readdirSyncRawHelper: (typeof fsReadOpsPart)["readdirSyncRawHelper"];
    readdirTypesSyncRawHelper: (typeof fsReadOpsPart)["readdirTypesSyncRawHelper"];
    mkdtempSyncHelper: (typeof fsReadOpsPart)["mkdtempSyncHelper"];
    readlinkSyncHelper: (typeof fsReadOpsPart)["readlinkSyncHelper"];
  }
}

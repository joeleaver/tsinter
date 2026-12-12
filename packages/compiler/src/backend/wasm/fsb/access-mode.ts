/* FsBuilder part: accessSync (op 20) and its checked form, chmodSync
 * (op 16), chownSync (op 17), and existsSync (op 19, the probe that
 * never builds an error).
 *
 * Installed on FsBuilder.prototype by installPart (fs.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { FsBuilder } from "../fs.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fsAccessModePart = {
  /** accessSync (op 20, [STRING, F64] mode — converted to i32 at the
   * CALL SITE, kill's own PID-conversion precedent, never inside this
   * file). */
  accessSyncHelper(): number {
    return this.buildSimpleOp(
      "accessSync",
      20,
      [I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!); // x: mode
        c.i32Const(0); // y unused
      },
      "access",
      false,
    );
  },

  /** `%w.fs.accessChecked(path, mode: f64)` — accessSync/fs.promises.access
   * with Node v24.18.1's mode check first (its binding's GetValidMode, as
   * measured): a non-finite mode throws RangeError ERR_OUT_OF_RANGE "mode
   * is out of range"; otherwise the mode truncates toward zero and outside
   * 0..7 throws "mode is out of range: >= 0 && <= 7" (1.5 and -0.9 pass as
   * 1 and 0). The syscall runs only on a valid mode. */
  accessCheckedHelper(): number {
    return this.cached("accessChecked", [this.strRef(), { kind: "f64" }], [], (idx) => {
      const c = new Code();
      const PATH = 0;
      const M = 1;
      const T = 2;
      const rangeErr = (msg: string): void => {
        this.deps.throwCoded(c, "%RangeError", "RangeError", (cc) => this.deps.pushStrLit(cc, msg), (cc) => this.deps.pushStrLit(cc, "ERR_OUT_OF_RANGE"));
        c.return_();
      };
      // non-finite: m - m is NaN exactly for NaN and the infinities
      c.localGet(M);
      c.localGet(M);
      c.f64Sub();
      c.f64Const(0);
      c.f64Ne();
      c.ifVoid();
      rangeErr("mode is out of range");
      c.end();
      c.localGet(M);
      c.f64Trunc();
      c.localSet(T);
      c.localGet(T);
      c.f64Const(0);
      c.f64Lt();
      c.localGet(T);
      c.f64Const(7);
      c.f64Gt();
      c.i32Or();
      c.ifVoid();
      rangeErr("mode is out of range: >= 0 && <= 7");
      c.end();
      c.localGet(PATH);
      c.localGet(T);
      c.i32TruncSatF64S();
      c.call(this.accessSyncHelper());
      this.mb.setBody(idx, [{ kind: "f64" }], c.bytes());
    });
  },

  /** chmodSync (op 16, [STRING, F64] mode — converted to i32 at the CALL
   * SITE, accessSync's own precedent, never inside this file). */
  chmodSyncHelper(): number {
    return this.buildSimpleOp(
      "chmodSync",
      16,
      [I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!); // x: mode
        c.i32Const(0); // y unused
      },
      "chmod",
      false,
    );
  },

  /** chownSync (op 17, [STRING, F64, F64] uid,gid — both converted to i32
   * at the CALL SITE). */
  chownSyncHelper(): number {
    return this.buildSimpleOp(
      "chownSync",
      17,
      [I32, I32],
      (c, _path, extras) => {
        c.localGet(extras[0]!); // x: uid
        c.localGet(extras[1]!); // y: gid
      },
      "chown",
      false,
    );
  },

  /* ── existsSync (op 19) — PROBE-SHAPED, NEVER builds an error ────────── */

  /** `%w.fs.existsSync(path) -> i32` (bool): 0 = the path exists ->
   * `true`; any -code -> `false`. There is no error path here at all —
   * design §6.2's own rule, and A-9's own trap (d): a generated table
   * must EXCLUDE this key, never emit an empty row for it. */
  existsSyncHelper(): number {
    return this.cached("existsSync", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      // Node's existsSync answers false for a path holding U+0000 (its
      // validation throw is caught), before any syscall.
      c.localGet(0);
      c.call(this.deps.hasNul());
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      const PATH = 0;
      const A_LEN = 1;
      const A_BASE = 2;
      const STATUS = 3;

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
      c.i32Const(19);
      c.localGet(A_BASE);
      c.localGet(A_LEN);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.i32Const(0);
      c.call(this.deps.fsCallFunc(19));
      c.localSet(STATUS);
      c.localGet(STATUS);
      c.i32Const(0);
      c.i32GeS();

      this.mb.setBody(idx, [I32, I32, I32], c.bytes());
    });
  },
} satisfies ThisType<FsBuilder> & PartMethods;

declare module "../fs.js" {
  interface FsBuilder {
    accessSyncHelper: (typeof fsAccessModePart)["accessSyncHelper"];
    accessCheckedHelper: (typeof fsAccessModePart)["accessCheckedHelper"];
    chmodSyncHelper: (typeof fsAccessModePart)["chmodSyncHelper"];
    chownSyncHelper: (typeof fsAccessModePart)["chownSyncHelper"];
    existsSyncHelper: (typeof fsAccessModePart)["existsSyncHelper"];
  }
}

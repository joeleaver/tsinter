/* ChildProcBuilder part: the validation of a call's arguments, in Node's
 * own text (the file, args, timeout, cwd and env); each check writes the
 * pending cell and answers 0 on failure, 1 when the value passes.
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpValidatePart = {
  /* ── validation (Node's own text; each check writes the pending cell and
   * answers 0 on failure, 1 when the value passes) ───────────────────── */

  /** `%w.cp.checkNul(value, lead) -> i32` — ERR_INVALID_ARG_VALUE when the
   * value holds U+0000: lead + util.inspect(value) (128-cut). `lead` is the
   * message up to "Received " ("The argument 'file' must be a string
   * without null bytes. Received "). */
  checkNulHelper(): number {
    return this.cached("checkNul", [this.strRef(), this.strRef()], [I32], (idx) => {
      const c = new Code();
      const V = 0;
      const LEAD = 1;
      c.localGet(V);
      c.call(this.hasNulHelper());
      c.ifVoid();
      this.deps.throwCoded(
        c,
        "%TypeError",
        "TypeError",
        (c2) => {
          c2.localGet(LEAD);
          c2.localGet(V);
          c2.call(this.inspectedHelper());
          c2.call(this.deps.concat());
        },
        (c2) => this.deps.pushStrLit(c2, "ERR_INVALID_ARG_VALUE"),
      );
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.cp.checkFile(file) -> i32` — Node's normalizeSpawnArguments for
   * the file: no U+0000, then not empty. */
  checkFileHelper(): number {
    return this.cached("checkFile", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      const F = 0;
      c.localGet(F);
      this.deps.pushStrLit(c, "The argument 'file' must be a string without null bytes. Received ");
      c.call(this.checkNulHelper());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(F);
      c.arrayLen();
      c.i32Eqz();
      c.ifVoid();
      this.deps.throwCoded(
        c,
        "%TypeError",
        "TypeError",
        (c2) => this.deps.pushStrLit(c2, "The argument 'file' cannot be empty. Received ''"),
        (c2) => this.deps.pushStrLit(c2, "ERR_INVALID_ARG_VALUE"),
      );
      c.i32Const(0);
      c.return_();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** `%w.cp.checkArgs(argv, from) -> i32` — each argument from index
   * `from` on: no U+0000 ("The argument 'args[<i>]' ..."). */
  checkArgsHelper(): number {
    return this.cached("checkArgs", [this.deps.stringVecRef(), I32], [I32], (idx) => {
      const c = new Code();
      const V = 0;
      const I = 1;
      const N = 2;
      c.localGet(V);
      this.deps.stringVecLen(c);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(V);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      this.deps.pushStrLit(c, "The argument 'args[");
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      this.deps.pushStrLit(c, "]' must be a string without null bytes. Received ");
      c.call(this.deps.concat());
      c.call(this.checkNulHelper());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.cp.checkTimeout(t) -> i32` — validateTimeout: an integer >= 0
   * (-0 passes), else RangeError ERR_OUT_OF_RANGE with Node's rendering of
   * the received value (numeric separators past 2**32 in magnitude). */
  checkTimeoutHelper(): number {
    return this.cached("checkTimeout", [F64], [I32], (idx) => {
      const c = new Code();
      const T = 0;
      const INT = 1;
      const R = 2;
      // INT = finite && trunc(t) == t
      c.localGet(T);
      c.localGet(T);
      c.f64Sub();
      c.f64Const(0);
      c.f64Eq();
      c.localGet(T);
      c.f64Trunc();
      c.localGet(T);
      c.f64Eq();
      c.i32And();
      c.localSet(INT);
      c.localGet(INT);
      c.localGet(T);
      c.f64Const(0);
      c.f64Ge();
      c.i32And();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(T);
      c.call(this.deps.f64ToStr());
      c.localSet(R);
      c.localGet(INT);
      c.localGet(T);
      c.f64Abs();
      c.f64Const(4294967296);
      c.f64Gt();
      c.i32And();
      c.ifVoid();
      c.localGet(R);
      c.call(this.numSepHelper());
      c.localSet(R);
      c.end();
      this.deps.throwCoded(
        c,
        "%RangeError",
        "RangeError",
        (c2) => {
          this.deps.pushStrLit(c2, 'The value of "timeout" is out of range. It must be an unsigned integer. Received ');
          c2.localGet(R);
          c2.call(this.deps.concat());
        },
        (c2) => this.deps.pushStrLit(c2, "ERR_OUT_OF_RANGE"),
      );
      c.i32Const(0);
      this.mb.setBody(idx, [I32, this.strRef()], c.bytes());
    });
  },

  /** `%w.cp.checkCwdEnv(cwd, hasEnv, pairs) -> i32` — Node's cwd check (a
   * cwd of "" is how the lowering spells "absent", so it is not checked)
   * and the env option's per-entry checks, key then value, in insertion
   * order. */
  checkCwdEnvHelper(): number {
    return this.cached("checkCwdEnv", [this.strRef(), I32, this.deps.stringVecRef()], [I32], (idx) => {
      const c = new Code();
      const CWD = 0;
      const HAS_ENV = 1;
      const PAIRS = 2;
      const I = 3;
      const N = 4;
      const LEAD = 5;
      c.localGet(CWD);
      c.arrayLen();
      c.ifVoid();
      c.localGet(CWD);
      this.deps.pushStrLit(c, "The property 'options.cwd' must be a string, Uint8Array, or URL without null bytes. Received ");
      c.call(this.checkNulHelper());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      c.end();
      c.localGet(HAS_ENV);
      c.ifVoid();
      c.localGet(PAIRS);
      this.deps.stringVecLen(c);
      c.localSet(N);
      c.block();
      c.loop();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      this.deps.pushStrLit(c, "The property 'options.env['");
      c.localGet(PAIRS);
      c.localGet(I);
      c.f64ConvertI32S();
      c.call(this.deps.stringVecGet());
      c.call(this.deps.concat());
      this.deps.pushStrLit(c, "']' must be a string without null bytes. Received ");
      c.call(this.deps.concat());
      c.localSet(LEAD);
      for (const off of [0, 1]) {
        c.localGet(PAIRS);
        c.localGet(I);
        c.i32Const(off);
        c.i32Add();
        c.f64ConvertI32S();
        c.call(this.deps.stringVecGet());
        c.localGet(LEAD);
        c.call(this.checkNulHelper());
        c.i32Eqz();
        c.ifVoid();
        c.i32Const(0);
        c.return_();
        c.end();
      }
      c.localGet(I);
      c.i32Const(2);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.end();
      c.i32Const(1);
      this.mb.setBody(idx, [I32, I32, this.strRef()], c.bytes());
    });
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    checkNulHelper: (typeof cpValidatePart)["checkNulHelper"];
    checkFileHelper: (typeof cpValidatePart)["checkFileHelper"];
    checkArgsHelper: (typeof cpValidatePart)["checkArgsHelper"];
    checkTimeoutHelper: (typeof cpValidatePart)["checkTimeoutHelper"];
    checkCwdEnvHelper: (typeof cpValidatePart)["checkCwdEnvHelper"];
  }
}

/* ChildProcBuilder part: the strings Node's messages are built from (a
 * slice, the U+0000 test, util.inspect's 128-cut, numeric separators,
 * an errno's and a signal's names) and spawnSync's `error` value.
 *
 * Installed on ChildProcBuilder.prototype by installPart (childproc.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { CP_CODES } from "./abi.js";
import { SR_ERR_CODE, SR_FILE } from "./layout.js";
import type { ChildProcBuilder } from "../childproc.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const cpMessagesPart = {
  /* ── strings for messages ───────────────────────────────────────────── */

  /** `%w.cp.slice(s, from, to) -> string` — a fresh copy of [from, to). */
  sliceHelper(): number {
    return this.cached("slice", [this.strRef(), I32, I32], [this.strRef()], (idx) => {
      const c = new Code();
      const S = 0;
      const FROM = 1;
      const TO = 2;
      const OUT = 3;
      const t = this.deps.strType();
      c.localGet(TO);
      c.localGet(FROM);
      c.i32Sub();
      c.arrayNewDefault(t);
      c.localSet(OUT);
      c.localGet(OUT);
      c.i32Const(0);
      c.localGet(S);
      c.localGet(FROM);
      c.localGet(TO);
      c.localGet(FROM);
      c.i32Sub();
      c.arrayCopy(t, t);
      c.localGet(OUT);
      this.mb.setBody(idx, [this.strRef()], c.bytes());
    });
  },

  /** `%w.cp.hasNul(s) -> i32`. */
  hasNulHelper(): number {
    return this.cached("hasNul", [this.strRef()], [I32], (idx) => {
      const c = new Code();
      const S = 0;
      const I = 1;
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(S);
      c.arrayLen();
      c.i32GeU();
      c.brIf(1);
      c.localGet(S);
      c.localGet(I);
      c.arrayGetU(this.deps.strType());
      c.i32Eqz();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(I);
      c.i32Const(1);
      c.i32Add();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.i32Const(0);
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.cp.inspected(s) -> string` — util.inspect(s), cut to its first 128
   * code units + "..." when longer (ERR_INVALID_ARG_VALUE's own rule). */
  inspectedHelper(): number {
    return this.cached("inspected", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const S = 0;
      const R = 1;
      c.localGet(S);
      c.call(this.deps.inspectStr());
      c.localSet(R);
      c.localGet(R);
      c.arrayLen();
      c.i32Const(128);
      c.i32GtU();
      c.ifVoid();
      c.localGet(R);
      c.i32Const(0);
      c.i32Const(128);
      c.call(this.sliceHelper());
      this.deps.pushStrLit(c, "...");
      c.call(this.deps.concat());
      c.return_();
      c.end();
      c.localGet(R);
      this.mb.setBody(idx, [this.strRef()], c.bytes());
    });
  },

  /** `%w.cp.numSep(s) -> string` — Node's addNumericalSeparator: from the
   * end, "_" before every group of three while at least four characters
   * (after a leading "-") remain. */
  numSepHelper(): number {
    return this.cached("numSep", [this.strRef()], [this.strRef()], (idx) => {
      const c = new Code();
      const S = 0;
      const RES = 1;
      const I = 2;
      const START = 3;
      this.deps.pushStrLit(c, "");
      c.localSet(RES);
      c.localGet(S);
      c.arrayLen();
      c.localSet(I);
      c.localGet(S);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(45); // '-'
      c.i32Eq();
      c.localSet(START);
      c.block();
      c.loop();
      c.localGet(I);
      c.localGet(START);
      c.i32Const(4);
      c.i32Add();
      c.i32LtS();
      c.brIf(1);
      this.deps.pushStrLit(c, "_");
      c.localGet(S);
      c.localGet(I);
      c.i32Const(3);
      c.i32Sub();
      c.localGet(I);
      c.call(this.sliceHelper());
      c.call(this.deps.concat());
      c.localGet(RES);
      c.call(this.deps.concat());
      c.localSet(RES);
      c.localGet(I);
      c.i32Const(3);
      c.i32Sub();
      c.localSet(I);
      c.br(0);
      c.end();
      c.end();
      c.localGet(S);
      c.i32Const(0);
      c.localGet(I);
      c.call(this.sliceHelper());
      c.localGet(RES);
      c.call(this.deps.concat());
      this.mb.setBody(idx, [this.strRef(), I32, I32], c.bytes());
    });
  },

  /** `%w.cp.codeName(errCode) -> string` — the record's errCode as Node's
   * error code: CP_CODES for 1..15, else Node's name for the carried host-OS
   * errno (SEMANTICS.md S118: the host's own number, named through
   * ostables.ts), else "Unknown system error -<n>". */
  codeNameHelper(): number {
    return this.cached("codeName", [I32], [this.strRef()], (idx) => {
      const c = new Code();
      const CODE = 0;
      const NEG = 1;
      const NAME = 2;
      CP_CODES.forEach((name, i) => {
        c.localGet(CODE);
        c.i32Const(i + 1);
        c.i32Eq();
        c.ifVoid();
        this.deps.pushStrLit(c, name);
        c.return_();
        c.end();
      });
      // -(256 + n) -> -n, Node's negative errno.
      c.localGet(CODE);
      c.i32Const(256);
      c.i32Add();
      c.localTee(NEG);
      c.call(this.deps.osErrnoName());
      c.localTee(NAME);
      c.arrayLen();
      c.ifVoid();
      c.localGet(NAME);
      c.return_();
      c.end();
      this.deps.pushStrLit(c, "Unknown system error ");
      c.localGet(NEG);
      c.f64ConvertI32S();
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      this.mb.setBody(idx, [I32, this.strRef()], c.bytes());
    });
  },

  /** `%w.cp.signalName(n) -> string`: Node's name for the host OS's
   * signal number `n` (ostables.ts — SEMANTICS.md S118), "" for none. */
  signalNameHelper(): number {
    return this.deps.osSignalName();
  },

  /** `%w.cp.error(res) -> Error` — spawnSync's `error` property: a FRESH
   * %Error "spawnSync <file> <CODE>" with `code`, built on every read
   * (SEMANTICS.md S085). The caller reads it only when errCode != 0. */
  errorHelper(): number {
    return this.cached("error", [this.spawnResRef()], [this.deps.errRef()], (idx) => {
      const c = new Code();
      const R = 0;
      const CODE = 1;
      c.localGet(R);
      c.structGet(this.spawnResType(), SR_ERR_CODE);
      c.call(this.codeNameHelper());
      c.localSet(CODE);
      this.deps.newErrorCoded(
        c,
        (c2) => {
          this.deps.pushStrLit(c2, "spawnSync ");
          c2.localGet(R);
          c2.structGet(this.spawnResType(), SR_FILE);
          c2.call(this.deps.concat());
          this.deps.pushStrLit(c2, " ");
          c2.call(this.deps.concat());
          c2.localGet(CODE);
          c2.call(this.deps.concat());
        },
        (c2) => c2.localGet(CODE),
      );
      this.mb.setBody(idx, [this.strRef()], c.bytes());
    });
  },

  /** `%w.cp.errName(res) -> string` — the result's errno as Node's code
   * ("" when the child spawned; "ETIMEDOUT" after a timeout's kill). */
  errNameHelper(): number {
    return this.cached("errName", [this.spawnResRef()], [this.strRef()], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.spawnResType(), SR_ERR_CODE);
      c.i32Eqz();
      c.ifVoid();
      this.deps.pushStrLit(c, "");
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(this.spawnResType(), SR_ERR_CODE);
      c.call(this.codeNameHelper());
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<ChildProcBuilder> & PartMethods;

declare module "../childproc.js" {
  interface ChildProcBuilder {
    sliceHelper: (typeof cpMessagesPart)["sliceHelper"];
    hasNulHelper: (typeof cpMessagesPart)["hasNulHelper"];
    inspectedHelper: (typeof cpMessagesPart)["inspectedHelper"];
    numSepHelper: (typeof cpMessagesPart)["numSepHelper"];
    codeNameHelper: (typeof cpMessagesPart)["codeNameHelper"];
    signalNameHelper: (typeof cpMessagesPart)["signalNameHelper"];
    errorHelper: (typeof cpMessagesPart)["errorHelper"];
    errNameHelper: (typeof cpMessagesPart)["errNameHelper"];
  }
}

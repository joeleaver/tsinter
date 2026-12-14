/* FsLaddersBuilder part: fs.read's argument ladder and the int-range
 * check it runs on its numeric arguments (rangeChkNum).
 *
 * Installed on FsLaddersBuilder.prototype by installPart (fs-ladders.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF, BYTES_PAYLOAD_REF } from "../dynb/layout.js";
import type { FsLaddersBuilder } from "../fs-ladders.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const fslReadPart = {
  /** fs.readChk(fd, buffer, offset, length, position, fence) -> void
   * (scr_fs_read_chk, :583, 65 lines). *** D2 (build-determining): the
   * C's own order is buffer-then-fd and length-block-then-position;
   * Node's real order, built here, is fd(type+integer+range, delta-03's
   * own C2-D1 correction), buffer, [cb unbuildable#154], offset(int+
   * range, NO buffer-bound message),
   * position(type+range, underscore rendering), length(|=0-coerced,
   * bounds LAST after position, possibly a negative bound) ***. */
  readChk(): number {
    return this.cached(
      "readChk",
      [this.deps.dynRef(), this.deps.dynRef(), this.deps.dynRef(), this.deps.dynRef(), this.deps.dynRef(), this.deps.strRef()],
      [],
      (idx) => {
        const c = new Code();
        const FD = 0;
        const BUFFER = 1;
        const OFFSET = 2;
        const LENGTH = 3;
        const POSITION = 4;
        const FENCE = 5;
        const dynT = this.deps.dynT();

        // (1) fd: type, THEN INTEGER, then range — D-03/C2-D1 (rev-29's
        // CP2 review): Node's getValidatedFd is validateInt32 (type,
        // NumberIsInteger, range), THREE shapes, not two — the earlier
        // build only had type+range, so fd=1.5 fell through to the
        // buffer arm and fd=NaN rendered the RANGE text where Node
        // renders "must be an integer". Routed through the SAME
        // rangeChkNum() helper offset/position already use — it already
        // carries the integer clause and folds NaN into it. Board #153
        // amended: "fd range AND the integer check" (the C is silent on
        // both).
        const FDN = 6;
        this.rangeChkNum(c, FD, dynT, "fd", 0, 2147483647, ">= 0 && <= 2147483647", FDN);

        // (2) buffer.
        c.localGet(BUFFER);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.BYTES);
        c.i32Ne();
        c.ifVoid();
        this.throwArgType(c, "buffer", "an instance of Buffer, TypedArray, or DataView", (cc) => cc.localGet(BUFFER));
        c.return_();
        c.end();

        // [cb — unbuildable#154: the lowering never passes a callback
        // argument to readChk (lowering/builtins/fs-ladder.ts's "read" case), so
        // Node's third check has no operand here at all. STATED.]

        // (4) offset (absent -> skip): integer, range [0, MAX_SAFE] —
        // NO buffer-bound message (R-5: the C's own invention, board
        // #153, not built).
        const OK = 7;
        c.localGet(OFFSET);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Ne();
        c.localGet(OFFSET);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        this.rangeChkNum(c, OFFSET, dynT, "offset", 0, 9007199254740991, ">= 0 && <= 9007199254740991", OK);
        c.end();

        // (5) position (absent -> skip): "of type bigint or integer"
        // (no separate dyn bigint kind exists — NUM only, per CP1's own
        // addendum (d): unreachable by construction, same class as
        // toUnixTimestamp's Date arm), range [-1, MAX_SAFE], underscore
        // rendering for large values via numReceived().
        c.localGet(POSITION);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Ne();
        c.localGet(POSITION);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        c.localGet(POSITION);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NUM);
        c.i32Ne();
        c.ifVoid();
        this.throwArgType(c, "position", "of type bigint or integer", (cc) => cc.localGet(POSITION));
        c.return_();
        c.end();
        this.rangeChkNum(c, POSITION, dynT, "position", -1, 9007199254740991, ">= -1 && <= 9007199254740991", OK);
        c.end();

        // (6) length (absent -> skip): |=0-coerced (jsToNumber then
        // toInt32, ECMA's own `length |= 0`), never type/integer
        // validated; bounds checked LAST, after position — D2's own
        // correction, restated: [0, buflen - offset], the upper bound
        // possibly NEGATIVE.
        c.localGet(LENGTH);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.UNDEF);
        c.i32Ne();
        c.localGet(LENGTH);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NULL);
        c.i32Ne();
        c.i32And();
        c.ifVoid();
        const LI32 = 8; // I32 — distinct slot from OK(7)'s F64 use above
        c.localGet(LENGTH);
        c.call(this.deps.jsToNumber());
        c.call(this.deps.toInt32());
        c.localSet(LI32);
        c.localGet(LI32);
        c.i32Const(0);
        c.i32LtS();
        c.ifVoid();
        this.deps.setCellError(
          c,
          "%RangeError",
          "RangeError",
          (cc) => {
            this.deps.pushStrLit(cc, `The value of "length" is out of range. It must be >= 0. Received `);
            cc.localGet(LI32);
            cc.f64ConvertI32S();
            cc.call(this.deps.numReceived());
            cc.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.return_();
        c.end();
        const BUFLEN = 9;
        const OFF = 10;
        c.localGet(BUFFER);
        c.structGet(dynT, DYN_REF);
        c.refCast(this.deps.bytesPayloadT());
        c.structGet(this.deps.bytesPayloadT(), BYTES_PAYLOAD_REF);
        c.call(this.deps.bytesLength());
        c.localSet(BUFLEN);
        c.localGet(OFFSET);
        c.structGet(dynT, DYN_KIND);
        c.i32Const(DK.NUM);
        c.i32Eq();
        c.ifResult(F64);
        c.localGet(OFFSET);
        c.structGet(dynT, DYN_NUM);
        c.else_();
        c.f64Const(0);
        c.end();
        c.localSet(OFF);
        c.localGet(LI32);
        c.f64ConvertI32S();
        c.localGet(BUFLEN);
        c.localGet(OFF);
        c.f64Sub();
        c.f64Gt();
        c.ifVoid();
        this.deps.setCellError(
          c,
          "%RangeError",
          "RangeError",
          (cc) => {
            this.deps.pushStrLit(cc, `The value of "length" is out of range. It must be <= `);
            cc.localGet(BUFLEN);
            cc.localGet(OFF);
            cc.f64Sub();
            cc.call(this.deps.numReceived());
            cc.call(this.deps.concat()); // prefix + the bound
            this.deps.pushStrLit(cc, `. Received `);
            cc.call(this.deps.concat()); // + ". Received "
            cc.localGet(LI32);
            cc.f64ConvertI32S();
            cc.call(this.deps.numReceived());
            cc.call(this.deps.concat()); // + the received value
          },
          "ERR_OUT_OF_RANGE",
        );
        c.return_();
        c.end();
        c.end();

        this.deps.fence(c, (cc) => cc.localGet(FENCE), "");
        this.mb.setBody(idx, [F64, F64, I32, F64, F64], c.bytes());
      },
    );
  },

  /** Shared int-range check over a NUM-kind dyn local: type already
   * confirmed non-absent by the caller; if NOT a NUM -> ERR_INVALID_ARG_
   * TYPE "of type number"; else integer + [min,max] -> ERR_OUT_OF_RANGE
   * with the given range text. `scratchBase` picks ONE unused F64 local
   * (the caller owns the numbering — every call site in this file reuses
   * the SAME index across sequential, non-overlapping calls, since a
   * wasm local's declared type is fixed for the whole function: a LATER
   * call passing the same scratchBase is fine only if nothing else in
   * the function claims that index at a DIFFERENT type). */
  rangeChkNum(c: Code, local: number, dynT: number, name: string, min: number, max: number, rangeText: string, scratchBase: number): void {
    c.localGet(local);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(DK.NUM);
    c.i32Ne();
    c.ifVoid();
    this.throwArgType(c, name, "of type number", (cc) => cc.localGet(local));
    c.return_();
    c.end();
    const N = scratchBase;
    c.localGet(local);
    c.structGet(dynT, DYN_NUM);
    c.localSet(N);
    // NOT an integer: Number.isInteger's real shape — NaN and fractional
    // values both fail `floor(N) == N` (floor(NaN) is NaN, NaN != NaN);
    // +-Infinity pass that same test (floor(Infinity) === Infinity) but
    // are NOT integers per ECMA, so they need their own explicit arms —
    // all three collapse to ONE "must be an integer" message, matching
    // Node's validateInteger (oracle: offset=NaN and position=0.5 both
    // render this exact template).
    c.localGet(N);
    c.localGet(N);
    c.f64Floor();
    c.f64Ne();
    c.localGet(N);
    c.f64Const(Number.POSITIVE_INFINITY);
    c.f64Eq();
    c.i32Or();
    c.localGet(N);
    c.f64Const(Number.NEGATIVE_INFINITY);
    c.f64Eq();
    c.i32Or();
    c.ifVoid();
    this.deps.setCellError(
      c,
      "%RangeError",
      "RangeError",
      (cc) => {
        this.deps.pushStrLit(cc, `The value of "${name}" is out of range. It must be an integer. Received `);
        cc.localGet(N);
        cc.call(this.deps.numReceived());
        cc.call(this.deps.concat());
      },
      "ERR_OUT_OF_RANGE",
    );
    c.return_();
    c.end();
    c.localGet(N);
    c.f64Const(min);
    c.f64Lt();
    c.localGet(N);
    c.f64Const(max);
    c.f64Gt();
    c.i32Or();
    c.ifVoid();
    this.deps.setCellError(
      c,
      "%RangeError",
      "RangeError",
      (cc) => {
        this.deps.pushStrLit(cc, `The value of "${name}" is out of range. It must be ${rangeText}. Received `);
        cc.localGet(N);
        cc.call(this.deps.numReceived());
        cc.call(this.deps.concat());
      },
      "ERR_OUT_OF_RANGE",
    );
    c.return_();
    c.end();
  },
} satisfies ThisType<FsLaddersBuilder> & PartMethods;

declare module "../fs-ladders.js" {
  interface FsLaddersBuilder {
    readChk: (typeof fslReadPart)["readChk"];
    rangeChkNum: (typeof fslReadPart)["rangeChkNum"];
  }
}

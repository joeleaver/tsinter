/* BytesBuilder part: Node's ERR_OUT_OF_RANGE "Received" rendering of a
 * number, and the Buffer bounds error built from it.
 *
 * Installed on BytesBuilder.prototype by installPart (typedarrays.ts). */
import { Code } from "../code.js";
import { F64, I32 } from "../module.js";
import type { BytesBuilder } from "../typedarrays.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const bytesErrorsPart = {
  /* ── numeric bounds/error rendering — shared by
   * readNum/writeNum's bounds errors AND validateOff's ladder (board #149,
   * ~line 2286: compareBuf/fill/fillNum/copy/writeStr's own offset checks);
   * built once, here, since both need Node's ERR_OUT_OF_RANGE "Received"
   * rendering. ───────────────────────────────────────────────────────── */

  /** %w.bytes.numReceived — (f64) → str; Node's ERR_OUT_OF_RANGE "Received"
   * rendering (scr_num_received): the plain Number.toString() form, UNLESS
   * the value is a finite integer with |v| > 2^32, in which case Node's
   * addNumericalSeparator walks the STRING in groups of 3 from the RIGHT
   * (underscore-joined) — a blind string walk, not a semantic one, so it
   * lands inside an exponent's digits exactly where the group boundary
   * falls: measured directly against Node 24.18, `1e21` renders as
   * `Received 1e_+21` and `1e300` as `Received 1e+_300` (this function's
   * algorithm hand-traced against both and matches exactly — `head` walks
   * back from the string's end in threes with no awareness of what
   * character it lands on). */
  numReceivedHelper(): number {
    return this.cached("numReceived", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64], [this.strRefN()]), "%w.bytes.numReceived");
      const c = new Code();
      const V = 0, PLAIN = 1, N = 2, START = 3, HEAD = 4, ACC = 5, P = 6;
      // util.inspect names a negative zero.
      c.localGet(V);
      c.i64ReinterpretF64();
      c.i64Const(-(1n << 63n));
      c.i64Eq();
      c.ifVoid();
      this.deps.lit(c, "-0");
      c.return_();
      c.end();
      c.localGet(V);
      c.call(this.deps.f64ToStr());
      c.localSet(PLAIN);
      c.localGet(PLAIN);
      c.arrayLen();
      c.localSet(N);
      // condition = isfinite(v) && trunc(v)==v && abs(v) > 2^32
      c.localGet(V);
      c.localGet(V);
      c.f64Eq(); // not NaN
      c.localGet(V);
      c.f64Const(Infinity);
      c.f64Eq();
      c.i32Eqz(); // not +Infinity
      c.i32And();
      c.localGet(V);
      c.f64Const(-Infinity);
      c.f64Eq();
      c.i32Eqz(); // not -Infinity
      c.i32And();
      c.localGet(V);
      c.f64Trunc();
      c.localGet(V);
      c.f64Eq(); // is an integer
      c.i32And();
      c.localGet(V);
      c.f64Const(0);
      c.f64Lt();
      c.ifResult(F64);
      c.localGet(V);
      c.f64Neg();
      c.else_();
      c.localGet(V);
      c.end();
      c.f64Const(4294967296);
      c.f64Gt(); // abs(v) > 2^32
      c.i32And();
      c.i32Eqz(); // NEGATED: true when the grouping does NOT apply
      c.ifVoid();
      c.localGet(PLAIN);
      c.return_();
      c.end();
      // START = (plain[0] == '-') ? 1 : 0
      c.localGet(PLAIN);
      c.i32Const(0);
      c.arrayGetU(this.deps.strType());
      c.i32Const(0x2d);
      c.i32Eq();
      c.ifResult(I32);
      c.i32Const(1);
      c.else_();
      c.i32Const(0);
      c.end();
      c.localSet(START);
      // while (head >= start + 4) head -= 3;
      c.localGet(N);
      c.localSet(HEAD);
      c.block();
      c.loop();
      c.localGet(HEAD);
      c.localGet(START);
      c.i32Const(4);
      c.i32Add();
      c.i32GeS();
      c.i32Eqz();
      c.brIf(1);
      c.localGet(HEAD);
      c.i32Const(3);
      c.i32Sub();
      c.localSet(HEAD);
      c.br(0);
      c.end();
      c.end();
      // acc = plain[0..head)
      c.localGet(PLAIN);
      c.f64Const(0);
      c.localGet(HEAD);
      c.f64ConvertI32S();
      c.call(this.deps.strSlice());
      c.localSet(ACC);
      c.localGet(HEAD);
      c.localSet(P);
      c.block();
      c.loop();
      c.localGet(P);
      c.localGet(N);
      c.i32GeS();
      c.brIf(1);
      c.localGet(ACC);
      this.deps.lit(c, "_");
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.localGet(ACC);
      c.localGet(PLAIN);
      c.localGet(P);
      c.f64ConvertI32S();
      c.localGet(P);
      c.i32Const(3);
      c.i32Add();
      c.f64ConvertI32S();
      c.call(this.deps.strSlice());
      c.call(this.deps.concat());
      c.localSet(ACC);
      c.localGet(P);
      c.i32Const(3);
      c.i32Add();
      c.localSet(P);
      c.br(0);
      c.end();
      c.end();
      c.localGet(ACC);
      this.mb.setBody(idx, [this.strRefN(), I32, I32, I32, this.strRefN(), I32], c.bytes());
      return idx;
    });
  },

  /** %w.bytes.boundsErrorOffset — (f64 value, f64 cap) → (); the shared
   * tail of scr_bytes_rw_check's failure (scr_bytes_bounds_error with
   * `type` always "offset" — readNum/writeNum's own call shape; the
   * `type` = "byteLength" arm scr_bytes_read_var/write_var use is
   * follow-up work for the variable-width family). VOID — sets the
   * exception cell and returns; the CALLER pushes its own dummy result
   * and `return_()`s immediately after, the jsonb/errors.ts throwEnd() pattern. */
  boundsErrorHelper(): number {
    return this.cached("boundsErrorOffset", () => {
      const idx = this.mb.declareFunc(this.mb.funcType([F64, F64], []), "%w.bytes.boundsErrorOffset");
      const c = new Code();
      const VALUE = 0, CAP = 1;
      c.localGet(VALUE);
      c.f64Trunc();
      c.localGet(VALUE);
      c.f64Ne();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => {
            this.deps.lit(x, 'The value of "offset" is out of range. It must be an integer. Received ');
            x.localGet(VALUE);
            x.call(this.numReceivedHelper());
            x.call(this.deps.concat());
          },
          "ERR_OUT_OF_RANGE",
        );
        c.return_();
      }
      c.end();
      c.localGet(CAP);
      c.f64Const(0);
      c.f64Lt();
      c.ifVoid();
      {
        this.deps.throwError(
          c,
          "%RangeError",
          "RangeError",
          (x) => this.deps.lit(x, "Attempt to access memory outside buffer bounds"),
          "ERR_BUFFER_OUT_OF_BOUNDS",
        );
        c.return_();
      }
      c.end();
      this.deps.throwError(
        c,
        "%RangeError",
        "RangeError",
        (x) => {
          this.deps.lit(x, 'The value of "offset" is out of range. It must be >= 0 and <= ');
          x.localGet(CAP);
          x.call(this.deps.f64ToStr());
          x.call(this.deps.concat());
          this.deps.lit(x, ". Received ");
          x.call(this.deps.concat());
          x.localGet(VALUE);
          x.call(this.numReceivedHelper());
          x.call(this.deps.concat());
        },
        "ERR_OUT_OF_RANGE",
      );
      this.mb.setBody(idx, [], c.bytes());
      return idx;
    });
  },
} satisfies ThisType<BytesBuilder> & PartMethods;

declare module "../typedarrays.js" {
  interface BytesBuilder {
    numReceivedHelper: (typeof bytesErrorsPart)["numReceivedHelper"];
    boundsErrorHelper: (typeof bytesErrorsPart)["boundsErrorHelper"];
  }
}

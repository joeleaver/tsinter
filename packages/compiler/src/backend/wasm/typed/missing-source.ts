/* `d.set(source, offset)` and `buf.write(string, offset, length)` whose
 * source is missing (GH #1199, SEMANTICS.md S119): the numbers behind it are
 * looked at first, so one out of range is the error thrown. Called only then;
 * each always throws. */
import { Code } from "../code.js";
import { F64 } from "../module.js";
import type { BytesBuilder } from "../typedarrays.js";
import { emitIsMissing } from "./optional-args.js";
import { BLEN } from "./bytes-fields.js";

/** %w.bytes.setMissing — (f64 offset) → (): only a negative offset comes
 * before the source (one past the end needs the source's length). */
export function setMissingHelper(bytes: BytesBuilder): number {
  return bytes.cached("setMissing", () => {
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([F64], []), "%w.bytes.setMissing");
    const c = new Code();
    const OFFSET = 0;
    c.localGet(OFFSET);
    c.f64Trunc();
    c.f64Const(0);
    c.f64Lt();
    c.ifVoid();
    bytes.deps.throwError(c, "%RangeError", "RangeError", (x) => bytes.deps.lit(x, "offset is out of bounds"), null);
    c.return_();
    c.end();
    bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => bytes.deps.lit(x, "Cannot convert undefined or null to object"), null);
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

/** %w.bytes.writeMissing — (b, f64 offset, f64 length) → (): both are
 * checked before the string, and neither where the offset is undefined. */
export function writeMissingHelper(bytes: BytesBuilder): number {
  return bytes.cached("writeMissing", () => {
    const idx = bytes.mb.declareFunc(bytes.mb.funcType([bytes.bytesRef(), F64, F64], []), "%w.bytes.writeMissing");
    const c = new Code();
    const B = 0, OFFSET = 1, LENGTH = 2;
    /** Returns with the RangeError set where local `x` is out of range. */
    const inRange = (name: string, x: number): void => {
      bytes.deps.lit(c, name);
      c.localGet(x);
      c.localGet(B);
      c.structGet(bytes.bytesType(), BLEN);
      c.f64ConvertI32S();
      c.call(bytes.validateOffHelper());
      c.i32Eqz();
      c.ifVoid();
      c.return_();
      c.end();
    };
    emitIsMissing(c, OFFSET);
    c.i32Eqz();
    c.ifVoid();
    inRange("offset", OFFSET);
    emitIsMissing(c, LENGTH);
    c.i32Eqz();
    c.ifVoid();
    inRange("length", LENGTH);
    c.end();
    c.end();
    bytes.deps.throwError(c, "%TypeError", "TypeError", (x) => bytes.deps.lit(x, "argument must be a string"), "ERR_INVALID_ARG_TYPE");
    bytes.mb.setBody(idx, [], c.bytes());
    return idx;
  });
}

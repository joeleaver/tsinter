/* A bytes<u8> value boxed into a dynamic value as Node sees it, by the
 * class the value itself carries (GH #901, codeb/bytes-marks.ts):
 *   - a Buffer is a BYTES payload with the Buffer flag set (S037), so
 *     `constructor`, util.inspect, String() and JSON.stringify answer
 *     Buffer's, and `new` through its constructor refuses by name (S043);
 *   - a DataView is a `dyn:bytesDataView` payload (dyn-typed-ctor.ts), so
 *     `new Float32Array(it)` is empty, `instanceof Uint8Array` is false
 *     and a failed typed-array check names it;
 *   - anything else is a plain Uint8Array.
 * This is the only maker of a BYTES payload: the crossing walkers call it
 * for every bytes<u8> they meet (a record field, an Array element, a union
 * arm, a direct crossing), and so does every runtime part that hands bytes
 * to dynamic code, so the class survives every path there. The bytes alias,
 * as every bytes crossing does (S014). */
import { Code } from "./code.js";
import { BYTES_MARK } from "./codeb/bytes-marks.js";
import type { DynBuilder } from "./dyn.js";
import { boxDataView } from "./dyn-typed-ctor.js";
import type { ModuleBuilder } from "./module.js";
import type { BytesBuilder } from "./typedarrays.js";

export class BytesMarks {
  private boxFn: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly bytesB: BytesBuilder,
    private readonly dyn: DynBuilder,
  ) {}

  /** Boxes the `$bytes` that `pushBytes` leaves. `derived`: the bytes come
   * from a byte array a dynamic value already holds, whose own box counted
   * (dynb/bytes-dyn.ts, and `read` in codeb/bytes-marks.ts). */
  boxU8(c: Code, pushBytes: (c: Code) => void, derived?: "derived"): void {
    if (derived === undefined) {
      this.dyn.deps.bytesDyn.made = true;
      this.bytesB.marks.read = true;
    }
    if (this.bytesB.marks.live) {
      pushBytes(c);
      c.call(this.boxU8Fn());
    } else {
      this.dyn.boxBytes(c, (x) => this.dyn.pushNewBytesPayload(x, pushBytes, (y) => y.i32Const(0), "derived"));
    }
  }

  /** `(bytes) -> dyn`, by the mark. */
  private boxU8Fn(): number {
    if (this.boxFn !== null) return this.boxFn;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef()], [dynRef]), "%w.bytes.boxU8");
    this.boxFn = idx;
    const c = new Code();
    const V = 0;
    this.bytesB.pushMark(c, V);
    c.i32Const(BYTES_MARK.DataView);
    c.i32Eq();
    c.ifResult(dynRef);
    boxDataView(this.dyn, c, (x) => x.localGet(V));
    c.else_();
    // The payload's flag is 1 for a Buffer, which is what the mark is.
    this.dyn.boxBytes(c, (x) =>
      this.dyn.pushNewBytesPayload(x, (y) => y.localGet(V), (y) => this.bytesB.pushMark(y, V), "derived"));
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }
}

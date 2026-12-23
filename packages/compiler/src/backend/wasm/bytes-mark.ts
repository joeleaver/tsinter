/* A bytes<u8> value boxed into a dynamic value as Node sees it, by the
 * class the value itself carries (GH #901, codeb/bytes-marks.ts):
 *   - a Buffer is a BYTES payload with the Buffer flag set (S037), so
 *     `constructor`, util.inspect, String() and JSON.stringify answer
 *     Buffer's, and its constructor makes Buffers (dyn-buffer-ctor.ts);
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
import { I32, type ModuleBuilder } from "./module.js";
import type { BytesBuilder } from "./typedarrays.js";

/** `derived`: the bytes come from a byte array a dynamic value already
 * holds, whose own box counted (dynb/bytes-dyn.ts, and `read` in
 * codeb/bytes-marks.ts). `proven`: does the source prove a Buffer here?
 * "yes", or what the function pushes (an i32); absent, the value's own note
 * says (codeb/bytes-marks.ts). It never changes the class. */
export interface BoxU8Options {
  readonly derived?: true;
  readonly proven?: "yes" | ((c: Code) => void);
}

export class BytesMarks {
  private boxFn: number | null = null;
  private boxAsFn: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly bytesB: BytesBuilder,
    private readonly dyn: DynBuilder,
  ) {}

  /** Boxes the `$bytes` that `pushBytes` leaves. */
  boxU8(c: Code, pushBytes: (c: Code) => void, { derived, proven }: BoxU8Options = {}): void {
    if (derived === undefined) {
      this.dyn.deps.bytesDyn.made = true;
      this.bytesB.marks.read = true;
    }
    if (this.bytesB.marks.live) {
      pushBytes(c);
      if (proven === undefined) {
        c.call(this.boxU8Fn());
        return;
      }
      if (proven === "yes") c.i32Const(1);
      else proven(c);
      c.call(this.boxU8AsFn());
    } else {
      const no = (x: Code): void => {
        x.i32Const(0);
      };
      this.dyn.boxBytes(c, (x) => this.dyn.pushNewBytesPayload(x, pushBytes, no, no));
    }
  }

  /** `(bytes) -> dyn`, by the mark and the value's own note. */
  private boxU8Fn(): number {
    if (this.boxFn !== null) return this.boxFn;
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef()], [this.dyn.dynRef()]), "%w.bytes.boxU8");
    this.boxFn = idx;
    this.setBoxBody(idx, (c, v) => this.bytesB.pushProven(c, v));
    return idx;
  }

  /** `(bytes, i32 proven) -> dyn`, by the mark. */
  private boxU8AsFn(): number {
    if (this.boxAsFn !== null) return this.boxAsFn;
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef(), I32], [this.dyn.dynRef()]), "%w.bytes.boxU8As");
    this.boxAsFn = idx;
    this.setBoxBody(idx, (c) => c.localGet(1));
    return idx;
  }

  private setBoxBody(idx: number, pushProven: (c: Code, v: number) => void): void {
    const dynRef = this.dyn.dynRef();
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
      this.dyn.pushNewBytesPayload(x, (y) => y.localGet(V), (y) => this.bytesB.pushMark(y, V), (y) => pushProven(y, V)));
    c.end();
    this.mb.setBody(idx, [], c.bytes());
  }
}

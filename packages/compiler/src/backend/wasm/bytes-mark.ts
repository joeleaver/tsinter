/* The Buffer and DataView marks a bytes<u8> value carries itself (census
 * item 10, PR 2; frontend/lowering/bytes-view-mark.ts has the why).
 *
 * A marked value is a `$bytesMarked`: a subtype of `$bytes` with the same
 * storage, offset and length, plus the kind. Everything that reads a
 * `$bytes` reads it unchanged; only the boxing of a bytes<u8> value into
 * a dynamic value looks at the kind, and builds Node's view of it:
 *   - a Buffer is a BYTES payload with the Buffer flag set (S037), so
 *     `constructor`, util.inspect, String() and JSON.stringify answer
 *     Buffer's, and `new` through its constructor refuses by name (S043);
 *   - a DataView is a `dyn:bytesDataView` payload (dyn-typed-ctor.ts), so
 *     `new Float32Array(it)` is empty, `instanceof Uint8Array` is false
 *     and a failed typed-array check names it.
 * The boxing helper is the one the crossing walkers call for every
 * bytes<u8> they meet (a record field, an Array element, a union arm, a
 * direct crossing), so the mark survives every path into dynamic code.
 *
 * Live only when the program marks something (`bytes.mark` reachable):
 * then BytesBuilder declares `$bytes` open so it can have the subtype;
 * otherwise nothing here is emitted and `$bytes` stays final. */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { boxDataView } from "./dyn-typed-ctor.js";
import { I32, type ModuleBuilder } from "./module.js";
import type { BytesText } from "./bytes-text.js";
import type { BytesBuilder } from "./typedarrays.js";

/** The marks, as `$bytesMarked`'s kind field stores them. */
export const BYTES_MARK = { Buffer: 1, DataView: 2 } as const;
export type BytesMarkKind = keyof typeof BYTES_MARK;

export class BytesMarks {
  private markedField: number | null = null;
  private readonly markFns = new Map<BytesMarkKind, number>();
  private boxFn: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly bytesB: BytesBuilder,
    private readonly dyn: DynBuilder,
    /** Where a string can sit in a Buffer slot (bytes-text.ts), what puts
     * it there: `$bytesMarked` is then open, for `$bytesText`. */
    private readonly text: (() => BytesText) | null,
  ) {}

  /** `$bytesMarked`'s kind field: after all of `$bytes`'s (three, or
   * four with the integrity level, typedarrays.ts withIntegrityLevel). */
  private get kindField(): number {
    return this.bytesB.bytesFields().length;
  }

  /** `$bytesMarked`: `$bytes` plus the kind (an i32 of BYTES_MARK). */
  markedT(): number {
    if (this.markedField !== null) return this.markedField;
    const bt = this.bytesB.bytesType();
    this.markedField = this.mb.subStructType("bytesMarked", [...this.bytesB.bytesFields(), { storage: I32, mutable: false }], bt, this.text === null);
    return this.markedField;
  }

  /** `(bytes) -> bytes`: a fresh `$bytesMarked` over the same storage,
   * offset and length as the (just made, non-null) value, marked `kind`. */
  markFn(kind: BytesMarkKind): number {
    const hit = this.markFns.get(kind);
    if (hit !== undefined) return hit;
    const ref = this.bytesB.bytesRef();
    const idx = this.mb.declareFunc(this.mb.funcType([ref], [ref]), `%w.bytes.mark${kind}`);
    this.markFns.set(kind, idx);
    const bt = this.bytesB.bytesType();
    const c = new Code();
    // Every `$bytes` field, the integrity level included (0: the value
    // was just made).
    for (let f = 0; f < this.kindField; f++) {
      c.localGet(0);
      c.structGet(bt, f);
    }
    c.i32Const(BYTES_MARK[kind]);
    c.structNew(this.markedT());
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** `(bytes) -> dyn`: a bytes<u8> value boxed as Node sees it — a marked
   * DataView as one, a marked Buffer with the Buffer flag, anything else
   * as a Uint8Array. The bytes alias, as every bytes crossing does (S014).
   * A string's Buffer (bytes-text.ts) is boxed as the string. */
  boxU8Fn(): number {
    if (this.boxFn !== null) return this.boxFn;
    const dynRef = this.dyn.dynRef();
    const idx = this.mb.declareFunc(this.mb.funcType([this.bytesB.bytesRef()], [dynRef]), "%w.bytes.boxU8");
    this.boxFn = idx;
    const mt = this.markedT();
    const c = new Code();
    const plain = (flag: number) =>
      this.dyn.boxBytes(c, (x) =>
        this.dyn.pushNewBytesPayload(
          x,
          (y) => y.localGet(0),
          (y) => y.i32Const(flag),
        ),
      );
    if (this.text !== null) {
      c.localGet(0);
      this.text().emitIs(c);
      c.ifVoid();
      this.text().emitBox(c, 0);
      c.return_();
      c.end();
    }
    c.localGet(0);
    c.refTest(mt);
    c.ifResult(dynRef);
    c.localGet(0);
    c.refCast(mt);
    c.structGet(mt, this.kindField);
    c.i32Const(BYTES_MARK.DataView);
    c.i32Eq();
    c.ifResult(dynRef);
    boxDataView(this.dyn, c, (x) => x.localGet(0));
    c.else_();
    plain(1);
    c.end();
    c.else_();
    plain(0);
    c.end();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }
}

/* Whether a module's byte arrays carry their class at run time (GH #901).
 *
 * A marked value is a `$bytesMarked`: a subtype of `$bytes` with the same
 * storage, offset and length, plus the kind. Everything that reads a
 * `$bytes` reads it unchanged; only the boxing of a bytes<u8> value into a
 * dynamic value (bytes-mark.ts) and a test for a DataView (typed/construct.ts
 * testDataView) look at the kind. A `$bytes` that is no
 * `$bytesMarked`, or one of kind 0, is a plain Uint8Array.
 *
 * Beside the class sits `proven`: is this a Buffer the source text proves
 * (frontend/lowering/buffer-proof.ts)? It is a field of its own, here and in
 * the box, so nothing that reads the class can see it. See
 * BYTES_PAYLOAD_PROVEN (dynb/layout.ts) for who asks it.
 *
 * The marks are emitted only in a module that both makes something to mark
 * and boxes or tests byte arrays, so that every other one pays nothing. No list of
 * sources answers that: a socket's, a stream's or a file's Buffer is made
 * by the runtime, and no IR node names it. The emission itself does, as for
 * BytesDyn (dynb/bytes-dyn.ts): the module is emitted under a guess, and
 * where the finished module says otherwise, emitWasmModule emits it again.
 * The guess is only a matter of compile time. */
import type { SharedBytesKind } from "./bytes-struct.js";

/** The marks, as `$bytesMarked`'s kind field stores them. */
export const BYTES_MARK = { Buffer: 1, DataView: 2 } as const;

export class BytesMarkState {
  /** A Buffer or a DataView was asked for. */
  made = false;
  /** Some box maker of bytes<u8> values, not a `derived` one, or a test for
   * a DataView (BytesBuilder.testDataView) was emitted. */
  read = false;

  /** `live`: is the module emitted with the marks? */
  constructor(readonly live: boolean) {}

  /** Notes that the module makes a value of this kind. */
  note(kind: SharedBytesKind): void {
    if (kind === "Buffer" || kind === "DataView") this.made = true;
  }

  /** What `kind` adds to the name of a helper several callers share: with
   * the marks, each class is allocated its own way. */
  suffix(kind: SharedBytesKind): string {
    this.note(kind);
    return this.live && kind !== "Uint8Array" && kind !== "internal" ? `:${kind}` : "";
  }

  /** What the finished module says `live` should have been. */
  get needed(): boolean {
    return this.made && this.read;
  }

  /** Was the module emitted under a wrong guess? */
  get misjudged(): boolean {
    return this.live !== this.needed;
  }
}

/* Can a dynamic value of this module be a byte array (a typed array,
 * Uint8Array or Buffer)? What GH #904's `in` code depends on, so that a
 * module without one is byte-identical to a build without that code.
 *
 * No list of sources answers it: a socket's, a stream's or a fetch's
 * chunks are boxed by the runtime, and no IR node or type names them. The
 * emission itself does. Every byte-array box is made by one of two methods
 * (dynb/typed-url.ts pushNewBytesPayload and boxTyped, the only makers of
 * the `$dynBytes` and `$dynTyped` payloads), and both report here. A
 * DataView's box, made by a third (dyn-typed-ctor.ts boxDataView), does not:
 * it is no byte array to any code that asks here. So the
 * module is emitted under a guess, and once it is built `made` is the
 * truth: emitWasmModule emits it again under the truth where the guess was
 * wrong and something asked. The guess is then only a matter of compile
 * time, and a new source is covered by boxing its bytes at all.
 *
 * A box derived from one that exists (what a dynamic byte array's own
 * `slice` or `map` returns, dyn-bytes-invoke.ts, or a structured clone) is made in helpers that modules without a byte array
 * also carry; it says so (`derived`) and does not count, since the box it
 * comes from did. */
export class BytesDyn {
  /** Some box maker, not a `derived` one, was emitted. */
  made = false;
  /** Some emitted code depends on `live`. */
  asked = false;

  constructor(private readonly assumed: boolean) {}

  /** Is the module emitted with code for dynamic byte arrays? */
  get live(): boolean {
    this.asked = true;
    return this.assumed;
  }

  /** Did the emission depend on a wrong guess? `made` is the right one. */
  get misjudged(): boolean {
    return this.asked && this.made !== this.assumed;
  }
}

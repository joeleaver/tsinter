/* Byte equality of two same-kind typed arrays: the content half of
 * `assert.deepStrictEqual` / `notDeepStrictEqual` over typed arrays (the
 * brand half is a static fact the frontend folds in), the "same structure"
 * header probe of `strictEqual`'s failure message, and Buffer#equals (u8).
 *
 * Node's strict deep equality compares typed arrays of one kind as raw
 * bytes (lib/internal/util/comparisons.js, areSimilarTypedArrays): equal
 * byte lengths and identical bytes. So for Float32/Float64 arrays 0 and -0
 * differ, two NaNs are equal only with the same bit pattern, and the
 * element count alone is not the byte count: an element is `esize` bytes
 * (the kind table in ir/nodes/types.ts). Comparing only `len` bytes would
 * miss every difference past the first `len` bytes of a wider kind.
 *
 * The loose forms (deepEqual / notDeepEqual from node:assert) compare
 * Float32/Float64 arrays element by element with == instead; those fence at
 * the frontend (lowering/surfaces/fence-hints.ts's ASSERT_LOOSE_HINT), so no loose comparison
 * is ever built here. */
import { Code } from "./code.js";
import type { BytesStructType } from "./codeb/bytes-struct.js";
import { I32, type ModuleBuilder, type ValType } from "./module.js";

/** What the builder needs from BytesBuilder: the shared $bytes layout. */
export interface TypedEqualsKit {
  mb: ModuleBuilder;
  bytesType: BytesStructType;
  bytesRef: ValType;
  /** The byte-storage array type. */
  bufType: number;
  /** The non-null storage-array ref (a local's type). */
  bufRefNN: ValType;
  /** $bytes field indices: storage array, byte offset, element length. */
  fields: { storage: number; off: number; len: number };
}

/** Builds the equality function for typed arrays whose elements are
 * `esize` bytes — (a, b) → i32 bool: equal element counts and identical
 * `len × esize` bytes. Never throws. Returns the function index.
 *
 * `len × esize` cannot overflow i32: every bytes value's byte size is
 * below 2^31 (typed/element.ts's emitByteSizeGuard, SEMANTICS.md S034). */
export function buildTypedEquals(k: TypedEqualsKit, esize: 1 | 4 | 8): number {
  const name = esize === 1 ? "%w.bytes.equals" : `%w.bytes.equals.x${esize}`;
  const idx = k.mb.declareFunc(k.mb.funcType([k.bytesRef, k.bytesRef], [I32]), name);
  const c = new Code();
  const A = 0, B = 1, NBYTES = 2, BUFA = 3, BUFB = 4, I = 5;
  // Different element counts of one kind: different byte lengths.
  c.localGet(A);
  c.structGet(k.bytesType, k.fields.len);
  c.localGet(B);
  c.structGet(k.bytesType, k.fields.len);
  c.i32Ne();
  c.ifVoid();
  c.i32Const(0);
  c.return_();
  c.end();
  c.localGet(A);
  c.structGet(k.bytesType, k.fields.len);
  if (esize > 1) {
    c.i32Const(esize);
    c.i32Mul();
  }
  c.localSet(NBYTES);
  c.localGet(A);
  c.structGet(k.bytesType, k.fields.storage);
  c.localSet(BUFA);
  c.localGet(B);
  c.structGet(k.bytesType, k.fields.storage);
  c.localSet(BUFB);
  c.i32Const(0);
  c.localSet(I);
  c.block();
  c.loop();
  c.localGet(I);
  c.localGet(NBYTES);
  c.i32GeS();
  c.brIf(1);
  c.localGet(BUFA);
  c.localGet(A);
  c.structGet(k.bytesType, k.fields.off);
  c.localGet(I);
  c.i32Add();
  c.arrayGetU(k.bufType);
  c.localGet(BUFB);
  c.localGet(B);
  c.structGet(k.bytesType, k.fields.off);
  c.localGet(I);
  c.i32Add();
  c.arrayGetU(k.bufType);
  c.i32Ne();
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
  k.mb.setBody(idx, [I32, k.bufRefNN, k.bufRefNN, I32], c.bytes());
  return idx;
}

/* What a `$bytes` struct is made as, and the types that keep its making in
 * one place (GH #901).
 *
 * Every `$bytes` in a module is made by BytesBuilder.alloc
 * (typedarrays.ts), and says what the program gets in Node: a Buffer, a
 * Uint8Array, a DataView, or a value no program sees. Two things hold that:
 *   - `$bytes`'s type index is a BytesStructType, which Code.structNew and
 *     the DSL's `new_` do not take (OtherStructType): a direct site is a
 *     type error;
 *   - Code.structNew and structNewDefault refuse the index, and that of
 *     any subtype, while a module is emitted (codeb/state.ts
 *     addOwnAllocatorType), for a site that reached them through a plain
 *     `number`. A global's initializer is raw bytes neither sees:
 *     test/wasm-bytes-alloc-boundary.test.ts pins what those make. */
import type { IrBytesResultKind } from "../../../ir/nodes.js";

declare const bytesStruct: unique symbol;

/** The type index of `$bytes`, or of its marked subtype. */
export type BytesStructType = number & { readonly [bytesStruct]: true };

/** Any other struct's type index. */
export type OtherStructType = number & { readonly [bytesStruct]?: never };

/** The kind of a value made by a helper several callers share: what the
 * program gets, or a class only the value the call is on knows, at run
 * time. "receiver" is that value's own (a Buffer's `slice` is a Buffer);
 * "clone" is that of its structuredClone (a DataView's is a DataView, a
 * Buffer's a Uint8Array). */
export type SharedBytesKind = IrBytesResultKind | "clone";

/** The kind of one allocation. `{ receiver }` is the class of the bytes
 * value in that local; a bare "receiver" is that of a value the
 * allocating function is not given. */
export type BytesKind = SharedBytesKind | { readonly receiver: number };

/** What a kind adds to the name of a shared helper. No kind changes what
 * is emitted yet, so all of them share one function; a kind that comes to
 * emit its own allocation needs its own name here. */
export const BYTES_KIND_SUFFIX: Readonly<Record<SharedBytesKind, string>> = {
  Buffer: "",
  Uint8Array: "",
  DataView: "",
  internal: "",
  receiver: "",
  clone: "",
};

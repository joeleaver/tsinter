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
import type { IrBytesKind, IrBytesResultKind } from "../../../ir/nodes.js";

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
 * value in that local, `{ clone }` that of its structuredClone. */
export type BytesKind = IrBytesKind | BytesKindOf;
export type BytesKindOf = { readonly receiver: number } | { readonly clone: number };

/** The kind of one allocation in a shared helper of kind `kind`, whose
 * receiver is in the local `v`. */
export function kindFrom(kind: SharedBytesKind, v: number): IrBytesKind | BytesKindOf {
  if (kind === "receiver") return { receiver: v };
  if (kind === "clone") return { clone: v };
  return kind;
}

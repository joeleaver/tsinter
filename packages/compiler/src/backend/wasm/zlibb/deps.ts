/* What zlib.ts's ZlibBuilder needs from the module it builds into:
 * ZlibDeps (the Buffer and bytes types, and the staging cursor and the
 * memory growth the work area sits on). */
import type { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";

export interface ZlibDeps {
  /** array (mut i8) — a Buffer's storage. */
  bufType: () => number;
  /** struct (buf, off, len) — a bytes<u8> view. */
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  /** Grow linear memory so `need` bytes fit past the staging cursor. */
  ensureCapacity: (c: Code, need: () => void) => void;
  stageCursor: () => number;
}

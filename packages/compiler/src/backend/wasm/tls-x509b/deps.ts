/* What tls-x509.ts's X509Builder needs from the module it builds into:
 * X509Deps. */
import type { ValType } from "../module.js";
import type { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";

export interface X509Deps {
  strRef: () => ValType;
  strType: () => number;
  bufType: () => number;
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  /** `(bytes) -> string`, buf.toString('utf8'). */
  utf8Decode: () => number;
}

/* What tls-x509.ts's X509Builder needs from the module it builds into:
 * X509Deps. */
import type { ValType } from "../module.js";

export interface X509Deps {
  strRef: () => ValType;
  strType: () => number;
  bufType: () => number;
  bytesType: () => number;
  /** `(bytes) -> string`, buf.toString('utf8'). */
  utf8Decode: () => number;
}

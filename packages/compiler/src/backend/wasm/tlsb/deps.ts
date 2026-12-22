/* What tls.ts's TlsBuilder needs from the module it builds into:
 * TlsDeps. */
import { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { DynArrX } from "../dyn-array.js";
import type { ValType } from "../module.js";
import { NetBuilder } from "../net.js";
import { X509Builder } from "../tls-x509.js";

export interface TlsDeps {
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  net: () => NetBuilder;
  strRef: () => ValType;
  strType: () => number;
  pushStrLit: (c: Code, value: string) => void;
  concat: () => number;
  f64ToStr: () => number;
  strEq: () => number;
  tlsCallFunc: () => number;
  ensureCapacity: (c: Code, need: () => void) => void;
  stageCursor: () => number;
  namedTrap: (c: Code, message: string) => void;
  voidClos: () => { clos: number; fn: number };
  errClos: () => { clos: number; fn: number };
  sockClos: () => { clos: number; fn: number };
  nextTickEnqueue: () => number;
  excKind: () => number;
  errType: () => number;
  newError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  throwStack: (c: Code) => void;
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  bufType: () => number;
  /** `(string) -> bytes`, Buffer.from(s, 'utf8'). */
  strToBytes: () => number;
  /** `(bytes) -> string`, buf.toString('utf8'). */
  utf8Decode: () => number;
  /** `(f64) -> string`, ERR_OUT_OF_RANGE's "Received" rendering. */
  numReceived: () => number;
  /** `(string) -> string`, util.inspect of a string. */
  inspectStr: () => number;
  /** `(dyn, recurse f64, depth f64) -> string`, util.inspect. */
  inspectDyn: () => number;
  /** `(dyn) -> string`, util.format's %j. */
  formatJ: () => number;
  dynRef: () => ValType;
  dynT: () => number;
  objT: () => number;
  /** `(obj, key) -> dyn | null` */
  objGet: () => number;
  /** `(dyn) -> i32` */
  truthy: () => number;
  /** `(dyn) -> string`: ERR_INVALID_ARG_TYPE's "Received ..." */
  specificType: () => number;
  /** `(dyn) -> bytes`: a BYTES value's bytes. */
  dynBytes: () => number;
  /** The checked-dynamic ARR value's length and elements (dyn-array.ts). */
  dynArr: () => DynArrX;
  /** The string[] vector: struct (len, buf), its buffer type. */
  strVec: () => { struct: number; bufType: number };
  /** The module can replace the default CA set (tls.setDefaultCACertificates). */
  caSet: boolean;
  /** The module's one X509Builder (shared with crypto.ts). */
  x509: () => X509Builder;
}

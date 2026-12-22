/* What dgram.ts's DgramBuilder needs from the emitter that owns it:
 * DgramDeps. */
import type { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { DynArrX } from "../dyn-array.js";
import type { ValType } from "../module.js";
import type { NetBuilder } from "../net.js";

export interface DgramDeps {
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
  netCallFunc: () => number;
  ensureCapacity: (c: Code, need: () => void) => void;
  stageCursor: () => number;
  namedTrap: (c: Code, message: string) => void;
  voidClos: () => { clos: number; fn: number };
  errClos: () => { clos: number; fn: number };
  /** `(bytes, address, family, port, size) => void` — 'message' listeners. */
  msgClos: () => { clos: number; fn: number };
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
  strToBytes: () => number;
  /** `(string) -> f64`, Number(s). */
  strToNumber: () => number;
  specificType: () => number;
  dynRef: () => ValType;
  dynT: () => number;
  dynBytes: () => number;
  /** The checked-dynamic ARR value's length and elements (dyn-array.ts). */
  dynArr: () => DynArrX;
}

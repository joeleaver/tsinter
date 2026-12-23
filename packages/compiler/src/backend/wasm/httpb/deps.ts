/* What http.ts's HttpBuilder needs from the module it builds into:
 * HttpDeps (the emitter's strings, closures, errors, ticks and the
 * net builder) and the hooks a TLS module adds. */
import { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { ValType } from "../module.js";
import { NetBuilder } from "../net.js";

export interface HttpDeps {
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
  /** `(a, b) -> a + b` */
  concat: () => number;
  /** `(f64) -> string`, Number.prototype.toString */
  f64ToStr: () => number;
  /** `(a, b) -> i32` string equality */
  strEq: () => number;
  voidClos: () => { clos: number; fn: number };
  errClos: () => { clos: number; fn: number };
  dataClos: () => { clos: number; fn: number };
  sockClos: () => { clos: number; fn: number };
  /** `(req, res) => void` — 'request' listeners. */
  reqResClos: () => { clos: number; fn: number };
  /** `(res) => void` — 'response' listeners. */
  incClos: () => { clos: number; fn: number };
  nextTickEnqueue: () => number;
  excKind: () => number;
  /** One full checkpoint (ticks, then microtasks) — emitted inline. Only
   * ever emitted inside the late-bodied drain function (see drainFn). */
  checkpoint: (c: Code) => void;
  errType: () => number;
  newError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  throwStack: (c: Code) => void;
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  bufType: () => number;
  /** `(string) -> bytes` for one encoding name (Buffer.from(s, enc)). */
  strToBytes: (enc: string) => number;
  /** timers.ts */
  setTimeoutHandle: () => number;
  setInterval: () => number;
  clearTimer: () => number;
  unrefTimer: () => number;
  /** `() -> f64` the loop clock (uv_hrtime's place, in ms). */
  now: () => number;
  /** `() -> f64` the wall clock (Date.now's source, unfloored). */
  wallClock: () => number;
  /** `(string) -> string`, util.inspect of a string. */
  inspectStr: () => number;
  /** `(string array, count) -> string`: util.inspect of a string[]. */
  inspectStrArr: () => number;
  /** `(f64) -> string`, util.format's %s of a number. */
  numReceived: () => number;
  /** The late-bodied hooks: the emitter fills the drain function's body at
   * the end of emission, once every queue the module has exists. */
  registerLate: (build: () => void) => void;
  /** `(string) -> f64`, Number(s) (ToNumber). */
  strToNumber: () => number;
  /** `(bytes) -> string`, buf.toString('utf8'). */
  utf8Decode: () => number;
  /** `(string) -> string`, String.prototype.toLowerCase. */
  toLowerCase: () => number;
  /** INC-29 U4: present only in a TLS module (tls.ts): the https client's
   * dial and its request options. Every TLS-only field and branch below
   * is gated on it, so a module without TLS keeps U2's bytes. */
  tls?: HttpTlsHooks;
}

/** INC-29 U4: what a TLS module adds to the http client. */
export interface HttpTlsHooks {
  /** `(port, host, noDelay, timeout, tlso, servername) -> sock`: the
   * https Agent's createConnection (tls.connect). */
  agentConnect: () => number;
  /** The $tlso struct (an https request's TLS options). */
  tlsoT: () => number;
}

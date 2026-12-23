/* What net.ts's NetBuilder needs from the module it builds into:
 * NetDeps (the emitter's strings, closures, errors, ticks and host
 * imports) and the hooks an http, TLS or dgram module adds. */
import { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { ValType } from "../module.js";

export interface NetDeps {
  strRef: () => ValType;
  strType: () => number;
  netCallFunc: () => number;
  evPollFunc: () => number;
  /** Units G1-G3 (hostev.ts): `(base, len) -> ()`, one record of a
   * host-event source (abi.ts evPoll sources 3-5), defined only in a
   * module that reaches one — every other module's poll phase is unchanged. */
  foreign?: () => number;
  ensureCapacity: (c: Code, need: () => void) => void;
  stageCursor: () => number;
  pushStrLit: (c: Code, value: string) => void;
  namedTrap: (c: Code, message: string) => void;
  concat: () => number;
  f64ToStr: () => number;
  /** childproc.ts: `(i32) -> string`, an errno carried as -(256 + n). */
  codeName: () => number;
  /** SEMANTICS.md S118 (ostables.ts): push the host OS's libuv number for an
   * errno name; `(i32 errno) -> string` libuv's message for it ("" for none). */
  osErrnoNum: (c: Code, name: string) => void;
  osErrnoMessage: () => number;
  /** S118: `() -> i32` Node's default byte highWaterMark on the host's OS
   * (getDefaultHighWaterMark(false): 16 KiB on win32, 64 KiB elsewhere). */
  defaultHwm: () => number;
  /** childproc.ts: `(s, ptr, cut) -> next`, one UTF-16 run. */
  stageRun: () => number;
  voidClos: () => { clos: number; fn: number };
  /** (errRef) => void — 'error' listeners and write / end callbacks. */
  errClos: () => { clos: number; fn: number };
  /** (bytesRef) => void — 'data' listeners. */
  dataClos: () => { clos: number; fn: number };
  /** (sockRef) => void — 'connection' listeners. */
  sockClos: () => { clos: number; fn: number };
  nextTickEnqueue: () => number;
  excKind: () => number;
  reportUncaught: () => number;
  checkpoint: (c: Code) => void;
  errType: () => number;
  /** Push a fresh error of builtin class `className` ("%Error",
   * "%TypeError", "%RangeError") with the given name, message and code. */
  newError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** Throw the error value on top of the stack (fills the pending cell). */
  throwStack: (c: Code) => void;
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  bufType: () => number;
  /** `(string) -> bytes`, Buffer.from(s, "utf8"). */
  strToBytes: () => number;
  /** `(f64) -> string`, Node's ERR_OUT_OF_RANGE "Received" rendering. */
  numReceived: () => number;
  /** `(string) -> string`, util.inspect of a string. */
  inspectStr: () => number;
  /** The checked-dynamic value's ref type. */
  dynRef: () => ValType;
  /** `(dyn | null) -> i32`: connect's autoSelectFamilyAttemptTimeout
   * validation (null = absent); 0 with the error pending. */
  attemptCheck: () => number;
  /** INC-29 U2: present only in a module that uses node:http (http.ts).
   * Every http-only field, list and behaviour below is gated on it, so a
   * module without node:http keeps U1's bytes. */
  http?: NetHttpHooks;
  /** INC-29 U4: present only in a module that reaches node:tls or
   * node:https (tls.ts). Every TLS-only field and list below is gated on
   * it, so a module without TLS keeps U2's bytes. */
  tls?: NetTlsHooks;
  /** INC-29 U4: present only in a module that reaches node:dgram
   * (dgram.ts): the handle table also holds its UDP sockets. */
  dgram?: NetDgramHooks;
}

/** INC-29 U4: what a TLS module adds to its sockets' events. */
export interface NetTlsHooks {
  /** `(sock, kind, a, ptr, len)`: a SECURE or TLS_ERROR event (abi.ts
   * tlsCall) on a socket the module secured. */
  event: () => number;
  /** `(sock, bytes) -> i32`: 1 when the socket is a TLS socket whose
   * handshake the module has not accepted yet — the bytes are held there
   * (no application data reaches the host before the module's verdict). */
  hold: () => number;
}

/** INC-29 U4: a dgram module's UDP sockets in the shared handle table. */
export interface NetDgramHooks {
  /** The UDP socket struct type (dgram.ts). */
  type: () => number;
  /** `(udp, kind, a, ptr, len)`: an event on a UDP handle. */
  event: () => number;
  /** `(udp) -> i32`: the UDP socket holds the loop. */
  alive: () => number;
}

/** INC-29 U2: what an http module adds to its sockets and servers. */
export interface NetHttpHooks {
  /** `(sock, bytes)`: Parser::OnStreamRead — the http parser that
   * consumed this socket's handle reads the data (http.ts). */
  consumedRead: () => number;
  /** `(srv)`: httpServerPreClose, run by an http server's close. */
  preClose: () => number;
  /** timers.ts: `(clos, ms) -> id` (a one-shot with a handle). */
  setTimeoutHandle: () => number;
  /** timers.ts: `(id)` clearTimeout. */
  clearTimer: () => number;
  /** timers.ts: `(id) -> id` refresh(). */
  refreshTimer: () => number;
  /** timers.ts: `(id) -> id` unref(). */
  unrefTimer: () => number;
}

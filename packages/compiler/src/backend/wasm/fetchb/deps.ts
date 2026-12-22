/* What fetch.ts's FetchBuilder needs from the module it builds into:
 * FetchDeps. */
import { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { DynBuilder } from "../dyn.js";
import type { ValType } from "../module.js";

export interface FetchDeps {
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  dyn: () => DynBuilder;
  strRef: () => ValType;
  strType: () => number;
  lit: (c: Code, s: string) => void;
  concat: () => number;
  strEq: () => number;
  f64ToStr: () => number;
  /** The `fetch` import (abi.ts), or null in a module that only reaches
   * the AbortSignal statics (no request can exist there). */
  fetchCallFunc: () => number | null;
  evPollFunc: () => number;
  ensureCapacity: (c: Code, need: () => void) => void;
  stageCursor: () => number;
  namedTrap: (c: Code, message: string) => void;
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  bufType: () => number;
  /** `(string) -> bytes`, UTF-8 (lone surrogates as U+FFFD). */
  strToUtf8: () => number;
  /** `(bytes) -> string`, UTF-8 with a leading BOM stripped. */
  textDecode: () => number;
  /** `(string) -> dyn`, JSON.parse (a SyntaxError pending on failure). */
  jsonParse: () => number;
  promRef: () => ValType;
  promMint: () => number;
  promSettle: () => number;
  exc: () => { kindG: number; f64G: number; refG: number; preG: number };
  cellClear: (c: Code) => void;
  reportUncaught: () => number;
  checkpoint: (c: Code) => void;
  errT: () => number;
  /** class:fetchCause — errT's fields then `cause` (errRef). */
  causeT: () => number;
  /** errT carries the object-keys identity-hash slot (emitter ERR_IDH). */
  errIdh?: boolean;
  vtGlobal: (className: string) => number;
  /** GH #141: push the vt of a plain Error rebuilt from the host's name in
   * local `nameLocal` (assembler/errors/plain-error.ts emitPlainErrVtByName, foreign tags). */
  plainErrVtByName: (c: Code, nameLocal: number) => void;
  /** Push the i32 preorder position of the error the caller pushes. */
  errPre: (c: Code, pushErr: () => void) => void;
  setCellError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, code: string | null) => void;
  /** `(dyn message, dyn name) -> errRef`, new DOMException. */
  domexNew: () => number;
  voidClos: () => { clos: number; fn: number };
  setTimeoutHandle: () => number;
  unrefTimer: () => number;
  /** `(f64) -> string`, ERR_OUT_OF_RANGE's "Received" rendering. */
  numReceived: () => number;
  excObjTag: number;
  excRefTag: number;
  /** Units G1-G3 (hostev.ts): `(base, len)`, a record of a host-event
   * source, with its own listeners, death check and checkpoint. */
  foreign?: () => number;
}

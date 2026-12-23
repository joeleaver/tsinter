/* What childasync.ts's ChildAsyncBuilder needs from the module it builds
 * into: ChildAsyncDeps (the host imports, the emitter's strings,
 * closures, errors and event loop, and whether the module pipes a
 * child's output). */
import { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { ValType } from "../module.js";

export interface ChildAsyncDeps {
  strRef: () => ValType;
  /** `tsinter.cpCall`'s index. */
  cpCallFunc: () => number;
  /** `tsinter.evPoll`'s index. */
  evPollFunc: () => number;
  /** Units G1-G3 (hostev.ts): `(base, len) -> ()`, one record of a
   * host-event source (abi.ts evPoll sources 3-5), defined only in a
   * module that reaches one — every other module's poll phase is unchanged. */
  foreign?: () => number;
  /** `tsinter.write`'s index. */
  writeFunc: () => number;
  /** `emitEnsureCapacity`: `need` pushes ONE i32 and is emitted twice. */
  ensureCapacity: (c: Code, need: () => void) => void;
  /** The output-stage bump-cursor global. */
  stageCursor: () => number;
  pushStrLit: (c: Code, value: string) => void;
  /** Print `message` as the uncaught report and trap. */
  namedTrap: (c: Code, message: string) => void;
  stringVecRef: () => ValType;
  stringVecLen: (c: Code) => void;
  stringVecGet: () => number;
  /** `() -> string vec`: the module's own environment map as pairs. */
  envPairs: () => number;
  /** childproc.ts: `(s, ptr, cut) -> next`, one request run. */
  stageRun: () => number;
  /** childproc.ts: the file / args / cwd+env validators (1 = passes; 0 =
   * the pending cell is set). */
  checkFile: () => number;
  checkArgs: () => number;
  checkCwdEnv: () => number;
  /** childproc.ts: `(i32) -> string`, an errno carried as -(256 + n). */
  codeName: () => number;
  /** childproc.ts: `(i32) -> string`, a host-OS signal's name. */
  signalName: () => number;
  /** SEMANTICS.md S118 (ostables.ts): push the host OS's libuv number for
   * an errno name. */
  osErrnoNum: (c: Code, name: string) => void;
  concat: () => number;
  /** Write an Error of `className` into the pending cell. */
  throwCoded: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** Push a fresh %Error (a value). */
  newErrorCoded: (c: Code, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** The `() => void` closure pair and the user nextTick enqueue `(clos) -> ()`. */
  voidClos: () => { clos: number; fn: number };
  nextTickEnqueue: () => number;
  /** The fixed closure pairs every listener is stored as: an exit listener
   * takes (hasCode i32, code f64, signum i32), an error listener the Error. */
  exitClos: () => { clos: number; fn: number };
  errorClos: () => { clos: number; fn: number };
  excKind: () => number;
  reportUncaught: () => number;
  /** `(string) -> string`, the tier's full String.prototype.toUpperCase. */
  toUpperCase: () => number;
  /** process.ts: `(string) -> f64`, Node's Linux signal number for an
   * exact name ("" is 15 there — never asked with "" here), -1 unknown. */
  killSignalByName: () => number;
  /** `(f64) -> string`, Node's Number -> String. */
  f64ToStr: () => number;
  /** One steady-state microtask checkpoint, emitted inline. */
  checkpoint: (c: Code) => void;
  /** INC-28 U3: does this module pipe a child's output (a spawn with a
   * "pipe" slot, or child.stdout / child.stderr / a stream listener
   * reachable)? Only then does the child carry its streams and the poll
   * phase read kinds 4 and 5; every other module's bytes are U2's. */
  pipes: boolean;
  /** The $bytes struct and its i8 storage array (typedarrays.ts). */
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  bufType: () => number;
  /** The fixed closure pair a 'data' listener is stored as: (Buffer). */
  dataClos: () => { clos: number; fn: number };
}

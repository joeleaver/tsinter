/* What hostev.ts's HostEvBuilder needs from the module it builds into:
 * HostEvDeps (the host imports, the emitter's strings, closures,
 * promises and errors, and which surfaces the module reaches). */
import { Code } from "../code.js";
import type { BytesKind, BytesStructType } from "../codeb/bytes-struct.js";
import type { ValType } from "../module.js";

export interface HostEvDeps {
  /** `tsinter.evPoll`'s index. */
  evPollFunc: () => number;
  /** `tsinter.sigCall`'s index (G1). */
  sigCallFunc: () => number;
  /** `emitEnsureCapacity`: `need` pushes ONE i32 and is emitted twice. */
  ensureCapacity: (c: Code, need: () => void) => void;
  /** The output-stage bump-cursor global. */
  stageCursor: () => number;
  /** Print `message` as the uncaught report and trap. */
  namedTrap: (c: Code, message: string) => void;
  /** The `() => void` closure pair (every signal listener's shape). */
  voidClos: () => { clos: number; fn: number };
  excKind: () => number;
  reportUncaught: () => number;
  /** One steady-state microtask checkpoint, emitted inline. */
  checkpoint: (c: Code) => void;
  /** Which surfaces this module reaches (static prescan facts). */
  signals: boolean;
  watch: boolean;
  /** Unit G3: `tsinter.watchCall`'s index. */
  watchCallFunc: () => number;
  /** fs.ts: `(path) -> i32`, the start (handle, or a failure with the
   * pending cell set), and `(status, filename | null) -> ()`, the error. */
  watchStart: () => number;
  watchError: () => number;
  strRef: () => ValType;
  strType: () => number;
  pushStrLit: (c: Code, value: string) => void;
  /** The `(string) => void` closure pair (a watch listener's eventType form). */
  strClos: () => { clos: number; fn: number };
  /** Unit G2: stdin and readline. */
  stdin: boolean;
  /** `tsinter.stdinCall`'s index. */
  stdinCallFunc: () => number;
  /** The $bytes struct and its i8 storage array (typedarrays.ts). */
  bytesType: () => BytesStructType;
  /** Makes a bytes value of the storage, byte offset and length on the
   * stack; `kind` is what the program gets for it (typedarrays.ts
   * alloc). */
  allocBytes: (c: Code, kind: BytesKind) => void;
  bufType: () => number;
  /** The `(Buffer) => void` closure pair a 'data' listener is stored as. */
  dataClos: () => { clos: number; fn: number };
  /** promises.ts: the promise ref, `mint() -> promise` and
   * `settle(p, kind, f64, ref, pre, state)`; EXC_OBJ is the unread kind of a
   * ref payload. */
  promRef: () => ValType;
  promMint: () => number;
  promSettle: () => number;
  excObjKind: number;
  /** Write the string on the stack to fd 1, synchronously. */
  writeStdout: (c: Code) => void;
  /** strdec.ts: `(enc, pending, chunk) -> string` / `-> f64`. */
  strdecWrite: () => number;
  strdecNext: () => number;
  /** `%w.strConcat(a, b) -> string`. */
  concat: () => number;
  /** Write an Error of `className` with a code into the pending cell. */
  throwCoded: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** `tsinter.now`'s index (the monotonic clock; readline's kSawReturnAt). */
  nowFunc: () => number;
}

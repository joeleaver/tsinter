/* What childproc.ts's ChildProcBuilder needs from the module it builds
 * into: ChildProcDeps (the host imports, the emitter's strings, string
 * vecs, bytes, errors and number formatting, and the module's own
 * environment). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";

export interface ChildProcDeps {
  strRef: () => ValType;
  strType: () => number;
  /** `tsinter.cpCall`'s index, or a descriptive throw (the emitter's
   * `cpCallFuncOrThrow`). */
  cpCallFunc: () => number;
  /** `tsinter.write`'s index — every module imports it. */
  writeFunc: () => number;
  /** `emitEnsureCapacity`: `need` pushes ONE i32 and is emitted twice. */
  ensureCapacity: (c: Code, need: () => void) => void;
  /** The output-stage bump-cursor global. */
  stageCursor: () => number;
  /** Push a compile-time string literal. */
  pushStrLit: (c: Code, value: string) => void;
  /** SEMANTICS.md S118 (ostables.ts): `(i32 host errno) -> string` Node's
   * code ("" for none), `(i32 host signal) -> string` its name. */
  osErrnoName: () => number;
  osSignalName: () => number;
  /** Print `message` as the uncaught report and trap. */
  namedTrap: (c: Code, message: string) => void;
  stringVecRef: () => ValType;
  /** With a string vec on the stack, push its i32 length. */
  stringVecLen: (c: Code) => void;
  /** `(vec, f64 index) -> string`. */
  stringVecGet: () => number;
  bytesRef: () => ValType;
  /** `(string) -> bytes` — Buffer.from(s, "utf8"). */
  bytesFromStrUtf8: () => number;
  /** `(bytes) -> f64` length. */
  bytesLength: () => number;
  /** `(bytes, f64 index) -> f64` byte. */
  bytesGetElem: () => number;
  /** `(f64 len) -> bytes`, zero-filled. */
  bytesNewLen: () => number;
  /** `(bytes, f64 index, f64 value) -> void`. */
  bytesSetElem: () => number;
  /** `(bytes) -> string` — the utf8 decoder. */
  bytesToStrUtf8: () => number;
  /** Build a builtin error of `className` and write it into the pending
   * exception cell (the caller's own check unwinds). */
  throwCoded: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** Push a FRESH %Error object (name "Error") — a value, not a throw. */
  newErrorCoded: (c: Code, pushMessage: (c: Code) => void, pushCode: (c: Code) => void) => void;
  /** The %Error object's value type. */
  errRef: () => ValType;
  /** `(string, string) -> string`. */
  concat: () => number;
  /** `(f64) -> string`, Node's Number -> String. */
  f64ToStr: () => number;
  /** `(string) -> string`, util.inspect of a string under the default
   * options (inspb/leaves.ts's formatPrimitive string arm). */
  inspectStr: () => number;
  /** `(string) -> f64`: Node's Linux signal number for a name, 15 for
   * "", -1 when unknown (process.ts). */
  killSignalByName: () => number;
  /** `() -> string vec`: a fresh [k0, v0, ...] copy of the module's own
   * environment map (process.ts envPairs). */
  envPairs: () => number;
}

/* What process.ts's ProcessBuilder needs from the module it builds
 * into: ProcessDeps. */
import { Code } from "../code.js";
import type { ValType } from "../module.js";
import type { VecInfo } from "../arrays.js";

export interface ProcessDeps {
  strRef: () => ValType;
  strType: () => number;
  /** `%w.strEq(ref,ref)->i32` — content equality, for the env key scan. */
  strEq: () => number;
  hostStrFunc: () => number;
  hostNumFunc: () => number;
  exitFunc: () => number;
  /** `tsinter.kill`'s index (INC-26 P3, design §2.7) — present whenever
   * `process.kill`/`process.killNum` is reached. */
  killFunc: () => number;
  /** `tsinter.chdir`'s index (INC-26 P3, design §0.5 W5) — present
   * whenever `process.chdir` is reached. */
  chdirFunc: () => number;
  /** `tsinter.umask`'s index (INC-26 P3, design §0.5 W4) — present
   * whenever `process.umask` is reached. */
  umaskFunc: () => number;
  /** `%w.nexttick.enqueueRaw(fn)` — INC-26 P3, L5 (DECISIONS.md
   * 416a45a1): the stage-B raw-marker seam (nexttick.ts), streamb/tick.ts's
   * `scheduleTick`/`dispatchOne` precedent — `emitWarning`'s deferral
   * posts ONE bare `() -> ()` marker per warning onto the SAME nextTick
   * queue user callbacks use, so warnings interleave in true FIFO order. */
  enqueueRaw: () => number;
  /** nexttick.ts's `rawFnType()` — the bare-funcref signature
   * `dispatchWarnings` (below) must declare itself with. */
  rawFnType: () => number;
  /** `%w.proc.defaultWarningReport(warning: dyn) -> void` (emitter.ts) —
   * called from `dispatchWarnings`'s own raw-marker body AFTER listener
   * dispatch, per L5's ordering. */
  defaultReportHelper: () => number;
  /** Is every runtime call of the module checked (Assembler.checksCalls)? */
  checked: boolean;
  /** Unchecked: `%w.proc.refusedCodeCasts(dyn) -> void`, run before the
   * report of a warning whose code Node refuses. */
  refusedCodeCasts: () => number;
  /** `%w.toInt32(f64)->i32` — NOT used for argc/pair-count (see readHostStr
   * and the snapshot loaders' own comments on why a trapping truncation is
   * the right defensive choice there instead). Kept for callers that need
   * ECMA ToInt32 specifically (the `process.exit` dispatch arm, emitter.ts). */
  toInt32: () => number;
  /** `emitEnsureCapacity`'s own signature: `need` pushes ONE i32 (bytes
   * needed beyond the cursor) and is emitted TWICE by the callee. */
  ensureCapacity: (c: Code, need: () => void) => void;
  /** The output-stage bump-cursor global (emitter.ts's `cursorGlobal`) —
   * hostStr writes AT this value without advancing it (abi.ts §2.2/M-17). */
  stageCursor: () => number;
  /** `%w.str.toWellFormed`: environment values go through UTF-8. */
  toWellFormed: () => number;
  /** The `arrayOf(STRING)` VecInfo/ops, shared by argv and both env vecs —
   * structurally one vec type, reused three times. */
  stringVecInfo: () => VecInfo;
  stringVecRef: () => ValType;
  stringVecNewLen: () => number;
  stringVecGet: () => number;
  stringVecSet: () => number;
  stringVecPushOne: () => number;
  stringVecSplice: () => number;
  /** `%w.concat(str, str) -> str`. */
  concat: () => number;
  /** The (closure-struct, function-type) pair for a wasm-level closure
   * signature — assembler/closures/types.ts's own `closPairFor`, threaded through so this
   * file never needs its own closure-type bookkeeping. */
  closPairFor: (params: ValType[], results: ValType[]) => { clos: number; fn: number };
  /** `dyn`'s own ref type — the rejection listeners' payload arguments
   * (reason, promise) are ALWAYS dyn-boxed (Node's ambient callback
   * shape), unlike onExit's closure itself which is statically typed. */
  dynRef: () => ValType;
  /** `%w.dyn.check:<(dyn,dyn)=>void>` — unwraps an ALREADY KIND-CHECKED
   * dyn function value into a callable closure of that exact shape
   * (assembler/dyn/walker-kit.ts's `dynCheckHelper`, memoized by type — safe to call from
   * anywhere, unlike `acquireScratch`, because it builds its OWN
   * independent function via its own locals, never touching `this.fn`).
   * Takes (dyn, path) per its own signature; `dynPathNull` is the null
   * path value dynCheckHelper's error arm would render (never taken here
   * — the dispatch arm already validated callability at REGISTRATION,
   * and the list only ever stores what passed that check).
   * WHY UNWRAP AT DISPATCH TIME AND NOT AT REGISTRATION: the list stores
   * the RAW dyn value (not the unwrapped closure) specifically so
   * `offUnhandledRejection`'s identity comparison is against the SAME
   * object `onUnhandledRejection` was given — unwrapping is not
   * guaranteed to be identity-stable across two separate calls, and
   * storing the unwrapped form would have made removal-by-identity
   * silently unreliable. */
  rejCheckHelper: () => number;
  dynPathT: () => number;
  /** `%w.dyn.strictEq(dyn,dyn)->i32` — Node's own `===`, which for two
   * FUNC-kind dyn values compares the underlying closure (`FN_CLOS`), NOT
   * the dyn wrapper struct (dyn.ts's own B.1a: "the box is a boundary
   * artifact, never the identity"). REQUIRED for `offUnhandledRejection`:
   * `dyn.boxFunc` allocates a FRESH `$dyn` wrapper on every box (measured
   * — no interning), so two separate references to the SAME closure
   * variable produce two DIFFERENT dyn wrapper objects; a raw `ref.eq` on
   * the wrappers would never match even the closure that was JUST
   * registered. This was caught by the forced-host row itself, not by
   * inspection — see findings. */
  dynStrictEq: () => number;
  /** RULING P1-R3: `%w.dyn.check:<(dyn)=>void>` — `rejCheckHelper`'s own
   * shape, ONE parameter instead of two: Node's real `rejectionHandled`
   * event calls its listener with ONLY the promise (measured directly,
   * five Node v24.18.1 probes; the ORIGINAL ruling text's "with the
   * reason" was loose shorthand — this file follows Node, not the
   * paraphrase, per CLAUDE.md's own "Node is the oracle"). */
  rejHandledCheckHelper: () => number;
  /** Push a UTF-16 string LITERAL onto `c`'s stack (assembler/strings/pooled-literals.ts's
   * `pushStrLitInto`, threaded through — INC-26 P3, `killSignalByNameHelper`'s
   * ONLY use so far). */
  pushStrLit: (c: Code, value: string) => void;
  /** SEMANTICS.md S118 (ostables.ts): `%w.os.signalByName` and the
   * host OS's number for one signal name, pushed. */
  osSignalByName: () => number;
  osSignalNum: (c: Code, name: string) => void;
  /** The pending-exception cell's four globals (assembler/errors/exceptions.ts's `exc()`) —
   * needed ONLY by `exitDrain`, to snapshot-clear-restore around EACH
   * listener call. Without this, a listener that itself throws (M-18(ii))
   * would overwrite the cell the CALLER (reportUncaughtHelper / emitReport)
   * is about to render its OWN report from — the drain runs BEFORE that
   * render, per design §4.4, so corrupting the cell here would print the
   * wrong exception. The listener's own throw is itself silent (Node's
   * own measured behaviour: no second report, the exit code unchanged),
   * which the drain gets for free by restoring the cell unconditionally. */
  excCell: () => { kindG: number; f64G: number; refG: number; preG: number; refType: ValType };
}

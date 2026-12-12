/* INC-26 pass P6 (brief-p6-v2.md 77aed358d6ca166c/65 + delta-01
 * 58fd63fe6a4b026f/17 + delta-02 eba33a02484f182e/26, enumerated by
 * delta-order-p6.txt; cp1-plan-p6.txt 3dd2d6d407ca4eb0/578 + its addendum
 * b0feebfff5c49576/233) — the fs argument-validation ladders' own builder,
 * in PathBuilder's shape (its own `cached()` memo, its own `%w.fsl.*`
 * name prefix). CHECKPOINT-1 SCOPE: exactly two of the twelve keys,
 * fs.toUnixTimestamp and fs.existsChk (the timer arm) — the other ten
 * follow in later checkpoints, IN THE C's ORDER of checks unless §0 names
 * a measured Node correction (rule 9): transcribed from
 * packages/runtime/src/scr_bytes_io.c:234-665 (region 92ed64ec), Node
 * wins wherever the brief says so, and a C divergence the brief does not
 * name is a board (#153/#154), never copied and never "fixed" under
 * packages/runtime/src/.
 *
 * fs.toUnixTimestamp (:241) — numeric STRINGS short-circuit first via
 * ToNumber's loose-equality gate (self-equality rejects only a genuine
 * NaN parse); THEN finite NUMBERS pass, negatives answering now()/1000
 * (Node's "past times" shape — the row pins TYPE only, never the exact
 * value); everything else throws Node's exact ERR_INVALID_ARG_TYPE, with
 * its own typo ("an Time in seconds") preserved verbatim. Node's Date arm
 * is UNREACHABLE BY CONSTRUCTION here (classes/new-builtins.ts refuses
 * `new Date(...)`; no "date" kind in DYN_HANDLE_KINDS) — no arm, no entry.
 *
 * fs.existsChk (:381) — cb must be a function (the ONE throwing arm);
 * a path that is neither string nor Buffer answers `callback(false)`
 * SYNCHRONOUSLY (Node's own wart, kept exactly — the callback runs
 * BEFORE the caller's next statement); every other path schedules the
 * REAL probe on a 0ms timer via a hand-built TWO-CAPTURE closure (path,
 * cb) — the wasm analogue of the C's `scr_fs_exists_fire`/
 * `scr_set_timeout(clo, 0)`. The fire function reuses P4's EXISTING
 * `existsSyncHelper()` (fs.ts:1754) for the STRING-path answer; a BYTES
 * (Buffer) path reaching the fire function TRAPS — an honest, loud
 * failure (never a silent wrong answer) because no bytes-to-string
 * decode primitive exists anywhere in this backend today (grepped; none
 * found) and neither corpus program ever supplies a Buffer path to
 * fs.exists. STATED here rather than silently narrowed; a future pass
 * that needs it builds the decoder and lifts the trap.
 *
 * THE PRESCAN WIDENING (delta-02, CP1-D-prescan): both arms reuse HOST
 * IMPORTS (`tsinter.wallClock`, the timer heap's `tsinter.now`,
 * `tsinter.fsCall` via existsSyncHelper) that emitter.ts mints only when
 * a static IR prescan recognizes the reaching construct BY NAME — see
 * emitter.ts's `dateNowReachable`/`timerSurfaceReachable`/
 * `fsCallReachable`, each widened by one exact-match line citing the
 * `process.activeResources` precedent already sitting in
 * `timerSurfaceReachable`'s own comment (this same failure class, found
 * and fixed once before P6 existed).
 *
 * THE ERROR SHAPE (§0.5): every throw here is
 * `emitSetCellError(c, className, name, pushMessage, codeLit)` — the SAME
 * primitive `error.argTypeThrow`'s own dispatch arm uses (emitter.ts
 * ~12543), injected because this file's functions are STANDALONE (no
 * `this.fn`/`this.emitUnwind()` to call): each arm sets the pending
 * exception cell and returns a PLACEHOLDER value, exactly fs.ts's own
 * documented contract ("the CALLER does `code.call(...);
 * this.emitPendingCheck();` immediately after") — never calling unwind
 * itself. */
import { Code } from "./code.js";
import { ModuleBuilder, type ValType } from "./module.js";
import { installPart } from "../../partial-class/install-part.js";
import { fslTimestampPart } from "./fsl/timestamp.js";
import { fslExistsPart } from "./fsl/exists.js";
import { fslEncodingPart } from "./fsl/encoding.js";
import { fslMkdtempPart } from "./fsl/mkdtemp.js";
import { fslPathOptsPart } from "./fsl/path-opts.js";
import { fslStreamOptsPart } from "./fsl/stream-opts.js";
import { fslReadPart } from "./fsl/read.js";
import { fslLchmodPart } from "./fsl/lchmod.js";

export interface FsLaddersDeps {
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  strRef: () => ValType;
  strType: () => number;
  dynRef: () => ValType;
  dynT: () => number;
  arrRef: () => ValType;
  /** `%w.strToNum(s) -> f64` — StringToNumber, ECMA-262 7.1.4.1.1
   * (emitter.ts's existing `strToNumHelper`). */
  strToNum: () => number;
  /** `tsinter.wallClock`'s import index — present because
   * `dateNowReachable` now also recognizes "fs.toUnixTimestamp"
   * (delta-02). Milliseconds since epoch, f64, Date.now()'s own value. */
  wallClockFunc: () => number;
  /** `%w.dyn.specificType(d) -> str` — the "Received ..." tail. */
  specificType: () => number;
  /** `%w.strConcat`-equivalent (assembler/scalar/strings.ts's `concatHelper`). */
  concat: () => number;
  /** Push a compile-time string literal onto `c` (assembler/strings/pooled-literals.ts's
   * `pushStrLitInto`). */
  pushStrLit: (c: Code, value: string) => void;
  /** The general cell-error builder (assembler/errors/set-cell.ts's `emitSetCellError`,
   * the explicit-buffer form — `error.argTypeThrow`'s own primitive). */
  setCellError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, codeLit: string | null) => void;
  /** Box an i32 boolean into a `$dyn` (emitter.ts's `dyn.boxBool`,
   * inline-emitting — leaves a dynRef on `c`'s stack). */
  boxBool: (c: Code, pushValue: (c: Code) => void) => void;
  /** THE immortal `undefined` dyn singleton's global index
   * (`dyn.undefinedGlobal()`, `scr_dyn_undefined()`'s wasm home). */
  undefinedGlobal: () => number;
  /** `%w.dyn.call(callee, args, what) -> dyn` — call a dyn value as a
   * function (`dynCall`'s own primitive; a null answer means the
   * exception cell is pending, exactly the C's `scr_dyn_call` contract). */
  callFn: () => number;
  /** `%w.vec.push1:dyn` — append one dyn value to a dyn array
   * (`dyn.arrPush()`). */
  arrPush: () => number;
  /** A fresh, empty dyn array (`vecs.newLen(dynVecInfo())` — f64 length
   * 0 already applied by the caller here). */
  dynArrNewLen: () => number;
  /** P4's EXISTING `fs.ts` helper (fs.ts:1754): `%w.fs.existsSync(path)
   * -> i32` bool, no error path at all (design's PROBE-SHAPED rule). */
  existsSyncHelper: () => number;
  /** timers.ts's statement-position `%w.timers.setTimeout(closRef, ms)`
   * — no handle, matching fs.exists' own "never hands JS a Timeout". */
  setTimeout: () => number;
  /** The base `() => void` closure pair every timer callback uses
   * (assembler/closures/types.ts's `this.closPairFor([], [])`, `voidClos()`'s own value —
   * `timerSurfaceReachable` now also recognizes "fs.existsChk", delta-02). */
  voidClosPair: () => { clos: number; fn: number };
  /** "Print the reason, then trap" — S058's cycle-trap primitive
   * (inspect.ts's own `namedTrap` dep, emitter.ts ~6363), reused here for
   * board #155: a NAMED, loud, uncatchable trap for a reachable input
   * this backend genuinely cannot answer yet, never a bare `unreachable`
   * (which is indistinguishable from a compiler defect). */
  namedTrap: (c: Code, message: string) => void;

  /* ── added for the remaining ten keys (mkdtempChk onward) ──────────── */
  /** dyn.ts's OBJ payload accessors — `objGet` for assertEncoding's
   * options.encoding read, `objT`/`objRef`/`entriesArrayType`/`entryT`/
   * `entryRef` for mkdtempSyncChk's own OWN entry-by-entry utf8 walk
   * (scr_fs_mkdtemp_sync_chk's loop, ported — objGet alone cannot tell
   * "no OTHER key present", only "is this key present"). */
  objT: () => number;
  objRef: () => ValType;
  objGet: () => number;
  entriesArrayType: () => number;
  entryT: () => number;
  entryRef: () => ValType;
  /** Unit A3: dyn.guardCell — the named refusal of an island getter met by
   * a raw entry read (nothing where getters cannot exist). */
  guardCell: (c: Code) => void;
  /** `%w.strEq(ref,ref)->i32` — content equality, for the entry-key walk. */
  strEq: () => number;
  /** `%w.bytes.isEncoding(str) -> i32` (typed/write-string.ts, Buffer.isEncoding). */
  isEncoding: () => number;
  /** `%w.bytes.numReceived(f64) -> str` — Node's ERR_OUT_OF_RANGE
   * "Received" rendering, underscore grouping included (typed/errors.ts,
   * reused verbatim per rev-29's own CP1 note — never re-derived). */
  numReceived: () => number;
  /** `%w.jsToNumber(dyn) -> f64` — full ECMA ToNumber (emitter.ts's
   * existing `jsToNumberHelper`), for readChk's `length |= 0` coercion. */
  jsToNumber: () => number;
  /** `%w.toInt32(f64) -> i32` — ECMA ToInt32 (emitter.ts's existing
   * `toInt32Helper`), readChk's other half of `length |= 0`. */
  toInt32: () => number;
  /** `%w.dyn.notFn(what) -> void` (dyn.ts:5320) — reused verbatim for the
   * lchmod family's Linux not-a-function arms, confirmed by CP1's FIRST
   * MEASUREMENT (B) to throw with no `code` property. */
  notFn: () => number;
  /** P4's EXISTING `fs.ts` helper: `%w.fs.mkdtempSync(prefix) -> str`,
   * may set the pending cell (ENOENT etc.) — the caller's
   * `emitPendingCheck()` handles it, same contract as every other fs.ts
   * wrapper. */
  mkdtempSyncHelper: () => number;
  /** typed/element.ts's `.length` accessor (readChk's buffer-bound check). */
  bytesLength: () => number;
  /** dyn.ts's `$dynBytes` WRAPPER struct type (`{bytes, isBuffer}`) — a
   * BYTES-kind dyn's DYN_REF holds THIS, never the raw `$bytes` struct
   * directly (dyn.ts's own `bytesPayloadBytes`, mirrored here since it
   * is Emitter-private-adjacent and this file needs the same unwrap). */
  bytesPayloadT: () => number;
}

export class FsLaddersBuilder {
  readonly fns = new Map<string, number>();
  existsFireShape: { struct: number; fn: number } | null = null;

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: FsLaddersDeps,
  ) {}

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.fsl.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /** The Node-exact ERR_INVALID_ARG_TYPE shape `error.argTypeThrow`'s own
   * dispatch arm builds, factored for reuse across every ladder arm:
   * `The "<name>" argument must be <expected>. Received <specificType(got)>`. */
  throwArgType(c: Code, name: string, expected: string, pushGot: (c: Code) => void): void {
    this.deps.setCellError(
      c,
      "%TypeError",
      "TypeError",
      (cc) => {
        this.deps.pushStrLit(cc, `The "${name}" argument must be ${expected}. Received `);
        pushGot(cc);
        cc.call(this.deps.specificType());
        cc.call(this.deps.concat());
      },
      "ERR_INVALID_ARG_TYPE",
    );
  }

  // fsp.lchmodChk is NOT built here: emitFspSettled uses Emitter's own
  // `this.fn`-scoped scratch-local pool (acquireScratch/releaseScratch),
  // which is only correctly bound while Emitter is walking the ACTUAL
  // enclosing function — a standalone fs-ladders.ts cached() function
  // would corrupt that pool (its build callback runs synchronously
  // mid-walk of whatever OTHER function contains the call site, not a
  // dedicated frame of its own). Built directly in emitter.ts's own
  // dispatch case instead, exactly where P5's own fsp twins live and for
  // the identical reason.

  /** A compile-time string literal pushed as a NARROWED (non-null)
   * string ref — `pushStrLit` alone leaves whatever nullability the
   * injected helper declares; every call site here that immediately
   * feeds `strEq`/`isEncoding` needs the narrowed form, so this wraps it
   * once rather than repeating a cast at each site. */
  pushLitAsStr(c: Code, value: string): void {
    this.deps.pushStrLit(c, value);
  }
}

/* FsLaddersBuilder's methods that live in part files (fsl/, partial-class/install-part.ts). */
installPart(FsLaddersBuilder, fslTimestampPart);
installPart(FsLaddersBuilder, fslExistsPart);
installPart(FsLaddersBuilder, fslEncodingPart);
installPart(FsLaddersBuilder, fslMkdtempPart);
installPart(FsLaddersBuilder, fslPathOptsPart);
installPart(FsLaddersBuilder, fslStreamOptsPart);
installPart(FsLaddersBuilder, fslReadPart);
installPart(FsLaddersBuilder, fslLchmodPart);

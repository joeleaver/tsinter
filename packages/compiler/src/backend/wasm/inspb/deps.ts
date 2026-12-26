/* What inspect.ts's InspectBuilder needs from the module it builds into:
 * InspectDeps (the emitter's string types, literals and number
 * printing, and the dyn, BigInt and error surfaces it calls). */
import { Code } from "../code.js";
import type { DynBuilder } from "../dyn.js";
import type { ValType } from "../module.js";

export interface InspectDeps {
  strRef: () => ValType;
  strType: () => number;
  /** A module that uses BigInt: the dynamic BIGINT kind prints `123n`
   * (bigint.ts's struct type and decimal ToString). */
  big?: { bigType: () => number; inspect: () => number };
  /** Push an interned string literal (the emitter's data-segment path). */
  lit: (c: Code, s: string) => void;
  /** `%w.f64ToStr` — the trailer's count. */
  f64ToStr: () => number;
  /** The exception struct and its slot indices: insp.error reads
   * name/message/code straight off an errT (the representation every
   * builtin error class and its subclasses share). */
  errT: () => number;
  errName: () => number;
  errMessage: () => number;
  errCode: () => number;
  /** GH #147: `(err) -> str` — the header Node prints before `: message`
   * (improveStack over the `name` slot; "" prints `[message]`), and
   * `(err) -> str` — its constructor's name, what Node names an error
   * with extra properties beyond the depth budget. Each is a named fence
   * where this tier cannot name the class. */
  errHead: () => number;
  errCtor: () => number;
  /** The dyn representation — the walker's whole vocabulary (kinds, the
   * ARR/OBJ/FUNC payload accessors, and `objWalk` for key ORDER). */
  dyn: () => DynBuilder;
  /** `%w.inspF64` — inspect's number arm (ToString, except -0 prints
   * "-0"). The frontend reaches it as the `insp.f64` libCall; the dyn
   * walker needs the same helper for a NUM box. */
  inspF64: () => number;
  /** Fill the exception cell with a fresh error of `className`. The dyn
   * walker's ONE throw is the promise fence (SEMANTICS.md S030). */
  throwError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void) => void;
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  /** The exception cell's kind global — 0 when nothing is pending. Every
   * recursive step of the walker tests it, so a fence deep in a tree
   * unwinds instead of rendering the rest into a string nobody reads. */
  excKind: () => number;
  /** Is every runtime call of the module checked (Assembler.checksCalls)? */
  checked: boolean;
  /** Empty the exception cell. */
  clearExc: (c: Code) => void;
  /** The `$bytes` struct's wasm ref type, and its element accessors —
   * `bufferForm`'s hex render and the dyn walker's BYTES arm need both,
   * the same helpers typedarrays.ts's own accessors and jsonb/put-dyn.ts's putDyn
   * BYTES arm already use. */
  bytesRefU8: () => ValType;
  bytesLen: () => number;
  bytesGet: () => number;
  /** `%w.strCmpU16(a,b) -> -1|0|1` — Array.prototype.sort's default
   * comparator over strings (UTF-16 code-unit lexicographic order), the
   * SAME helper the frontend's own `.sort()` lowering and the OBJ-key
   * width-widening walk already use (increment 23 P2a, design-p2.txt
   * A.4: the assert renderer's entry sort is this, not a byte compare —
   * S002 stores UTF-16 code units, so no special case is needed). */
  strCmpU16: () => number;
  /** `%w.str.trim:end(s) -> str` — JS's REAL `trimEnd` (the full ECMA
   * White_Space + LineTerminator scan `strings.ts`'s `trim` already
   * implements for the frontend's own `.trimEnd()` lowering), reused
   * verbatim by `printMyersDiff` (design-p2.txt C.7 note (b)) rather
   * than inheriting C's narrower "strip '\n' and ' ' only" loop. */
  strTrimEnd: () => number;
  /** Prints "Uncaught " + `message` to fd 2 — S007's own reporter
   * (`%w.err.reportUncaught`) invoked DIRECTLY on a fresh EXC_STR cell
   * rather than through the normal pending-cell unwind (setUncaughtError
   * followed by every caller's own check-and-propagate) — and then
   * traps. UNCATCHABLE (nothing rethrows it; the current wasm function
   * halts right here) and NEVER RETURNS. For a refusal so deep inside a
   * recursive render that wiring a genuine catchable throw back out
   * through the whole walker is not worth building this pass
   * (SEMANTICS.md S058's own cycle trap, increment 23 P2b: previously a
   * bare `unreachable`, now named on stderr per the register's own
   * "reachable runtime refusals are named" rule). */
  namedTrap: (c: Code, message: string) => void;
  /** INC-27 U5: the DOMException view insp.error needs — present ONLY in
   * a module that can mint a DOMException (the emitter's static
   * prescan), so the error leaf is byte-identical everywhere else. Each
   * pusher reads the errT in local `slot`; `head` is a helper (name) →
   * the bracket's header by Node's rule (see error()); `pending` fires
   * when rendering a cause left an exception in the cell (the uncaught
   * report — this leaf cannot throw). */
  /** Board #192: the module reaches `insp.dynHidden` (util.format's %o
   * over a dyn value), so the walker carries the showHidden arms. Absent,
   * every module keeps its bytes. */
  showHidden?: true;
  /** Array-extending interfaces (frontend array-extras/): where some core
   * carries an extras table, `of` is `(eqref) → (ref null $dyn)`, the
   * table of the static value a view's token names (null: none), and
   * `count` `(eqref) → i32`, its named-member count. Absent, every module
   * keeps its bytes. */
  extras?: { of: () => number; count: () => number };
  /** fs/promises FileHandle: push the error's own `syscall` (a string,
   * or null) — printed after `code` (Node's own key order). */
  syscall?: (c: Code, errLocal: number) => void;
  domex?: {
    isDomex: (c: Code, slot: number) => void;
    hasCause: (c: Code, slot: number) => void;
    cause: (c: Code, slot: number) => void;
    head: () => number;
    pending: (c: Code) => void;
  };
  /** GH #137: an error held in a dynamic value (S021's encoding). `head`
   * is `(box) -> str`, the header Node prints before `: message`
   * (improveStack applied); `ctorName` is `(box) -> str`, its class's
   * name (a named fence where it has none); `vt` pushes a plain Error's
   * vt for the stand-in error the rendering is built through. */
  errDyn?: {
    head: () => number;
    ctorName: () => number;
    vt: (c: Code) => void;
    strEq: () => number;
    concat: () => number;
  };
}

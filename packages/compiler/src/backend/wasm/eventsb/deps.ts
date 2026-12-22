/* What events.ts's EventsBuilder needs from the module it builds into:
 * EventsDeps (the runtime fence, the emitter's strings, closures, dyn
 * values and errors). */
import { Code } from "../code.js";
import type { ValType } from "../module.js";

export interface EventsDeps {
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  strRef: () => ValType;
  strEq: () => number;
  /** `(root) -> void`, run after a 'readable' listener leaves an emitter
   * (streamb/flow.ts, onReadableRemoved); null where no stream needs it. */
  readableRemoved: (() => number) | null;
  /** dyn.ts's uniform call-glue signature — `(clos: eq, args: dyn[]) ->
   * dyn` — reused verbatim as the entry's own thunk type. */
  thunkSig: () => number;
  dynArrRef: () => ValType;
  /** The emitter ROOT's own struct — every general helper's "receiver"
   * parameter, so ONE function serves every emitter-rooted class (a
   * subclass struct is a wasm SUBTYPE and upcasts for free). */
  rootRef: () => ValType;
  rootStruct: () => number;
  excKind: () => number;
  /** A fresh `string[]` vector (arrays.ts) — the SAME VecInfo the
   * ordinary `eventNames(): string[]` return type maps to, so the
   * libCall answers exactly the wasm type its declared IR return type
   * already expects. */
  stringVecRef: () => ValType;
  stringVecNewLen: () => number;
  stringVecPushOne: () => number;
  /** The shared builtin-error struct (`class:err`) — every error-rooted
   * class (the five builtins, every user `extends Error`) subtypes it, so
   * one nullable ref names every 'error' payload this tier can build.
   * The 'error' bucket's thunk takes it DIRECTLY (no dyn box — the file
   * header's "one exception"). */
  errRef: () => ValType;
  /** %w.f64ToStr — renders a number for the maxListeners ladder's
   * "Received <n>" tail (oracle-measured, scr_f64_to_str's twin). */
  f64ToStr: () => number;
  /** %w.concat — the ladder messages' builder. */
  concat: () => number;
  /** Push an interned string literal onto `c`'s stack. */
  lit: (c: Code, s: string) => void;
  /** dyn.ts's boxStr — boxes a raw string ref into a dyn STR value, for
   * the meta-events' one-string tuple (newListener/removeListener). */
  boxStr: (c: Code, pushValue: (c: Code) => void) => void;
  /** The dyn args vector's raw buffer array type and outer struct type
   * (arrays.ts's VecInfo, the SAME one dyn.ts's ARR payload and every
   * `emitter.emit` call site use) — needed here to build the meta
   * events' own one-element args vector directly. */
  dynArrBufType: () => number;
  dynArrStructType: () => number;
  /** Fill the exception cell with a fresh coded error; the CALLER (an
   * ordinary walked function, which has `this.fn`/emitPendingCheck)
   * unwinds — these hand-built functions just `return_()` immediately
   * after, matching every other may-throw helper's contract in this
   * backend. */
  throwCoded: (c: Code, className: string, name: string, pushMessage: (c: Code) => void, code: string) => void;
  /** DYN-ADAPTER PHASE: the LOUD, UNCATCHABLE trap S050/S051's own
   * family uses — fills the cell then calls the shared
   * `%w.err.reportUncaught` (renders "Uncaught <message>" to fd 2, then
   * traps unconditionally, "never returns" — emitter.ts's own header on
   * that helper). Distinct from `throwCoded` (a CATCHABLE JS exception,
   * the caller unwinds normally): this is for a genuinely unbuilt
   * shape reached at runtime, matching `listenersOf`'s own
   * declared-prefix guard — the caller's own body ends right there,
   * no `return_()`/unwind bookkeeping needed. */
  reportUncaught: (c: Code, className: string, name: string, pushMessage: (c: Code) => void) => void;
  /** Board #75's identity-transparency rule: the ONE universal `(eqref)
   * -> eqref` unwrap function (assembler/closures/listener-identity.ts's `universalUnwrapFn` —
   * cascades every distinct listener-adapter marker type minted
   * anywhere in the whole module, disjoint by construction, order
   * irrelevant), returning an adapter's captured original or the value
   * unchanged. `removeLast`/`countFnOf` are SHARED, single-instance,
   * IrType-free runtime functions — this is how they reach the SAME
   * unwrap every other identity site (bin "===", the incoming argument)
   * uses, without ever needing to know a func type themselves. Declared
   * lazily on first reference (from ANY identity site, in any order);
   * its BODY is finalized once, after the whole module has been walked
   * (assembler/closures/listener-identity.ts's `finalizeListenerUnwrap`, called from `Assembler.run`
   * right after the main per-function walk loop) — by then every
   * `.listeners()`/`.rawListeners()` call site has had its chance to
   * register a marker type, so the cascade this function's body builds
   * is complete. A module that references this (an `.off()`/
   * `.listenerCount(fn)` call site exists) but never calls `.listeners()`/
   * `.rawListeners()` at all still finalizes correctly — as a pure
   * identity function, the cascade's own empty-list base case; a
   * declared-but-never-finalized function is invalid wasm (this
   * project's own board #20 class), so finalization is unconditional
   * once the function was ever referenced. */
  listenerUnwrap: () => number;
  /** DYNAMIC-MODE EMITTERS (lowering/events/dynamic.ts's family rule): the dyn
   * value reference type, the ambient-receiver push/pop (dyn.this) and
   * the checked-dynamic call (`(fn, args, what) -> dyn`) — what the
   * listener-env thunk calls a dynamic listener through. */
  dynRef: () => ValType;
  thisPush: () => number;
  thisPop: () => number;
  callFn: () => number;
}

/* node:diagnostics_channel and AsyncLocalStorage (node:async_hooks) on the
 * WasmGC tier — Node v24.18.1's lib/diagnostics_channel.js and
 * lib/internal/async_local_storage/async_context_frame.js (with
 * internal/async_context_frame.js: v24 runs AsyncContextFrame by default)
 * transcribed into the module. No host import. Emitted lazily: a module
 * that never reaches a dc.* / als.* libCall gets none of this.
 *
 * CHANNELS. A process-global registry; a Channel value is its registry
 * index (the IR's f64 handle). A channel record carries Node's state:
 * `active` is the Channel → ActiveChannel prototype swap (markActive runs
 * BEFORE validateFunction, so a rejected subscribe still leaves the
 * channel active; maybeMarkInactive runs only from unsubscribe and
 * unbindStore), the subscriber list is copy-on-write exactly like
 * `this._subscribers = ArrayPrototypeSlice(...)` (so publish iterates the
 * array it read — the mid-publish self-unsubscribe snapshot rule), and the
 * bound stores are (store id, transform) pairs in Map insertion order,
 * also copy-on-write so a runStores in flight keeps the transforms it
 * started with (Node captures them in its wrapStoreRun chain).
 *
 * Node's WeakRefMap lets an unreferenced channel be garbage-collected and
 * re-created; this registry keeps every channel (SEMANTICS.md S092 (d)).
 *
 * SUBSCRIBER ERRORS. publish catches a subscriber's throw and re-raises it
 * from a process.nextTick job (`triggerUncaughtException(err, false)`):
 * the remaining subscribers still run and the error surfaces as the
 * tier's ordinary uncaught exception (S007's rendering). A bound store's
 * throwing transform takes the same route and the run continues without
 * that store, as in wrapStoreRun.
 *
 * TRACING CHANNELS. A registry of five channel indices. traceSync /
 * traceCallback / tracePromise / runStores share ONE recursive runStores
 * (the wrapStoreRun chain: the LAST bound store is outermost) over a
 * `body` record whose `op` selects the innermost closure Node passes.
 * tracePromise's `PromisePrototypeThen(promise, resolve, reject)` is the
 * emitter's dyn-promise reaction trio (%w.dynthen.go) with two native
 * FUNC handlers, so reject's `PromiseReject(err)` is adopted with Node's
 * two extra jobs.
 *
 * ASYNC CONTEXT. The current AsyncContextFrame is one module global (null
 * = no frame): a store-id → value map copied on every enterWith, with
 * `run` transcribed exactly (prior / ObjectIs / enterWith / finally
 * enterWith(prior) — the restore re-derives from the CURRENT frame, as
 * Node's does) and `disable` deleting from the current frame in place.
 * Jobs carry the frame captured when they were scheduled: promises.ts's
 * waiter slot (every promise job), `wrapVoid` (the timer, immediate and
 * nextTick callbacks the emitter wraps at the call site), and the
 * setImmediate function value's own capture. */
import { Code } from "./code.js";
import type { ByteWriter } from "./bytes.js";
import type { DynBuilder } from "./dyn.js";
import { I32, ModuleBuilder, type ValType } from "./module.js";
import type { DcDeps } from "./dcb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { dcTypesPart } from "./dcb/types.js";
import { dcCodePart } from "./dcb/code.js";
import { dcCallPart } from "./dcb/call.js";
import { dcChannelsPart } from "./dcb/channels.js";
import { dcStoresPart } from "./dcb/stores.js";
import { dcRunStoresPart } from "./dcb/run-stores.js";
import { dcTraceBodiesPart } from "./dcb/trace-bodies.js";
import { dcTracingPart } from "./dcb/tracing.js";
import { dcImmediatePart } from "./dcb/immediate.js";
import { dcAlsPart } from "./dcb/als.js";

export class DcBuilder {
  readonly fns = new Map<string, number>();
  chanTField: number | null = null;
  tcTField: number | null = null;
  frameTField: number | null = null;
  bodyTField: number | null = null;
  readonly envs = new Map<string, number>();
  readonly globals = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly dyn: DynBuilder,
    readonly deps: DcDeps,
  ) {}

  /* ── plumbing ─────────────────────────────────────────────────────── */

  def(
    name: string,
    params: ValType[],
    results: ValType[],
    build: (c: Code, local: (t: ValType) => number) => void,
  ): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.dc.${name}`);
    this.fns.set(name, idx);
    const locals: ValType[] = [];
    const c = new Code();
    build(c, (t) => {
      locals.push(t);
      return params.length + locals.length - 1;
    });
    this.mb.setBody(idx, locals, c.bytes());
    return idx;
  }

  /** A function of an EXISTING type (a closure or thunk signature). */
  defTyped(
    name: string,
    typeIdx: number,
    nparams: number,
    build: (c: Code, local: (t: ValType) => number) => void,
  ): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(typeIdx, `%w.dc.${name}`);
    this.fns.set(name, idx);
    const locals: ValType[] = [];
    const c = new Code();
    build(c, (t) => {
      locals.push(t);
      return nparams + locals.length - 1;
    });
    this.mb.setBody(idx, locals, c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  }

  global(name: string, t: ValType, init: (w: ByteWriter) => void): number {
    const hit = this.globals.get(name);
    if (hit !== undefined) return hit;
    const g = this.mb.addGlobal(t, true, init);
    this.globals.set(name, g);
    return g;
  }

  i32Global(name: string): number {
    return this.global(name, I32, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
  }

  nullGlobal(name: string, t: ValType & { kind: "ref" }): number {
    return this.global(name, t, (w) => {
      w.u8(0xd0);
      w.sleb(t.typeIndex);
    });
  }

  get dynRef(): ValType {
    return this.dyn.dynRef();
  }

  get vecRef(): ValType {
    return this.dyn.arrRef();
  }

  get strRef(): ValType {
    return this.deps.strRef();
  }
}

/* DcBuilder's methods that live in part files (dcb/, partial-class/install-part.ts). */
installPart(DcBuilder, dcTypesPart);
installPart(DcBuilder, dcCodePart);
installPart(DcBuilder, dcCallPart);
installPart(DcBuilder, dcChannelsPart);
installPart(DcBuilder, dcStoresPart);
installPart(DcBuilder, dcRunStoresPart);
installPart(DcBuilder, dcTraceBodiesPart);
installPart(DcBuilder, dcTracingPart);
installPart(DcBuilder, dcImmediatePart);
installPart(DcBuilder, dcAlsPart);

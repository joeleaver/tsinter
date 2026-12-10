/* Assembler part: the module's assembly. run's passes and finish, the
 * reachable functions, and the order-independent prescans (a libCall,
 * any IR node) the constructor's gates use.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { EXPORT_ENTRY, EXPORT_LOOP, EXPORT_MEMORY, EXPORT_TICK } from "../../abi.js";
import { emitIcStatsReport, icStatsOn } from "../../ic-stats.js";
import { PROM_OBSERVED } from "../../promisesb/fields.js";
import { Code } from "../../code.js";
import type { WModule } from "../../smb/wir.js";
import { reachableFunctionNames, perfNowReachable } from "../reach/core.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../install-part.js";

export const moduleRunPart = {
  /** Does any reachable function reach a libCall named in `fns`? The
   * same order-independent prescan shape as exitListenerSurfaceReachable,
   * matched on the node's `fn` field rather than on any string. */
  libCallReachable(mod: WModule, fns: readonly string[]): boolean {
    const want = new Set<string>(fns);
    return this.irNodeReachable(mod, (rec) => rec["kind"] === "libCall" && typeof rec["fn"] === "string" && want.has(rec["fn"]));
  },

  /** Whether any IR node in a reachable function's body satisfies `test`. */
  irNodeReachable(mod: WModule, test: (rec: Record<string, unknown>) => boolean): boolean {
    const reachable = reachableFunctionNames(mod);
    let found = false;
    const scan = (node: unknown): void => {
      if (found || node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) scan(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      if (test(rec)) {
        found = true;
        return;
      }
      for (const value of Object.values(rec)) scan(value);
    };
    for (const fn of mod.functions) {
      if (reachable.has(fn.name)) scan(fn.body);
    }
    return found;
  },

  run(): void {
    // The two whole-module emission modes: library mode replaces main with
    // the profile's exported symbols, and the island's embedded npm graph
    // is an engine embedding. Neither has a use-site construct to refuse
    // at, so both are gated here.
    if (this.mod.lib !== undefined) this.refuse("module:lib");
    if (this.mod.embedded !== undefined) this.refuse("module:embedded");

    // Only REACHABLE functions exist for this backend — declaration-side
    // refusal-at-use taken to functions. The frontend synthesizes helpers
    // eagerly (%unit.strand traps, retag helpers) whether or not a call
    // survives into the IR, and an unreached function is not work: it is
    // neither declared, walked (so its constructs stay out of the census),
    // nor emitted — dead-strip for free.
    const reachable = this.reachableFunctions();
    // Pass 1: indices for every reachable function, so bodies can call
    // forward. Signatures use the SOFT type map here (placeholder i32 for
    // what the tier can't represent); the honest gate runs after each
    // body walk.
    for (const fn of this.mod.functions) {
      if (!reachable.has(fn.name)) continue;
      // Uniform ABI: arg0 is the closure (see the closures block) — the
      // function type IS the signature's closure-pair fn type.
      this.funcIndexByName.set(fn.name, this.mb.declareFunc(this.fnClosPair(fn).fn, fn.name));
      this.funcByName.set(fn.name, fn);
    }

    for (const fn of this.mod.functions) {
      if (!reachable.has(fn.name)) continue;
      // node:querystring: the frontend's per-type inspect helper over a
      // qs.parse result would print it without Node's
      // "[Object: null prototype]" header.
      if (this.qsParseShapes.size > 0 && fn.name.startsWith("%util.insp.") && fn.params[0] !== undefined && this.qsNullProtoType(fn.params[0].type)) {
        this.refuse(`libCall:${this.nullProtoOrigin(fn.params[0].type)}:null-proto-inspect`, fn.loc);
      }
      // ...and a cast, annotated binding or return as ANOTHER record type
      // copies it into a fresh shape (%rec.capture / %rec.width) that the
      // three gates no longer recognize, where Node keeps the same
      // null-prototype object. A spread (%rec.merge / %rec.declmerge) is
      // an ordinary-prototype copy in Node too, so it stays open.
      if (
        this.qsParseShapes.size > 0 &&
        (fn.name.startsWith("%rec.capture.") || fn.name.startsWith("%rec.width.")) &&
        fn.params[0] !== undefined &&
        this.qsNullProtoType(fn.params[0].type)
      ) {
        this.refuse(`libCall:${this.nullProtoOrigin(fn.params[0].type)}:null-proto-reshape`, fn.loc);
      }
      if (fn.name === "%str.chars" && this.emitStrCharsBody(fn)) continue;
      this.walkFunction(fn);
    }
    // Board #75's universal unwrap: every reachable function has now been
    // walked, so every `.listeners()`/`.rawListeners()` call site has had
    // its chance to grow the marker-base cascade — finalize its body now
    // (a no-op if nothing ever referenced it). See this file's own
    // "board #75" section header for the deferred-finalization story.
    this.finalizeListenerUnwrap();
    // INC-27 U4: the dyn promise readers' bodies are chosen here, after
    // every function has been walked and so after the last place a typed
    // promise can be boxed into dyn — see finalizeDynProm.
    this.finalizeDynProm();
    // Object keys: the view-token hash dispatch, once every view sig is known.
    this.finalizeKeyViewHash();
    // Unit B review: where the %error encoding can exist, JSON.stringify
    // skips an Error's non-enumerable name/message (jsonb/dyn-entry.ts
    // hideErrorMembers). Sampled after the dyn promise view, whose body
    // is the last place fromError can be requested.
    if (this.dynField !== null && this.dynField.built("fromError") && this.jsonField !== null) {
      this.jsonField.hideErrorMembers();
    }

    if (this.lib !== null) {
      this.runLibrary(this.lib);
      return;
    }
    const entry = this.funcIndexByName.get(this.mod.entry);
    const entryFn = this.funcByName.get(this.mod.entry);
    if (entry === undefined || entryFn === undefined) {
      throw new Error(`entry function "${this.mod.entry}" not in module`);
    }
    // _start is ()→() while %main carries the closure arg — a 2-instruction
    // wrapper bridges.
    const start = this.mb.declareFunc(this.mb.funcType([], []), "%w.start");
    {
      const c = new Code();
      // C-2: T0 sampled ONCE, here, at `_start` ENTRY — before the
      // program's own first instruction runs. Verified (this pass's own
      // CP1 + rev-25's independent read, both citing this exact site):
      // `%w.start` is exported as `_start` with no wasm `start` SECTION
      // anywhere in this backend, so "T0 at instantiation" is not a
      // choice this emitter could even make by accident — `_start`
      // entry IS the earliest point `now()` is ever read here.
      if (perfNowReachable(this.mod) || this.engineLive) {
        c.call(this.nowFuncOrThrow());
        c.globalSet(this.perfT0Global());
      }
      c.refNull(this.fnClosPair(entryFn).clos);
      c.call(entry);
      const root = this.rootGlobal();
      if (root !== null) {
        // Top-level await: the entry answered with its module evaluation
        // promise. Park it — the checkpoint and `_status` read it from
        // here — and mark it HANDLED, because the loader owns it: its
        // rejection is the program's own stop (rootReport), never an
        // unhandled rejection the ledger walk should answer for.
        c.globalSet(root);
        c.globalGet(root);
        c.i32Const(1);
        c.structSet(this.proms.promT, PROM_OBSERVED);
      } else if (entryFn.returnType.kind === "promise") {
        throw new Error("emitter bug: a promise-returning entry with no root global");
      }
      if (this.mayThrow.has(this.mod.entry)) {
        // An exception that unwound out of %main is UNCAUGHT: Node's
        // observables are exit 1 plus a stderr report, and the trap
        // bridge reports exactly that exit (stderr skipped on nonzero
        // exits — SEMANTICS.md S007's surviving half). BEFORE the drain,
        // deliberately: a synchronous uncaught throw exits without
        // running a single microtask, which is Node's order.
        // GATE FIX C5 (BLOCKING): the bare `unreachable` used to be the
        // whole story — no report at all, unlike S010's unhandled-
        // rejection trap a few lines below, which already prints its
        // reason first. reportUncaughtHelper is that same "print, then
        // trap" shape for the throw side (fd 2 only — S007's stderr
        // exemption on a nonzero exit means this is never a differential
        // requirement, only a loudness one CLAUDE.md already asks for).
        c.globalGet(this.exc().kindG);
        c.ifVoid();
        c.call(this.reportUncaughtHelper());
        c.end();
      }
      // The first checkpoint: run microtasks (and, once a module calls
      // process.nextTick anywhere, ticks — nexttick.ts) to quiescence,
      // then answer for any rejection nobody ever looked at. Frames still
      // parked on a promise that never settles are simply dropped — an
      // empty queue IS exit 0, which is what Node does with a suspended
      // await nothing will resolve (a suspended MODULE root is the one
      // exception: that is exit 13, and `_status` is where the host reads
      // it). Nothing is emitted at all when the module has no promise
      // surface and no nextTick surface (the runtime interns on first
      // use, so two null builders means neither was ever needed).
      //
      // Where the program can still have macrotasks left, that is only
      // the FIRST checkpoint: `_tick` carries the loop from here, and the
      // host does the waiting (abi.ts). emitFirstCheckpoint (not
      // emitCheckpoint) — this ONE call site is the special first one
      // (emitCheckpointCore's header).
      this.emitFirstCheckpoint(c);
      // INC-26 P1 drain site 4/6 (design §4.3(b)): for a module with NO
      // `_tick` at all, `_start`'s own tail IS quiescence — nothing else
      // will ever run after this point, so this is where the 'exit'
      // listeners fire. `this.timersField`'s final value is already
      // settled here (the export line just below makes the identical
      // assumption one statement later). Gated on `needsExitDrain` (a
      // static prescan fact, computed in the constructor) rather than the
      // listener struct's own lazily-built state, so a module using only
      // argv/env/cwd/platform pays nothing for this AND the gate cannot
      // depend on which construct happened to run first.
      // INC-28 U2: an event module's quiescence belongs to its `_loop`
      // (abi.ts), so its timer runtime exists before this tail is built
      // whether or not the program arms a timer.
      if (this.eventModule) void this.timers;
      if (this.timersField === null) this.emitImplicitDrainAndCheck(c);
      if (icStatsOn()) {
        const h = this.ensureHelpers();
        emitIcStatsReport(c, { pushStrLit: (x, v) => this.pushStrLitInto(x, v), ...h, f64ToStr: this.inspF64Helper() });
      }
      this.mb.setBody(start, [], c.bytes());
    }
    this.mb.exportFunc(EXPORT_ENTRY, start);
    if (this.eventModule) this.mb.exportFunc(EXPORT_LOOP, this.timers.loop());
    else if (this.timersField !== null) this.mb.exportFunc(EXPORT_TICK, this.timersField.tick());
    // INC-29 U2: bodies built last (httpb/plumbing.ts's drain: its checkpoint must
    // see every queue the module ended up with).
    for (let i = 0; i < this.lateBuilds.length; i++) this.lateBuilds[i]!();
    this.lateBuildsDone = true;
    this.emitStatus();
    this.mb.exportMemory(EXPORT_MEMORY);
  },

  finish(): Uint8Array {
    return this.mb.emit();
  },

  /** The entry's transitive closure over function-name references, found
   * by a GENERIC deep scan of each reached function's IR: any string
   * value that names a module function is an edge. Deliberately blunt —
   * per-kind field enumeration would silently miss the edge a new expr
   * kind carries, while the scan can only OVER-approximate (a strLit
   * spelling a function's exact "%"-name — no real program), which merely
   * keeps a function alive. The edges the scan CANNOT see — a class
   * surface names classes and methods, never function names — are spelled
   * out beside it in `reachableFunctionNames`. */
  reachableFunctions(): Set<string> {
    return reachableFunctionNames(this.mod);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    libCallReachable: (typeof moduleRunPart)["libCallReachable"];
    irNodeReachable: (typeof moduleRunPart)["irNodeReachable"];
    run: (typeof moduleRunPart)["run"];
    finish: (typeof moduleRunPart)["finish"];
    reachableFunctions: (typeof moduleRunPart)["reachableFunctions"];
  }
}

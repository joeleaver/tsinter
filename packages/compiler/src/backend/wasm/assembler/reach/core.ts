/* Reachability prescans run before the Assembler exists: the reachable
 * function names, the walks over reachable code the other prescans share,
 * and the host imports, timers, Math.random, Date.now and performance.now
 * that reachable code calls. */
import type { IrFunction } from "../../../../ir/nodes.js";
import { readsDynamically } from "../../../../ir/thrown-lift.js";
import { buildClassGraph } from "../../../shared/class-graph.js";
import { asIrModule, type WModule } from "../../smb/wir.js";

/** The entry's transitive closure over function-name references — the
 * same GENERIC deep scan `Assembler.reachableFunctions` does, hoisted out
 * because the timer prescan needs it BEFORE the assembler exists (imports
 * precede declared functions in the index space, so `tsinter.now` has to
 * be decided in the constructor). See that method for why the scan is
 * blunt on purpose.
 *
 * The scan sees literal function-name STRINGS, and the class surface has
 * none: `new`/`classRef` name a class and leave `.constructor` implied,
 * and `virtualCall` composes `%Class.method` from two fields whose callee
 * set is the whole subtree. Those edges are spelled out below, off the
 * shared class graph — miss one and a constructor or an override body
 * silently never lands. */
export function reachableFunctionNames(mod: WModule): Set<string> {
  const names = new Set(mod.functions.map((f) => f.name));
  const byName = new Map(mod.functions.map((f) => [f.name, f]));
  const graph = buildClassGraph(asIrModule(mod), byName as unknown as Map<string, IrFunction>);
  /** Every class in the static receiver's WHOLE HIERARCHY that declares
   * `method` — the possible targets of one virtual dispatch. The walk
   * starts at the hierarchy ROOT, not at `className`: the declaration a
   * dispatch lands on may sit ABOVE the static receiver (validate.ts
   * resolves it by walking the base chain upward, so `virtualCall{Dog,
   * speak}` reaches `%Animal.speak` when Dog only inherits it), and the
   * overrides sit below. One root-down walk covers both directions —
   * may-throw.ts's virtualCall arm takes the same wide cover. */
  const overridesOf = (className: string, method: string): string[] => {
    const meta = graph.get(className);
    if (meta === undefined) return [];
    const out: string[] = [];
    const walk = (m: typeof meta): void => {
      if (m.def.methods?.includes(method) === true) out.push(m.def.name);
      for (const c of m.children) walk(c);
    };
    walk(meta.root);
    return out;
  };
  /** A class and every strict descendant — `newValue`'s callee could be
   * any of them (may-throw.ts takes the same wide cover). */
  const subtree = (className: string): string[] => {
    const root = graph.get(className);
    if (root === undefined) return [];
    const out: string[] = [];
    const walk = (m: typeof root): void => {
      out.push(m.def.name);
      for (const c of m.children) walk(c);
    };
    walk(root);
    return out;
  };
  // Library mode: the exported functions are called from outside.
  const roots = [mod.entry, ...((mod as { wasmLib?: { exports: { fnName: string }[] } }).wasmLib?.exports.map((e) => e.fnName) ?? [])];
  const reachable = new Set<string>(roots);
  const queue = [...roots];
  // GH #191: the error-mirror helpers — the error encoding calls them;
  // GH #713: the result lifts — the function thunks call them.
  for (const n of [...Object.values(mod.errViews ?? {}), ...Object.values(mod.viewResults ?? {}), ...[mod.dynamicGiven, mod.dynamicResolve].filter((n) => n !== undefined), ...Object.values(mod.settleChecks ?? {})]) {
    if (n !== null && names.has(n) && !reachable.has(n)) {
      reachable.add(n);
      queue.push(n);
    }
  }
  const edge = (name: string): void => {
    if (names.has(name) && !reachable.has(name)) {
      reachable.add(name);
      queue.push(name);
    }
  };
  // GH #683: a throw's lifter (errors/thrown-lift.ts) makes the thrown
  // value's dynamic form, which only a module with dynamic values can
  // read. It is reached once the rest of the module has a dynamic value
  // (or converts a caught value to a string), and never otherwise, so a
  // module that cannot read a caught value dynamically carries none
  // (ir/thrown-lift.ts).
  const lifts: string[] = [];
  let dynamic = false;
  const scan = (node: unknown): void => {
    if (typeof node === "string") {
      edge(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node !== null && typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (!dynamic && readsDynamically(rec)) {
        dynamic = true;
        for (const l of lifts) edge(l);
      }
      if ((rec["kind"] === "throw" || rec["kind"] === "genResume") && typeof rec["lift"] === "string") {
        if (dynamic) edge(rec["lift"]);
        else lifts.push(rec["lift"]);
        for (const [k, value] of Object.entries(rec)) if (k !== "lift") scan(value);
        return;
      }
      switch (rec["kind"]) {
        case "new":
        case "classRef":
          edge(`%${rec["className"] as string}.constructor`);
          break;
        case "newValue": {
          // The callee is classval-typed and the result names the class;
          // any descendant's constructor may be the one that runs.
          const t = rec["type"] as { kind?: string; className?: string } | undefined;
          if (t?.kind === "object" && t.className !== undefined) {
            for (const c of subtree(t.className)) edge(`%${c}.constructor`);
          }
          break;
        }
        case "virtualCall":
          for (const c of overridesOf(rec["className"] as string, rec["method"] as string)) {
            edge(`%${c}.${rec["method"] as string}`);
          }
          break;
        default:
          break;
      }
      for (const value of Object.values(node)) scan(value);
    }
  };
  while (queue.length > 0) {
    const fn = byName.get(queue.pop()!);
    if (fn !== undefined) scan(fn.body);
  }
  return reachable;
}

/** Does any IR node in a reachable function's body satisfy `test`? The one
 * walk the prescans share. A test looks at a node's `kind` and at a field
 * that holds a runtime name there, never at a bare string: a program's own
 * text stands in the IR too (a local's id is `<name>.<number>`, a string
 * literal or a property name is spelled as written), and can spell
 * anything (GH #1006: a variable named `transform` read as a stream key). */
export function irNodeWhere(mod: WModule, test: (rec: Record<string, unknown>) => boolean): boolean {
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
}

/** Is there a libCall in a reachable function whose key and arguments
 * `pred` accepts? Every runtime key (ir/nodes/lib-fn.ts, IrLibFn) is the
 * `fn` of a libCall and stands nowhere else in the IR. */
export function libCallWhere(mod: WModule, pred: (fn: string, args: readonly unknown[]) => boolean): boolean {
  return irNodeWhere(
    mod,
    (rec) => rec["kind"] === "libCall" && typeof rec["fn"] === "string" && pred(rec["fn"], Array.isArray(rec["args"]) ? (rec["args"] as unknown[]) : []),
  );
}

/** Does any reachable function call a `timers.*` key? A key joins this
 * list when its arm touches the timer runtime: missing one would be an
 * emitter bug (`nowFuncOrThrow`'s throw), while one too many costs an
 * ordinary module an unused import and a library module its build.
 *
 * INC-26 P3's own addition: `process.activeResources` is NOT spelled
 * "timers." (it is its own libCall name), but its dispatch arm calls
 * `this.timers.reffedCounters()`, which touches the SAME timer-heap
 * globals `tick()`'s own `rearm` reads — and `tick()`, once built, always
 * needs the `now` import this prescan alone decides. A program that
 * reaches `process.activeResources` and NOTHING else "timers."-prefixed
 * would otherwise sail through this scan finding nothing, mint no `now`
 * import, then crash at emit time when `tick()` is built anyway
 * (`nowFuncOrThrow`'s own named throw, assembler/process/host-funcs.ts) — caught by this
 * pass's own forced-host file (wasm-host-process-p3.test.ts), not by any
 * corpus program, since `process.getActiveResourcesInfo()` reaches no
 * differential corpus lane. Exact-matched (not prefixed) since it is the
 * one deliberately-differently-named exception, not a family. */
export function timerSurfaceReachable(mod: WModule): boolean {
  // INC-26 P6 delta-02 (eba33a02484f182e): fs.existsChk's real-
  // answer arm schedules a 0ms timer (fs-ladders.ts's own two-
  // capture closure), which needs the timer heap's `now` import
  // exactly like any "timers."-prefixed key — the SAME failure
  // class this function's own comment above already documents for
  // "process.activeResources", repeated here on purpose.
  // INC-28 U2: an event module (cp.spawn / cp.spawnOpts, exact names —
  // a prefix would also match the cp.spawnSync* keys) builds its
  // `_loop` from the timer runtime, which reads `now`, whether or not
  // the program arms a timer itself.
  return libCallWhere(
    mod,
    (fn) =>
      fn.startsWith("timers.") ||
      // Unit H: node:timers/promises arms the same heap / queue.
      fn.startsWith("tp.") ||
      fn === "process.activeResources" ||
      fn === "fs.existsChk" ||
      fn === "cp.spawn" ||
      fn === "cp.spawnOpts" ||
      fn === "cp.spawnOptsRt",
  );
}

/** The host imports reachable code calls ("module.name"). */
export function hostCallsReachable(mod: WModule): Set<string> {
  const reachable = reachableFunctionNames(mod);
  const out = new Set<string>();
  const scan = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (node === null || typeof node !== "object") return;
    const o = node as { kind?: unknown; module?: unknown; name?: unknown };
    if (o.kind === "hostCall") out.add(`${String(o.module)}.${String(o.name)}`);
    for (const v of Object.values(node)) if (v !== null && typeof v === "object") scan(v);
  };
  for (const fn of mod.functions) if (reachable.has(fn.name)) scan(fn.body);
  return out;
}

/** Does any reachable function call `math.random`? The `seed` twin of
 * timerSurfaceReachable above, EXACT-match rather than prefix-match —
 * math.random is the only key that draws, where the timers family has
 * many member keys sharing one prefix. A module that never draws must not
 * declare `seed`
 * (INC-25 P1, design-number-v6.txt §8.1), and under-approximating would be
 * an emitter bug the runtime should say so by name for, not a silent
 * miscompile. */
export function mathRandomReachable(mod: WModule): boolean {
  return libCallWhere(mod, (fn) => fn === "math.random");
}

/** Does any reachable function call `date.now`? `mathRandomReachable`'s
 * own exact-match shape (INC-25 P6, D3/D6) — the frontend already routes
 * `Date.now()`, `new Date().toISOString()` and `new Date().getTime()`
 * all through this one key (validate.ts's comment), so this single
 * prescan decides `wallClock`'s presence for every caller. */
export function dateNowReachable(mod: WModule): boolean {
  // INC-26 P6 delta-02 (eba33a02484f182e): fs.toUnixTimestamp's own
  // negative-number branch calls wallClock directly (scr_fs_to_
  // unix_timestamp's clock_gettime arm, ported) — a DIFFERENT key
  // than "date.now" but the SAME host import, so this scan
  // must recognize it too, exactly the precedent below (this file's
  // own timerSurfaceReachable, "process.activeResources") already
  // set for the identical failure class: a key that reuses a host
  // import without spelling the name this scan looks for.
  return libCallWhere(mod, (fn) => fn === "date.now" || fn === "fs.toUnixTimestamp");
}

/** Does any reachable function call `perf.now`? The SAME exact-match
 * shape, widening `now`'s own minting condition (abi.ts's own text,
 * INC-25 P6): `now` is present when `timerSurfaceReachable(mod) ||
 * perfNowReachable(mod)`. */
export function perfNowReachable(mod: WModule): boolean {
  return libCallWhere(mod, (fn) => fn === "perf.now");
}

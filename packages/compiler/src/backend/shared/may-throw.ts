/* Cheap whole-module may-throw analysis (see computeMayThrow). Pure function
 * of the IR module; the emitter consults the result to place unwind checks. */
import type { IrArrIntrinsicMethod, IrBytesIntrinsicMethod, IrLibFn, IrModule, Missing } from "../../ir/nodes.js";
import { mayBeSlotUndef } from "../wasm/assembler/ir-facts.js";
import type { WExpr } from "../wasm/smb/wir.js";
import { libFnThrows, nodeThrows, SHARED_CHECKS, type CallsRead } from "./runtime-throws.js";
import { MAY_THROW_ARR_METHODS, MAY_THROW_BYTES_METHODS, moduleHasDynValues, moduleHasJsvalValues } from "../../ir/nodes.js";

const NUMBER_SEARCHES: ReadonlySet<string> = new Set(["indexOfNum", "lastIndexOfNum", "includesNum"]);

/** S119 (a) on the WasmGC lanes: a receiver a member read need not test
 * for the slot's undefined. `this`, a value built right there, a guard
 * helper's result, and a `const` local initialized from one of those; every
 * other receiver is tested, and its test may throw Node's TypeError, so the
 * emitter and this analysis must agree (both call this). */
export function provenPresent(obj: unknown, present: ReadonlySet<string>): boolean {
  const o = obj as { kind?: string; localId?: string; callee?: unknown };
  switch (o.kind) {
    case "new":
    case "recordLit":
    case "arrayLit":
    case "closure":
      return true;
    case "varRef":
      return o.localId === "this.0" || present.has(o.localId as string);
    case "call":
      return typeof o.callee === "string" && o.callee.startsWith("%undef.recv.");
    default:
      return false;
  }
}

/** The `const` locals of `fn` provenPresent can vouch for. */
export function presentLocals(fn: { body: unknown; locals: readonly { id: string; mutable?: boolean; tdz?: boolean; boxed?: boolean }[] }): Set<string> {
  const candidates = new Set(fn.locals.filter((l) => l.mutable !== true && l.tdz !== true && l.boxed !== true).map((l) => l.id));
  const out = new Set<string>();
  const decls = new Map<string, number>();
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) {
      for (const item of n) visit(item);
      return;
    }
    if (n === null || typeof n !== "object") return;
    const r = n as Record<string, unknown>;
    if (r["kind"] === "varDecl" && candidates.has(r["localId"] as string)) {
      const id = r["localId"] as string;
      decls.set(id, (decls.get(id) ?? 0) + 1);
      if (r["init"] !== undefined && r["init"] !== null && provenPresent(r["init"], out)) out.add(id);
    }
    for (const key of Object.keys(r)) if (key !== "loc" && key !== "type") visit(r[key]);
  };
  visit(fn.body);
  for (const [id, n] of decls) if (n !== 1) out.delete(id);
  return out;
}

/** The kinds whose throw callers know of in every module. In a module built
 * without the shared checks (SEMANTICS.md S175) a check raises whatever a
 * stream's hook left pending, too early for the function that ran the hook. So
 * there the analysis counts these kinds alone, which it did before the shared
 * checks existed, and leaves out every other kind that can throw: the module's
 * callers go on as they did. A kind added here ends programs that run on in
 * Node; test/may-throw-kinds.test.ts holds the list. */
export const KNOWN_UNCHECKED: ReadonlySet<string> = new Set([
  "throw", "rethrow", "varRef", "dynCheck", "caughtCheck", "fieldIncDec", "dynCall", "dynInvoke", "%dyn.method", "dynKeyGet",
  "dynDestrCheck", "dynIterN", "awaitExpr", "awaitUnionExpr", "intrinsic", "yieldExpr", "genResume", "recordKeySet", "jsonStringify",
  "toString", "jsOp", "jsExit", "jsMarshal", "jsBridgePromise", "jsView", "jsUnview", "libCall", "bytesNew", "bytesIntrinsic",
  "arrIntrinsic", "regexIntrinsic",
  // the receiver of a member read or a method call (S119 (a))
  "recordGet", "fieldGet", "unionDisc", "unionKeyGet", "arrayGet", "virtualCall", "call",
]);

export interface MayThrow {
  /** The functions that may throw. */
  fns: Set<string>;
  /** May a closure's call throw? */
  indirect: boolean;
  /** Can an exception raised by `body`, a part of `fn`, reach a call from the
   * runtime (a listener's, a hook's), which without the shared checks nobody
   * asks about? */
  escapes: (fn: { name: string; body: unknown; locals: IrModule["functions"][number]["locals"] }, body: unknown) => boolean;
}

/** Cheap may-throw analysis (cost discipline: functions that transitively
 * CANNOT throw pay for no pending-exception checks). A function may throw
 * iff it contains a `throw`, calls a may-throw function (direct `call` or
 * `new`-invoked constructor), or performs a `callValue` while ANY function
 * a closure is ever made over may throw (the callee of an indirect call is
 * unknown, but it must be a closure target of this whole-program module).
 * Fixpoint over the call graph; runtime traps (array OOB etc.) are aborts,
 * not exceptions, so most intrinsics never contribute. The module evaluator's
 * internal await and throwing library calls are the exceptions: both can
 * surface a catchable rejection/error and seed the fixpoint like a `throw`.
 * `how`: what libFnThrows asks. */
export function computeMayThrow(mod: IrModule, how: CallsRead = { copied: false, checked: SHARED_CHECKS.on }): MayThrow {
  interface Facts {
    throws: boolean;
    callees: string[];
    callsValue: boolean;
  }
  const facts = new Map<string, Facts>();
  const closureTargets = new Set<string>();
  // FUNC-targeted dynChecks synthesize adapter closures outside the IR's
  // closure table; any callValue may then reach a throwing body.
  let sawDynFuncAdapter = false;
  const asyncFns = new Set(mod.functions.filter((fn) => fn.async).map((fn) => fn.name));
  // Board #195: String(e) over a catch binding runs the island engine's
  // ToString on a thrown island value, which can throw — only in a module
  // that holds island values — or, GH #134, a thrown dynamic object's own
  // toString / valueOf member, in a module that holds dynamic values.
  const caughtToStrThrows = moduleHasJsvalValues(mod) || moduleHasDynValues(mod);
  // Generator functions follow the async exclusion: CALLING one only
  // allocates the suspended fiber (nothing runs, nothing can throw) — a
  // body throw surfaces at genResume, which seeds unconditionally below.
  const genFns = new Set(mod.functions.filter((fn) => fn.generator).map((fn) => fn.name));
  // Method name → every class's implementation of it (virtualCall callees).
  const methodImpls = new Map<string, string[]>();
  for (const cls of mod.classes ?? []) {
    for (const m of cls.methods ?? []) {
      let list = methodImpls.get(m);
      if (!list) methodImpls.set(m, (list = []));
      list.push(`%${cls.name}.${m}`);
    }
  }
  const undefSlots = (mod as { undefSlots?: true }).undefSlots === true;
  const fnByName = new Map(mod.functions.map((fn) => [fn.name, fn]));
  // The functions that something else than a call of the program's names: a
  // closure, a class's method, a table of hooks. The runtime may call them.
  const named = new Set<string>();
  const factsOf = (fn: Parameters<MayThrow["escapes"]>[0], body: unknown): Facts => {
    const f: Facts = { throws: false, callees: [], callsValue: false };
    const present = undefSlots ? presentLocals(fn) : new Set<string>();
    // TDZ locals (forward-captured consts): every read tests the box and
    // throws the catchable ReferenceError while it is empty.
    const tdzIds = new Set(fn.locals.filter((l) => l.tdz).map((l) => l.id));
    // The IR is plain JSON: a generic walk keyed on `kind` stays correct as
    // nodes grow fields (types' own `kind`s never collide with these).
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (node === null || typeof node !== "object") return;
      const rec = node as Record<string, unknown>;
      let throws = false; // counted at the end, by KNOWN_UNCHECKED
      // Unit U (S119 (a)): a binding-read receiver marked for the backend's
      // undefined test throws Node's catchable TypeError.
      if (typeof rec["undefRecv"] === "string") f.throws = true;
      if (undefSlots) {
        // S119 (a): a member read (through a union too), an index read or
        // a method call tests its receiver (provenPresent) and throws
        // Node's TypeError.
        const recv =
          (rec["kind"] === "recordGet" && rec["spreadCopy"] !== true) || rec["kind"] === "fieldGet" ? rec["obj"]
            : rec["kind"] === "unionDisc" || rec["kind"] === "unionKeyGet" ? rec["value"]
            : rec["kind"] === "arrayGet" ? rec["arr"]
              : rec["kind"] === "virtualCall" ? (rec["args"] as unknown[])[0]
                : rec["kind"] === "call" && fnByName.get(rec["callee"] as string)?.params[0]?.localId === "this.0" && !(rec["callee"] as string).endsWith(".constructor") ? (rec["args"] as unknown[])[0]
                  : undefined;
        if (recv !== undefined && !provenPresent(recv, present)) throws = true;
      }
      switch (rec["kind"]) {
        case "throw":
        case "rethrow":
        case "unionKeyGet": // of its null or undefined arm
          throws = true;
          break;
        // A runtime fence ENDS the program (GH #86, SEMANTICS.md S122) —
        // it never unwinds into a caller, so it seeds nothing.
        case "varRef":
          if (tdzIds.size > 0 && tdzIds.has(rec["localId"] as string)) throws = true;
          break;
        case "dynCheck":
        case "caughtCheck":
          // A checked cast throws (catchably) on validation failure —
          // seeds the fixpoint exactly like a `throw` statement. A
          // FUNC-targeted dynCheck can also mint an ADAPTER closure whose
          // body throws (argument/result validation inside a later
          // callValue) — those adapters are emitter-synthesized, invisible
          // to closureTargets, so they force the indirect answer below.
          throws = true;
          if ((rec["type"] as { kind?: string } | undefined)?.kind === "func") {
            sawDynFuncAdapter = true;
          }
          break;
        case "fieldIncDec":
          // A checked-dynamic field's ++/-- validates the number out of
          // the box — that dynCheck throws catchably on non-numbers.
          if (rec["fieldDyn"] === true) throws = true;
          break;
        case "dynCall":
        // Prototype dispatch throws the same family (not-a-function,
        // cannot-read, the loud unimplemented fence, callback throws).
        case "dynInvoke":
        // Its member read alone (smb/hoist.ts): a nullish receiver, a getter.
        case "%dyn.method":
          // Calling a dyn value throws catchably: the not-a-function
          // TypeError, the boxed thunk's per-argument checks, and
          // whatever the boxed closure itself throws all surface here.
          throws = true;
          break;
        case "dynKeyGet":
          // The keyed read throws JS's TypeError on an undefined/null
          // receiver (the `?.` form answers undefined instead), and
          // HANDLE receivers can throw the loud unmodeled-property
          // ladder on either form — seed both.
          throws = true;
          break;
        case "dynDestrCheck":
        case "dynIterN":
          // Destructuring guards throw V8's TypeErrors on nullish /
          // non-iterable sources.
          throws = true;
          break;
        case "awaitExpr":
        case "awaitUnionExpr":
          // Awaiting a rejected promise re-throws into the awaiter.
          throws = true;
          break;
        case "intrinsic":
          // Module dependency evaluation has await's rejection behavior,
          // while deliberately avoiding await's extra settled-promise turn.
          if (rec["name"] === "module.await") throws = true;
          break;
        case "yieldExpr":
          // A consumer .throw() surfaces at the yield (and .return()'s
          // GENRET sentinel unwinds from here too).
          throws = true;
          break;
        case "genResume":
          // A body exception (or the injected .throw payload on a
          // non-suspended generator) propagates into the resumer; the
          // reentrancy TypeError throws here too.
          throws = true;
          break;
        case "recordKeySet": {
          // A dynamic-keyed write can collide with a DECLARED field, where
          // a dyn value validates against the field's type (dynCheck) —
          // that path throws the catchable TypeError. A SIGNATURE-FREE
          // shape's write throws on a key MISS (scr_record_key_miss).
          // Overflow shapes with typed value slots never do.
          const shape = (mod.records ?? []).find((r) => r.id === rec["shapeId"]);
          if (
            rec["overflowOnly"] !== true &&
            shape && (!shape.indexValue || (shape.indexValue.kind === "dyn" && shape.fields.length > 0))
          ) {
            throws = true;
          }
          break;
        }
        case "jsonStringify": {
          // A BigInt root always throws (GH #967; known to the callers only
          // with the shared checks), and composite roots can: dyn (a runtime handle inside the
          // dyn), and record/array/union roots whose types are recursive
          // (the circular-structure TypeError). Kind-level conservatism —
          // the emitters place the pending check only for cycle-capable
          // types, and a never-taken caller-side check costs one flag
          // read.
          const vt = (rec["value"] as { type?: { kind?: string } }).type?.kind;
          if (vt === "dyn" || vt === "record" || vt === "array" || vt === "union" || (vt === "bigint" && how.checked)) throws = true;
          break;
        }
        case "toString": {
          const ot = (rec["operand"] as { type?: { kind?: string } }).type?.kind;
          if (caughtToStrThrows && ot === "caught") throws = true;
          // GH #134: String(u) / `${u}` over a dynamic value calls its
          // toString / valueOf member, whose throw propagates.
          if (ot === "dyn") throws = true;
          break;
        }
        case "jsOp":
        case "jsExit":
        case "jsMarshal":
        case "jsBridgePromise":
        case "jsView":
        case "jsUnview":
          // Island operations bridge engine exceptions into the cell
          // (jsMarshal only on engine-level surprise, but the emitted
          // pending check exists — seed conservatively).
          throws = true;
          break;
        case "libCall":
          // Throwing runtime calls (fs.*, json.parse) count exactly like a
          // `throw` statement (the table in runtime-throws.ts).
          if (libFnThrows(rec["fn"] as IrLibFn, how) || (rec["checked"] !== undefined && how.checked)) throws = true;
          break;
        case "present":
          // Its error is catchable; a named stop ends the program.
          if (!("stop" in (rec["why"] as Missing))) throws = true;
          break;
        case "mapIntrinsic":
        case "setIntrinsic":
          if (nodeThrows(rec as { kind: string }) || rec["checked"] !== undefined) throws = true;
          break;
        case "bytesNew": {
          // The size form (`new Uint8Array(n)`) throws Node's "Invalid
          // typed array length" RangeError on a bad length; copy/array
          // sources never throw.
          const source = rec["source"] as { type?: { kind?: string } } | null;
          if (source && source.type?.kind === "f64") throws = true;
          break;
        }
        case "bytesIntrinsic":
          // setFrom and the numeric read/write families throw catchable
          // RangeErrors (Node's bounds discipline); the rest trap or
          // cannot fail.
          if (MAY_THROW_BYTES_METHODS.has(rec["method"] as IrBytesIntrinsicMethod)) {
            throws = true;
          }
          // indexOf and friends throw Node's TypeError for a needle that
          // holds its slot's undefined (the emitter asks the same).
          if (undefSlots && NUMBER_SEARCHES.has(rec["method"] as string) && mayBeSlotUndef((rec["args"] as WExpr[])[0]!)) throws = true;
          break;
        case "arrIntrinsic":
          if (MAY_THROW_ARR_METHODS.has(rec["method"] as IrArrIntrinsicMethod)) {
            throws = true;
          }
          break;
        case "regexIntrinsic":
          // replaceAll and matchAll without /g throw Node's TypeError;
          // split throws on a pattern with capture groups — all catchable.
          // test/match's own global-value-regex fence (GATE FIX F1/F1b,
          // INC-24 P4) is DELIBERATELY ABSENT here: it TRAPS (a bare
          // unreachable, the S003 bridge — same stance as OOB array
          // access, "never throws," see emitGlobalRegexValueGuard's own
          // doc comment), which never touches the pending-exception
          // system this table feeds at all.
          if (rec["method"] === "replaceAll" || rec["method"] === "split" || rec["method"] === "splitLimit" || rec["method"] === "matchAll" || rec["method"] === "matchAllInto" || rec["method"] === "collectAll") {
            throws = true;
          }
          break;
        case "call": {
          // Calling an ASYNC function never unwinds the caller: a body
          // throw becomes a promise rejection (visible only at await).
          const callee = rec["callee"] as string;
          if (!asyncFns.has(callee) && !genFns.has(callee)) f.callees.push(callee);
          break;
        }
        case "new":
          f.callees.push(`%${rec["className"] as string}.constructor`);
          break;
        case "newValue": {
          // Construction through a class VALUE reaches the static class's
          // constructor or any strict descendant's — a sound (slightly
          // wide) cover is every constructor of the named class's
          // hierarchy; classval flows never leave it.
          const cls = ((rec["callee"] as { type?: { className?: string } }).type)?.className;
          if (cls !== undefined) {
            const descends = (name: string): boolean => {
              for (let c = (mod.classes ?? []).find((k) => k.name === name); c; c = (mod.classes ?? []).find((k) => k.name === c!.base)) {
                if (c.name === cls) return true;
                if (c.base === undefined) break;
              }
              return false;
            };
            for (const k of mod.classes ?? []) {
              if (descends(k.name)) f.callees.push(`%${k.name}.constructor`);
            }
          }
          break;
        }
        case "virtualCall": {
          // The concrete callee is any implementation of this method name
          // on a class — a sound (slightly wide, cross-hierarchy) cover of
          // the override set the dispatch can actually reach.
          const impls = methodImpls.get(rec["method"] as string);
          if (impls) f.callees.push(...impls);
          break;
        }
        case "callValue":
          f.callsValue = true;
          break;
        case "closure":
          closureTargets.add(rec["fnName"] as string);
          break;
      }
      if (throws && (how.checked || KNOWN_UNCHECKED.has(rec["kind"] as string))) f.throws = true;
      for (const key of Object.keys(rec)) {
        const value = rec[key];
        if (typeof value === "string" && key !== "callee" && rec["kind"] !== "strLit" && fnByName.has(value)) named.add(value);
        if (key !== "loc" && key !== "type") visit(value);
      }
    };
    visit(body);
    return f;
  };
  for (const fn of mod.functions) facts.set(fn.name, factsOf(fn, fn.body));

  const may = new Set<string>();
  for (const [name, f] of facts) if (f.throws) may.add(name);
  let indirect =
    sawDynFuncAdapter ||
    [...closureTargets].some((t) => may.has(t) && !asyncFns.has(t) && !genFns.has(t));
  const throwsIn = (f: Facts): boolean => f.throws || (f.callsValue && indirect) || f.callees.some((c) => may.has(c));
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, f] of facts) {
      if (may.has(name)) continue;
      if (throwsIn(f)) {
        may.add(name);
        changed = true;
      }
    }
    if (!indirect && [...closureTargets].some((t) => may.has(t) && !asyncFns.has(t) && !genFns.has(t))) {
      indirect = true;
      changed = true;
    }
  }
  let fromRuntime: Set<string> | null = null;
  const calledFromRuntime = (name: string): boolean => {
    if (fromRuntime === null) {
      const inTables = (v: unknown): void => {
        if (typeof v === "string" && fnByName.has(v)) named.add(v);
        else if (v !== null && typeof v === "object") for (const x of Object.values(v)) inTables(x);
      };
      for (const [key, table] of Object.entries(mod)) if (key !== "functions" && key !== "entry") inTables(table);
      fromRuntime = new Set(named);
      for (const cls of mod.classes ?? []) for (const fn of facts.keys()) if (fn.startsWith(`%${cls.name}.`)) fromRuntime.add(fn);
      // A Set's loop also visits what is added on the way.
      for (const fn of fromRuntime) for (const callee of facts.get(fn)?.callees ?? []) fromRuntime.add(callee);
    }
    return fromRuntime.has(name);
  };
  return { fns: may, indirect, escapes: (fn, body) => calledFromRuntime(fn.name) && throwsIn(factsOf(fn, body)) };
}

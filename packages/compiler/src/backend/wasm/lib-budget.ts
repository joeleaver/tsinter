/* Library mode's execution budget, the module side (SEMANTICS.md S153,
 * docs/design/wasm-library-mode.md §4.1, issue #172). Opt-in per profile
 * (`"budget": true`); without it nothing here runs and the module is
 * byte-identical to a build without the feature.
 *
 *   - `$fuel`, a mutable i64 global: what the running instance may still
 *     spend. It starts unlimited (2^63 - 1); the host sets it with
 *     `tsinter_set_budget(n: s64)` (a negative n — a u64 of 2^63 or more —
 *     means unlimited again) and reads it with `tsinter_budget_left()`.
 *     The budget is not reset by an export call: a host that wants a
 *     budget per call sets it before each call, one per tick sets it once
 *     per tick.
 *   - The charges (lib-passes.ts meterBudget): one unit per loop iteration,
 *     per entry of a function that makes calls, and per 64 elements or
 *     bytes of a bulk instruction.
 *   - Running out: `%lib.budgetFail(funcIndex)` stops the instance through
 *     S140's path with code 6 and the text "tsinter: <export>: budget
 *     exhausted" (+ " in <function>" for a function the program wrote),
 *     then traps. A trap is not an exception, so no `try/catch` in the
 *     script can catch it.
 *
 * Once a failure starts reporting (any failure: this one, an uncaught
 * exception, a fence, the depth limit), the budget no longer applies
 * (`unmeter`): the report is the failure's, not a second stop inside it. */
import { Code } from "./code.js";
import { meterBudget, type BudgetStats } from "./lib-passes.js";
import type { ModuleBuilder } from "./module.js";
import { I32, I64 } from "./valtypes.js";

/** The host-control exports (the module's own, like `tsinter_error_ptr`;
 * reserved names when the budget is on). */
export const BUDGET_SET_EXPORT = "tsinter_set_budget";
export const BUDGET_LEFT_EXPORT = "tsinter_budget_left";
/** The report code of a budget stop (S140's codes: 1 uncaught, 2 fence,
 * 3 depth, 4 a call after the stop; 5 retired). */
export const LIB_CODE_BUDGET = 6;
/** "Unlimited": 2^63 - 1 units, about 290 years at 10^9 a second. */
const UNLIMITED = 0x7fff_ffff_ffff_ffffn;

/** What the budget needs from the emitter. */
export interface BudgetDeps {
  /** S140's staging: sets the code, stages the text pieces `push` pushes,
   * flushes them into the error buffer (the caller traps). */
  stageFailure(c: Code, code: number, push: (stage: () => void) => void): void;
  /** Pushes a string literal (the tier's string ref) onto `c`'s stack. */
  pushStrLit(c: Code, s: string): void;
  /** The instance-state global and its stopped value (S140). */
  stateGlobal: number;
  stoppedState: number;
}

const IDENT = "[A-Za-z_$][\\w$]*";
const BARE_FN = new RegExp(`^${IDENT}$`);
const MODULE_FN = new RegExp(`^%m\\d+\\.(${IDENT})$`);
/** A namespace member function (lowering/namespaces/collect.ts
 * nsPathPrefix): its
 * namespace path, segments joined by '%', a non-exported segment or member
 * carrying `%<source position>`, then `.name`; another module's carries its
 * file tag (`%m0.`) first. */
const NS_FN = new RegExp(`^(?:%m\\d+\\.)?(${IDENT}(?:%(?:${IDENT}|\\d+))*)\\.(${IDENT})$`);
const MEMBER = new RegExp(`^(?:(static|get|set):)?(${IDENT}|sym:iterator)$`);

/** The class shapes a stop's names are read against: the IR name
 * (program-qualified, `%m1.C` outside the entry module) and the
 * JS-observable name (absent on runtime-provided defs, "" for an anonymous
 * class expression). */
export interface BudgetClassName {
  name: string;
  jsName?: string;
  /** The instance methods and accessors DECLARED on the class
   * (IrClassDef.methods: `step`, `get:total`, `sym:iterator`). */
  methods?: readonly string[];
}

/** The names a stop shows, by IR function name, for the functions the
 * program wrote by name (S153); a function expression or a compiler-made
 * helper gets none. The IR's spellings:
 *   - a function: `spin` in the entry module, `%m0.spin` in another;
 *   - a namespace member function: `Phys.spin`, `A%B.spin` (nested),
 *     `Phys%120.step` (not exported: the block's source position), with
 *     `%m0.` first in another module; shown with its namespace path
 *     (`Phys.spin`, `A.B.spin`, `Phys.step`);
 *   - a method of class C (C's IR name, `Obj` or `%m0.Obj`): `%C.step`,
 *     `%C.static:step`, `%C.get:total`, `%C.set:total`,
 *     `%C.sym:iterator` (a `*[Symbol.iterator]()` generator method, GH
 *     #170), `%C.constructor`; shown qualified by the DECLARING class
 *     (`Obj.step`, `Obj.get total`, `Obj.[Symbol.iterator]`, `new Obj`).
 *     That is close to V8's stack-trace names but not the same: V8 shows
 *     `get total` and `[Symbol.iterator]` unqualified, and an inherited
 *     method under the receiver's class. A class is matched before the
 *     function forms, so `class m0`'s method `%m0.spin` is `m0.spin`; a
 *     plain `%C.name` is the class's only when C declares `name`, so
 *     `plain` imported from the module tagged `m0` stays `plain`. The
 *     other member spellings carry a ':' (or are the constructor, which
 *     every class has) and no function name can spell them;
 *   - the resume of a generator or async body F: `%F.resume`, shown as F
 *     is (so `%%Obj.sym:iterator.resume` shows `Obj.[Symbol.iterator]`).
 * Lifted lambdas (`%fn0`), module initializers (`%init.0`, `%main`) and
 * lowering helpers (`%arr.sort.0`: their last part is a number) match
 * none of these. A method is read only against a class the module has, so
 * a helper can never pass for one. */
export function budgetFunctionNames(irNames: Iterable<string>, classes: readonly BudgetClassName[]): Map<string, string> {
  const fns = new Set(irNames);
  const named = classes.filter((c): c is BudgetClassName & { jsName: string } => c.jsName !== undefined && c.jsName !== "");
  const shown = (n: string): string | null => {
    if (n.startsWith("%") && n.endsWith(".resume")) {
      const base = n.slice(1, -".resume".length);
      if (fns.has(base)) return shown(base);
    }
    if (BARE_FN.test(n)) return n;
    // Classes first: an entry-module class may be named like a file tag
    // (`class m0`), and its method `%m0.spin` is the class's.
    const method = methodName(n);
    if (method !== null) return method;
    const mod = MODULE_FN.exec(n);
    if (mod) return mod[1]!;
    const ns = NS_FN.exec(n);
    if (ns) return `${ns[1]!.split("%").filter((seg) => !/^\d+$/.test(seg)).join(".")}.${ns[2]!}`;
    return null;
  };
  const methodName = (n: string): string | null => {
    for (const c of named) {
      const prefix = `%${c.name}.`;
      if (!n.startsWith(prefix)) continue;
      const member = n.slice(prefix.length);
      if (member === "constructor") return `new ${c.jsName}`;
      const m = MEMBER.exec(member);
      if (!m) continue;
      // A plain identifier is spelled the same as a function of the module
      // whose file tag is C's name: it is C's only if C declares it.
      if (m[1] === undefined && m[2] !== "sym:iterator" && !(c.methods ?? []).includes(m[2]!)) continue;
      const key = m[2] === "sym:iterator" ? "[Symbol.iterator]" : m[2]!;
      return `${c.jsName}.${m[1] === "get" || m[1] === "set" ? `${m[1]} ` : ""}${key}`;
    }
    return null;
  };
  const out = new Map<string, string>();
  for (const n of fns) {
    const s = shown(n);
    if (s !== null) out.set(n, s);
  }
  return out;
}

export class LibBudget {
  /** The budget left (i64). */
  readonly fuel: number;
  /** The running export's ordinal in `exportNames` (i32). */
  private readonly exportG: number;
  private readonly exportNames: string[] = [];
  private failIdx: number | null = null;

  constructor(
    private readonly mb: ModuleBuilder,
    private readonly deps: BudgetDeps,
  ) {
    this.fuel = mb.addGlobal(I64, true, (w) => {
      w.u8(0x42); // i64.const
      w.sleb64(UNLIMITED);
    });
    this.exportG = mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
  }

  /** From here on the budget does not apply (a failure is reporting). */
  unmeter(c: Code): void {
    c.i64Const(UNLIMITED);
    c.globalSet(this.fuel);
  }

  /** An export wrapper's first instructions: which export is running. */
  enterExport(c: Code, name: string): void {
    let k = this.exportNames.indexOf(name);
    if (k < 0) k = this.exportNames.push(name) - 1;
    c.i32Const(k);
    c.globalSet(this.exportG);
  }

  /** A host-control export that runs module code (the inbound-buffer
   * export) runs it unmetered: the budget is saved in `local`, set to
   * unlimited, and `restore` puts it back. */
  suspend(c: Code, local: number): void {
    c.globalGet(this.fuel);
    c.localSet(local);
    this.unmeter(c);
  }
  restore(c: Code, local: number): void {
    c.localGet(local);
    c.globalSet(this.fuel);
  }

  /** `%lib.budgetFail(funcIndex)`, built once every export is known.
   * `names` maps a function index to the name the stop shows. */
  buildFail(names: ReadonlyMap<number, string>): number {
    if (this.failIdx !== null) throw new Error("emitter bug: the budget's stop built twice");
    const idx = this.mb.declareFunc(this.mb.funcType([I32], []), "%lib.budgetFail");
    this.failIdx = idx;
    const c = new Code();
    // stageFailure unmeters first: the stop's own work never charges.
    this.deps.stageFailure(c, LIB_CODE_BUDGET, (stage) => {
      this.deps.pushStrLit(c, "tsinter: ");
      stage();
      this.exportNames.forEach((name, k) => {
        c.globalGet(this.exportG);
        c.i32Const(k);
        c.i32Eq();
        c.ifVoid();
        this.deps.pushStrLit(c, name);
        stage();
        c.end();
      });
      this.deps.pushStrLit(c, ": budget exhausted");
      stage();
      for (const [fi, name] of [...names].sort((a, b) => a[0] - b[0])) {
        c.localGet(0);
        c.i32Const(fi);
        c.i32Eq();
        c.ifVoid();
        this.deps.pushStrLit(c, ` in ${name}`);
        stage();
        c.end();
      }
    });
    c.unreachable();
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  }

  /** The setter and getter exports; their indices (never metered). */
  buildExports(): number[] {
    const set = this.mb.declareFunc(this.mb.funcType([I64], []), "%lib.setBudget");
    const s = new Code();
    s.localGet(0);
    s.i64Const(0n);
    s.i64LtS();
    s.ifResult(I64);
    s.i64Const(UNLIMITED);
    s.else_();
    s.localGet(0);
    s.end();
    s.globalSet(this.fuel);
    this.mb.setBody(set, [], s.bytes());
    this.mb.exportFunc(BUDGET_SET_EXPORT, set);
    // A stopped instance runs nothing more: it has nothing left.
    const left = this.mb.declareFunc(this.mb.funcType([], [I64]), "%lib.budgetLeft");
    const l = new Code();
    l.globalGet(this.deps.stateGlobal);
    l.i32Const(this.deps.stoppedState);
    l.i32Eq();
    l.ifResult(I64);
    l.i64Const(0n);
    l.else_();
    l.globalGet(this.fuel);
    l.end();
    this.mb.setBody(left, [], l.bytes());
    this.mb.exportFunc(BUDGET_LEFT_EXPORT, left);
    return [set, left];
  }

  /** The charges, over every finished body (call once, last). */
  meter(unmetered: ReadonlySet<number>, noEntryCharge: ReadonlySet<number>): BudgetStats {
    if (this.failIdx === null) throw new Error("emitter bug: the budget metered before its stop was built");
    return meterBudget(this.mb, { fuel: this.fuel, fail: this.failIdx, unmetered, noEntryCharge });
  }

  get fail(): number {
    if (this.failIdx === null) throw new Error("emitter bug: the budget's stop read before it was built");
    return this.failIdx;
  }
}

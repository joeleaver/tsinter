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

/** The name a stop shows for an IR function, or null for one the program
 * did not write by name (a function expression, a compiler-made helper).
 * IR names carry their module (`%m0.spin`, a method `%%m0.Obj.step`, an
 * async body's resume `%%m1.wait.resume`); the entry module's are bare. */
export function budgetFunctionName(irName: string): string | null {
  const name = irName.replace(/^%{1,2}m\d+\./, "").replace(/\.resume$/, "");
  return /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(name) ? name : null;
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

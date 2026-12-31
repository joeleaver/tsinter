/* Which functions a function-typed expression can be, where the finished
 * program shows it: a closure written in place, or a constant that holds one
 * (`const text = (n) => …`). Null means any function. Asked by the judgement
 * of the function adapters that copy (adapter-copy-judge.ts). */
import type { IrExpr, IrFunction } from "../../ir/nodes.js";
import { eachOperand } from "./operand-uses.js";
import { PASS_THROUGH } from "./width-copy-tables.js";

/** The nodes that give a local the value they hold. */
const GIVES: ReadonlySet<string> = new Set(["varDecl", "assign", "assignExpr"]);

export class KnownClosures {
  /** What each binding is given, in the whole program for a global and in
   * its function for a local. */
  private readonly assigned = new Map<string, (IrExpr | null)[]>();
  private readonly globals: ReadonlySet<string>;

  constructor(functions: readonly IrFunction[], globals: Iterable<string>, private readonly byName: ReadonlyMap<string, IrFunction>) {
    this.globals = new Set(globals);
    for (const f of functions) {
      eachOperand(f.body, () => {}, (n) => {
        // (A loop's or a catch's variable holds what this file does not see.)
        const other = n["kind"] === "varRef" || n["kind"] === "incDec" ? undefined : (n["catchLocalId"] ?? n["localId"]);
        if (typeof other === "string" && !GIVES.has(n["kind"] as string)) this.give(this.key(f.name, other), null);
        const id = n["localId"];
        const value = (n["kind"] === "varDecl" ? n["init"] : n["kind"] === "assign" || n["kind"] === "assignExpr" ? n["value"] : null) as IrExpr | null;
        if (typeof id !== "string" || value === null) return;
        this.give(this.key(f.name, id), value);
      });
    }
  }

  private give(key: string, value: IrExpr | null): void {
    const had = this.assigned.get(key);
    if (had === undefined) this.assigned.set(key, [value]);
    else had.push(value);
  }

  isGlobal(id: string): boolean {
    return this.globals.has(id);
  }

  /** Every value the function `fn` gives its own local `id`; null for one
   * that is not written there. */
  given(fn: string, id: string): readonly (IrExpr | null)[] {
    return this.assigned.get(this.key(fn, id)) ?? [];
  }

  private key(fn: string, id: string): string {
    return this.globals.has(id) ? id : `${fn}\0${id}`;
  }

  /** The functions `e`, in the function `fn`, can be. */
  of(e: IrExpr, fn: string): readonly string[] | null {
    switch (e.kind) {
      case "closure":
        return [e.fnName];
      case "arityWiden":
        return this.of(e.value, fn);
      case "ternary": {
        const [a, b] = [this.of(e.then, fn), this.of(e.else_, fn)];
        return a === null || b === null ? null : [...a, ...b];
      }
      case "call":
        return PASS_THROUGH.test(e.callee) && e.args[0] !== undefined ? this.of(e.args[0], fn) : null;
      case "varRef": {
        const values = this.given(fn, e.localId);
        if (values.length !== 1 || values[0]?.kind !== "closure") return null;
        // (A closure may assign a captured `let`, under its own name for it.)
        const local = this.byName.get(fn)?.locals.find((l) => l.id === e.localId);
        return this.isGlobal(e.localId) || local?.mutable === false ? [values[0].fnName] : null;
      }
      default:
        return null;
    }
  }
}

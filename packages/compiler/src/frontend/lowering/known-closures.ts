/* Which functions a function-typed expression can be, where the finished
 * program shows it: a closure written in place, or a constant that holds one
 * (`const text = (n) => …`). Null means any function. Asked by the judgement
 * of the function adapters that copy (adapter-copy-judge.ts). */
import type { IrExpr, IrFunction } from "../../ir/nodes.js";
import { eachOperand } from "./copy-uses.js";
import { PASS_THROUGH } from "./width-copy-tables.js";

/** The functions the function-typed parameters of a call are known to be. */
export type Given = ReadonlyMap<string, readonly string[]>;
export const NONE: Given = new Map();

export class KnownClosures {
  /** What each binding is given, in the whole program for a global and in
   * its function for a local. */
  private readonly assigned = new Map<string, IrExpr[]>();
  private readonly globals: ReadonlySet<string>;

  constructor(functions: readonly IrFunction[], globals: Iterable<string>, private readonly byName: ReadonlyMap<string, IrFunction>) {
    this.globals = new Set(globals);
    for (const f of functions) {
      eachOperand(f.body, () => {}, (n) => {
        const id = n["localId"];
        const value = (n["kind"] === "varDecl" ? n["init"] : n["kind"] === "assign" || n["kind"] === "assignExpr" ? n["value"] : null) as IrExpr | null;
        if (typeof id !== "string" || value === null) return;
        const key = this.key(f.name, id);
        const had = this.assigned.get(key);
        if (had === undefined) this.assigned.set(key, [value]);
        else had.push(value);
      });
    }
  }

  isGlobal(id: string): boolean {
    return this.globals.has(id);
  }

  /** Every value the function `fn` gives its own local `id`. */
  given(fn: string, id: string): readonly IrExpr[] {
    return this.assigned.get(this.key(fn, id)) ?? [];
  }

  private key(fn: string, id: string): string {
    return this.globals.has(id) ? id : `${fn}\0${id}`;
  }

  /** The functions `e`, in the function `fn` called with `env`, can be. */
  of(e: IrExpr, fn: string, env: Given = NONE): readonly string[] | null {
    switch (e.kind) {
      case "closure":
        return [e.fnName];
      case "arityWiden":
        return this.of(e.value, fn, env);
      case "ternary": {
        const [a, b] = [this.of(e.then, fn, env), this.of(e.else_, fn, env)];
        return a === null || b === null ? null : [...a, ...b];
      }
      case "call":
        return PASS_THROUGH.test(e.callee) && e.args[0] !== undefined ? this.of(e.args[0], fn, env) : null;
      case "varRef": {
        const known = env.get(e.localId);
        if (known !== undefined) return known;
        const values = this.given(fn, e.localId);
        if (values.length !== 1 || values[0]!.kind !== "closure") return null;
        // (A closure may assign a captured `let`, under its own name for it.)
        const local = this.byName.get(fn)?.locals.find((l) => l.id === e.localId);
        return this.isGlobal(e.localId) || local?.mutable === false ? [values[0]!.fnName] : null;
      }
      default:
        return null;
    }
  }

  /** What `callee`'s function-typed parameters are when called with `args`. */
  envOf(callee: IrFunction, args: readonly IrExpr[], fn: string, env: Given): Given {
    const out = new Map<string, readonly string[]>();
    callee.params.forEach((p, i) => {
      if (p.type.kind !== "func" || args[i] === undefined || this.given(callee.name, p.localId).length > 0) return;
      const fns = this.of(args[i], fn, env);
      if (fns !== null) out.set(p.localId, fns);
    });
    return out;
  }
}


/* Which promise-typed expressions always hold a promise.
 *
 * A slot typed `Promise<T>` holds undefined where TypeScript cannot see it
 * (a missing array element, `m.get(k)!`, a variable never assigned:
 * SEMANTICS.md S119). Consumers of a promise ask here, so that only a value
 * that may be undefined is tested (given-promises.ts). The answers cover the
 * whole module: a call of an async function, of a function whose every
 * `return` holds a promise, a constant initialized with one, and a
 * parameter every caller passes one to. */
import type { IrExpr, IrFunction, IrModule } from "../../ir/nodes.js";

/** The frontend's `Cannot read properties of undefined` check
 * (lowering/exprs/undef-guards.ts): it answers its argument, or throws. */
const RECV_CHECK = "%undef.recv.";

export function isReceiverCheck(e: IrExpr): boolean {
  return e.kind === "call" && e.callee.startsWith(RECV_CHECK) && e.args.length === 1;
}

/** One function's own facts. */
interface FnFacts {
  /** By local, the values its declarations and assignments write; null
   * stands for a declaration without a value. */
  readonly writes: Map<string, (IrExpr | null)[]>;
  readonly returns: (IrExpr | null)[];
  /** The locals whose one declaration is their only write. */
  readonly constants: Set<string>;
}

interface CallSite {
  readonly caller: string;
  readonly args: IrExpr[];
}

export class PromiseFacts {
  private readonly byName = new Map<string, IrFunction>();
  private readonly facts = new Map<string, FnFacts>();
  private readonly globalWrites = new Map<string, IrExpr[]>();
  private readonly calls = new Map<string, CallSite[]>();
  /** `<function> <constant>`: whether it holds a promise, as far as
   * `mayReturnNone` and `mayBePassedNone` stand (solve). */
  private readonly constantAnswers = new Map<string, boolean>();
  private readonly methods = new Map<string, readonly string[]>();
  /** Functions called in a way this scan does not see the arguments of. */
  private readonly escaped = new Set<string>();
  /** Functions (not async) that return a promise and may return undefined. */
  private readonly mayReturnNone = new Set<string>();
  /** `<function> <parameter>`: may be passed undefined. */
  private readonly mayBePassedNone = new Set<string>();

  constructor(mod: IrModule) {
    for (const fn of mod.functions) this.byName.set(fn.name, fn);
    for (const fn of mod.functions) this.scanFunction(fn);
    // Everything else that names a function calls it unseen.
    for (const [key, part] of Object.entries(mod)) if (key !== "functions" && key !== "embedded") this.scanNames(part);
    const classes = (mod.classes ?? []).map((c) => `%${c.name}.`);
    if (classes.length > 0) for (const name of this.byName.keys()) if (classes.some((prefix) => name.startsWith(prefix))) this.escaped.add(name);
    this.solve();
  }

  /** Does `e`, a promise-typed expression of function `inFn`, always hold a
   * promise? */
  holdsPromise(e: IrExpr, inFn: string): boolean {
    switch (e.kind) {
      case "newPromise":
      case "jsBridgePromise":
      case "libCall":
        return true;
      case "intrinsic":
        return e.name !== "module.await";
      case "call":
        return isReceiverCheck(e) || this.returnsPromise(e.callee);
      case "callValue": {
        const target = this.closureOf(e.callee, inFn);
        return target !== null && this.returnsPromise(target);
      }
      case "virtualCall": {
        const targets = this.methodsNamed(e.method);
        return targets.length > 0 && targets.every((name) => this.returnsPromise(name));
      }
      case "seqExpr":
        return this.holdsPromise(e.result, inFn);
      case "ternary":
        return this.holdsPromise(e.then, inFn) && this.holdsPromise(e.else_, inFn);
      case "varRef": {
        if (this.isParam(inFn, e.localId)) return !this.mayBePassedNone.has(`${inFn} ${e.localId}`);
        return this.constantHoldsPromise(e.localId, inFn);
      }
      default:
        return false;
    }
  }

  /** A constant's answer, worked out once: a constant may be read many times
   * by the next (`const b = c ? a : a`). While its value is being followed
   * the answer is no, so constants that only lead back to themselves hold
   * nothing. That no is final for each of them, wherever the walk entered:
   * an expression holds a promise only if every value it may take does. */
  private constantHoldsPromise(id: string, inFn: string): boolean {
    const key = `${inFn} ${id}`;
    const known = this.constantAnswers.get(key);
    if (known !== undefined) return known;
    this.constantAnswers.set(key, false);
    const value = this.constantValue(id, inFn);
    const holds = value !== null && this.holdsPromise(value, inFn);
    this.constantAnswers.set(key, holds);
    return holds;
  }

  /** The functions a virtual call of `method` may reach, in any class. */
  private methodsNamed(method: string): readonly string[] {
    let names = this.methods.get(method);
    if (names === undefined) {
      names = [...this.byName.keys()].filter((name) => name.startsWith("%") && name.endsWith(`.${method}`));
      this.methods.set(method, names);
    }
    return names;
  }

  private returnsPromise(name: string): boolean {
    const fn = this.byName.get(name);
    if (fn === undefined || fn.generator !== undefined) return false;
    return fn.async === true || !this.mayReturnNone.has(name);
  }

  /** The function a callee expression always is, or null. */
  private closureOf(e: IrExpr, inFn: string): string | null {
    if (e.kind === "closure") return e.fnName;
    if (e.kind !== "varRef") return null;
    const value = this.constantValue(e.localId, inFn);
    if (value !== null) return value.kind === "closure" ? value.fnName : null;
    // A file's own `const`: a call before its assignment never returns.
    const global = this.globalWrites.get(e.localId);
    return global?.length === 1 && global[0]!.kind === "closure" ? global[0]!.fnName : null;
  }

  private constantValue(id: string, inFn: string): IrExpr | null {
    const facts = this.facts.get(inFn);
    return facts?.constants.has(id) === true ? facts.writes.get(id)![0]! : null;
  }

  private isParam(fnName: string, id: string): boolean {
    return this.byName.get(fnName)?.params.some((p) => p.localId === id) === true;
  }

  private scanFunction(fn: IrFunction): void {
    const facts: FnFacts = { writes: new Map(), returns: [], constants: new Set() };
    this.facts.set(fn.name, facts);
    const write = (id: string, value: IrExpr | null): void => {
      const all = facts.writes.get(id);
      if (all === undefined) facts.writes.set(id, [value]);
      else all.push(value);
      if (!id.startsWith("%g.") || value === null) return;
      const global = this.globalWrites.get(id);
      if (global === undefined) this.globalWrites.set(id, [value]);
      else global.push(value);
    };
    const called = (name: string, args: IrExpr[]): void => {
      const sites = this.calls.get(name);
      if (sites === undefined) this.calls.set(name, [{ caller: fn.name, args }]);
      else sites.push({ caller: fn.name, args });
    };
    const visit = (node: unknown): void => {
      if (typeof node === "string") return void this.escape(node);
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(visit);
      const rec = node as Record<string, unknown>;
      let named: string | null = null;
      switch (rec["kind"]) {
        case "varDecl":
          write(rec["localId"] as string, rec["init"] as IrExpr | null);
          break;
        case "assign":
        case "assignExpr":
          write(rec["localId"] as string, rec["value"] as IrExpr);
          break;
        case "return":
          facts.returns.push(rec["value"] as IrExpr | null);
          break;
        case "call":
          named = "callee";
          called(rec["callee"] as string, rec["args"] as IrExpr[]);
          break;
        case "callValue": {
          const callee = rec["callee"] as IrExpr;
          if (callee.kind !== "closure") break;
          called(callee.fnName, rec["args"] as IrExpr[]);
          named = "callee";
          break;
        }
      }
      for (const key of Object.keys(rec)) if (key !== "kind" && key !== "loc" && key !== "type" && key !== named) visit(rec[key]);
    };
    visit(fn.body);
    for (const l of fn.locals) {
      const writes = facts.writes.get(l.id);
      if (!l.mutable && l.tdz !== true && writes?.length === 1 && writes[0] !== null) facts.constants.add(l.id);
    }
  }

  private escape(name: string): void {
    if (this.byName.has(name)) this.escaped.add(name);
  }

  private scanNames(node: unknown): void {
    if (typeof node === "string") return this.escape(node);
    if (node === null || typeof node !== "object") return;
    for (const value of Object.values(node)) this.scanNames(value);
  }

  /** Starts from "always a promise" and takes back what a `return` or a call
   * contradicts, until nothing changes. A constant's answer rests on what is
   * still assumed, so each round works them out afresh; those kept are the
   * last round's, in which nothing was taken back. */
  private solve(): void {
    const functions: { name: string; returns: (IrExpr | null)[] }[] = [];
    const params: { name: string; id: string; index: number }[] = [];
    for (const [name, fn] of this.byName) {
      const { returns, writes } = this.facts.get(name)!;
      if (fn.async !== true && fn.generator === undefined && fn.returnType.kind === "promise") functions.push({ name, returns });
      for (const [index, p] of fn.params.entries()) {
        if (p.type.kind !== "promise") continue;
        const local = fn.locals.find((l) => l.id === p.localId);
        if (this.escaped.has(name) || local?.boxed === true || writes.has(p.localId)) this.mayBePassedNone.add(`${name} ${p.localId}`);
        else params.push({ name, id: p.localId, index });
      }
    }
    for (let changed = true; changed; ) {
      changed = false;
      this.constantAnswers.clear();
      for (const { name, returns } of functions) {
        if (this.mayReturnNone.has(name) || returns.every((v) => v !== null && this.holdsPromise(v, name))) continue;
        this.mayReturnNone.add(name);
        changed = true;
      }
      for (const { name, id, index } of params) {
        const key = `${name} ${id}`;
        if (this.mayBePassedNone.has(key)) continue;
        if ((this.calls.get(name) ?? []).every(({ caller, args }) => args[index] !== undefined && this.holdsPromise(args[index]!, caller))) continue;
        this.mayBePassedNone.add(key);
        changed = true;
      }
    }
  }
}

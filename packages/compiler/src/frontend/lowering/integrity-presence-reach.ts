/* SEMANTICS.md S156: which writes can reach the instance under
 * construction, for integrity-presence.ts.
 *
 * An assigned field (a `declare`d field, or a property a JavaScript class
 * assigns in its constructor) becomes a property at its first write. Its
 * constructor's top-level `this.f = …` is one such write; the question is
 * whether some other write of `f` can run on the SAME instance before it.
 * While the constructor runs, that instance is reachable only through
 * `this`: the constructor's own, and the receiver or argument it is
 * handed to (a base constructor through `super()`, a method called on it,
 * a function given it). So this module follows the instance, not the
 * code: from a piece of the constructor it walks every function the
 * instance is passed to, transitively, and collects the field writes made
 * through it. A function the instance is not passed to cannot reach it.
 *
 * Wherever the instance goes anywhere else (stored in a local, a field or
 * a global, captured by a closure, returned or thrown, passed to a
 * function value, to dynamic code or to the runtime), it ESCAPES: any
 * code may write it from then on, which the caller treats as "every write
 * of the field may come first". The test is syntactic and so
 * conservative: an escape never refuses anything, it only costs stores. */
import type { IrFunction } from "../../ir/nodes.js";
import type { Site } from "./integrity-presence-sites.js";

/** What a piece of code can do to the instance it is given. */
export interface Reach {
  /** Field writes (not defines) made through the instance. */
  writes: Site["node"][];
  /** The instance may be kept or handed to code not followed. */
  escapes: boolean;
}

/** One function's own facts about a parameter: writes through it, whether
 * it escapes, and the (function, parameter) pairs it is passed on to. */
interface Local extends Reach {
  edges: [string, number][];
}

/** Positions (`kind.key`) that only use the instance, never keep it. */
const USES = new Set([
  "fieldGet.obj", "fieldSet.obj", "fieldIncDec.obj", "exprStmt.expr", "instanceOf.value", "typedLevel.value",
  "typedDefined.value", "isUndef.operand",
]);

/** Is `n` a write that is not a define (a define never comes through a
 * method: it is the constructor's own field initialization)? */
function isWrite(r: Record<string, unknown>): boolean {
  return (r["kind"] === "fieldSet" && r["define"] === undefined && r["seedOnly"] !== true) || r["kind"] === "fieldIncDec";
}

/** The facts of `root` about the local `tainted` (the instance). */
function scanLocal(root: unknown, tainted: string, byName: ReadonlyMap<string, IrFunction>): Local {
  const out: Local = { writes: [], escapes: false, edges: [] };
  const isInst = (e: unknown): boolean => {
    if (e === null || typeof e !== "object" || Array.isArray(e)) return false;
    const r = e as Record<string, unknown>;
    if (r["kind"] === "varRef") return r["localId"] === tainted;
    // An upcast, and a freeze (which answers its operand), are the instance.
    if (r["kind"] === "upcast" || r["kind"] === "typedIntegrity") return isInst(r["value"]);
    return false;
  };
  const use = (parent: Record<string, unknown>, key: string, index: number): void => {
    const kind = parent["kind"] as string;
    if (USES.has(`${kind}.${key}`)) {
      if (key === "obj" && isWrite(parent)) out.writes.push(parent as unknown as Site["node"]);
      return;
    }
    if (kind === "call" && key === "args") {
      const callee = parent["callee"] as string;
      if (byName.has(callee)) out.edges.push([callee, index]);
      else out.escapes = true;
      return;
    }
    if (kind === "virtualCall" && key === "args") {
      // Any override of the method may run.
      const suffix = `.${parent["method"] as string}`;
      const targets = [...byName.keys()].filter((n) => n.endsWith(suffix));
      if (targets.length === 0) out.escapes = true;
      for (const t of targets) out.edges.push([t, index]);
      return;
    }
    out.escapes = true;
  };
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const r = n as Record<string, unknown>;
    if (r["kind"] === "closure" && (r["captures"] as string[]).includes(tainted)) out.escapes = true;
    for (const [k, v] of Object.entries(r)) {
      if (k === "type" || k === "loc") continue;
      if (Array.isArray(v)) {
        v.forEach((x, i) => (isInst(x) ? use(r, k, i) : visit(x)));
      } else if (isInst(v)) {
        use(r, k, 0);
      } else {
        visit(v);
      }
    }
  };
  if (isInst(root)) out.escapes = true;
  else visit(root);
  return out;
}

/** Answers, for a piece of a constructor, what it can do to the instance
 * (its local `thisId`), following the instance into every function it is
 * passed to. */
export function instanceReach(functions: IrFunction[]): (region: unknown, thisId: string) => Reach {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const memo = new Map<string, Local>();
  const factsOf = (fnName: string, index: number): Local => {
    const key = `${fnName}\0${index}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    const fn = byName.get(fnName)!;
    const param = fn.params[index];
    // An argument past the parameters (a rest parameter's) is kept.
    const facts = param === undefined ? { writes: [], escapes: true, edges: [] } : scanLocal(fn.body, param.localId, byName);
    memo.set(key, facts);
    return facts;
  };
  return (region, thisId) => {
    const start = scanLocal(region, thisId, byName);
    const writes = [...start.writes];
    let escapes = start.escapes;
    const seen = new Set<string>();
    const work = [...start.edges];
    while (work.length > 0) {
      const [fnName, index] = work.pop()!;
      const key = `${fnName}\0${index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const facts = factsOf(fnName, index);
      writes.push(...facts.writes);
      escapes ||= facts.escapes;
      work.push(...facts.edges);
    }
    return { writes, escapes };
  };
}

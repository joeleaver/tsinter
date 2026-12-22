/* A promise-typed value that holds undefined, where a promise is consumed.
 *
 * In JavaScript every consumer resolves what it is given first: `await p`,
 * `Promise.all`, `race` and `allSettled` take any value through
 * PromiseResolve, and a promise resolved with a plain value is fulfilled
 * with it at once. A slot typed `Promise<T>` can hold undefined
 * (SEMANTICS.md S119), so this pass, ahead of the state split, makes that
 * step explicit where the value may be undefined, and nowhere else
 * (promise-facts.ts):
 *
 *   - `await p`, a race's entries and the elements of a literal passed to
 *     `Promise.all` or `allSettled` become `promise.resolve(p)`: `p`
 *     itself, or a promise already fulfilled with `T`'s undefined, which
 *     takes the one turn `await undefined` takes. (An array that is no
 *     literal is asked element by element: assembler/promise/all.ts.)
 *   - a promise an async function is resolved with (Lowerer.adoptPromise)
 *     is adopted only if it is one: undefined settles the function at once,
 *     without the turns adoption takes.
 *
 * It also takes out what the frontend wrote without knowing the module:
 * `Promise.resolve(p)` of a certain promise is `p`, and a certain promise
 * needs no check before `.then`. */
import type { IrExpr, IrFunction, IrModule } from "../../ir/nodes.js";
import { anyNode } from "../../ir/suspension.js";
import { PromiseFacts, isReceiverCheck } from "./promise-facts.js";
import { adoptIfPromise, adoption } from "./smb/adoption.js";

export function resolveGivenPromises(mod: IrModule): IrModule {
  if (!anyNode(mod.functions, consumesPromise)) return mod;
  const facts = new PromiseFacts(mod);
  let changed = false;
  const functions = mod.functions.map((fn): IrFunction => {
    const body = rewrite(fn.body, fn.name, facts);
    if (body === fn.body) return fn;
    changed = true;
    return { ...fn, body };
  });
  return changed ? { ...mod, functions } : mod;
}

function consumesPromise(rec: Record<string, unknown>): boolean {
  if (rec["kind"] === "awaitExpr") return true;
  return rec["kind"] === "intrinsic" && (rec["name"] as string).startsWith("promise.");
}

/** `p`, or a promise fulfilled with undefined where it holds that. */
function given(p: IrExpr): IrExpr {
  return { kind: "intrinsic", name: "promise.resolve", args: [p], type: p.type, loc: p.loc };
}

/** The function body with its consumers rewritten. The IR is shared and may
 * be lowered again, so what changes is copied and what does not is kept; a
 * node reached twice is rewritten once. */
function rewrite<T>(body: T, inFn: string, facts: PromiseFacts): T {
  const done = new Map<object, unknown>();
  const holds = (p: unknown): boolean => facts.holdsPromise(p as IrExpr, inFn);
  const walk = (node: unknown): unknown => {
    if (node === null || typeof node !== "object") return node;
    const hit = done.get(node);
    if (hit !== undefined) return hit;
    const out = Array.isArray(node) ? copyArray(node) : consumer(node as IrExpr) ?? copy(node as Record<string, unknown>);
    done.set(node, out);
    return out;
  };
  const copyArray = (items: unknown[]): unknown[] => {
    const next = items.map(walk);
    return next.some((item, i) => item !== items[i]) ? next : items;
  };
  const copy = (rec: Record<string, unknown>): Record<string, unknown> => {
    let out = rec;
    for (const key of Object.keys(rec)) {
      if (key === "loc" || key === "type") continue;
      const value = walk(rec[key]);
      if (value === rec[key]) continue;
      if (out === rec) out = { ...rec };
      out[key] = value;
    }
    return out;
  };
  const resolved = (p: IrExpr): IrExpr => {
    const next = walk(p) as IrExpr;
    return p.type.kind !== "promise" || holds(p) || (next.kind === "intrinsic" && next.name === "promise.resolve") ? next : given(next);
  };
  /** A node that consumes a promise, rewritten; null for any other. */
  const consumer = (e: IrExpr): IrExpr | null => {
    switch (e.kind) {
      case "awaitExpr": {
        const value = resolved(e.value);
        return value === e.value ? e : { ...e, value };
      }
      case "seqExpr": {
        const shape = adoption(e);
        if (shape === null || holds(shape.init)) return null;
        return adoptIfPromise(e, walk(shape.init) as IrExpr, shape);
      }
      case "intrinsic": {
        const arg = e.args[0];
        if (e.name === "promise.race") return { ...e, args: e.args.map(resolved) };
        if (e.name === "promise.resolve" && arg?.type.kind === "promise" && holds(arg)) return walk(arg) as IrExpr;
        if ((e.name === "promise.all" || e.name === "promise.allSettled") && arg?.kind === "arrayLit") {
          return { ...e, args: [{ ...arg, elems: arg.elems.map(resolved) }] };
        }
        return null;
      }
      case "call":
        return isReceiverCheck(e) && e.type.kind === "promise" && holds(e.args[0]) ? (walk(e.args[0]) as IrExpr) : null;
      default:
        return null;
    }
  };
  return walk(body) as T;
}


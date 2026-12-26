/* Where the reaction a thenable's `then` gets goes (SEMANTICS.md S172, G5).
 *
 * `then(done)` of a thenable of nothing gets a function of the compiler's own
 * (IrFunction.losesValue) that stands for the promise's `resolve`: called
 * with a value, JavaScript's keeps it and this one drops it. The source can
 * hide such a call behind a cast, an overload or a loop's variable, so its
 * types prove nothing. The module's do: there the function has no parameter,
 * and a value of its type is one until a node of the module makes something
 * else of it. So everywhere a value of that type (or one that holds one) is,
 * it may only
 *
 *   be called          by a call that leaves no argument out (`complete`):
 *                      the program's own, which source-losses.ts looks at,
 *                      and those of the compiler's that say so
 *   be kept, and read back, by the nodes of handed-on.ts, which show the
 *                      type again in what they give
 *
 * A function that is known not to be a reaction (sources.ts) may go anywhere.
 * All else is a loss: an adapter for a type with a parameter, `forEach`, a
 * library function, dynamic code. */
import { type IrExpr, type IrFunction, type IrModule, type IrType, typeKey } from "../../../ir/nodes.js";
import { eachEdge, handsOn, holderOf, isGuard, isKnownSource, type Node } from "./handed-on.js";
import type { Sources } from "./sources.js";

/** Whether `call` in `fn` may leave out an argument that JavaScript passes
 * its callee. An adapter without parameters gets none to pass on (and is
 * followed itself, as the function it calls). */
export function leavesOut(fn: IrFunction, call: IrExpr & { kind: "callValue" }): boolean {
  const { callee } = call;
  return call.complete !== true && !(fn.adapterOf !== undefined && fn.params.length === 0 && callee.kind === "varRef" && callee.localId === fn.adapterOf);
}

/** The types, by typeKey, that the closures of the functions `is` names have
 * in the module, `types` among them, and those of the adapters without
 * parameters around a function of such a type. */
export function adaptedTypes(functions: ReadonlyMap<string, IrFunction>, is: (fn: IrFunction) => boolean, types = new Set<string>()): Set<string> {
  const closures: [IrFunction, IrExpr & { kind: "closure" }][] = [];
  for (const fn of functions.values()) {
    eachEdge(fn, (n) => {
      if (n.kind !== "closure") return;
      const e = n as unknown as IrExpr & { kind: "closure" };
      const target = functions.get(e.fnName);
      if (target !== undefined && is(target)) types.add(typeKey(e.type));
      else if (target?.adapterOf !== undefined && target.params.length === 0) closures.push([target, e]);
    });
  }
  // An adapter without parameters is the function it calls, in another type.
  for (let size = -1; size !== types.size; ) {
    size = types.size;
    for (const [target, e] of closures) {
      const of = target.captures?.find((c) => c.localId === target.adapterOf);
      if (of !== undefined && types.has(typeKey(of.type))) types.add(typeKey(e.type));
    }
  }
  return types;
}

/** The places where a reaction may be called with a value. */
export function lostReactions(mod: IrModule, sources: Sources): IrExpr[] {
  const functions = new Map(mod.functions.map((f) => [f.name, f]));
  const types = adaptedTypes(functions, (fn) => fn.losesValue === true);
  if (types.size === 0) return [];
  const isReaction = (t: IrType): boolean => t.kind === "func" && types.has(typeKey(t));
  const holds = holderOf(mod, isReaction);
  const takes = handsOn(mod, holds);
  // A thenable only takes a reaction. Dynamic code may see one, and gives it
  // back as it was: a view is the value itself, read by nodes of the module.
  const gives = holderOf(mod, isReaction, true);
  const shown = (n: Node | null, key: string): boolean => n?.kind === "copyOrigin" || (n?.kind === "jsView" && key === "value");
  const lost: IrExpr[] = [];
  for (const fn of mod.functions) {
    eachEdge(fn, (n, parent, key) => {
      const type = n["type"] as IrType | undefined;
      if (type === undefined || parent === null || !holds(type)) return;
      const ok = ((): boolean => {
        if (!gives(type) && shown(parent, key)) return true;
        if (!isKnownSource(n) && !(!gives(type) && (n.kind === "jsUnview" || n.kind === "copyOrigin"))) return false;
        if (!isReaction(type)) return takes(parent, key);
        if (parent.kind === "callValue" && key === "callee") return !leavesOut(fn, parent as unknown as IrExpr & { kind: "callValue" });
        // The runtime calls these itself, with arguments.
        const called = (parent.kind === "newPromise" && key === "executor") || (parent.kind === "arrIntrinsic" && /sort/i.test(parent["method"] as string));
        return isGuard(parent) || (!called && takes(parent, key));
      })();
      if (ok) return;
      const known = isReaction(type) ? sources.mayBe(fn, n, (_, e) => (e.kind === "closure" && functions.get(e["fnName"] as string)?.losesValue === true ? "yes" : undefined)) : "unknown";
      if (known !== "no") lost.push(n as unknown as IrExpr);
    });
  }
  return lost;
}

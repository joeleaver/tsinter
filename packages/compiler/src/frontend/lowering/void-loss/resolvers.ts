/* Where the `resolve` of a `new Promise<void>` goes (SEMANTICS.md S172, G4).
 *
 * Its type is `() => void`, that of any function without parameters. Called
 * with a value (by dynamic code, by an event) it loses one that Node keeps,
 * so the check would have to suspect every such function. Here the `resolve`
 * itself is followed instead. It is in the program's hands only as the
 * executor's first parameter, and from there it may only
 *
 *   be called                      `resolve()`, also in a closure
 *   be a field of a record literal `{ at, resolve }`; every read of that
 *                                  field in the module is then called, or put
 *                                  into a constant that is only called
 *
 * and no value that holds such a record may go where its fields are read in
 * any other way: into dynamic code, into a library function, by a computed
 * key, or thrown. If all of that holds, every call of the `resolve` is one of
 * the program's own typed calls, which source-losses.ts looks at. Anything
 * else, and whatever this file does not know, answers no. */
import { type IrExpr, type IrFunction, type IrModule, type IrType, typeKey } from "../../../ir/nodes.js";
import { eachEdge, handsOn, holderOf, isGuard, isKnownSource, type Node, unguarded } from "./handed-on.js";
import { leavesOut } from "./reactions.js";
import type { Answer, Sources } from "./sources.js";

/** The type of a `Promise<void>`'s `resolve`. */
export const RESOLVE = typeKey({ kind: "func", params: [], ret: { kind: "void" } });

type NewPromise = IrExpr & { kind: "newPromise" };

/** A field of a record type that holds a `resolve`. */
interface Slot { shapeId: string; field: string }

/** Whether every `resolve` of `promises`, all of `Promise<void>`, is only
 * ever called by the program's typed code. */
export function followedResolves(mod: IrModule, promises: readonly NewPromise[]): boolean {
  const functions = new Map(mod.functions.map((f) => [f.name, f]));
  const slots: Slot[] = [];
  const followed = new Set<string>();

  /** Whether the local `id` of `fn` is only called, there and in the
   * closures that capture it, or (with `store`) put into a record literal. */
  const onlyCalled = (fn: IrFunction, id: string, store: boolean): boolean => {
    const name = `${fn.name} ${id}`;
    if (followed.has(name)) return true;
    followed.add(name);
    let ok = true;
    eachEdge(fn, (node, parent, key) => {
      if (isGuard(parent)) return;
      const n = unguarded(node);
      if (n.kind === "closure") {
        (n["captures"] as string[]).forEach((c, i) => {
          if (c !== id) return;
          const target = functions.get(n["fnName"] as string);
          const inner = target?.captures?.[i];
          ok &&= store && target !== undefined && inner !== undefined && onlyCalled(target, inner.localId, store);
        });
      } else if (n.kind === "varRef" && n["localId"] === id) {
        if (parent?.kind === "callValue" && key === "callee") {
          ok &&= !leavesOut(fn, parent as unknown as IrExpr & { kind: "callValue" });
          return;
        }
        const slot = store && parent?.kind === "recordLit" ? slotOf(parent, node) : null;
        if (slot === null) ok = false;
        else slots.push(slot);
      } else if (n.kind !== "varDecl" && n.kind !== "forOf" && Object.values(n).some((v) => v === id || (Array.isArray(v) && v.includes(id)))) ok = false;
    });
    return ok;
  };

  for (const { executor } of promises) {
    // (An executor that is no closure here is an adapter's result, or a value.)
    const fn = executor.kind === "closure" ? functions.get(executor.fnName) : undefined;
    if (fn === undefined || executor.type.kind !== "func" || executor.type.rest === true) return false;
    const resolve = fn.params[0];
    if (resolve === undefined) continue;
    if (typeKey(resolve.type) !== RESOLVE || !onlyCalled(fn, resolve.localId, true)) return false;
  }
  if (slots.length === 0) return true;

  const shapes = new Set(slots.map((s) => s.shapeId));
  const holds = holderOf(mod, (t) => t.kind === "record" && shapes.has(t.shapeId));
  // An error, of any class, can come back as a caught value, which is dynamic.
  if (holds({ kind: "object", className: "%Error" })) return false;

  /** Whether the variable a tuple is opened into, a constant, is only looped
   * over by code that calls each element. */
  const onlyLooped = (fn: IrFunction, opened: Node): boolean => {
    const id = opened["localId"] as string;
    const everywhere = (mod.globals ?? []).some((g) => g.id === id && !g.mutable);
    if (!everywhere && !fn.locals.some((l) => l.id === id && !l.mutable)) return false;
    return (everywhere ? mod.functions : [fn]).every((at) => {
      let ok = true;
      eachEdge(at, (node, parent) => {
        const n = unguarded(node);
        if (isGuard(parent) || n === opened) return;
        if (n.kind === "varRef" && n["localId"] === id) ok &&= parent?.kind === "isUndef" || (parent?.kind === "forOf" && onlyCalled(at, parent["localId"] as string, false));
        else if (Object.values(n).some((v) => v === id || (Array.isArray(v) && v.includes(id)))) ok = false;
      });
      return ok;
    });
  };

  const isSlot = (shapeId: unknown, field: unknown): boolean => slots.some((s) => s.shapeId === shapeId && s.field === field);
  const takes = handsOn(mod, holds);
  return mod.functions.every((fn) => {
    const constant = new Set(fn.locals.filter((l) => !l.mutable).map((l) => l.id));
    const loops = new Set<Node>();
    let ok = true;
    eachEdge(fn, (n, parent, key) => {
      if (!ok || parent === null) return;
      if ((parent.kind === "varDecl" || parent.kind === "assign") && n.kind === "tupleOpen" && holds((n["tuple"] as IrExpr).type) && onlyLooped(fn, parent)) loops.add(n);
      const read = isGuard(parent) ? null : unguarded(n);
      if (read?.kind === "recordGet" && isSlot(read["shapeId"], read["field"]) && !(parent.kind === "callValue" && key === "callee" && !leavesOut(fn, parent as unknown as IrExpr & { kind: "callValue" }))) {
        const id = parent["localId"] as string;
        ok = parent.kind === "varDecl" && constant.has(id) && onlyCalled(fn, id, false);
      } else if ("type" in n && holds(n["type"] as IrType)) ok = isKnownSource(n) && (takes(parent, key) || loops.has(parent));
    });
    return ok;
  });
}

/** Whether `f`, a function in `fn`, may be the `resolve` of one of
 * `promises`. */
export function mayBeResolve(promises: readonly NewPromise[], sources: Sources): (fn: IrFunction, f: IrExpr) => Answer {
  const executors = new Set(promises.map((p) => (p.executor.kind === "closure" ? p.executor.fnName : "")));
  return (fn, f) =>
    sources.mayBe(fn, f as unknown as Node, (of, n) => (n.kind === "varRef" && executors.has(of.name) && of.params[0]?.localId === n["localId"] ? "yes" : undefined));
}

/** The slot of the record literal `lit` that `value` fills, or null. */
function slotOf(lit: Node, value: Node): Slot | null {
  const { fields, type } = lit as unknown as IrExpr & { kind: "recordLit" };
  const at = fields.filter((f) => (f.value as unknown) === value);
  if (type.kind !== "record" || at.length !== 1 || at[0]!.overflow === true || at[0]!.drop === true) return null;
  return { shapeId: type.shapeId, field: at[0]!.name };
}

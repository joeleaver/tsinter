/* Which functions a function value of one type can be, told from the finished
 * program (GH #1318). A function of a function type's own parameters enters a
 * slot of the type as it is, as a `closure` of the type; any other enters
 * through an adapter, which is a closure of the type as well
 * (IrFunction.adapterOf). What dynamic code hands over is not known. */
import { type IrExpr, type IrFunction, type IrType, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";
import { eachNode } from "./tuple-length-settle.js";

type FuncT = IrType & { kind: "func" };

/** The functions of the program itself: named ones, and lifted lambdas
 * (calls/lambdas.ts). Every other `%` name is the compiler's. */
const OWN_NAME = /^(?!%)|^%fn\d/;

/** Can a value of type `t` hold a function? */
function holdsFunction(L: Lowerer, t: IrType, seen = new Set<string>()): boolean {
  const key = typeKey(t);
  if (seen.has(key)) return false;
  seen.add(key);
  const inner = (x: IrType): boolean => holdsFunction(L, x, seen);
  switch (t.kind) {
    case "f64": case "bool": case "string": case "bigint": case "symbol": case "void":
    case "undefinedT": case "nullT": case "regex": case "bytes": case "arraybuffer":
      return false;
    case "array": case "set":
      return inner(t.elem);
    case "map":
      return inner(t.key) || inner(t.value);
    case "record": {
      const shape = L.shapes.get(t.shapeId);
      return shape === undefined || shape.fields.some((f) => inner(f.type)) || (shape.indexValue !== undefined && inner(shape.indexValue));
    }
    case "union":
      return L.unions.get(t.unionId)?.arms.some(inner) ?? true;
    default:
      return true;
  }
}

export class FnValueSources {
  private readonly closures = new Map<string, Set<string>>();
  private readonly byName: ReadonlyMap<string, IrFunction>;
  /** Dynamic code can put a function into a typed slot, or take a value with
   * such a slot. */
  private dynamic = false;

  constructor(L: Lowerer, functions: IrFunction[]) {
    this.byName = new Map(functions.map((f) => [f.name, f]));
    const isDynamic = (t: IrType | undefined): boolean => t?.kind === "dyn" || t?.kind === "jsval";
    eachNode(functions, (node, fn) => {
      const e = node as unknown as IrExpr;
      if (e.kind === "closure" || e.kind === "selfRef") {
        const key = typeKey(e.type);
        this.closures.set(key, (this.closures.get(key) ?? new Set()).add(e.kind === "closure" ? e.fnName : fn.name));
      } else if (e.kind === "jsView") {
        this.dynamic ||= holdsFunction(L, e.value.type);
      } else if ("value" in e && e.type !== undefined && !isDynamic(e.type)) {
        const { value } = e as { value: IrExpr | null };
        if (isDynamic(value?.type)) this.dynamic ||= holdsFunction(L, e.type);
      }
    });
  }

  /** The functions a value of type `t` can be, adapters among them; null where
   * that is not known. */
  of(t: FuncT): IrFunction[] | null {
    if (this.dynamic) return null;
    const out: IrFunction[] = [];
    for (const name of this.closures.get(typeKey(t)) ?? []) {
      const fn = this.byName.get(name);
      if (fn === undefined) return null;
      out.push(fn);
    }
    // A value nothing in the program makes came from somewhere unseen.
    return out.length > 0 ? out : null;
  }

  /** Does every function a value of type `t` can be get all it takes from a
   * call with the type's parameters? One that takes more was given fewer
   * arguments than Node passes wherever a built-in calls it. */
  takesNoMore(t: FuncT, seen = new Set<string>()): boolean {
    const key = typeKey(t);
    if (seen.has(key)) return true;
    seen.add(key);
    const fns = this.of(t);
    return fns !== null && fns.every((fn) => {
      const wrapped = fn.captures?.find((c) => c.localId === fn.adapterOf)?.type;
      if (fn.adapterOf === undefined) return OWN_NAME.test(fn.name) || (fn.builtin !== undefined && fn.builtin.length <= 1);
      return wrapped?.kind === "func" && wrapped.rest !== true && wrapped.params.length <= t.params.length && this.takesNoMore(wrapped, seen);
    });
  }
}

/* Explicit type arguments that go to the wrong type parameters (GH #1438).
 *
 * They are written for the signature a call names, and the function that runs
 * may have its type parameters in another order (generic-bindings.ts
 * typeArgumentSources). Bound by position, some such calls are refused or give
 * invalid IR, and some build and answer wrongly. Only the second kind is put
 * right here. A program can be right because a function with a call of the first
 * kind is left out of it (generic-lowering.ts, GH #870), so that kind stays as
 * it is; opening it takes a lift (refusal-lifts.ts).
 *
 * Which kind a call is shows only in the finished module. So every lowering
 * binds by position first. If a function with wrong bindings stands in the
 * module, the same round is lowered again, and there bindings stay wrong only
 * where the first lowering had met them and its module did not have them. All
 * others are right: those that stood in it, and those first met now, in code
 * that was never bound so before. This is repeated while wrong ones stand in the
 * module. It ends: only what the first lowering met can be bound wrongly, and
 * each time there is less of that. One more lowering is the rule. It takes n
 * where a function put right calls one that had been left out, that one the
 * next, and so on n times.
 *
 * The lowering put right is kept only if it is as whole (asWhole), and in the
 * end only if both its module and the one it replaces build
 * (driver/kept-defaults-build.ts). If not, the program stays what it was. A program without such a call is lowered once. */
import type { IrType } from "../../../ir/nodes.js";
import type * as ts from "../../ts7/adapter.js";
import { lowerAgain } from "../../lib-host.js";
import type { LowerResult } from "../lower-api.js";
import type { Lowerer } from "../lowerer.js";
import { passValidBeside, validates } from "../pass-valid.js";
import type { GenericFnInfo, GenericInstance } from "./generic-instances.js";

/** How one lowering of the program, with all its passes, binds them
 * (LowererMode.typeArguments). Bindings go by a name that is the same in every
 * lowering: the function and the types it was bound to by position. */
export class TypeArgumentOrder {
  /** The wrong bindings met, by name. */
  readonly met = new Set<string>();
  /** Bindings that are wrong, or wrong for one of the calls that share them,
   * with their names. */
  private readonly wrong = new WeakMap<Map<ts.Symbol, IrType>, string[]>();

  /** `left`: the names to bind by position all the same; null for all. */
  constructor(private readonly left: ReadonlySet<string> | null = null) {}

  /** Is a call of `info`, wrongly bound `byPosition`, to be bound rightly? */
  bindsRightly(L: Lowerer, info: GenericFnInfo, byPosition: Map<ts.Symbol, IrType>): boolean {
    const types = info.typeParams.map((tp) => {
      const t = byPosition.get(tp);
      return t === undefined ? "" : L.fmt(t);
    });
    const name = JSON.stringify([info.decl.getSourceFile().fileName, info.decl.pos, types]);
    if (this.left !== null && !this.left.has(name)) return true;
    this.met.add(name);
    this.wrong.set(byPosition, [name]);
    return false;
  }

  /** A call bound to `bindings` calls `inst`, which another may have made. (Only
   * where instances are told apart by their bindings: a wrong call can then name
   * the right instance of another. Elsewhere its signature names its own.) */
  calls(inst: GenericInstance, bindings: Map<ts.Symbol, IrType>): void {
    const names = this.wrong.get(bindings);
    if (names !== undefined && inst.bindings !== bindings) this.wrong.set(inst.bindings, [...(this.wrong.get(inst.bindings) ?? []), ...names]);
  }

  /** The wrong bindings whose function stands in `result`, which `L` lowered. */
  standing(L: Lowerer, result: LowerResult): string[] {
    if (result.module === null || this.met.size === 0) return [];
    const there = new Set(result.module.functions.map((f) => f.name));
    const instances = [...L.instantiationQueue.map((q) => q.inst), ...[...L.widthSpecInfos.values()].flatMap((i) => [...i.instances.values()])];
    return instances.flatMap((inst) => (there.has(inst.name) ? this.wrong.get(inst.bindings) ?? [] : []));
  }
}

/** `first`, or the round lowered again by `lower` with the calls bound rightly
 * that stand in it wrongly bound. `order` is what `first` was lowered with. */
export function boundRightly(first: LowerResult, order: TypeArgumentOrder, lower: (order: TypeArgumentOrder) => LowerResult): LowerResult {
  let wrong = answer(first)?.misbound ?? [];
  if (wrong.length === 0) return first;
  const left = new Set(order.met);
  return lowerAgain(() => {
    let right = first;
    while (wrong.length > 0) {
      for (const name of wrong) left.delete(name);
      try {
        right = lower(new TypeArgumentOrder(new Set(left)));
      } catch {
        return null;
      }
      if (!asWhole(right, first)) return null;
      wrong = answer(right)?.misbound ?? [];
    }
    return { ...right, byPosition: answer(first)! };
  }) ?? first;
}

/** The lowering that the build of `r` ends in, as far as the validator tells:
 * where the module is invalid, the one without the generic functions of its
 * `any` slots (driver/compile.ts), or none. */
function answer(r: LowerResult): LowerResult | null {
  if (r.module !== null && validates(r.module)) return r;
  const without = r.withoutGenericValues;
  return without !== undefined && without.module !== null && validates(without.module) ? without : null;
}

/** Does `right` stand for the same program as `first`: a valid module, made by
 * the same choices, that stops nowhere `first` does not? By another choice it
 * could have a function that was left out, or lack one. */
function asWhole(right: LowerResult, first: LowerResult): boolean {
  const [now, before] = [answer(right), answer(first)];
  if (now === null || before === null) return false;
  const choices = (r: LowerResult, end: LowerResult): string =>
    [end === r, r.withoutGenericValues !== undefined, r.ambientUnions === true, r.keptDefaults === true, r.refusedAs !== undefined].join();
  const stops = new Set(before.runtimeFences.map(place));
  return choices(right, now) === choices(first, before) && now.runtimeFences.every((d) => stops.has(place(d))) && passValidBeside(now, before);
}

const place = (d: LowerResult["runtimeFences"][number]): string => `${d.code} ${d.loc.file} ${d.loc.start}`;

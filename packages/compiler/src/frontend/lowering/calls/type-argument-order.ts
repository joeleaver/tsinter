/* Explicit type arguments that go to the wrong type parameters (GH #1438).
 *
 * They are written for the signature a call names, and the function that runs
 * may have its type parameters in another order (generic-bindings.ts
 * inOwnOrder). Bound by position, some such calls are refused or give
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
 * An instance is shared by all calls of one signature, whatever their bindings:
 * `P<number>` and `P<string>` are one type if P makes nothing of its parameter.
 * By position the bindings of the first call may suit the others; put right,
 * they need not. So in the lowering put right, the bindings of such a function
 * are part of the instance's key (generic-instances.ts internGenericInstance),
 * and those of every generic function that calls it, for they may be passed on.
 * A call that may still be bound wrongly (one that leaves a type argument to its
 * default) goes on sharing: it can be right by the bindings of another.
 * What one instance gave for nothing has to hold with several too, or the
 * correction is given up (lost): the function is one value, and a recursion at
 * ever-new types that no signature shows comes to an end.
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
 * lowering: the function and the types it was bound to by position, or the
 * function and the call. */
export class TypeArgumentOrder {
  /** The wrong bindings met, by name. */
  readonly met = new Set<string>();
  /** Bindings that are wrong, or wrong for one of the calls that share them,
   * with their names. */
  private readonly wrong = new WeakMap<Map<ts.Symbol, IrType>, string[]>();

  /** The instances made a value. */
  private readonly values = new Set<GenericInstance>();
  /** The generic functions, by declaration, with those whose bodies use them. */
  private readonly users = new Map<GenericFnInfo["decl"], Set<GenericFnInfo["decl"]>>();
  /** This lowering can't take the place of the first. */
  lost = false;

  /** `left`: the names to bind by position all the same; null for all.
   * `apart`: the functions whose instances are told apart by their bindings. A
   * function with a call that is put right joins them. */
  constructor(private readonly left: ReadonlySet<string> | null = null, private readonly apart = new Set<string>()) {}

  /** Is `call`, a call of `info` wrongly bound `byPosition`, to be bound rightly? */
  bindsRightly(L: Lowerer, info: GenericFnInfo, call: ts.CallExpression, byPosition: Map<ts.Symbol, IrType>): boolean {
    const types = info.typeParams.map((tp) => {
      const t = byPosition.get(tp);
      return t === undefined ? "" : L.fmt(t);
    });
    const { left } = this;
    const name = nameOf(info.decl, types);
    const names = left === null ? [name] : [name, nameOf(info.decl, placeOf(call))].filter((n) => left.has(n));
    if (names.length === 0) {
      this.apart.add(nameOf(info.decl));
      return true;
    }
    for (const n of names) this.met.add(n);
    this.wrong.set(byPosition, names);
    return false;
  }

  /** Must a call or a value of `info` be bound before its instance is looked up?
   * `moved`: it is a call whose type arguments are in another order. */
  bindsFirst(info: GenericFnInfo, moved: boolean): boolean {
    return this.left !== null && (moved || this.tellsApart(info));
  }

  /** Are the bindings part of the key of an instance of `info`? */
  tellsApart(info: GenericFnInfo): boolean {
    return this.apart.has(nameOf(info.decl));
  }

  /** The first lowering gives `call` the instance another made, and binds it to
   * nothing. If its type arguments, `moved` to the function's own order, are not
   * those of `inst`, it is bound wrongly too. (Told by the checker's types alone:
   * mapping them could leave a trace in the module.) */
  shares(info: GenericFnInfo, inst: GenericInstance, moved: readonly ts.Type[], call: ts.Node): void {
    if (info.typeParams.every((tp, i) => inst.tsBindings?.get(tp) === moved[i])) return;
    const name = nameOf(info.decl, placeOf(call));
    this.met.add(name);
    this.wrong.set(inst.bindings, [...(this.wrong.get(inst.bindings) ?? []), name]);
  }

  /** The body of an instance of `user` uses an instance of `info`. */
  usedBy(info: GenericFnInfo, user: GenericFnInfo): void {
    const known = this.users.get(info.decl);
    if (known === undefined) this.users.set(info.decl, new Set([user.decl]));
    else known.add(user.decl);
  }

  /** Adds to the functions `apart` all that use one of them, straight or not. */
  addUsers(apart: Set<string>): void {
    for (let before = -1; before !== apart.size;) {
      before = apart.size;
      for (const [decl, users] of this.users) if (apart.has(nameOf(decl))) for (const u of users) apart.add(nameOf(u));
    }
  }

  /** `inst` is made a value. All values of one signature are one closure in the
   * first lowering, so `===` holds between them. */
  value(info: GenericFnInfo, inst: GenericInstance): void {
    if (this.left === null) return;
    this.values.add(inst);
    for (const other of info.instances.values()) if (other !== inst && other.signature === inst.signature && this.values.has(other)) this.lost = true;
  }

  /** Are `bindings` those of a call that stays wrong? */
  isWrong(bindings: Map<ts.Symbol, IrType>): boolean {
    return this.wrong.has(bindings);
  }

  /** A call bound to `bindings` calls `inst`, which another may have made: a
   * wrong call can name the right instance of another. (Only for calls that are
   * bound before their instance is looked up; for the others, shares.) */
  calls(inst: GenericInstance, bindings: Map<ts.Symbol, IrType>): void {
    const names = this.wrong.get(bindings);
    if (names !== undefined && inst.bindings !== bindings) this.wrong.set(inst.bindings, [...(this.wrong.get(inst.bindings) ?? []), ...names]);
  }

  /** The wrong bindings whose function stands in `result`, which `L` lowered. */
  standing(L: Lowerer, result: LowerResult): string[] {
    if (result.module === null || this.met.size === 0) return [];
    const there = new Set(result.module.functions.map((f) => f.name));
    return L.instantiationQueue.flatMap(({ inst }) => (there.has(inst.name) ? this.wrong.get(inst.bindings) ?? [] : []));
  }
}

/** The name of a function, or of bindings of it. */
const nameOf = (decl: GenericFnInfo["decl"], of?: readonly unknown[]): string =>
  JSON.stringify([decl.getSourceFile().fileName, decl.pos, ...(of === undefined ? [] : [of])]);

const placeOf = (call: ts.Node): readonly unknown[] => [call.getSourceFile().fileName, call.pos, call.end];

/** The function's part of a name. */
const functionOf = (name: string): string => JSON.stringify((JSON.parse(name) as unknown[]).slice(0, 2));

/** `first`, or the round lowered again by `lower` with the calls bound rightly
 * that stand in it wrongly bound. `order` is what `first` was lowered with. An
 * invalid `first` stays: the build goes on from it to another module. */
export function boundRightly(first: LowerResult, order: TypeArgumentOrder, lower: (order: TypeArgumentOrder) => LowerResult): LowerResult {
  let wrong = first.misbound ?? [];
  if (wrong.length === 0 || !validates(first.module!)) return first;
  const left = new Set(order.met);
  const apart = new Set<string>();
  return lowerAgain(() => {
    let right = first;
    let last = order;
    while (wrong.length > 0) {
      for (const name of wrong) {
        left.delete(name);
        apart.add(functionOf(name));
      }
      last.addUsers(apart);
      last = new TypeArgumentOrder(new Set(left), apart);
      try {
        right = lower(last);
      } catch {
        return null;
      }
      if (last.lost || !asWhole(right, first)) return null;
      wrong = right.misbound ?? [];
    }
    return { ...right, byPosition: first };
  }) ?? first;
}

/** Does `right` stand for the same program as `first`: a valid module, made by
 * the same choices, that stops nowhere `first` does not? By another choice it
 * could have a function that was left out, or lack one. */
function asWhole(right: LowerResult, first: LowerResult): boolean {
  if (right.module === null || !validates(right.module)) return false;
  const choices = (r: LowerResult): string =>
    [r.withoutGenericValues !== undefined, r.ambientUnions === true, r.keptDefaults === true, r.refusedAs !== undefined].join();
  const stops = new Set(first.runtimeFences.map(place));
  return choices(right) === choices(first) && right.runtimeFences.every((d) => stops.has(place(d))) && passValidBeside(right, first);
}

const place = (d: LowerResult["runtimeFences"][number]): string => `${d.code} ${d.loc.file} ${d.loc.start}`;

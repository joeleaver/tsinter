/* Which uses could show that a copy lost fields (SEMANTICS.md S125).
 *
 * An object in a slot of another record or class type is a copy with that
 * type's fields. Whatever its original had beyond them is gone, and most
 * uses that could show it are refused (judge-width-sites.ts). These answer
 * for the ones that show nothing in the IR: which types an object of `T` can
 * be a copy of, back to the first original, and which own fields such an
 * original has that a use of `T` would lose.
 *
 * Everything here only reads: no type is mapped, interned or numbered, so a
 * program that asks and gets "none" is lowered as if nobody had asked. */
import type { IrFunction, IrType } from "../../../ir/nodes.js";
import { accessorSlotProp } from "../../../ir/nodes.js";
import { copiedByRest } from "../class-rest.js";
import type { Lowerer } from "../lowerer.js";
import { subclassesOf } from "../rest-keys.js";
import { markKey } from "../thenables/stored-then.js";
import { isCopyHelper } from "../width-copy-tables.js";

/** A helper that makes an object of type `to` from one of type `from`. */
export type Copy = { fn: IrFunction; from: IrType; to: IrType };

/** The width helpers that copy one object into another type. */
export function copiesOf(functions: readonly IrFunction[]): Copy[] {
  return functions.filter((fn) => isCopyHelper(fn.name) && markKey(null, fn.returnType) !== null && markKey(null, fn.params[0]!.type) !== null)
    .map((fn) => ({ fn, from: fn.params[0]!.type, to: fn.returnType }));
}

/** The copies an object of type `t` can come from: those into `t`, those
 * into what they were made from, and so on. */
export function copiesBehind(L: Lowerer, copies: readonly Copy[], t: IrType): Copy[] {
  const behind = new Set<Copy>();
  const seen = new Set<string>();
  const open = [t];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    const key = markKey(L, at);
    if (key === null || seen.has(key)) continue;
    seen.add(key);
    for (const c of copies) {
      if (markKey(L, c.to) !== key) continue;
      behind.add(c);
      open.push(c.from);
    }
  }
  return [...behind];
}

/** Can an object of type `t` have an own enumerable property besides those
 * of `known`? (Its class may be a subclass of the one `t` names.) */
export function hasMoreThan(L: Lowerer, t: IrType, known: ReadonlySet<string>): boolean {
  if (t.kind === "record") {
    const shape = L.shapes.get(t.shapeId);
    if (shape === undefined) return false;
    return shape.indexValue !== undefined || shape.fields.some((f) => f.internal !== true && !known.has(accessorSlotProp(f.name)?.prop ?? f.name));
  }
  const info = t.kind === "object" ? L.classes.get(t.className) : undefined;
  if (info === undefined) return false;
  return [info, ...subclassesOf(L, info)].some((c) => c.def.fields.some((f) => copiedByRest(f.name) && !known.has(f.name)));
}

/** A use of an object of type `from` that takes every own property but
 * those of `known`. */
export interface TakesAll {
  from: IrType;
  known: ReadonlySet<string>;
}

/** Could one of `uses` get an object that lost a field the use would take? */
export function someLoses(L: Lowerer, functions: readonly IrFunction[], uses: readonly TakesAll[]): boolean {
  if (uses.length === 0) return false;
  const copies = copiesOf(functions);
  return uses.some((u) => copiesBehind(L, copies, u.from).some((c) => hasMoreThan(L, c.from, u.known)));
}

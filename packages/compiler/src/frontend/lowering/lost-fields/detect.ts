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

/** A program's copies, by the type they make. */
export class Copies {
  private readonly into = new Map<string, Copy[]>();
  /** What `behind` found, by type. */
  private readonly found = new Map<string, readonly IrType[]>();

  constructor(private readonly L: Lowerer, functions: readonly IrFunction[]) {
    for (const c of copiesOf(functions)) {
      const key = markKey(L, c.to)!;
      const had = this.into.get(key);
      if (had === undefined) this.into.set(key, [c]);
      else had.push(c);
    }
  }

  /** The types an object of type `t` can be a direct copy of. */
  sources(t: IrType): readonly IrType[] {
    return (this.into.get(markKey(this.L, t) ?? "") ?? []).map((c) => c.from);
  }

  /** Those, the ones they can be copies of, and so on. */
  private behind(t: IrType): readonly IrType[] {
    const key = markKey(this.L, t) ?? "";
    const had = this.found.get(key);
    if (had !== undefined) return had;
    const all: IrType[] = [];
    const seen = new Set<string>();
    const open = [t];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      const k = markKey(this.L, at);
      if (k === null || seen.has(k)) continue;
      seen.add(k);
      for (const from of this.sources(at)) {
        all.push(from);
        open.push(from);
      }
    }
    this.found.set(key, all);
    return all;
  }

  /** Can an object of type `t` be a copy of one with an own property besides
   * those of `known`? */
  lose(t: IrType, known: ReadonlySet<string>): boolean {
    return this.behind(t).some((from) => hasMoreThan(this.L, from, known));
  }
}

/** Can an object of type `t` have an own enumerable property besides those
 * of `known`? (Its class may be a subclass of the one `t` names.) */
function hasMoreThan(L: Lowerer, t: IrType, known: ReadonlySet<string>): boolean {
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
  const copies = new Copies(L, functions);
  const asked = new Set<string>();
  return uses.some((u) => {
    const key = JSON.stringify([markKey(L, u.from), [...u.known].sort()]);
    if (asked.has(key)) return false;
    asked.add(key);
    return copies.lose(u.from, u.known);
  });
}

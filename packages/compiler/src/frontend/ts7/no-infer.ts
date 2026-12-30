/* Seeing through NoInfer (GH #1136).
 *
 * `NoInfer<X>` is X: it only keeps a call from inferring a type parameter
 * there. TypeScript drops it around a primitive type; around any other it
 * stays, as a substitution type whose constraint is `unknown`, which nothing
 * in the frontend has a rule for, so a type with one in it is refused. The
 * substitution types of conditional types have another constraint
 * (TypeScript never makes one of those with `unknown`), and stay as they are.
 *
 * ONLY WHERE A LOWERING SAYS SO (seeingThroughNoInfer; lower-entry.ts, for the
 * lift "type inside a NoInfer"). There the frontend is never handed a NoInfer:
 * the checker facade looks through its answers (checker.ts), and so do the
 * questions a type answers itself, its constituents above all
 * (constituents.ts). Many places read a union's arms, and one that met a
 * NoInfer there could take the value for something else. Outside such a
 * lowering every answer is TypeScript's own, and a question about a declared
 * type asked there looks through it itself (lib-exports.ts isNamedBuffer).
 *
 * NOTHING OF IT MAY BE KEPT. The memos of the facade and of constituents.ts hold
 * TypeScript's answers, and what is handed out is looked through on the way. A
 * memo of something worked out FROM such answers needs one table for each of
 * the two (the facade's getAwaitedType). `partsThrough` is a function of the
 * type alone, and read only while a lowering sees through.
 * Two methods of TypeScript's client break this: a conditional type's
 * getTrueType and getFalseType store the id of the answer they were handed, so
 * one looked through would stay. Nothing calls them; whoever does first has to
 * keep the look-through out of them (constituents.ts, fetchType). */
import type { IndexInfo, Type, TypePredicate } from "typescript/unstable/sync";
import { TypeFlags } from "./enums.js";

let seeing = false;

/** Runs `lowering`, which sees through every NoInfer if `on`, and through none
 * if not. */
export function seeingThroughNoInfer<T>(on: boolean, lowering: () => T): T {
  const before = seeing;
  seeing = on;
  try {
    return lowering();
  } finally {
    seeing = before;
  }
}

export const seesThroughNoInfer = (): boolean => seeing;

export const isNoInfer = (type: Type): boolean =>
  (type.flags & TypeFlags.Substitution) !== 0 && type.isSubstitutionType() && (type.getConstraint().flags & TypeFlags.Unknown) !== 0;

/** Whether `type` is a NoInfer, or an alias given one (`Partial<NoInfer<T>>`,
 * which is no NoInfer itself, and whose rule goes by the argument). */
export const namesNoInfer = (type: Type): boolean =>
  isNoInfer(type) || (type.getAliasSymbol() !== undefined && type.getAliasTypeArguments().some(isNoInfer));

/** `type`, or the type inside where it is a NoInfer and the lowering sees
 * through them. `X | NoInfer<X>` is X then, too. */
export function throughNoInfer<T extends Type | undefined>(type: T): T {
  if (!seeing || type === undefined) return type;
  let t: Type = type;
  while (t.isSubstitutionType() && isNoInfer(t)) t = t.getBaseType();
  if (t.isUnionType() || t.isIntersectionType()) {
    const parts = t.getTypes();
    if (parts.length === 1) t = parts[0]!;
  }
  return t as T;
}

const partsThrough = new WeakMap<Type, readonly Type[]>();

/** The constituents of `type`, which TypeScript gives as `parts`, as the
 * lowering is to see them: a union inside a NoInfer adds its own arms to the
 * union around it, and none is there twice. */
export function constituentsThroughNoInfer(type: Type, parts: readonly Type[]): readonly Type[] {
  if (!seeing) return parts;
  let through = partsThrough.get(type);
  if (through === undefined) {
    through = parts;
    if (parts.some((p) => throughNoInfer(p) !== p)) {
      const kind = type.flags & (TypeFlags.Union | TypeFlags.Intersection);
      const all = parts.map(throughNoInfer).flatMap((p) => ((p.flags & kind) !== 0 && (p.isUnionType() || p.isIntersectionType()) ? p.getTypes() : [p]));
      through = Object.freeze(kind === 0 ? all : [...new Set(all)]);
    }
    partsThrough.set(type, through);
  }
  return through;
}

export const indexInfosThroughNoInfer = (infos: readonly IndexInfo[]): readonly IndexInfo[] =>
  seeing ? infos.map((i) => ({ ...i, valueType: throughNoInfer(i.valueType) })) : infos;

export const predicateThroughNoInfer = (predicate: TypePredicate | undefined): TypePredicate | undefined =>
  seeing && predicate?.type !== undefined ? { ...predicate, type: throughNoInfer(predicate.type) } as TypePredicate : predicate;

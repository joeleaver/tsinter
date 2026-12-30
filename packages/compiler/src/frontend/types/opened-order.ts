/* Do the unions of a lowering with opened types (opened-types.ts) have their
 * members in the order that the lowering before it, its base, has them in?
 *
 * A dynamic value takes the first member that fits, and other code goes by the
 * order too. Nothing here lists what does: every union with two or more
 * members that are objects has to be shown to have its order, or the lowering
 * with opened types is not kept.
 *
 * Unions are compared by the names of their members (ShapeNames: structure, no
 * ids). An opened type is there taken as the plain record it was: the narrower
 * types that opening put beside it are left out, at every depth. So a union
 * finds the one it was in the base, `Token | Note` as well as `Token[] |
 * Note[]`, and has to agree with it in all the members that one has. Its order
 * is not shown where it was none there (a refused lowering has not met all the
 * unions of the program), where it was two (`Token | Note` and `Token | TokenA |
 * Note` are one union once Token holds TokenA), or where members have no name or
 * share one. An opened type alone was no union, and had no order.
 *
 * What opening ADDED to a union is compared with nothing. Its place comes from
 * its id, like any member's. A dynamic value never gets as far as choosing
 * there: the check of the plain record is not emitted (IrRecordShape
 * .openedPlain). */
import type { IrType, IrUnionDef } from "../../ir/nodes.js";
import { type CompleteTypes, ShapeNames } from "./known-optional.js";

/** The types of a pass, and its unions. */
export interface UnionTables {
  readonly types: CompleteTypes;
  readonly unions: readonly IrUnionDef[];
}

/** Is `narrow` one of the types that the record type `wide` holds where it is
 * opened? Both are shape ids. */
export type IsNarrower = (wide: string, narrow: string) => boolean;

interface Members {
  /** All that are objects, in order, by name; null for one without a name. */
  readonly all: readonly (string | null)[];
  /** The same without the narrower ones beside their opened type, sorted. */
  readonly kept: readonly (string | null)[];
}

const SCALARS: ReadonlySet<string> = new Set(["f64", "string", "bool", "bigint", "nullT", "undefinedT"]);

/** `arms` without the narrower types whose opened type is there too. */
const withoutNarrower = (arms: readonly IrType[], isNarrower: IsNarrower): readonly IrType[] =>
  arms.filter((n) => !arms.some((w) => w.kind === "record" && n.kind === "record" && isNarrower(w.shapeId, n.shapeId)));

function membersOf({ types, unions }: UnionTables, isNarrower: IsNarrower): Members[] {
  const names = new ShapeNames(types, (arms) => withoutNarrower(arms, isNarrower));
  return unions.flatMap((u) => {
    const objects = u.arms.filter((a) => !SCALARS.has(a.kind));
    if (objects.length < 2) return [];
    const kept = withoutNarrower(objects, isNarrower);
    return [{ all: objects.map((a) => names.ofType(a)), kept: kept.map((a) => names.ofType(a)).sort() }];
  });
}

/** Is the order of every union of `opened` shown to be the one in `base`? */
export function ordersShown(opened: UnionTables, isNarrower: IsNarrower, base: UnionTables, wasNarrower: IsNarrower): boolean {
  const before = new Map<string, Members[]>();
  const keyOf = (m: Members): string => JSON.stringify(m.kept);
  for (const m of membersOf(base, wasNarrower)) before.set(keyOf(m), [...(before.get(keyOf(m)) ?? []), m]);
  return membersOf(opened, isNarrower).every((m) => {
    if (m.all.includes(null) || new Set(m.all).size < m.all.length) return false;
    // (Unions that differ in their undefined or scalars only are one here.)
    const was = new Set((before.get(keyOf(m)) ?? []).map((b) => b.all.join("\n")));
    if (was.size === 0) return m.kept.length === 1;
    const [one] = was;
    return was.size === 1 && m.all.filter((n) => one!.split("\n").includes(n!)).join("\n") === one;
  });
}

/* Which arm of a union a dynamic value checked into it takes (GH #1047).
 *
 * The check takes the first arm the value fits, and a record fits an arm that
 * lacks some of its members, which that arm then drops. The arms are sorted by
 * their types' keys, and a record's key is its shape's number: which arm is
 * first hangs on which type was mapped first. A build with a rule that maps
 * types of its own (stmts/written-lets.ts) must not answer by that, so it
 * tries the arms in an order that follows from the types alone: before an arm,
 * every other whose values fit it too. Where the values of two arms fit each
 * other no order is right for both. The union is then marked, and the backend
 * refuses a program that checks a dynamic value into it. */
import { type IrType, type IrUnionDef, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";

type Registries = Pick<Lowerer, "shapes" | "unions">;

/** Is the type's place among the arms the mapping order's doing? */
const numbered = (t: IrType): boolean => /(^|[^A-Za-z0-9_$])[ru]\d+|%\d/.test(typeKey(t));

/** May a value of type `a` pass the check for `b`? Yes where in doubt.
 * `known`: the answers for two records so far. */
function fits(R: Registries, a: IrType, b: IrType, known: Map<string, boolean>): boolean {
  const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";
  if (isDynamic(a) || isDynamic(b)) return true;
  if (a.kind === "union") return (R.unions.get(a.unionId)?.arms ?? []).some((x) => fits(R, x, b, known));
  if (b.kind === "union") return (R.unions.get(b.unionId)?.arms ?? []).some((x) => fits(R, a, x, known));
  const simple = ["f64", "string", "bool", "bigint", "symbol", "nullT", "undefinedT"];
  if (a.kind !== b.kind && (simple.includes(a.kind) || simple.includes(b.kind))) return false;
  if (a.kind === "array" && b.kind === "array") return fits(R, a.elem, b.elem, known);
  if (b.kind !== "record") return a.kind === b.kind;
  const to = R.shapes.get(b.shapeId);
  if (to === undefined) return true;
  if (a.kind !== "record") return a.kind !== "array" || to.tuple === true;
  const from = R.shapes.get(a.shapeId);
  if (from === undefined) return true;
  if ((from.tuple === true) !== (to.tuple === true)) return false;
  const pair = `${a.shapeId} ${b.shapeId}`;
  if (a.shapeId === b.shapeId) return true;
  const answer = known.get(pair);
  if (answer !== undefined) return answer;
  known.set(pair, true); // (met again inside itself: in doubt)
  const members = new Map(from.fields.map((f) => [f.name, f]));
  const all = to.fields.every((f) => {
    const own = members.get(f.name);
    if (own === undefined) return f.internal === true || from.indexValue !== undefined || mayLack(R, f);
    return (own.optional === true && mayLack(R, f)) || fits(R, own.type, f.type, known);
  });
  known.set(pair, all);
  return all;
}

/** May a value without this member pass the check for its record? */
function mayLack(R: Registries, f: { type: IrType; optional?: true }): boolean {
  const arms = f.type.kind === "union" ? (R.unions.get(f.type.unionId)?.arms ?? []) : [f.type];
  return f.optional === true || arms.some((t) => t.kind === "undefinedT" || t.kind === "dyn" || t.kind === "jsval");
}

/** The arms in the order to try them, or null where there is none. */
function triesOf(R: Registries, arms: readonly IrType[], known: Map<string, boolean>): number[] | null {
  const before = arms.map(() => new Set<number>());
  for (let i = 0; i < arms.length; i++) {
    for (let j = i + 1; j < arms.length; j++) {
      const [a, b] = [arms[i]!, arms[j]!];
      if (!numbered(a) && !numbered(b)) continue;
      const ab = fits(R, a, b, known);
      const ba = fits(R, b, a, known);
      if (ab && ba) return null;
      if (ab) before[j]!.add(i);
      if (ba) before[i]!.add(j);
    }
  }
  const order: number[] = [];
  while (order.length < arms.length) {
    const next = arms.findIndex((_, i) => !order.includes(i) && [...before[i]!].every((j) => order.includes(j)));
    if (next < 0) return null;
    order.push(next);
  }
  return order;
}

/** Gives each of `unions` the order its arms are tried in, where that is not
 * the order they are in, or the mark that there is none. */
export function settleArmTries(R: Registries, unions: IrUnionDef[]): void {
  const known = new Map<string, boolean>();
  for (const u of unions) {
    const tries = triesOf(R, u.arms, known);
    if (tries === null) u.armsByChance = true;
    else if (tries.some((arm, i) => arm !== i)) u.tryArms = tries;
  }
}

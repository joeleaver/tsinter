/* Which arm of a union a dynamic value checked into it takes (GH #1047).
 *
 * The check takes the first arm the value fits (backend dyn/match.ts), and a
 * copy into that arm drops what the arm does not name. The arms are sorted by
 * their types' keys, and a record's key is its shape's number: which arm is
 * first hangs on which type was mapped first. A build with a rule that maps
 * types of its own (stmts/written-lets.ts) must not answer by that, nor by the
 * sorting of names. So for every two arms some one value may fit (`meet`):
 * `[]` in two arrays, `{}` in two records of optional members, an array in a
 * tuple's arm, a record with the members of both. There one arm goes first
 * only if that is right for each such value:
 *
 *  - its copy keeps whatever the other's would (`keeps`), and
 *  - no value of just the other's type fits it (`fits`), which would be taken
 *    for more than it is.
 *
 * Where neither of the two is such a one, the union is marked, and the backend
 * refuses a program that checks a dynamic value into it. Each question answers
 * the safe way where in doubt. (An arm of any kind not named here, a Map or a
 * function, refuses the check by itself.) */
import { type IrRecordShape, type IrType, type IrUnionDef, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";

type Registries = Pick<Lowerer, "shapes" | "unions">;
type IrRecordField = IrRecordShape["fields"][number];

/** A dynamic value of one of these is one kind of value, kept as it is. */
const SCALARS: ReadonlySet<IrType["kind"]> = new Set(["f64", "string", "bool", "bigint", "symbol", "nullT", "undefinedT"]);
const isScalar = (t: IrType): boolean => SCALARS.has(t.kind);
const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";
const isChecked = (t: IrType): boolean => isScalar(t) || isDynamic(t) || t.kind === "array" || t.kind === "record" || t.kind === "bytes";

class ArmQuestions {
  /** The answers of `meet` and `fits` for two records so far. A pair met again
   * inside itself is in doubt: yes. */
  private readonly meets = new Map<string, boolean>();
  private readonly fit = new Map<string, boolean>();
  /** The answers of `keeps` for two records that hold in any question. */
  private readonly kept = new Map<string, boolean>();

  constructor(private readonly R: Registries) {}

  private armsOf(t: IrType): readonly IrType[] {
    return t.kind === "union" ? (this.R.unions.get(t.unionId)?.arms ?? []) : [t];
  }

  private shapeOf(t: IrType): IrRecordShape | null {
    return t.kind === "record" ? (this.R.shapes.get(t.shapeId) ?? null) : null;
  }

  /** May a value without this member pass the check for its record? */
  private mayLack(f: IrRecordField): boolean {
    return f.optional === true || this.armsOf(f.type).some((t) => t.kind === "undefinedT" || isDynamic(t));
  }

  private pair(known: Map<string, boolean>, a: IrRecordShape, b: IrRecordShape, ask: () => boolean): boolean {
    const key = `${a.id} ${b.id}`;
    const answer = known.get(key);
    if (answer !== undefined) return answer;
    known.set(key, true);
    const now = ask();
    known.set(key, now);
    return now;
  }

  /** May one value pass the checks for both types? */
  meet(a: IrType, b: IrType): boolean {
    if (a.kind === "union" || b.kind === "union") return this.armsOf(a).some((x) => this.armsOf(b).some((y) => this.meet(x, y)));
    if (isDynamic(a) || isDynamic(b)) return true;
    if (isScalar(a) || isScalar(b)) return a.kind === b.kind;
    if (a.kind === "array" && b.kind === "array") return true; // (`[]`)
    const [from, to] = [this.shapeOf(a), this.shapeOf(b)];
    if (a.kind === "array" && to !== null) return to.tuple === true && to.fields.every((f) => this.meet(a.elem, f.type));
    if (b.kind === "array" && from !== null) return this.meet(b, a);
    if (from === null || to === null) return a.kind === b.kind || (a.kind !== "bytes" && b.kind !== "bytes");
    if (from.id === to.id) return true;
    if ((from.tuple === true) !== (to.tuple === true)) return false;
    return this.pair(this.meets, from, to, () => {
      if (from.tuple === true) return sameArity(from, to) && from.fields.every((f) => this.meet(f.type, memberOf(to, f.name)!.type));
      return this.membersMeet(from, to) && this.membersMeet(to, from);
    });
  }

  /** The same for the members `from` names. One `to` does not name is among
   * the keys its index signature takes, if it has one. */
  private membersMeet(from: IrRecordShape, to: IrRecordShape): boolean {
    return checkedMembers(from).every((f) => {
      const other = memberOf(to, f.name);
      const type = other?.type ?? to.indexValue;
      return type === undefined || this.meet(f.type, type) || (this.mayLack(f) && (other === undefined || this.mayLack(other)));
    });
  }

  /** May a value of just the type `a`, with no member it does not name, pass
   * the check for `b`? */
  fits(a: IrType, b: IrType): boolean {
    if (a.kind === "union" || b.kind === "union") return this.armsOf(a).some((x) => this.armsOf(b).some((y) => this.fits(x, y)));
    if (isDynamic(a) || isDynamic(b)) return true;
    const [from, to] = [this.shapeOf(a), this.shapeOf(b)];
    if (from === null || to === null || from.tuple === true || to.tuple === true) return this.meet(a, b);
    if (from.id === to.id) return true;
    return this.pair(this.fit, from, to, () =>
      checkedMembers(to).every((f) => {
        const own = memberOf(from, f.name);
        if (own === undefined) return this.mayLack(f) || (from.indexValue !== undefined && this.fits(from.indexValue, f.type));
        return (this.mayLack(own) && this.mayLack(f)) || this.fits(own.type, f.type);
      }));
  }

  /** Does a copy into `a` keep all a copy into `b` would, for each value that
   * passes both checks? */
  keeps(a: IrType, b: IrType): boolean {
    const seen = new Set<string>();
    const kept = this.keepsAll(a, b, seen);
    if (kept) for (const key of seen) this.kept.set(key, true);
    return kept;
  }

  /** `seen`: the pairs of records asked about already in this question. Each
   * has to keep all, so a yes for the question is a yes for all of them, and a
   * no for one of them holds in any other question. */
  private keepsAll(a: IrType, b: IrType, seen: Set<string>): boolean {
    if (typeKey(a) === typeKey(b)) return true;
    if (a.kind === "union" || b.kind === "union") {
      return this.armsOf(a).every((x) => this.armsOf(b).every((y) => !this.meet(x, y) || this.keepsAll(x, y, seen)));
    }
    if (isDynamic(a) || !this.meet(a, b)) return true;
    if (isScalar(a)) return true; // (whatever `b` is, the value is the scalar)
    if (isDynamic(b)) return false;
    if (a.kind === "array" && b.kind === "array") return this.keepsAll(a.elem, b.elem, seen);
    const [mine, other] = [this.shapeOf(a), this.shapeOf(b)];
    if (a.kind === "array" && other !== null) return other.fields.every((f) => this.keepsAll(a.elem, f.type, seen));
    if (mine !== null && b.kind === "array") return mine.fields.every((f) => this.keepsAll(f.type, b.elem, seen));
    if (mine === null || other === null) return false;
    const key = `${mine.id} ${other.id}`;
    const known = this.kept.get(key);
    if (known !== undefined || seen.has(key)) return known ?? true;
    seen.add(key);
    const all = this.membersKept(mine, other, seen);
    if (!all) this.kept.set(key, false);
    return all;
  }

  private membersKept(mine: IrRecordShape, other: IrRecordShape, seen: Set<string>): boolean {
    if (other.indexValue !== undefined && (mine.indexValue === undefined || !this.keepsAll(mine.indexValue, other.indexValue, seen))) return false;
    return other.fields.every((f) => {
      const type = memberOf(mine, f.name)?.type ?? mine.indexValue;
      return f.internal === true || (type !== undefined && this.keepsAll(type, f.type, seen));
    });
  }
}

const memberOf = (s: IrRecordShape, name: string): IrRecordField | undefined => s.fields.find((f) => f.name === name);
const sameArity = (a: IrRecordShape, b: IrRecordShape): boolean =>
  a.fields.length === b.fields.length && a.fields.every((f) => memberOf(b, f.name) !== undefined);
/** The members the check asks a value for (GH #307's added keys are none). */
const checkedMembers = (s: IrRecordShape): IrRecordField[] => s.fields.filter((f) => f.internal !== true && f.added !== true);

/** The arms in the order to try them, or null where there is none. */
function triesOf(q: ArmQuestions, arms: readonly IrType[]): number[] | null {
  const before = arms.map(() => new Set<number>());
  for (let i = 0; i < arms.length; i++) {
    for (let j = i + 1; j < arms.length; j++) {
      const [a, b] = [arms[i]!, arms[j]!];
      if (!isChecked(a) || !isChecked(b) || !q.meet(a, b)) continue;
      // (Either arm holds the scalar itself.)
      if ((isDynamic(a) && isScalar(b)) || (isScalar(a) && isDynamic(b))) continue;
      if (q.keeps(a, b) && !q.fits(b, a)) before[j]!.add(i);
      else if (q.keeps(b, a) && !q.fits(a, b)) before[i]!.add(j);
      else return null;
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
  const questions = new ArmQuestions(R);
  for (const u of unions) {
    const tries = triesOf(questions, u.arms);
    if (tries === null) u.armsByChance = true;
    else if (tries.some((arm, i) => arm !== i)) u.tryArms = tries;
  }
}

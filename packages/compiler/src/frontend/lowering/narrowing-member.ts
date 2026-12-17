/* Which narrowed reads must be told apart by member, not by layout
 * (docs/design/narrowing-after-calls.md §5.3, GH #660).
 *
 * A union's tag records the layout its value was stored with. A value of
 * another member passes the tag's test when both members have one layout
 * (then there is no union at run time at all), when it was stored with more
 * fields than its member or without an optional one, or when it came from a
 * dynamic value. What TypeScript derived from the narrowed member (`t: 'a'`,
 * so `m[t]` is `m.a`) is then false.
 *
 * A read is tested when all of these hold, the cheap ones asked first:
 *   - TypeScript narrows it to some members of its declared union, and a
 *     member it leaves out may be stored as one it keeps;
 *   - something depends on the narrowed type (narrowing-use.ts), or reading
 *     the value by the narrowed member's field names could answer another
 *     field;
 *   - the analysis does not prove that nothing replaced the value.
 * So a program without such a read never runs the analysis, and its bytes
 * are what they were. */
import * as ts from "../ts7/adapter.js";
import { isUnitType, typeEquals, type IrType } from "../../ir/nodes.js";
import type { NarrowingFacts } from "../narrowing/index.js";
import { skipParens } from "../narrowing/reads.js";
import { WideUses } from "./narrowing-use.js";
import type { Lowerer } from "./lowerer.js";
import { KeptValues } from "./narrowing-kept.js";

/** What a tested read was narrowed to, out of what. */
export interface MemberNarrowing {
  narrowed: ts.Type;
  declared: ts.Type;
  /** Nothing depends on which member the value is, only on reading its
   * fields by its own names: the tag is tested, and no more. */
  tagOnly: boolean;
}

export class MemberNarrowings {
  readonly uses: WideUses;
  /** The narrowed values remembered for the uses no field decides. */
  readonly kept: KeptValues;
  private readonly answers = new Map<ts.Node, MemberNarrowing | null>();

  constructor(
    private readonly checker: ts.TypeChecker,
    /** Run on the first read that needs it. */
    private readonly facts: () => NarrowingFacts,
  ) {
    this.uses = new WideUses(checker);
    this.kept = new KeptValues(checker, facts, this.uses);
  }

  /** The narrowing to test at the read `node`, or null when its value needs
   * no test. */
  at(L: Lowerer, node: ts.Node): MemberNarrowing | null {
    const read = skipParens(node);
    const known = this.answers.get(read);
    if (known !== undefined) return known;
    const answer = this.decide(L, read);
    this.answers.set(read, answer);
    return answer;
  }

  private decide(L: Lowerer, read: ts.Node): MemberNarrowing | null {
    if (!ts.isIdentifier(read) && !ts.isPropertyAccessExpression(read) && !ts.isElementAccessExpression(read)) return null;
    const narrowed = this.checker.getTypeAtLocation(read);
    const declared = this.uses.declaredType(read);
    if (declared === null || declared === narrowed || !declared.isUnionType()) return null;
    const kept = new Set(membersOf(narrowed));
    const left = membersOf(declared).filter((t) => !kept.has(t));
    const arms = [...kept].map((k) => L.mapTypeOf(k));
    const others = left.map((m) => L.mapTypeOf(m)).filter((m) => arms.some((k) => mayStoreAs(m, k)));
    if (others.length === 0) return null;
    const tagOnly = this.uses.isWide(read, declared);
    if (tagOnly && !others.some((m) => arms.some((k) => readsAsAnother(L, m!, k!, memberName(read))))) return null;
    const facts = this.facts();
    if (!facts.isNarrowedRead(read) || facts.verdictOf(read) === "proven") return null;
    return { narrowed, declared, tagOnly };
  }
}

const membersOf = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);

/** The member `read.m` reads, or null for another use. */
const memberName = (read: ts.Node): string | null => (ts.isPropertyAccessExpression(read.parent) && read.parent.expression === read ? read.parent.name.text : null);

/** Would a record of type `left` pass for one of type `kept` by the types of
 * its fields, and answer the wrong ones? They have other names there: all of
 * them matter, or just `member`, when only that is read. */
function readsAsAnother(L: Lowerer, left: IrType, kept: IrType, member: string | null): boolean {
  if (left.kind !== "record" || kept.kind !== "record" || left.shapeId === kept.shapeId) return false;
  const a = L.shapes.get(left.shapeId)?.fields ?? [];
  const b = L.shapes.get(kept.shapeId)?.fields ?? [];
  if (a.length !== b.length || a.some((f, i) => f.type.kind !== b[i]!.type.kind)) return false;
  const slot = (of: typeof a): number => of.findIndex((f) => f.name === member);
  return member === null || slot(a) !== slot(b);
}

/** May a value of a member of type `left` be held as one of type `kept`?
 * Records may (by width, an optional field, a dynamic value); any other
 * value has its own kind and class, so only where both are one type. A
 * scalar's literal is not a member with a layout of its own. */
function mayStoreAs(left: IrType | null, kept: IrType | null): boolean {
  if (left === null || kept === null || isUnitType(left) || isUnitType(kept)) return false;
  if (left.kind === "f64" || left.kind === "string" || left.kind === "bool") return false;
  return (left.kind === "record" && kept.kind === "record") || typeEquals(left, kept);
}

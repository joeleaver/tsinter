/* Can one value be of two types, where one of them at least is a primitive's?
 * Yes unless it is shown that it can't: two kinds of primitive, two literals,
 * two text patterns with other fixed ends. Whether one type is assignable to
 * the other does not show it: "ab" is an `a${string}` and a `${string}b`, and
 * two enums may give one number to a member each. Asked by optional-marks.ts
 * for what tells two members of a union apart. */
import * as ts from "../ts7/adapter.js";

const F = ts.TypeFlags;

/** The kinds of value no two of which one value has, by the flags of the types
 * that hold values of that kind only. */
const KINDS: readonly number[] = [
  F.String | F.StringLiteral | F.TemplateLiteral | F.StringMapping,
  F.Number | F.NumberLiteral | F.Enum,
  F.BigInt | F.BigIntLiteral,
  F.Boolean | F.BooleanLiteral,
  F.ESSymbol | F.UniqueESSymbol,
  F.Null,
  F.Undefined,
  F.NonPrimitive | F.Object,
];
const TEXT = 0;
const OBJECT = KINDS.length - 1;
const NOTHING = F.Null | F.Undefined;

/** The one kind of `t`, or -1: `unknown`, a type parameter, `void`. */
const kindOf = (t: ts.Type): number => KINDS.findIndex((flags) => (t.flags & flags) !== 0);

/** What says of a value of `t` which it is. The object in `string & { brand: 1 }`
 * says nothing: nobody writes `brand` on a text. */
function parts(t: ts.Type): readonly ts.Type[] {
  if (!t.isIntersectionType()) return [t];
  const all = t.getTypes();
  const primitive = all.filter((p) => ![-1, OBJECT].includes(kindOf(p)));
  return primitive.length > 0 ? primitive : all;
}

/** Is a value of `t`, `string & { brand: 1 }` too, no object for certain? */
export const isPrimitive = (t: ts.Type): boolean => parts(t).some((p) => ![-1, OBJECT].includes(kindOf(p)));

/** `a` and `b` are no unions, and not both types of objects only. */
export function mayShareValue(checker: ts.TypeChecker, a: ts.Type, b: ts.Type): boolean {
  return parts(a).every((x) => parts(b).every((y) => partsMayShare(checker, x, y)));
}

function partsMayShare(checker: ts.TypeChecker, a: ts.Type, b: ts.Type): boolean {
  if (a === b) return true;
  const [i, j] = [kindOf(a), kindOf(b)];
  // A union in an intersection has no kind here either.
  if (i === -1 || j === -1 || a.isUnionType() || b.isUnionType()) return true;
  if (i === OBJECT && j === OBJECT) return true;
  if (i === OBJECT) return fits(checker, b, a);
  if (j === OBJECT) return fits(checker, a, b);
  if (i !== j) return false;
  const [x, y] = [valueOf(a), valueOf(b)];
  if (x !== undefined && y !== undefined) return x === y;
  return i !== TEXT || textsMayMeet(endsOf(a, x), endsOf(b, y));
}

/** The one value of a literal's type, an enum member's too. Undefined where
 * there are several, and for NaN, which equals nothing. */
function valueOf(t: ts.Type): unknown {
  if (!t.isLiteralType()) return undefined;
  const value: unknown = t.value;
  return ["string", "number", "bigint", "boolean"].includes(typeof value) && !Number.isNaN(value) ? value : undefined;
}

/** May a primitive be a value of an object type? `{}` and `{ length: number }`
 * hold texts. Not where the type can be called, or asks for a property that
 * primitives of the kind don't have. */
function fits(checker: ts.TypeChecker, primitive: ts.Type, object: ts.Type): boolean {
  if ((primitive.flags & NOTHING) !== 0 || (object.flags & F.NonPrimitive) !== 0) return false;
  if (checker.getCallSignatures(object).length > 0 || checker.getConstructSignatures(object).length > 0) return false;
  const has = new Set(checker.getPropertiesOfType(primitive).map((p) => p.name));
  return checker.getPropertiesOfType(object).every((p) => (p.flags & ts.SymbolFlags.Optional) !== 0 || has.has(p.name));
}

/** What a text of a type begins and ends with; `whole` where that is all. */
interface Ends { readonly head: string; readonly tail: string; readonly whole: boolean }

function endsOf(t: ts.Type, value: unknown): Ends {
  if (typeof value === "string") return { head: value, tail: value, whole: true };
  const texts = t.isTemplateLiteralType() ? t.texts : [];
  return { head: texts[0] ?? "", tail: texts.at(-1) ?? "", whole: false };
}

function textsMayMeet(a: Ends, b: Ends): boolean {
  // Half a surrogate pair comes from the checker as U+FFFD: not known.
  if ([a.head, a.tail, b.head, b.tail].some((s) => s.includes("\uFFFD"))) return true;
  const [one, other] = a.whole ? [b, a] : [a, b];
  if (other.whole) return other.head.length >= one.head.length + one.tail.length && other.head.startsWith(one.head) && other.tail.endsWith(one.tail);
  return (one.head.startsWith(other.head) || other.head.startsWith(one.head)) &&
    (one.tail.endsWith(other.tail) || other.tail.endsWith(one.tail));
}

/* What two types of one IR type may still differ in: which properties may be
 * absent (a record type does not say whether `x` may be absent or only
 * undefined), and which arguments a call may leave out. Asked of an export and
 * the declaration it implements (implemented-exports.ts, SEMANTICS.md S130). */
import * as ts from "../ts7/adapter.js";

/** Answers about pairs of types that lead back to themselves. A pair met again
 * while its answer is still open counts as a yes. A yes that rested on such a
 * pair is forgotten when that pair turns out a no; a no is final, as it was
 * found although every open pair counted as a yes. */
class Pairs {
  private readonly answers = new Map<ts.Type, Map<ts.Type, boolean>>();
  /** The pairs answered yes, in the order they were asked. */
  private readonly yes: [ts.Type, ts.Type][] = [];

  ask(a: ts.Type, b: ts.Type, answer: () => boolean): boolean {
    let of = this.answers.get(a);
    if (of === undefined) this.answers.set(a, (of = new Map()));
    const known = of.get(b);
    if (known !== undefined) return known;
    const mark = this.yes.length;
    of.set(b, true);
    this.yes.push([a, b]);
    if (answer()) return true;
    for (const [x, y] of this.yes.splice(mark)) this.answers.get(x)!.delete(y);
    of.set(b, false);
    return false;
  }
}

export class OptionalMarks {
  private readonly agreeing = new Pairs();
  private readonly overlapping = new Pairs();

  constructor(private readonly checker: ts.TypeChecker) {}

  /** Do `a` and `b`, of one IR type, have the same optional marks? */
  agree(a: ts.Type, b: ts.Type): boolean {
    return a === b || this.agreeing.ask(a, b, () => this.compare(a, b));
  }

  private compare(a: ts.Type, b: ts.Type): boolean {
    if (a.isUnionType() || b.isUnionType()) {
      const as = objectMembers(a);
      const bs = objectMembers(b);
      return as.every((x) => this.hasPartner(bs, (y) => this.overlap(x, y), (y) => this.agree(x, y))) &&
        bs.every((y) => this.hasPartner(as, (x) => this.overlap(x, y), (x) => this.agree(x, y)));
    }
    // One array, whether a type lets it be written to or not.
    const arrays = this.checker.isArrayType(a) && this.checker.isArrayType(b);
    if (arrays || (a.isTypeReference() && b.isTypeReference() && a.getTarget() === b.getTarget())) {
      const bs = this.checker.getTypeArguments(b as ts.TypeReference);
      return this.checker.getTypeArguments(a as ts.TypeReference).every((x, i) => bs[i] !== undefined && this.agree(x, bs[i]!));
    }
    if (!isObject(a) || !isObject(b)) return true;
    const of = new Map(this.checker.getPropertiesOfType(b).map((p) => [p.name, p]));
    for (const p of this.checker.getPropertiesOfType(a)) {
      const q = of.get(p.name);
      if (q === undefined || ((p.flags ^ q.flags) & ts.SymbolFlags.Optional) !== 0) return false;
      of.delete(p.name);
      if (!this.agree(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(q))) return false;
    }
    if (of.size > 0) return false;
    const ai = this.checker.getIndexInfosOfType(a);
    const bi = this.checker.getIndexInfosOfType(b);
    if (ai.length !== bi.length || !ai.every((x, i) => this.agree(x.valueType, bi[i]!.valueType))) return false;
    return this.signatures(this.checker.getCallSignatures(a), this.checker.getCallSignatures(b)) &&
      this.signatures(this.checker.getConstructSignatures(a), this.checker.getConstructSignatures(b));
  }

  /** Is there a member among `others` that can hold the same value as this
   * one and agrees with it? A member that shares a value with none of them
   * (a tag only one side has) needs no partner: no value is read as both. */
  private hasPartner(others: readonly ts.Type[], overlaps: (other: ts.Type) => boolean, agrees: (other: ts.Type) => boolean): boolean {
    const shared = others.filter(overlaps);
    return shared.length === 0 || shared.some(agrees);
  }

  /** Can one value be of both types? No where a property they share says so:
   * `{ k: "a" }` and `{ k: "b" }`. Yes where it is not known. */
  private overlap(a: ts.Type, b: ts.Type): boolean {
    if (a === b) return true;
    if (!a.isUnionType() && !b.isUnionType() && !(isObject(a) && isObject(b))) {
      return this.checker.raw.isTypeAssignableTo(a, b) || this.checker.raw.isTypeAssignableTo(b, a);
    }
    return this.overlapping.ask(a, b, () => {
      if (a.isUnionType()) return a.getTypes().some((x) => this.overlap(x, b));
      if (b.isUnionType()) return b.getTypes().some((y) => this.overlap(a, y));
      // Two arrays may both be empty.
      if (this.checker.isArrayType(a) || this.checker.isArrayType(b)) return true;
      const of = new Map(this.checker.getPropertiesOfType(b).map((p) => [p.name, p]));
      return this.checker.getPropertiesOfType(a).every((p) => {
        const q = of.get(p.name);
        return q === undefined || (p.flags & q.flags & ts.SymbolFlags.Optional) !== 0 ||
          this.overlap(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(q));
      });
    });
  }

  private signatures(as: readonly ts.Signature[], bs: readonly ts.Signature[]): boolean {
    return as.length === bs.length && as.every((a, i) => {
      const b = bs[i]!;
      const ap = a.getParameters();
      const bp = b.getParameters();
      const needed = this.needed(a);
      return ap.length === bp.length && a.hasRestParameter === b.hasRestParameter && needed !== null && needed === this.needed(b) &&
        ap.every((p, j) => this.agree(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(bp[j]!))) &&
        this.agree(this.checker.getReturnTypeOfSignature(a), this.checker.getReturnTypeOfSignature(b));
    });
  }

  /** How many arguments a call must pass; null where that is not known. */
  private needed(s: ts.Signature): number | null {
    const d = this.checker.signatureDeclaration(s);
    if (d === undefined || !("parameters" in d)) return null;
    const own = (d.parameters as readonly ts.ParameterDeclaration[]).filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this"));
    let n = own.length;
    while (n > 0 && (own[n - 1]!.questionToken !== undefined || own[n - 1]!.initializer !== undefined || own[n - 1]!.dotDotDotToken !== undefined)) n--;
    return n;
  }
}

const isObject = (t: ts.Type): boolean => (t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0;
const objectMembers = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]).filter(isObject);

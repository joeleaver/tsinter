/* What two types of one IR type may still differ in: which properties may be
 * absent (a record type does not say whether `x` may be absent or only
 * undefined), and which arguments a call may leave out. Asked of an export and
 * the declaration it implements (implemented-exports.ts, SEMANTICS.md S130). */
import * as ts from "../ts7/adapter.js";

/** More pairs than two types an export can have lead to. Two that go on
 * (`interface A<T> { n: A<T[]> }`) are not known to agree. */
const MAX_PAIRS = 20_000;
/** Below this many levels it is not known whether two types can hold one
 * value. */
const MAX_DEPTH = 40;

type Pair = readonly [ts.Type, ts.Type];

export class OptionalMarks {
  private readonly pairs = new Map<ts.Type, Set<ts.Type>>();
  /** Can one value be of both? True while the answer is open, so a type may
   * lead back to itself; what rested on that may stay a yes that is a no. */
  private readonly overlaps = new Map<ts.Type, Map<ts.Type, boolean>>();
  private readonly props = new Map<ts.Type, ReadonlyMap<string, ts.Symbol>>();

  /** `oneType`: do both types map to one IR type? */
  constructor(private readonly checker: ts.TypeChecker, private readonly oneType: (a: ts.Type, b: ts.Type) => boolean) {}

  /** Do `a` and `b`, of one IR type, have the same optional marks? They do if
   * every pair of types they lead to does; one that does not settles it. */
  agree(a: ts.Type, b: ts.Type): boolean {
    const todo: Pair[] = [[a, b]];
    let asked = 0;
    for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
      const [x, y] = next;
      if (x === y) continue;
      const met = this.pairs.get(x) ?? new Set();
      if (met.has(y)) continue;
      this.pairs.set(x, met.add(y));
      if (++asked > MAX_PAIRS || !this.compare(x, y, todo)) return false;
    }
    return true;
  }

  /** Do the two differ in themselves? What they lead to goes to `todo`. */
  private compare(a: ts.Type, b: ts.Type, todo: Pair[]): boolean {
    if (a.isUnionType() || b.isUnionType()) {
      // A value is made as a member of one side and read as one of the other.
      // Which, the types do not say: any two that can hold it and are stored
      // as one type, so that nothing at run time tells them apart either.
      for (const x of objectMembers(a)) {
        for (const y of objectMembers(b)) if (x !== y && this.overlap(x, y, 0) && this.oneForm(x, y)) todo.push([x, y]);
      }
      return true;
    }
    // One array, whether a type lets it be written to or not.
    const arrays = this.checker.isArrayType(a) && this.checker.isArrayType(b);
    if (arrays || (a.isTypeReference() && b.isTypeReference() && a.getTarget() === b.getTarget())) {
      const bs = this.checker.getTypeArguments(b as ts.TypeReference);
      return this.checker.getTypeArguments(a as ts.TypeReference).every((x, i) => bs[i] !== undefined && todo.push([x, bs[i]!]) > 0);
    }
    if (!isObject(a) || !isObject(b)) return true;
    const as = this.propsOf(a);
    const bs = this.propsOf(b);
    if (as.size !== bs.size) return false;
    for (const [name, p] of as) {
      const q = bs.get(name);
      if (q === undefined || ((p.flags ^ q.flags) & ts.SymbolFlags.Optional) !== 0) return false;
      todo.push([this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(q)]);
    }
    const ai = this.checker.getIndexInfosOfType(a);
    const bi = this.checker.getIndexInfosOfType(b);
    if (ai.length !== bi.length) return false;
    ai.forEach((x, i) => todo.push([x.valueType, bi[i]!.valueType]));
    return this.signatures(this.checker.getCallSignatures(a), this.checker.getCallSignatures(b), todo) &&
      this.signatures(this.checker.getConstructSignatures(a), this.checker.getConstructSignatures(b), todo);
  }

  private propsOf(t: ts.Type): ReadonlyMap<string, ts.Symbol> {
    let of = this.props.get(t);
    if (of === undefined) this.props.set(t, (of = new Map(this.checker.getPropertiesOfType(t).map((p) => [p.name, p]))));
    return of;
  }

  /** May values of the two members be stored as one type? */
  private oneForm(a: ts.Type, b: ts.Type): boolean {
    const as = this.propsOf(a);
    const bs = this.propsOf(b);
    return (as.size === bs.size && [...as.keys()].every((name) => bs.has(name))) || this.oneType(a, b);
  }

  /** Can one value be of both types? No where a property they share says so:
   * `{ k: "a" }` and `{ k: "b" }`. Yes where it is not known. */
  private overlap(a: ts.Type, b: ts.Type, depth: number): boolean {
    if (a === b || depth > MAX_DEPTH) return true;
    if (isPlain(a) && isPlain(b)) return this.checker.raw.isTypeAssignableTo(a, b) || this.checker.raw.isTypeAssignableTo(b, a);
    let of = this.overlaps.get(a);
    if (of === undefined) this.overlaps.set(a, (of = new Map()));
    const known = of.get(b);
    if (known !== undefined) return known;
    of.set(b, true);
    const is = this.overlapNow(a, b, depth + 1);
    of.set(b, is);
    return is;
  }

  private overlapNow(a: ts.Type, b: ts.Type, depth: number): boolean {
    if (a.isUnionType()) return a.getTypes().some((x) => this.overlap(x, b, depth));
    if (b.isUnionType()) return b.getTypes().some((y) => this.overlap(a, y, depth));
    if (!isObject(a) || !isObject(b)) return this.checker.raw.isTypeAssignableTo(a, b) || this.checker.raw.isTypeAssignableTo(b, a);
    // Two arrays may both be empty.
    if (this.checker.isArrayType(a) || this.checker.isArrayType(b)) return true;
    const later: Pair[] = [];
    const bs = this.propsOf(b);
    for (const [name, p] of this.propsOf(a)) {
      const q = bs.get(name);
      if (q === undefined || (p.flags & q.flags & ts.SymbolFlags.Optional) !== 0) continue;
      const x = this.checker.getTypeOfSymbol(p);
      const y = this.checker.getTypeOfSymbol(q);
      // Tags first: they settle most pairs of a large union.
      if (!isPlain(x) || !isPlain(y)) later.push([x, y]);
      else if (!this.overlap(x, y, depth)) return false;
    }
    return later.every(([x, y]) => this.overlap(x, y, depth));
  }

  private signatures(as: readonly ts.Signature[], bs: readonly ts.Signature[], todo: Pair[]): boolean {
    return as.length === bs.length && as.every((a, i) => {
      const b = bs[i]!;
      const ap = a.getParameters();
      const bp = b.getParameters();
      const needed = this.needed(a);
      if (ap.length !== bp.length || a.hasRestParameter !== b.hasRestParameter || needed === null || needed !== this.needed(b)) return false;
      ap.forEach((p, j) => todo.push([this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(bp[j]!)]));
      todo.push([this.checker.getReturnTypeOfSignature(a), this.checker.getReturnTypeOfSignature(b)]);
      return true;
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
const isPlain = (t: ts.Type): boolean => !isObject(t) && !t.isUnionType();
const objectMembers = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]).filter(isObject);

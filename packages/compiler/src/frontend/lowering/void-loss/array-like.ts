/* Is a type like an array? The walks of void-types.ts ask it of every object
 * type, for they don't look at an array's own members. The answer is always
 * checker.isArrayLikeType's; this file only spares that request where it can
 * take for ever, or where the generic already shows a yes (addsToArray).
 *
 * It asks whether the type is assignable to `readonly any[]`, and before the
 * checker compares two types it looks for a type parameter in the first one's
 * type arguments, and in theirs, also in one it has been through: 2^n steps for
 * the n-th type of `Twice<T> { next?: Twice<[T, T]> }`, in one request that
 * nothing can interrupt. A type without type arguments can bring that about too,
 * through its members (`{ [K in keyof M<T>]: M<T>[K] }`, where M<T> has a method
 * that gives a Set<T>): not spared, GH #1129. */
import * as ts from "../../ts7/adapter.js";

/** What a value must have to be a `readonly any[]`, whatever the program's
 * `lib` (the members ES5 gives it, without those of every object). */
const ARRAY_MEMBERS = ["length", "concat", "join", "slice", "indexOf", "lastIndexOf", "every", "some", "forEach", "map", "filter", "reduce", "reduceRight"];

/** Has a type all of these? Kept, for the walks ask it of a type at every
 * question, and each look-up is a request. */
const hasThem = new WeakMap<ts.Type, boolean>();
/** Is a generic an array with something added (addsToArray)? */
const arraysWithMore = new WeakMap<ts.Type, boolean>();

/** With so many type arguments inside it, counted as often as they stand
 * there, a request about a type takes a second or so, and it is worth asking
 * whether the walk is on its way through types that double for ever. */
export const MANY_ARGUMENTS = 2 ** 27;
/** So often one generic doubles its type arguments, each time inside the one
 * before, in a type that never ends. */
export const DOUBLINGS = 4;
/** So many types are looked at to count type arguments. */
const MOST_COUNTED = 50_000;

export class ArrayLikes {
  private readonly sizes = new Map<ts.Type, number>();

  constructor(private readonly checker: ts.TypeChecker) {}

  /** `path`: the types the walk came through, each inside the one before, the
   * last one `t`. "endless": the checker was not asked, for the types on the
   * path double for ever. */
  isArrayLike(t: ts.Type, path: () => readonly ts.Type[]): boolean | "endless" {
    const { checker } = this;
    // Mostly only type arguments make the request expensive (not always: GH #1129).
    if (checker.getTypeArguments(t as ts.TypeReference).length === 0) return checker.isArrayLikeType(t);
    if (checker.isTupleType(t) || checker.isArrayType(t)) return true;
    // A class or an interface is compared member by member, each looked up like
    // this: a type with a call or construct signature also has the members of
    // the global Function (`length`), and any type those of the global Object.
    let has = hasThem.get(t);
    if (has === undefined) hasThem.set(t, (has = ARRAY_MEMBERS.every((name) => checker.getPropertyOfType(t, name) !== undefined)));
    if (!has) return false;
    if (this.argumentsIn(t) > MANY_ARGUMENTS && this.doubles(path())) return "endless";
    return this.addsToArray((t as ts.TypeReference).getTarget()) || checker.isArrayLikeType(t);
  }

  /** Does the generic extend an array and leave its members as they are
   * (`interface Listed<T> extends Array<T> { more: T }`)? Then every use of it
   * is like an array, whatever its arguments: the library's `Array<X>` is one
   * for any X. The checker would compare each use with `readonly any[]` member
   * by member, and go through the type arguments again for each.
   *
   * A wrong yes would hide a void, so anything unusual gets a no, which only
   * means that the checker is asked:
   *   - a second base, whose members can stand before the array's
   *     (`extends Partial<Listed<T>>, Array<T>`);
   *   - a member declared anew: `length: T extends "a" ? string : number` is
   *     right for some uses only, and `@ts-ignore` lets it by;
   *   - a member of either array that the program declares too, or a signature
   *     it gives `ReadonlyArray` (`declare global`). What only `Array` has, like
   *     the `pop` of our own declarations, is not compared. */
  private addsToArray(generic: ts.Type): boolean {
    let adds = arraysWithMore.get(generic);
    if (adds === undefined) arraysWithMore.set(generic, (adds = this.leavesArrayAsItIs(generic)));
    return adds;
  }

  private leavesArrayAsItIs(generic: ts.Type): boolean {
    const { checker } = this;
    if (!generic.isClassOrInterface()) return false;
    const [array, ...others] = checker.raw.getBaseTypes(generic);
    if (array === undefined || others.length > 0 || !checker.isArrayType(array)) return false;
    // (Without a place, only the global one is found.)
    const symbol = checker.raw.resolveName("ReadonlyArray", ts.SymbolFlags.Interface);
    if (symbol === undefined) return false;
    const compared = checker.getDeclaredTypeOfSymbol(symbol);
    if (checker.getIndexInfosOfType(compared).length !== 1 || checker.getCallSignatures(compared).length > 0 || checker.getConstructSignatures(compared).length > 0) return false;
    // By name in the lists: a member named by a symbol can't be looked up.
    const membersOf = (t: ts.Type): Map<string, ts.Symbol> => new Map(checker.getPropertiesOfType(t).map((p) => [p.name, p]));
    const [own, inherited] = [membersOf(generic), membersOf(array)];
    return checker.getPropertiesOfType(compared).every((p) => {
      const [mine, its] = [own.get(p.name), inherited.get(p.name)];
      return mine !== undefined && its !== undefined && checker.valueDeclarationOf(mine) === checker.valueDeclarationOf(its)
        && checker.onlyInDefaultLibrary(p) && checker.onlyInDefaultLibrary(its);
    });
  }

  /** Is there a generic on `path` whose type arguments double, and double
   * again? A chain of declarations written out has another one at each step, and
   * `Box<Box<Box<T>>>` gets smaller on the way in. But a chain that ends and
   * goes through one shared generic (`next: Box<Step2<[T, T]>>`) has it at each
   * step with larger arguments, and is taken for endless: GH #1128. */
  private doubles(path: readonly ts.Type[]): boolean {
    const found = new Map<ts.Type, { size: number; times: number }>();
    for (const t of path) {
      if (this.checker.getTypeArguments(t as ts.TypeReference).length === 0 || this.checker.isTupleType(t) || this.checker.isArrayType(t)) continue;
      const generic = (t as ts.TypeReference).getTarget(), size = this.argumentsIn(t), last = found.get(generic);
      if (last === undefined) found.set(generic, { size, times: 0 });
      else if (size >= 2 * last.size) {
        last.size = size;
        if (++last.times >= DOUBLINGS) return true;
      }
    }
    return false;
  }

  /** How many types the checker goes through in `t`'s type arguments. It
   * doesn't go into a type that an alias declares (`type Tree = [string,
   * Tree[]]`), so there is no end to miss there. An alias can also give a type
   * that no longer names it (`T extends 1 ? [T, …] : never`): one met inside
   * itself adds nothing, and after MOST_COUNTED nothing new is gone into. Then
   * the count is too low, which only means that the checker is asked. Depth
   * first on a list of its own: a type can be deeper than the stack. */
  private argumentsIn(t: ts.Type): number {
    const open: { type: ts.Type; args: readonly ts.Type[]; next: number; size: number }[] = [];
    const enter = (type: ts.Type): void => {
      this.sizes.set(type, 0);
      const args = this.checker.getTypeArguments(type as ts.TypeReference);
      open.push({ type, args: args.length === 0 || type.getAliasSymbol() !== undefined ? [] : args, next: 0, size: 0 });
    };
    if (!this.sizes.has(t)) enter(t);
    while (open.length > 0) {
      const top = open.at(-1)!;
      const a = top.args[top.next];
      if (a === undefined) {
        this.sizes.set(top.type, top.size);
        open.pop();
      } else if (!this.sizes.has(a) && this.sizes.size < MOST_COUNTED) enter(a);
      else {
        top.size += 1 + (this.sizes.get(a) ?? 0);
        top.next++;
      }
    }
    return this.sizes.get(t)!;
  }
}

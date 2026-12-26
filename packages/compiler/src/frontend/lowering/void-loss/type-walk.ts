/* How the walks of void-types.ts go through types: depth first, on a list of
 * their own, so that the depth of a type costs no stack, and up to a limit.
 * `interface Grow<T> { next?: Grow<T[]> }` holds a new type at every step, and
 * a walk that never meets what it looks for would never end there. */
import * as ts from "../../ts7/adapter.js";

/** So deep a question goes: from a type to one inside it, and on. This is what
 * ends a type that never ends. When the walks were recursions they overflowed
 * the stack at 2,600 to 4,600, so no program that built then goes deeper. */
export const MOST_DEEP = 5_000;
/** So many different types one question looks at: a type need not be deep to
 * hold more than anyone can wait for, `{ a: B<T[]>; b: B<[T]> }` doubles. */
export const MOST_TYPES = 50_000;
/** So many steps one question takes, a type it has looked at before included:
 * two unions that both grow meet in few types, but over and over. */
export const MOST_STEPS = 10_000_000;

/** So many types a type may have in its arguments, counted as often as they
 * stand there, for the checker to compare it with an array (isArrayLike). */
export const MOST_ARGUMENTS = 100_000;

/** A walk was cut short, so its question has no answer: neither yes nor no.
 * Thrown, because each caller reads the two its own way. */
export class GaveUp extends Error {}

/** Does `at` answer yes for `first` or anything `inside` it? Asked in the
 * order of a recursion: an item, then what is inside it, one by one, each
 * looked up only when its turn comes. */
export function search<T>(seen: Seen, first: T, at: (item: T) => boolean, inside: (item: T) => Iterator<T>): boolean {
  if (at(first)) return true;
  const open = [inside(first)];
  while (open.length > 0) {
    const next = open.at(-1)!.next();
    if (next.done === true) open.pop();
    else if (at(next.value)) return true;
    else if (open.push(inside(next.value)) > MOST_DEEP) seen.giveUp(`${MOST_DEEP} types, each inside the one before`);
  }
  return false;
}

type Key = ts.Type | string;

/** What one question has looked at. */
export class Seen {
  private readonly keys = new Map<ts.Type, Key>();
  private readonly types = new Set<Key>();
  private readonly pairs = new Map<Key, Set<Key>>();
  private readonly sizes = new Map<ts.Type, number>();
  private steps = 0;

  /** `asked`: the types the question is about, for the message. */
  constructor(private readonly checker: ts.TypeChecker, private readonly asked: readonly ts.Type[]) {}

  /** Is this the first time `t` is looked at? */
  isNew(t: ts.Type): boolean {
    this.step();
    const before = this.types.size;
    this.note(t);
    return this.types.size > before;
  }

  /** The same of two types compared. */
  isNewPair(a: ts.Type, b: ts.Type): boolean {
    this.step();
    const [from, to] = [this.note(a), this.note(b)];
    let had = this.pairs.get(from);
    if (had === undefined) this.pairs.set(from, (had = new Set()));
    if (had.has(to)) return false;
    had.add(to);
    return true;
  }

  private step(): void {
    if (++this.steps > MOST_STEPS) this.giveUp(`${MOST_STEPS} steps`);
  }

  private note(t: ts.Type): Key {
    const known = this.keys.get(t);
    if (known !== undefined) return known;
    const key = this.keyOf(t);
    this.keys.set(t, key);
    this.types.add(key);
    if (this.types.size > MOST_TYPES) this.giveUp(`${MOST_TYPES} types`);
    return key;
  }

  giveUp(after: string): never {
    const names = [...new Set(this.asked.map((t) => `'${this.checker.typeToString(t)}'`))].join(" and ");
    throw new GaveUp(`the check for values lost to void gave up on ${names}: it was not done after ${after}; use a type with fewer types inside it here, or, if a generic type refers to itself with ever larger type arguments ('next: List<T[]>' in 'List<T>') or with a type parameter that has a constraint ('map<U extends object>(): List<U>'), take that reference or that constraint out`);
  }

  /** checker.isArrayLikeType. The checker compares `t` with an array for it and
   * goes through all of `t`'s type arguments first, also through one it has
   * been through: 2^n steps for the n-th type of `Twice<T> { n: Twice<[T, T]> }`,
   * in one request that nothing can interrupt. So for a type with that many
   * arguments, or one that is its own argument, it is asked of the generic,
   * whose own parameters stand there. */
  isArrayLike(t: ts.Type): boolean {
    if (this.argumentsIn(t) <= MOST_ARGUMENTS) return this.checker.isArrayLikeType(t);
    return this.checker.isArrayLikeType((t as ts.TypeReference).getTarget());
  }

  /** How many types `t` has in its arguments, counted as often as they stand
   * there. Without end for a type that is one of its own arguments (`type Nest
   * = Nest[]`), and so for any type that holds one: every type on such a circle
   * gets the same answer wherever the count begins, so each can be remembered.
   * Also taken to be without end, whatever they are: the types left when the
   * question has counted MOST_TYPES (`type Up<T> = [T, Up<T[]>[]]` has a new
   * argument at every step). Depth first on a list, as in `search`. */
  private argumentsIn(t: ts.Type): number {
    const open: { type: ts.Type; args: readonly ts.Type[]; next: number; size: number }[] = [];
    const enter = (type: ts.Type): void => {
      // Stands until the type is counted: who meets it before is inside it.
      this.sizes.set(type, Infinity);
      open.push({ type, args: this.checker.getTypeArguments(type as ts.TypeReference), next: 0, size: 0 });
    };
    if (!this.sizes.has(t)) enter(t);
    while (open.length > 0) {
      const top = open.at(-1)!;
      const a = top.args[top.next];
      if (a === undefined) {
        this.sizes.set(top.type, top.size);
        open.pop();
      } else if (!this.sizes.has(a) && this.sizes.size < MOST_TYPES) enter(a);
      else {
        top.size += 1 + (this.sizes.get(a) ?? Infinity);
        top.next++;
      }
    }
    return this.sizes.get(t)!;
  }

  /** `map<Y>(f: (x: X) => Y): Box<Y>` gives a new `Y`, and so a new `Box<Y>`,
   * each time it is read. The walks ask whether a type is a parameter, never
   * which one, so all these have one answer, and one key: the generic and,
   * for each argument, the parameter's declaration, with the first place the
   * same parameter stands at (`Pair<Y, Y>` is not `Pair<Y, Z>`). Not so
   *   - a parameter with a constraint: the members of a `{ [K in keyof Y]: … }`
   *     come from there, and its constraint can differ from use to use;
   *   - beside an argument that may hold a parameter itself (`Pair<Y, Y[]>`).
   * Any other type is its own key. */
  private keyOf(t: ts.Type): Key {
    const args = this.checker.getTypeArguments(t as ts.TypeReference);
    const free = args.map((a) => this.isFree(a));
    if (!free.includes(true) || !args.every((a, i) => free[i] || this.isClosed(a, 5))) return t;
    return `${(t as ts.TypeReference).getTarget().id}<${args.map((a, i) => (free[i] ? `${a.getSymbol()!.id}.${args.indexOf(a)}` : `=${a.id}`)).join()}>`;
  }

  /** A type parameter that may stand for anything? */
  private isFree(t: ts.Type): boolean {
    return t.isTypeParameter() && !t.isThisType && t.getSymbol() !== undefined && this.checker.raw.getConstraintOfTypeParameter(t) === undefined;
  }

  /** Is it plain to see, `depth` steps down, that `t` holds no parameter? */
  private isClosed(t: ts.Type, depth: number): boolean {
    if ((t.flags & ts.TypeFlags.StructuredOrInstantiable) === 0) return true;
    if (depth === 0) return false;
    if (t.isUnionType()) return t.getTypes().every((p) => this.isClosed(p, depth - 1));
    const args = this.checker.getTypeArguments(t as ts.TypeReference);
    return args.length > 0 ? args.every((a) => this.isClosed(a, depth - 1)) : t.isClassOrInterface();
  }
}

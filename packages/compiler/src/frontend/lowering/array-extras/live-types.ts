/* The core types whose values may carry named members, as one pass knows them
 * (LowererMode.extrasLive), and what the pass asked about them.
 *
 * A pass that finds such a type it did not know is made again with it
 * (array-extras/live.ts). Often nobody had asked: the program gives an array a
 * member and prints no array, so the second pass would make the same module.
 * It is left out where that is certain (grow). With S the types the pass knew
 * and F the new ones, follow a pass with S and one with S + F step by step. As
 * long as every answer was the same, both are in the same state and ask the
 * same next question. The answers for a type differ only if it is in F, and
 * then the first pass was told "no" and wrote it down.
 *
 * SO NO QUESTION MAY BE ASKED UNSEEN. The set is private: there is no size, no
 * walk and no way to get the keys, and `has` takes the type and notes each
 * "no". A new reader uses `has`. Whether the set is empty is no question to
 * ask, since that answer changes too: a search that runs over an empty set
 * and is told "no" each time does nothing (record-attrs/writes.ts); where the
 * search itself has effects there is `mapped`.
 *
 * What else the argument needs, the memory that outlives a pass, is in
 * types/pass-memory.ts. */
import { typeKey, type IrType } from "../../../ir/nodes.js";

/** Why the pass has to be made again: it was told "no" about a new type, or it
 * could not tell which type it would have asked about. */
export type Asked = "asked" | "unknown";

export class LiveTypes {
  readonly #keys: Set<string>;
  /** The types the pass asked about and was told "no". */
  readonly #no = new Set<string>();
  /** Did `mapped` meet a type it could not name? */
  #unknown = false;

  /** The types of `from`, without the questions asked there. */
  constructor(from?: LiveTypes) {
    this.#keys = new Set(from === undefined ? [] : from.#keys);
  }

  /** May a value of type `t` carry named members? */
  has(t: IrType): boolean {
    const key = typeKey(t);
    if (this.#keys.has(key)) return true;
    this.#no.add(key);
    return false;
  }

  /** The type to ask `has` about, where mapping it can register records and
   * so move the numbers of later ones. `map` maps it. While no type is live
   * the answer is "no" whatever it maps to, and mapping it would only change
   * the numbers a program has always had: then `known` says what `map` would
   * answer where that can be told without doing anything, else undefined. */
  mapped(known: () => IrType | undefined, map: () => IrType | null): IrType | null {
    if (this.#keys.size > 0) return map();
    const t = known();
    if (t === undefined) this.#unknown = true;
    return t ?? null;
  }

  /** Does it hold every type of `found` (typeKeys)? */
  holdsAll(found: ReadonlySet<string>): boolean {
    for (const key of found) if (!this.#keys.has(key)) return false;
    return true;
  }

  /** Takes the types of `found` in, after the pass, if a pass that had known
   * them would have been the same; else changes nothing and says why not. */
  grow(found: ReadonlySet<string>): Asked | null {
    // (A pass that has some type mapped every type it asked about.)
    if (this.#unknown) return "unknown";
    for (const key of found) if (this.#no.has(key)) return "asked";
    for (const key of found) this.#keys.add(key);
    return null;
  }

  /** These types and those of `found`, for a pass that is made again. */
  with(found: ReadonlySet<string>): LiveTypes {
    const more = new LiveTypes(this);
    for (const key of found) more.#keys.add(key);
    return more;
  }
}

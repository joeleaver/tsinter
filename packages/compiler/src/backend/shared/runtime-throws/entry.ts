/* What the table of runtime calls (../runtime-throws.ts) says of one call,
 * and the types that keep the table complete (GH #1051). */

/** Can a runtime call leave an exception pending?
 *
 * - `THROWS`: yes. The check after it is written where the call is emitted,
 *   by hand or by the shared place (wasm/assembler/errors/runtime-calls.ts),
 *   and the callers of its function know.
 * - `cannot(why)`: no, and why. Whatever is not certain is not declared so:
 *   a needless check costs a few bytes and can raise nothing.
 *
 * An exception that Node does not raise for the same call must not be left
 * pending at all: with its check the program would stop with an error it does
 * not get in Node. */
export type RuntimeThrow = typeof THROWS | Cannot;

export const THROWS = "throws";

export interface Cannot {
  readonly cannot: string;
}

export const cannot = (why: string): Cannot => ({ cannot: why });

type KeysOf<T> = T extends unknown ? keyof T : never;
/** The calls that stand in more than one of the tables. */
type Twice<T extends readonly unknown[]> =
  T extends readonly [infer First, ...infer Rest] ? (keyof First & KeysOf<Rest[number]>) | Twice<Rest> : never;
/** The calls of `All` that stand in none. */
type Missing<All extends string, T extends readonly unknown[]> = Exclude<All, KeysOf<T[number]>>;

/** What is wrong with the tables, by name; `unknown` if nothing is. */
type Wrong<All extends string, T extends readonly unknown[]> =
  [Twice<T>] extends [never] ? ([Missing<All, T>] extends [never] ? unknown : { missing: Missing<All, T> }) : { twice: Twice<T> };

/** One table of several, one per family. It compiles only when every call of
 * `All` stands in exactly one of them: the tables are asked for a member
 * they don't have otherwise, whose type names the calls. */
export const joined = <All extends string>() =>
  <const T extends readonly Readonly<Partial<Record<All, RuntimeThrow>>>[]>(tables: T & Wrong<All, T>): Readonly<Record<All, RuntimeThrow>> =>
    Object.assign({}, ...tables) as Record<All, RuntimeThrow>;

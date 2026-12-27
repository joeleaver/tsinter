/* What the table of runtime calls (../runtime-throws.ts) says of one call,
 * and the types that keep the table complete (GH #1051). */

/** Can a runtime call leave an exception pending?
 *
 * - `THROWS`: yes. The callers of its function know, and the check after it is
 *   the shared one (wasm/assembler/errors/runtime-calls.ts) or one written by
 *   hand where the call is emitted.
 * - `cannot(why)`: no, and why. Whatever is not certain is not declared so.
 *
 * With the shared checks the kinds below are the same as `THROWS`. They tell
 * how a module without them is built (wasm/stray-throws.ts): exactly as before
 * those checks existed, so that no program changes there.
 *
 * - `THROWS_NET`: a key of the network families. Callers learn of it only in a
 *   module that the may-throw analysis reads as a copy (mayThrowView,
 *   wasm/assembler/reach/fs-child.ts): one whose reachable code uses the
 *   network, joins strings, holds a BigInt or makes a call of the next kind.
 *   It matters for dead code alone.
 * - `THROWS_COPIED`: its module is read as a copy.
 * - `fault(...)`, `unsure(...)`: see SharedCheckOnly. */
export type RuntimeThrow = typeof THROWS | typeof THROWS_NET | typeof THROWS_COPIED | Cannot | SharedCheckOnly;

export const THROWS = "throws";
export const THROWS_NET = "throws, known in a module read as a copy";
export const THROWS_COPIED = "throws, and its module is read as a copy";

export interface Cannot {
  readonly cannot: string;
}

/** A call that only the shared check covers. In a module without it a `fault`
 * loses its exception, after the call or in the caller of its function; of an
 * `unsure` one nobody has shown that it can throw or that it can't. */
export interface SharedCheckOnly {
  readonly sharedCheck: "fault" | "unsure";
  /** Does the may-throw analysis count the call without the shared checks? */
  readonly callersKnow: boolean;
  readonly why: string;
}

export const cannot = (why: string): Cannot => ({ cannot: why });

type Callers = "callers know" | "callers don't know";

export const fault = (callers: Callers, why: string): SharedCheckOnly =>
  ({ sharedCheck: "fault", callersKnow: callers === "callers know", why });

export const unsure = (callers: Callers, why: string): SharedCheckOnly =>
  ({ sharedCheck: "unsure", callersKnow: callers === "callers know", why });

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

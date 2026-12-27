/* What the table of runtime calls (../runtime-throws.ts) says of one call,
 * and the types that keep the table complete (GH #1051). */

/** Can a runtime call leave an exception pending?
 *
 * - `THROWS`: yes. The check after it is written by hand where the call is
 *   emitted, and the callers of its function know.
 * - `THROWS_NET`: the same for a key of the network families, except that
 *   callers learn of it only in a module that the may-throw analysis reads as
 *   a copy (mayThrowView, wasm/assembler/reach/fs-child.ts): one whose
 *   reachable code uses the network, joins strings, holds a BigInt or makes a
 *   call of the next kind. It matters for dead code alone.
 * - `THROWS_COPIED`: the same as `THROWS`, and its module is read as a copy.
 *   Both are the answers from before the table, kept until #1051's switch.
 * - `cannot(why)`: no, and why. Whatever is not certain is not declared so.
 * - `fault(...)`, `unsure(...)`: not yet checked, see NotYetChecked. */
export type RuntimeThrow = typeof THROWS | typeof THROWS_NET | typeof THROWS_COPIED | Cannot | NotYetChecked;

export const THROWS = "throws";
export const THROWS_NET = "throws, known in a module read as a copy";
export const THROWS_COPIED = "throws, and its module is read as a copy";

export interface Cannot {
  readonly cannot: string;
}

/** A call declared throwing that is treated as it was before the table
 * (#1051 switches them, all at once). A `fault` is known to lose an exception
 * today, after the call or in the caller of its function. Of an `unsure` one
 * nobody has shown that it can or that it can't: it has to be looked at before
 * the switch. */
export interface NotYetChecked {
  readonly notYetChecked: "fault" | "unsure";
  readonly issue: "#1051";
  /** Does the may-throw analysis count the call today? If it does, only a
   * check after the call itself can be missing. */
  readonly callersKnow: boolean;
  readonly why: string;
  /** Set if the exception is one that Node does not raise for the same call.
   * Such a call must not simply get its check: a program would then stop
   * with an error it does not get in Node. */
  readonly nodeRaisesNone?: true;
}

export const cannot = (why: string): Cannot => ({ cannot: why });

type Callers = "callers know" | "callers don't know";

export const fault = (callers: Callers, why: string): NotYetChecked =>
  ({ notYetChecked: "fault", issue: "#1051", callersKnow: callers === "callers know", why });

/** A fault whose exception Node does not raise (nodeRaisesNone). */
export const faultNotInNode = (callers: Callers, why: string): NotYetChecked =>
  ({ ...fault(callers, why), nodeRaisesNone: true });

export const unsure = (callers: Callers, why: string): NotYetChecked =>
  ({ notYetChecked: "unsure", issue: "#1051", callersKnow: callers === "callers know", why });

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

/* What a program may do with a void call's value and keep it (SEMANTICS.md
 * S083): the closed list of operations, each with the kinds of value it
 * answers for as Node does and never stops at.
 *
 * kept-uses.ts finds the operations a kept value may reach. One that is not
 * here, or not for a kind the value may have, sends the whole program to the
 * lowering with void mode off, where develop's answer is. So an operation
 * the compiler learns later does so until somebody lists it, and a missing
 * entry costs a right answer, never a wrong one.
 *
 * An operation is named `<IR kind>[:<its op, fn, name, method or test>].<operand>`. */
import type { KeptKind } from "./kept-kinds.js";

/** Operands that only hand the value on, or keep it somewhere. No kind
 * matters: nothing looks at the value. */
export const MOVES: ReadonlySet<string> = new Set([]);

/** The same, but whoever holds the place it goes to may read it later:
 * every dynamic value of the program may be a kept one from then on. */
export const STORES: ReadonlySet<string> = new Set([]);

export interface Listed {
  kinds: ReadonlySet<KeptKind>;
  /** Not where the program's text has this. */
  unless?: RegExp;
}

export const LOOKS: ReadonlyMap<string, Listed> = new Map([]);

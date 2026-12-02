/* What evaluating one node may do to references: the variables and member
 * names it writes, and the code it may call (design §5.1: "writers" and
 * "calls", implicit calls included). Calls are targets, resolved into the
 * functions they reach by summaries.ts. */
import type { Unit } from "./units.js";

export type Target =
  /** One function, constructor or class evaluation. */
  | { readonly kind: "unit"; readonly unit: Unit }
  /** Every function of the program that may be stored under this property
   * name: methods and functions stored under it (program.ts), computed-name
   * methods, and any escaped function where a store the analysis cannot
   * follow may have put one there (a loose name, a key the program does not
   * spell, an array element). The library's functions under the name are
   * separate targets (calls.ts). */
  | { readonly kind: "method"; readonly name: string }
  /** Every method, under any name (a computed or dynamic key). */
  | { readonly kind: "anyMethod" }
  /** Getters (or setters) of this name; null, of any name. */
  | { readonly kind: "getter"; readonly name: string | null }
  | { readonly kind: "setter"; readonly name: string | null }
  /** Any function that escaped as a value: a call through a value. */
  | { readonly kind: "escaped" }
  /** Any class construction: `new` through a value. */
  | { readonly kind: "construct" }
  /** A value converted to a primitive: `toString`, `valueOf`,
   * `Symbol.toPrimitive` (a computed name) and, through library
   * conversions, any getter. */
  | { readonly kind: "toPrimitive" }
  /** Everything: code the analysis cannot follow (library code that may
   * call back anything it is given, a call through a value that may be a
   * library function). Sets every member path too. */
  | { readonly kind: "all" };

export interface Effect {
  /** Variables written, by id. */
  vars: number[];
  /** Member names written. */
  names: string[];
  /** A member of any name may be written. */
  anyMember: boolean;
  /** Array elements and `length` may be written (array mutators). */
  elements: boolean;
  targets: Target[];
}

export function emptyEffect(): Effect {
  return { vars: [], names: [], anyMember: false, elements: false, targets: [] };
}

export function isEmpty(e: Effect): boolean {
  return e.vars.length === 0 && e.names.length === 0 && !e.anyMember && !e.elements && e.targets.length === 0;
}

export const ALL: Target = { kind: "all" };
export const ESCAPED: Target = { kind: "escaped" };
export const TO_PRIMITIVE: Target = { kind: "toPrimitive" };

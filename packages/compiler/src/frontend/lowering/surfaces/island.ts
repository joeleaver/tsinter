/* The island surface: the standard-library APIs with no static runtime
 * implementation, marshaled through the dynamic island under --dynamic
 * (ISLAND_SURFACE and its entry shape), and the boundary-crossing
 * diagnostic messages. */
import { BOOL, F64, IrType, STRING } from "../../../ir/nodes.js";

/** One member of the island-backed ambient surface: declared argument
 * types (tsc enforces them at call sites; the arity double-checks the
 * table against the ambient file) and the validated island-exit target the
 * engine's result must satisfy. */
export interface IslandFnEntry {
  args: IrType[];
  ret: IrType;
  /** Declared with a rest parameter of args[0]'s type: any number of plain
   * (non-spread) arguments lowers, not only args.length of them. */
  variadic?: true;
}

export const ISL_N1: IslandFnEntry = { args: [F64], ret: F64 };

export const ISL_N2: IslandFnEntry = { args: [F64, F64], ret: F64 };

export const boundaryIntoIslandMsg = (typeName: string): string =>
  `passing a value of type '${typeName}' into dynamically-executed ('any'-typed) code ` +
  `(only numbers, strings, booleans, typed arrays, URLs, undefined/null-armed unions, ` +
  `and JSON-safe records/arrays/unions can cross the boundary)`;

export const boundaryOutOfIslandMsg = (typeName: string): string =>
  `using an 'any' value where '${typeName}' is expected ` +
  `(an 'any' value can only exit to numbers, strings, booleans, JSON-safe records/arrays/unions, ` +
  `and 'T | undefined' over those)`;

/** The island-backed surface — standard-library APIs with no static
 * runtime implementation (number/string methods beyond the intrinsic set,
 * parseFloat, ...; Math is wholly static now -- STATIC_MATH_FNS). ONE table drives both sides of the
 * gate: under --dynamic each entry lowers to marshal → engine execution →
 * validated exit to the declared return type; without the flag each use
 * site is a per-site SC2012. Membership here is only half the check — the
 * resolved symbol must be declared by the standard library (provenance,
 * never names), so a user's own `parseFloat` or `.toFixed` takes the
 * ordinary paths. The lib declares MORE than this table (extra members,
 * optional-parameter forms): everything untabled falls through to the
 * SC2020 lib fence — never an ICE, never a link error. Exported so the
 * table-vs-lib consistency test can check every entry against the lib's
 * own declarations — a drifted entry fails a test instead of surprising a
 * user. */
export const ISLAND_SURFACE = {
  /** Methods on `number` receivers. The receiver marshals by value; the
   * engine auto-boxes primitives on method calls, so `this` binds the
   * number exactly as in JS. toString takes an EXPLICIT radix (radix-free
   * conversion is the static template-literal path). */
  number: {
    toFixed: { args: [F64], ret: STRING },
    toPrecision: { args: [F64], ret: STRING },
    toString: { args: [F64], ret: STRING },
  } as Record<string, IslandFnEntry | undefined>,
  /** Methods on `string` receivers beyond the static strIntrinsic set
   * (split/pad/trimStart/trimEnd moved to STR_METHODS — static now).
   * replace/replaceAll take STRING patterns (no regex is declared). `at`
   * returns `string`: out of range, the engine yields undefined and the
   * validated exit refuses it with a catchable TypeError (the documented
   * divergence from `string | undefined`). */
  string: {
    replace: { args: [STRING, STRING], ret: STRING },
    replaceAll: { args: [STRING, STRING], ret: STRING },
    at: { args: [F64], ret: STRING },
  } as Record<string, IslandFnEntry | undefined>,
  /** Global functions: parseInt and isNaN are STATIC (calls/call-ident-builtins.ts →
   * num.parseInt/num.isNaN), and parseFloat/isFinite lower statically
   * over EXACTLY-typed arguments (a string for parseFloat, a number for
   * isFinite — num.parseFloat/number.isFinite); these island entries
   * carry every OTHER argument shape, where the ToNumber/ToString
   * coercions stay engine territory. */
  globals: {
    parseFloat: { args: [STRING], ret: F64 },
    isFinite: { args: [F64], ret: BOOL },
  } as Record<string, IslandFnEntry | undefined>,
};

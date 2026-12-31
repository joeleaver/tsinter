/* Node's texts for a missing argument, and the stops for a check whose text
 * only the lowering knows, where more than one table needs them. */
import type { Rule } from "./rule.js";

/** Node's TypeError (ERR_INVALID_ARG_TYPE) for a missing argument `name`. */
export const argOf = (name: string, what: string): Rule & { arg: string } => ({ arg: `The "${name}" argument must be ${what}. Received undefined` });

/** What Buffer's indexOf, lastIndexOf and includes say. */
export const NEEDLE = argOf("value", "one of type number or string or an instance of Buffer or Uint8Array");
/** What Buffer.from says. */
export const BUFFER_FROM: { arg: string } = {
  arg: "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received undefined",
};

export const NAMED_BY_THE_CALL: Rule = { stop: "a method of a typed array holding undefined (Node throws a catchable TypeError — SEMANTICS.md S119 (a))" };
export const ITERATING: Rule = { stop: "iterating a value holding undefined (Node throws a catchable TypeError — SEMANTICS.md S119 (a))" };
/** The host gets a pointer and a length; there is no `undefined` to give it. */
export const TEXT_TO_THE_HOST: Rule = { stop: "a string holding undefined given to the host, which takes a text (Node would pass undefined — SEMANTICS.md S119 (a))" };
export const TO_THE_HOST: Rule = { stop: "a typed array holding undefined given to the host, which takes a list (Node would pass undefined — SEMANTICS.md S119 (a))" };

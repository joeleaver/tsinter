/* Fixed limits and messages of the wasm emitter: the constant folder's
 * hop cap, the fence's stderr prefix, and the named run-time refusals. */

/** THE CONSTANT-FOLDER's own termination bound (design §7.6) — a belt-
 * and-braces cap on how many varRef-to-global hops foldRegexArg will
 * chase before refusing, independent of the visited-set cycle guard. A
 * real program's own const chain (2284's own two-level `head`-over-
 * `label` shape) is a handful deep at most; this is generous, never a
 * practical limit, purely a safety net against a pathological or
 * unanticipated shape hanging the compiler. */
export const FOLD_DEPTH_CAP = 32;

/** GH #86: the stderr line a runtime fence ends the program with —
 * `tsinter: unsupported: <message> [SC#### at <file>:<line>]`. */
export const FENCE_FATAL_PREFIX = "tsinter: unsupported: ";

/** INC-27 U5: the named run-time refusal a null-prototype object meets at
 * every ToString (String(), a template, `+` with a string, join, a
 * computed key): Node throws a TypeError there ("Cannot convert object to
 * primitive value"); the conversion sites cannot throw catchably on this
 * tier, so the refusal is reported as uncaught and never answers
 * "[object Object]". */
export const NULL_PROTO_TOSTR_REFUSAL =
  "converting a null-prototype object (Object.create(null)) to a primitive value is not supported yet";

/** Unit A2: the named run-time refusals of the island accessor and
 * prototype-link surfaces (dyn.ts's unit-A2 section): a reader that can
 * neither call a getter nor walk a prototype chain meets one. Reported
 * as uncaught (those readers are not catchable sites), never answered. */
export const ACCESSOR_READ_REFUSAL =
  "reading a getter-defined property of an island object here (a typed conversion, an option record, deep equality) is not supported yet";

export const PROTO_LINK_REFUSAL =
  "deep equality over an island object built by Object.create(proto) is not supported yet";

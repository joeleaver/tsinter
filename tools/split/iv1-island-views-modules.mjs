/* Unit IV1's module table (tools/split/iv1-island-views.mjs): each module
 * of frontend/lowering/island-views/ (no extension) → its header comment
 * and the top-level declarations of island-views.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "shared": {
    header:
      "Unit H (boards #259/#268, Joe's ruling D2 as approved 2026-10-26):\n" +
      " * typed composites and the island share, never copy, wherever the island\n" +
      " * can hold the typed value itself (SEMANTICS.md S115).\n" +
      " *\n" +
      " * LIFTS — a typed array, tuple or record entering an `any` slot — become\n" +
      " * live VIEWS: one island value per static value (jsView), whose reads box\n" +
      " * the typed elements on access and whose writes store into the typed\n" +
      " * storage after the declared-type check. The view's operations are\n" +
      " * ordinary compiled functions built in island-views/ (view-factory.ts),\n" +
      " * per static type, as closures over the static value (len/get/set/\n" +
      " * truncate for arrays and tuples, keys/get/set for records): every\n" +
      " * backend runs the same code; a backend only supplies the container (a\n" +
      " * dyn VIEW kind on wasm, an engine Proxy on the native lanes) and the\n" +
      " * identity rule (two views of one static value are one island value).\n" +
      " *\n" +
      " * EXITS — an island value entering a typed composite slot — would have to\n" +
      " * COPY (typed storage cannot be an engine value). They are allowed only\n" +
      " * where the copy is unobservable because the island value is FRESH: built\n" +
      " * right there and held by nothing else (freshness.ts `exitIsFresh`).\n" +
      " * Every other exit is refused at compile time, by name (SC1090, the same\n" +
      " * text on every lane). Inside a view's own set accessor an island value\n" +
      " * entering a nested typed slot must BE a view of that slot's type\n" +
      " * (jsUnview — it unwraps, no copy) or the write throws a named TypeError.\n" +
      " *\n" +
      " * This module: what the others share — whether a type is a typed\n" +
      " * composite, a type as the unit-H messages spell it, and the IR\n" +
      " * builders of the view accessors.",
    decls: ["isTypedComposite", "fmtS", "num", "str", "ref", "undef", "throwStmt", "fenceStmt", "cat"],
  },
  "slots": {
    header:
      "A view accessor's slots (SEMANTICS.md S115 (b)): an island value\n" +
      " * stored into a typed slot after the declared-type check, and a typed\n" +
      " * element or field read out as its island value.",
    decls: ["convertIn", "liftOut", "liftField"],
  },
  "view-factory": {
    header:
      "The interned VIEW factory of a typed array, tuple or record: the\n" +
      " * compiled accessors (len/get/set/truncate, keys/get/set) a backend's\n" +
      " * view container calls.",
    decls: ["viewFactory"],
  },
  "wrappers": {
    header:
      "Island forms built around a typed value rather than over it: the\n" +
      " * wrapper handing the island a compiled function's typed-composite\n" +
      " * result as its VIEW, and a fresh typed array's shallow island copy.",
    decls: ["viewResultFactory", "shallowArrayLift"],
  },
  "view-of": {
    header:
      "Lifts: a typed composite entering an `any` slot as its island VIEW\n" +
      " * (viewOf), a fresh literal as the island literal Node would build, and\n" +
      " * the shapes that have no view (accessor-bearing records, Node class\n" +
      " * instances).",
    decls: ["carriesAccessors", "nestsNodeClassShape", "viewOf"],
  },
  "freshness": {
    header:
      "Exits: the FRESH rule — is an island value entering a typed composite\n" +
      " * slot built right there and held by nothing else, so its copy is\n" +
      " * unobservable (exitIsFresh, fnReturnsFresh, fnReturnsFreshArray)?",
    decls: [
      "ARRAY_BUILDERS", "RECEIVER_RETURNING", "unwrapTs", "partsShared", "elemType", "fieldType", "pureStd", "isStdCall",
      "stdMethod", "builtinArrayReceiver", "fixedUserFunction", "exitIsFresh", "arrayContainerFresh", "fnReturnsFreshArray",
      "fnReturnsFresh", "returnsFresh",
    ],
  },
  "exits": {
    header:
      "Exits other than a fresh one: a copy consumed on the spot, a value that\n" +
      " * is necessarily a view of the slot's type (unwrapped, no copy), the\n" +
      " * judged exit's checked-dynamic copy, and the SC1090 refusal texts.",
    decls: [
      "exitIsConsumedCopy", "exitIsOwnView", "judgedExit", "unviewWhat", "isTemplateStrings", "s115Diag", "exitRefusal",
    ],
  },
  "pass": {
    header:
      "The island-view post-pass over the finished function list: marshals of\n" +
      " * typed composites become views, and unproven composite exits refuse.",
    decls: ["islandViewPass"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, viewFactory, is 395 lines). */
export const OVERSIZE_REASONS = {};

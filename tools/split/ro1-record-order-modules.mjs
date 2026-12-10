/* Unit RO1's module table (tools/split/ro1-record-order.mjs): each module
 * of frontend/lowering/record-order/ (no extension) → its header comment
 * and the top-level declarations of record-order.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. The `shape` module's
 * header is null here: ro1-record-order.mjs fills it from the source's own
 * file comment (the GH #132 design overview), so that text moves verbatim
 * but for the edits it names. */
export const MODULES = {
  "ir": {
    header:
      "The IR GH #132's own-key order bookkeeping is built from: the\n" +
      " * expression and statement shorthands, a record field read, the order\n" +
      " * vector and high-water-mark slot reads and writes, a hybrid's added-key\n" +
      " * lists (GH #227), the order vector's marker for an added key, a\n" +
      " * may-be-an-index-key test, and an empty order vector.",
    decls: [
      "NUMS", "Field", "num", "ref", "isUndef", "not", "or", "bin", "ifThen", "arrLen", "push", "at",
      "setAt", "assign", "decl", "ret", "whileLoop", "getF", "ordOf", "STRS", "namedKeysOf",
      "indexKeysOf", "MARKER", "digitLead", "hiOf", "setOrd", "setHi", "emptyOrder",
    ],
  },
  "shape": {
    header: null,
    decls: ["testable", "undefTest", "orderedShape", "orderFields", "declaredFields", "fastPresent", "lift"],
  },
  "writes": {
    header:
      "GH #132's order notes around a record's writes: a key added to an\n" +
      " * order vector, the per-shape materialize, high-water-mark and write\n" +
      " * helpers, and the notes a field write, a run-time keyed write and a\n" +
      " * `delete` take.",
    decls: [
      "addKey", "materializeHelper", "highHelper", "writeHelper", "orderNoteWrite",
      "orderNoteKeyedWrite", "orderNoteDelete",
    ],
  },
  "literals": {
    header:
      "GH #132's order notes on object literals: a literal's spelled key\n" +
      " * order, and the order a literal with spreads takes from its\n" +
      " * contributors.",
    decls: ["spelledOrder", "orderNoteLiteral", "SpreadPart", "orderNoteSpread"],
  },
  "copies": {
    header:
      "A record's own-key order carried into another record: the snapshots a\n" +
      " * spread takes at its own position (one map per lowering pass), and a\n" +
      " * width copy's order note.",
    decls: [
      "snapshotsByPass", "spreadSnapshots", "forgetSpreadSnapshots", "snapshotHelper",
      "spreadSnapshotEntry", "orderNoteCopy",
    ],
  },
  "key-walk": {
    header:
      "The key surfaces' side of GH #132: a key surface's per-field walk in\n" +
      " * the record's own order (the fast walk, or the stored field numbers\n" +
      " * through a balanced dispatch), and an own-key presence test.",
    decls: ["dispatch", "orderedFieldStmts", "orderedPresence"],
  },
  "hybrid-writes": {
    header:
      "GH #227: the pass that wraps every keyed write and delete on a hybrid\n" +
      " * (declared fields and an index signature) that keeps an order, and its\n" +
      " * per-shape before/after helpers.",
    decls: ["kpreHelper", "kpostHelper", "dpreHelper", "dpostHelper", "hybridWritePass"],
  },
  "own-keys": {
    header:
      "GH #227: a record's own non-index keys as a list in Node's order, and a\n" +
      " * fresh hybrid record's order taken from such a list.",
    decls: ["ownKeysHelper", "orderFromKeys"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, orderedFieldStmts, is 96 lines). */
export const OVERSIZE_REASONS = {};

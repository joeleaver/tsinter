#!/usr/bin/env node
/* Unit A1: backend/wasm/arrays.ts (1,772 lines, almost all of it class
 * VecBuilder) and backend/wasm/maps.ts (2,104 lines, almost all of it
 * class MapBuilder) are split into parts, under backend/wasm/vec/ and
 * backend/wasm/map/, the partial-class pattern of the Assembler,
 * BytesBuilder and DynBuilder splits (assembler/install-part.ts).
 *
 * VecBuilder first, then MapBuilder (map/'s parts import vec/layout.ts),
 * each in two steps that refuse before they write:
 *   1. The module-level consts the methods read move verbatim
 *      (lib/decls-to-modules.mjs) to vec/layout.ts (the vector's field
 *      indices) and map/layout.ts (the map struct's field indices, the
 *      empty-bucket mark, the lookup memo's switch and the hash mix). A
 *      part cannot import a value from its class's file (that file
 *      imports the parts: a cycle). Every importer of a moved name
 *      imports it from its new module.
 *   2. The methods move into parts (lib/method-move-unit.mjs with the
 *      class's host and `init`, its first unit): `private` comes off what
 *      stays, the parts are installed after the class and listed in
 *      wasm-install-part.test.ts, with the check that a real instance
 *      has no field hiding a part method.
 * If a class's second step refuses, its first step's writes are undone.
 * A refusal in MapBuilder's steps leaves VecBuilder's finished split in
 * place; a re-run, which skips what has already been applied, goes on
 * from MapBuilder.
 *
 * What stays in arrays.ts and maps.ts: the header, the types callers and
 * parts import (VecDeps, ElemKind, VecInfo; MapKeyKind, MapKeyFns,
 * MapValKind, MapInfo, MapDeps; maps.ts's memoKeyFns, which only `info`
 * calls), the fields and the constructor (a part carries methods only),
 * and the core every helper goes through: `info` (the interned struct and
 * buffer types), the ref type, and the intern cache (`cached`); for
 * MapBuilder also the memo field index, the value read and the nullable
 * buffer type.
 *
 * Comments elsewhere that name arrays.ts or maps.ts for a moved method or
 * const are repointed to its new file (REPOINTS), and the source scan in
 * wasm-dyn-array-access.test.ts reads VecBuilder's parts with arrays.ts.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/a1-arrays-maps.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

const TAG = "a1";
const W = "packages/compiler/src/backend/wasm";

/* A part-test block for a builder class, as T1's and D1's: the parts its
 * file installs, as installed, and no instance field hiding one. */
function testBlock(cls, file, list, ctorArgs) {
  return `describe("the ${cls}'s parts", () => {
  const ${list}: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts ${file} installs", () => {
    const listed = ${list}.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(${cls})].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ${cls}.prototype, as installed, not enumerable", () => {
    for (const [name, part] of ${list}) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(${cls}.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a ${cls} instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof ${cls}>[1]; // the constructor only stores it
    const built = new ${cls}(${ctorArgs});
    const names = installedPartMethods(${cls});
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(built, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(built, "fns")).toBe(true);
  });
});
`;
}

/* ---- VecBuilder (arrays.ts → vec/) ---- */

const VEC_HOST = {
  src: join(WASM, "arrays.ts"),
  out: join(WASM, "vec"),
  className: "VecBuilder",
  listStart: "  const vecParts: [string, object][] = [\n",
};

const VEC_DECLS = {
  layout: {
    header:
      "The generic vector's struct field indices (its length, its buffer and\n" +
      " * the identity-hash slot): what arrays.ts's VecBuilder, its parts (vec/)\n" +
      " * and the modules that read a vector directly share.",
    names: ["LEN", "BUF", "VEC_IDH"],
  },
};

const VEC_PARTS = {
  read: {
    header:
      "VecBuilder part: element reads. The storage-appropriate element read,\n" +
      " * the element kind's undefined (unit U, SEMANTICS.md S119) and the scan\n" +
      " * for it, the index check, and get, getOrUndef and getFlat.",
    exportName: "vecReadPart",
    methods: ["emitElemRead", "emitUndef", "hasUndef", "getOrUndef", "getOrUndefI32", "emitIndexCheck", "get", "getFlat"],
  },
  write: {
    header:
      "VecBuilder part: construction and writes. newLen, set with its growth\n" +
      " * past the end (unit U's holes), push and spread, over the doubling\n" +
      " * growth rule (vec-grow.ts).",
    exportName: "vecWritePart",
    methods: ["emitEnsureCapacity", "growLimit", "nullableBuf", "newLen", "set", "setGrow", "growGap", "pushOne", "pushSpread"],
  },
  join: {
    header:
      "VecBuilder part: join, and a string[]'s flat buffer of strings and\n" +
      " * back (flatBuf, fromFlatBuf).",
    exportName: "vecJoinPart",
    methods: ["flatBuf", "fromFlatBuf", "join"],
  },
  search: {
    header: "VecBuilder part: element equality (=== and SameValueZero), and\n * indexOf and includes.",
    exportName: "vecSearchPart",
    methods: ["emitElemEq", "search"],
  },
  copy: {
    header:
      "VecBuilder part: the copying methods. slice, splice, toReversed,\n" +
      " * toSpliced and with, over the relative-index rule they share.",
    exportName: "vecCopyPart",
    methods: ["emitRelIndex", "slice", "splice", "toReversedHelper", "toSplicedHelper", "withHelper"],
  },
};

const VEC_INIT = {
  installComment: "/* VecBuilder's methods that live in part files (vec/, assembler/install-part.ts). */",
  testImports: ['import { VecBuilder } from "../src/backend/wasm/arrays.js";'],
  testBlock: testBlock("VecBuilder", "arrays.ts", "vecParts", "new ModuleBuilder(), deps"),
};

const VEC_REPOINTS = [
  // arrays.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/arrays.ts",\n', ""],
  // The field indices' own comment, now in vec/layout.ts.
  [
    `${W}/vec/layout.ts`,
    "// (struct, bufType) pair from VecInfo (maps.ts's addAll/toArray, which",
    "// (struct, bufType) pair from VecInfo (map/convert.ts's addAll/toArray, which",
  ],
  [
    `${W}/path.ts`,
    "   * this codebase reads a vec's length that way — arrays.ts's own LEN\n",
    "   * this codebase reads a vec's length that way — vec/layout.ts's own LEN\n",
  ],
  [`${W}/regex-state.ts`, "// vec struct fields (arrays.ts)\n", "// vec struct fields (vec/layout.ts)\n"],
  [
    `${W}/typed/element.ts`,
    "   * i32 index in local I. Mirrors arrays.ts's VecBuilder.emitIndexCheck\n",
    "   * i32 index in local I. Mirrors vec/read.ts's VecBuilder.emitIndexCheck\n",
  ],
  [`${W}/dyn-array.ts`, " * `dynElemHooks` (arrays.ts's `emitVecRead`/`emitVecCopy`; sort.ts only\n", " * `dynElemHooks` (vec/'s `emitVecRead`/`emitVecCopy`; sort.ts only\n"],
  [`${W}/dyn-array.ts`, "/** How a generic vector helper (arrays.ts, sort.ts) reads one element:\n", "/** How a generic vector helper (vec/, sort.ts) reads one element:\n"],
  [`${W}/dyn-array.ts`, " * a plain `array.get`. arrays.ts's reads that a hole changes go here. */\n", " * a plain `array.get`. vec/'s reads that a hole changes go here. */\n"],
  [`${W}/dyn-array.ts`, " * on the stack: a dyn-slot vector through `hooks` by class. arrays.ts's\n", " * on the stack: a dyn-slot vector through `hooks` by class. vec/'s\n"],
  [
    `${W}/assembler/types/containers.ts`,
    "        // Nothing else in arrays.ts needed a class-element gate: get/set/\n",
    "        // Nothing else in arrays.ts and vec/ needed a class-element gate: get/set/\n",
  ],
  // The source scan that pins VecBuilder's raw reads reads its parts too.
  [
    "packages/compiler/test/wasm-dyn-array-access.test.ts",
    " * after it is hooked (arrays.ts). Each hit is `file:line: op(operand)`. */",
    " * after it is hooked (vec/read.ts). Each hit is `file:line: op(operand)`. */",
  ],
  [
    "packages/compiler/test/wasm-dyn-array-access.test.ts",
    "  test(\"arrays.ts reads a dyn-slot vector's elements through its hooks\", () => {\n" +
      "    const text = code(src.get(\"arrays.ts\")!);\n",
    "  test(\"arrays.ts and its parts (vec/) read a dyn-slot vector's elements through its hooks\", () => {\n" +
      "    // VecBuilder's code: arrays.ts and the parts it installs (vec/).\n" +
      "    const vecSrc = [...src].filter(([f]) => f === \"arrays.ts\" || f.startsWith(\"vec/\")).map(([, t]) => t).join(\"\\n\");\n" +
      "    const text = code(vecSrc);\n",
  ],
  [
    "packages/compiler/test/wasm-dyn-array-access.test.ts",
    "    // EVERY raw element read and run copy in the file, whatever names the\n",
    "    // EVERY raw element read and run copy in those files, whatever names the\n",
  ],
  ["packages/compiler/test/wasm-dyn-array-access.test.ts", "    expect(rawOps(src.get(\"arrays.ts\")!)).toEqual([\n", "    expect(rawOps(vecSrc)).toEqual([\n"],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * and the same for BytesBuilder (typedarrays.ts, parts under typed/) and\n * DynBuilder (dyn.ts, parts under dynb/). */",
    " * and the same for BytesBuilder (typedarrays.ts, parts under typed/),\n * DynBuilder (dyn.ts, parts under dynb/), VecBuilder (arrays.ts, parts\n" +
      " * under vec/) and MapBuilder (maps.ts, parts under map/). */",
  ],
  [
    "AGENTS.md",
    "and `DynBuilder` (`backend/wasm/dyn.ts`, parts under `backend/wasm/dynb/`)\nare split the same way.\n",
    "`DynBuilder` (`backend/wasm/dyn.ts`, parts under `backend/wasm/dynb/`),\n" +
      "`VecBuilder` (`backend/wasm/arrays.ts`, parts under `backend/wasm/vec/`) and\n" +
      "`MapBuilder` (`backend/wasm/maps.ts`, parts under `backend/wasm/map/`)\nare split the same way.\n",
  ],
  [
    "docs/design/wasm-library-mode.md",
    "| `sort.ts`, `arrays.ts` | 8 | the sort drivers and `indexOf`-style searches |\n",
    "| `sort.ts`, `arrays.ts` and `vec/` | 8 | the sort drivers and `indexOf`-style searches |\n",
  ],
];

/* ---- MapBuilder (maps.ts → map/) ---- */

const MAP_HOST = {
  src: join(WASM, "maps.ts"),
  out: join(WASM, "map"),
  className: "MapBuilder",
  listStart: "  const mapParts: [string, object][] = [\n",
};

const MAP_DECLS = {
  layout: {
    header:
      "The map struct's field indices, the empty bucket, the identity-hash\n" +
      " * slot, the lookup memo's A/B switch and the key hash's mix constant:\n" +
      " * what maps.ts's MapBuilder and its parts (map/) share.",
    names: ["NENTRIES", "NLIVE", "NBUCKETS", "ITERDEPTH", "KEYS", "VALS", "LIVE", "BUCKETS", "EMPTY", "NO_MAPMEMO", "MAP_IDH", "HASH_MIX"],
  },
};

const MAP_PARTS = {
  hash: {
    header:
      "MapBuilder part: key hashing and SameValueZero key equality, and the\n" +
      " * key-kind questions the helpers' local declarations ask.",
    exportName: "mapHashPart",
    methods: ["emitHashKey", "emitKeyEq", "isRefKeyKind", "hashNeedsF64Scratch"],
  },
  table: {
    header:
      "MapBuilder part: the table. A new map, the one shared probe (find,\n" +
      " * with the string-key lookup memo), the bucket rebuild and the\n" +
      " * tombstone compaction.",
    exportName: "mapTablePart",
    methods: ["new_", "find", "rebuildBuckets", "compact"],
  },
  insert: {
    header: "MapBuilder part: insertion. The append reservation (scr_map's\n * reserve_append) and set.",
    exportName: "mapInsertPart",
    methods: ["reserveAppend", "set"],
  },
  ops: {
    header: "MapBuilder part: has, get, delete, size and clear.",
    exportName: "mapOpsPart",
    methods: ["has", "get", "pushZero", "deleteM", "size", "clear"],
  },
  iter: {
    header:
      "MapBuilder part: iteration. The dense count, liveness, key and value\n" +
      " * reads, and the iteration depth that defers compaction.",
    exportName: "mapIterPart",
    methods: ["iterCount", "iterLive", "emitIterIndexCheck", "iterKey", "iterValue", "iterEnter", "iterExit"],
  },
  convert: {
    header:
      "MapBuilder part: to and from arrays. A Set seeded from an array\n" +
      " * (addAll), the live entries as an array (toArray), and the keys in\n" +
      " * JS own-key order (keysJsOrder).",
    exportName: "mapConvertPart",
    methods: ["addAll", "toArray", "keysJsOrder"],
  },
};

const MAP_INIT = {
  installComment: "/* MapBuilder's methods that live in part files (map/, assembler/install-part.ts). */",
  testImports: ['import { MapBuilder } from "../src/backend/wasm/maps.js";'],
  testBlock: testBlock("MapBuilder", "maps.ts", "mapParts", "new ModuleBuilder(), deps"),
};

const MAP_REPOINTS = [
  ["eslint.config.mjs", '  "backend/wasm/maps.ts",\n', ""],
  // Moved code that pointed at "the file header", now maps.ts's.
  [`${W}/map/layout.ts`, " * taken via a 32-bit right shift. The exact constant is unobservable (see\n * the file header):", " * taken via a 32-bit right shift. The exact constant is unobservable (see\n * maps.ts's header):"],
  [`${W}/map/hash.ts`, "   * whose exact NaN payload bits Node preserves — see the file header —\n", "   * whose exact NaN payload bits Node preserves — see maps.ts's header —\n"],
  [`${W}/map/hash.ts`, "   * that doesn't read them (this file's own long-standing invariant,\n", "   * that doesn't read them (MapBuilder's own long-standing invariant,\n"],
  [`${W}/map/hash.ts`, "   * third arm elsewhere in this file. A boolean-returning switch with NO\n", "   * third arm elsewhere in MapBuilder. A boolean-returning switch with NO\n"],
  [`${W}/map/convert.ts`, "   * nlive up front (arrays.ts's newLen shape: push the length twice, once\n", "   * nlive up front (vec/write.ts's newLen shape: push the length twice, once\n"],
  // MapDeps (stays) on keysJsOrder (moved).
  [`${W}/maps.ts`, "   * and this file's keysJsOrder, never a second slightly-different one). */\n", "   * and map/convert.ts's keysJsOrder, never a second slightly-different one). */\n"],
  // addAll's doc, now in map/convert.ts: the layout's and emitElemRead's homes.
  [`${W}/map/convert.ts`, "   * directly from arrays.ts rather than assumed as bare 0/1 (review\n", "   * directly from vec/layout.ts rather than assumed as bare 0/1 (review\n"],
  [`${W}/map/convert.ts`, "   * arrays.ts's own `emitElemRead` uses for ref-typed reads. */\n", "   * vec/read.ts's own `emitElemRead` uses for ref-typed reads. */\n"],
  [`${W}/symbols.ts`, "   * parallel arrays (amortized doubling — maps.ts's own rebuildBuckets/\n", "   * parallel arrays (amortized doubling — map/'s own rebuildBuckets/\n"],
  [`${W}/symbols.ts`, "    // maps.ts's own rebuildBuckets/addAll growth shape: one\n", "    // map/'s own rebuildBuckets/addAll growth shape: one\n"],
  ["packages/compiler/test/wasm-p1-perf.test.ts", " *   3. the string-key lookup memo (maps.ts find),\n", " *   3. the string-key lookup memo (map/table.ts find),\n"],
  [
    "docs/design/wasm-library-mode.md",
    "| `maps.ts` | 16 | Map and Set hashing, probing and rehash |\n",
    "| `maps.ts` and `map/` | 16 | Map and Set hashing, probing and rehash |\n",
  ],
];

/* Runs one class's two steps; if the second refuses, the first's writes
 * are undone. */
function runClass({ host, decls, init, parts, repoints }) {
  const backup = new Map();
  const created = [];
  try {
    created.push(...declsToModules({ tag: TAG, host, modules: decls, backup }));
    runMethodMoveUnit({ tag: TAG, host, init, parts, repoints });
  } catch (err) {
    for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
    for (const file of created) rmSync(file);
    if (backup.size || created.length) console.error(`${TAG}: refused; the declarations step's writes are undone`);
    throw err;
  }
}

runClass({ host: VEC_HOST, decls: VEC_DECLS, init: VEC_INIT, parts: VEC_PARTS, repoints: VEC_REPOINTS });
runClass({ host: MAP_HOST, decls: MAP_DECLS, init: MAP_INIT, parts: MAP_PARTS, repoints: MAP_REPOINTS });

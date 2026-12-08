#!/usr/bin/env node
/* Unit O1: backend/wasm/objmodel.ts (4,335 lines, almost all of it class
 * ObjModel, the ES5 object model on dynamic values) is split into parts
 * under backend/wasm/om/, the partial-class pattern of the Assembler,
 * BytesBuilder and DynBuilder splits (assembler/install-part.ts).
 *
 * Two steps, each refusing before it writes:
 *   1. The module-level consts the methods read (the entry flags, the
 *      linked object's flags field, the descriptor masks, the well-known
 *      symbols' key prefix and the eq heap type) move verbatim
 *      (lib/decls-to-modules.mjs) to om/layout.ts. A part cannot import a
 *      value from its class's file (that file imports the parts: a
 *      cycle). Every importer of a moved name imports it from om/layout.ts.
 *   2. The methods move into parts (lib/method-move-unit.mjs with the
 *      class's host and `init`, its first unit): `private` comes off what
 *      stays, the parts are installed after the class and listed in
 *      wasm-install-part.test.ts, with the check that a real instance has
 *      no field hiding a part method.
 * If the second step refuses, the first step's writes are undone.
 *
 * What stays in objmodel.ts: the header (the object model's design), the
 * fields (the interned types' and globals' indices; a part carries methods
 * only), the constructor, and the kit every helper goes through: `k` (the
 * DynBuilder's builder internals), `fn` (the cached function builder),
 * `lit`, `concat` and the three ref types.
 *
 * Comments elsewhere that name objmodel.ts for a moved method or const are
 * repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/o1-objmodel.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";

const TAG = "o1";
const W = "packages/compiler/src/backend/wasm";

const HOST = {
  src: join(WASM, "objmodel.ts"),
  out: join(WASM, "om"),
  className: "ObjModel",
  listStart: "  const omParts: [string, object][] = [\n",
};

const DECLS = {
  layout: {
    header:
      "The object model's constants: the well-known symbols' own-key prefix,\n" +
      " * the attribute flags an entry carries (and the shift of a hidden\n" +
      " * entry's position), the linked object's flags field, the descriptor\n" +
      " * masks of `omDefine` and the eq heap type. What objmodel.ts's\n" +
      " * ObjModel, its parts (om/) and the modules that read an object's\n" +
      " * attributes directly share.",
    names: [
      "SYM_KEY_PREFIX",
      "SYM_HAS_INSTANCE",
      "F_RO",
      "F_NC",
      "F_HID",
      "MARK_SHIFT",
      "OF_NONEXT",
      "HAS_VALUE",
      "HAS_GET",
      "HAS_SET",
      "HAS_WRITABLE",
      "HAS_ENUM",
      "HAS_CONF",
      "A_W",
      "A_E",
      "A_C",
      "EQ_HEAP",
    ],
  },
};

const PARTS = {
  kit: {
    header:
      "ObjModel part: its own struct types (the attributed entry `$dynEntryA`\n" +
      " * and the accessor with a setter `$dynAcc`), its globals (the\n" +
      " * Object.prototype stand-in and the strictness flag of the write in\n" +
      " * flight), and the small emit helpers (a counted loop, a TypeError\n" +
      " * throw).",
    exportName: "omKitPart",
    methods: ["entryAT", "accT", "objectProto", "sloppyGlobal", "forI", "throwType"],
  },
  entries: {
    header:
      "ObjModel part: the own-entry tables. Lookup of an own key in the\n" +
      " * enumerable and hidden tables, an entry's read, replacement and\n" +
      " * flags, and the writers: the hidden-table push, the positional\n" +
      " * insert into the main table, the append and the removal.",
    exportName: "omEntriesPart",
    methods: ["ownIdx", "pushEntryAt", "setEntryAt", "ownEntry", "replaceData", "entryFlags", "pushNewEntry", "hiddenPush", "mainInsert", "appendFn", "removeAt"],
  },
  cells: {
    header:
      "ObjModel part: accessor cells. Building one, its inspect text, its\n" +
      " * getter and setter halves, and a call of its setter.",
    exportName: "omCellsPart",
    methods: ["pushCell", "cellText", "cellGetter", "cellSetter", "callSetter"],
  },
  set: {
    header:
      "ObjModel part: [[Set]], with the receiver's printed name in V8's\n" +
      " * write errors (ctorNameOf, ctorName) and the strict/sloppy rejection.",
    exportName: "omSetPart",
    methods: ["ctorNameOf", "ctorName", "reject", "set"],
  },
  proto: {
    header:
      "ObjModel part: prototypes. The prototype link an object holds and\n" +
      " * where its chain ends, Object.getPrototypeOf, Object.setPrototypeOf\n" +
      " * and Object.create.",
    exportName: "omProtoPart",
    methods: ["protoBox", "protoEnd", "getProto", "setProto", "create"],
  },
  define: {
    header:
      "ObjModel part: ValidateAndApplyPropertyDescriptor (define), and the\n" +
      " * define from a descriptor object, read by ToPropertyDescriptor\n" +
      " * (defineFromDesc).",
    exportName: "omDefinePart",
    methods: ["define", "defineFromDesc"],
  },
  descriptors: {
    header:
      "ObjModel part: Object.defineProperty and defineProperties over\n" +
      " * defineOn, and the descriptor readers: getOwnPropertyDescriptor and\n" +
      " * getOwnPropertyDescriptors over ownDesc.",
    exportName: "omDescriptorsPart",
    methods: ["defineOn", "defineProperty", "defineProperties", "pushDescOf", "ownDesc", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors"],
  },
  keys: {
    header:
      "ObjModel part: own keys. The symbol-key test, getOwnPropertyNames'\n" +
      " * combined order (ownNames) and the keys for-in visits (forInKeys).",
    exportName: "omKeysPart",
    methods: ["isSymKey", "hiddenHasSymKey", "ownNames", "forInKeys"],
  },
  delete: {
    header: "ObjModel part: the delete operator on a dynamic receiver (deleteKey).",
    exportName: "omDeletePart",
    methods: ["deleteKey"],
  },
  integrity: {
    header:
      "ObjModel part: integrity levels. Object.freeze, seal and\n" +
      " * preventExtensions (integrity) and isFrozen, isSealed and\n" +
      " * isExtensible (isIntegrity), with the tagged template's fence.",
    exportName: "omIntegrityPart",
    methods: ["tplFence", "integrity", "isIntegrity"],
  },
  construct: {
    header:
      "ObjModel part: unit U4's dynamic constructors. A function's\n" +
      " * `prototype`, `new` on a dynamic callee (construct) and instanceof.",
    exportName: "omConstructPart",
    methods: ["fnPrototype", "fnPrototypeRaw", "construct", "instanceOf"],
  },
  bind: {
    header: "ObjModel part: Function.prototype.bind (bindFn) on a dynamic\n * function, its closure type and its argument concatenation.",
    exportName: "omBindPart",
    methods: ["concatArgs", "boundT", "bindFn"],
  },
  "dyn-class": {
    header: "ObjModel part: `class X extends <dynamic>` (dynClass) and its\n * closure type.",
    exportName: "omDynClassPart",
    methods: ["dynClassT", "dynClass"],
  },
};

const TEST_BLOCK = `describe("the ObjModel's parts", () => {
  const omParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts objmodel.ts installs", () => {
    const listed = omParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ObjModel)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ObjModel.prototype, as installed, not enumerable", () => {
    for (const [name, part] of omParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ObjModel.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an ObjModel instance has no own property named like a method installPart put on its prototype", () => {
    const dyn = {} as ConstructorParameters<typeof ObjModel>[0]; // the constructor only stores it
    const om = new ObjModel(dyn);
    const names = installedPartMethods(ObjModel);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(om, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(om, "d")).toBe(true);
    expect(Object.hasOwn(om, "boundType")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* ObjModel's methods that live in part files (om/, assembler/install-part.ts). */",
  testImports: ['import { ObjModel } from "../src/backend/wasm/objmodel.js";'],
  testBlock: TEST_BLOCK,
};

const REPOINTS = [
  // objmodel.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/objmodel.ts",\n', ""],
  [`${W}/dyn-assign-walk.ts`, "  // non-enumerable symbol key cannot become enumerable (objmodel.ts\n", "  // non-enumerable symbol key cannot become enumerable (om/descriptors.ts\n"],
  [`${W}/dyn-array.ts`, " * (objmodel.ts's delete, its ARR arm; `pushIndex` the canonical index):\n", " * (om/delete.ts's delete, its ARR arm; `pushIndex` the canonical index):\n"],
  [`${W}/dyn-typed-ctor.ts`, " * objmodel.ts keep only the dispatch hooks. */\n", " * om/construct.ts keep only the dispatch hooks. */\n"],
  [`${W}/ic-write.ts`, " *   - an own key: [[Set]] (objmodel.ts set, or the accessor-live lookup)\n", " *   - an own key: [[Set]] (om/set.ts set, or the accessor-live lookup)\n"],
  [`${W}/console-swap.ts`, "   * defineProperties call where the box exists (objmodel.ts\n", "   * defineProperties call where the box exists (om/define.ts\n"],
  [`${W}/dyn-typed-integrity.ts`, " * objmodel.ts's `om.integrity` and `om.isIntegrity` keep only the hook\n", " * om/integrity.ts's `om.integrity` and `om.isIntegrity` keep only the hook\n"],
  [`${W}/dyn-typed-integrity.ts`, "/** objmodel.ts's hook, first in `om.integrity` (`set`) and\n", "/** om/integrity.ts's hook, first in `om.integrity` (`set`) and\n"],
  [`${W}/assembler/expr/jsop/values.ts`, "// Unit U4: the prototype-chain walk (objmodel.ts instanceOf).\n", "// Unit U4: the prototype-chain walk (om/construct.ts instanceOf).\n"],
  [`${W}/shapes.ts`, " *   - the object model's writers (objmodel.ts): defineProperty, an entry\n", " *   - the object model's writers (objmodel.ts's parts, om/): defineProperty, an entry\n"],
  [`${W}/shapes.ts`, "  /** objmodel.ts setProto, after the link of the linked payload `pushObj`\n", "  /** om/proto.ts setProto, after the link of the linked payload `pushObj`\n"],
  [`${W}/shapes.ts`, "  /** objmodel.ts removeAt, before the main-table entry at index `idx`\n", "  /** om/entries.ts removeAt, before the main-table entry at index `idx`\n"],
  [`${W}/symbols.ts`, "   * SYM_KEY_PREFIX (objmodel.ts); program string keys spelled with it stop\n", "   * SYM_KEY_PREFIX (om/layout.ts); program string keys spelled with it stop\n"],
  [`${W}/dynb/names.ts`, "/** The reserved keys this build makes by name (objmodel.ts\n", "/** The reserved keys this build makes by name (om/layout.ts\n"],
  [`${W}/dynb/base.ts`, "/* DynBuilder part: the builder kits objmodel.ts and the dyn-arr-*.ts\n", "/* DynBuilder part: the builder kits objmodel.ts (with om/) and the dyn-arr-*.ts\n"],
  [`${W}/dynb/base.ts`, "  /** The builder internals objmodel.ts emits with. */\n", "  /** The builder internals objmodel.ts and its parts (om/) emit with. */\n"],
  ["packages/compiler/src/frontend/lowering/lowerer.ts", "    // source text — objmodel.ts dynClass)\n", "    // source text — om/dyn-class.ts dynClass)\n"],
  ["packages/compiler/src/frontend/lowering/lower-objmodel.ts", "      // string key (objmodel.ts SYM_KEY_PREFIX).\n", "      // string key (om/layout.ts SYM_KEY_PREFIX).\n"],
  ["packages/compiler/src/frontend/lowering/lower-objmodel.ts", "  // `class X extends <dynamic> {}`: a dynamic value (objmodel.ts dynClass).\n", "  // `class X extends <dynamic> {}`: a dynamic value (om/dyn-class.ts dynClass).\n"],
  ["packages/compiler/src/frontend/lowering/lower-objmodel.ts", " * value (objmodel.ts instanceOf answers isError for it). */\n", " * value (om/construct.ts instanceOf answers isError for it). */\n"],
  ["packages/compiler/src/frontend/lowering/lower-objmodel.ts", " * or module: the class is a dynamic value (objmodel.ts dynClass). */\n", " * or module: the class is a dynamic value (om/dyn-class.ts dynClass). */\n"],
  ["packages/compiler/src/frontend/lowering/stmts/for-in.ts", "    // enumerable keys (objmodel.ts forInKeys).\n", "    // enumerable keys (om/keys.ts forInKeys).\n"],
  ["packages/compiler/src/frontend/lowering/stmts/expr-statement-helpers.ts", "      // Units U3 + U4: delete on a dynamic receiver (objmodel.ts).\n", "      // Units U3 + U4: delete on a dynamic receiver (om/delete.ts).\n"],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * DynBuilder (dyn.ts, parts under dynb/), VecBuilder (arrays.ts, parts\n * under vec/) and MapBuilder (maps.ts, parts under map/). */",
    " * DynBuilder (dyn.ts, parts under dynb/), VecBuilder (arrays.ts, parts\n * under vec/), MapBuilder (maps.ts, parts under map/) and ObjModel\n * (objmodel.ts, parts under om/). */",
  ],
  [
    "AGENTS.md",
    "`VecBuilder` (`backend/wasm/arrays.ts`, parts under `backend/wasm/vec/`) and\n`MapBuilder` (`backend/wasm/maps.ts`, parts under `backend/wasm/map/`)\nare split the same way.\n",
    "`VecBuilder` (`backend/wasm/arrays.ts`, parts under `backend/wasm/vec/`),\n`MapBuilder` (`backend/wasm/maps.ts`, parts under `backend/wasm/map/`) and\n" +
      "`ObjModel` (`backend/wasm/objmodel.ts`, parts under `backend/wasm/om/`)\nare split the same way.\n",
  ],
  [
    "docs/design/dynamic-values.md",
    "**As built (U3+U4, 2026-11-11).** Files: `backend/wasm/objmodel.ts` (the\nruntime)",
    "**As built (U3+U4, 2026-11-11).** Files: `backend/wasm/objmodel.ts` and its\nparts under `backend/wasm/om/` (the runtime)",
  ],
  ["docs/design/dynamic-values.md", "(`builtinValueHelper`) and `objmodel.ts` (`dynClass`, `instanceOf`).\n", "(`builtinValueHelper`), `om/dyn-class.ts` (`dynClass`) and `om/construct.ts` (`instanceOf`).\n"],
  ["docs/design/vue-object-model.md", "(`backend/wasm/objmodel.ts`,", "(`backend/wasm/objmodel.ts` and `om/`,"],
  [
    "docs/design/wasm-library-mode.md",
    "| `objmodel.ts`, `proto-ic.ts`,",
    "| `objmodel.ts` and `om/`, `proto-ic.ts`,",
  ],
];

const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the declarations step's writes are undone`);
  throw err;
}

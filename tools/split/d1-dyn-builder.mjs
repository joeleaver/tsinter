#!/usr/bin/env node
/* Unit D1: backend/wasm/dyn.ts (15,826 lines, almost all of it class
 * DynBuilder) is split into parts under backend/wasm/dynb/, the
 * partial-class pattern of the Assembler and BytesBuilder splits
 * (assembler/install-part.ts). Three steps, each refusing before it writes:
 *
 *   1. dyn.ts's top-level declarations other than the class move verbatim
 *      (lib/decls-to-modules.mjs): the kind codes, field indices and other
 *      consts to dynb/layout.ts, and the DynDeps interfaces to
 *      dynb/deps.ts. A part cannot import a value from dyn.ts (dyn.ts
 *      imports the parts: a cycle), so the consts the methods read must
 *      live elsewhere first. Every importer of a moved name imports it
 *      from its new module.
 *   2. DynBuilder's statics become exported module-level consts, and its
 *      one static method a function, in dynb/names.ts
 *      (lib/statics-to-module.mjs, as unit E11 did for the Assembler):
 *      every `DynBuilder.X` becomes the bare `X`, in dyn.ts and in the
 *      three other files that read one (`external`). Two statics carry a
 *      section header above their own doc comment; the header stays in
 *      dyn.ts (keepLead `upTo`) and then leads the method after it into its
 *      part.
 *   3. The methods and get-only accessors move into parts
 *      (lib/method-move-unit.mjs with DynBuilder's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are installed
 *      after the class and listed in wasm-install-part.test.ts, with the
 *      check that a real DynBuilder has no field hiding a part method. Two
 *      section headers that lead an accessor stay in dyn.ts over the
 *      fields of their section (keptComments).
 *
 * What stays in dyn.ts: its header, the fields (with their docs and the
 * section headers over them) and the constructor (a part carries methods
 * only), and the installPart calls.
 *
 * Two methods are each one build over shared locals and closures, which a
 * pure move cannot cut: invokeRaw (1,452 lines; dynb/invoke-raw.ts) and
 * keyGetRaw (712; dynb/key-get.ts, 751 lines with its imports). Both files
 * go on eslint.config.mjs's SIZE_PENDING with that reason.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/d1-dyn-builder.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { staticsToModules } from "./lib/statics-to-module.mjs";

const TAG = "d1";
const HOST = {
  src: join(WASM, "dyn.ts"),
  out: join(WASM, "dynb"),
  className: "DynBuilder",
  listStart: "  const dynParts: [string, object][] = [\n",
};

const DECLS = {
  layout: {
    header:
      "The checked-dynamic value's layout: ScrDynKind's codes, the field\n" +
      " * indices of $dyn and its payload structs, the prototype codes, and\n" +
      " * toStr's named refusal. What dyn.ts's DynBuilder, its parts (dynb/)\n" +
      " * and the modules that build or read dynamic values share.",
    names: [
      "DK", "OWN_TOSTRING_REFUSAL", "DYN_KIND", "DYN_NUM", "DYN_REF", "PATH_PARENT", "PATH_KEY", "PATH_INDEX",
      "ENTRY_KEY", "ENTRY_VALUE", "FN_CLOS", "FN_THUNK", "FN_SIG", "FN_NAME", "FN_ARITY", "FN_SRC", "FN_PROTO",
      "VIEW_TOKEN", "VIEW_SIG", "VIEW_LABEL", "VIEW_F0", "VIEW_F1", "VIEW_F2", "VIEW_F3", "OBJ_LEN", "OBJ_ENTRIES",
      "OBJ_PROTO", "OBJ_IDH", "FN_PROTO_MEMBERS", "OBJ_PROTO_PLAIN", "OBJ_PROTO_NULL", "OBJ_PROTO_MAP",
      "OBJ_PROTO_WEAKMAP", "OBJ_PROTO_WEAKSET", "BUILTIN_OBJ_PROTO", "BUILTIN_OBJ_NAMES", "EQ_HEAP",
      "BYTES_PAYLOAD_REF", "BYTES_PAYLOAD_IS_BUFFER",
    ],
  },
  deps: {
    header:
      "What dyn.ts's DynBuilder needs from the module it builds into: DynDeps\n" +
      " * (the emitter's types, helpers and the optional surfaces a module\n" +
      " * builds) and the BigInt, HANDLE and builtin-table surfaces it carries.",
    names: ["DynBigDeps", "DynHandleDeps", "BuiltinTableDeps", "DynDeps"],
  },
};

const STATICS = {
  modules: {
    names: {
      header:
        "The name tables dyn.ts's DynBuilder and its parts (dynb/) consult:\n" +
        " * the builtin containers' methods and prototype names, the URL,\n" +
        " * typed-array and RegExp members, the canonical index spelling, the\n" +
        " * view-aware Array methods, the reserved keys, and the prototype\n" +
        " * method names dispatch has an arm for.",
      names: [
        "BUILTIN_ARITY", "BUILTIN_PROTO_NAMES_BY_CLASS", "BUILTIN_PROTO_NAMES", "URL_FENCED", "TYPED_ELEMS",
        "TYPED_IN_NAMES", "TYPED_PROTO_FNS", "REGEX_ACCESSORS", "REGEX_PROTO_FNS", "isIndexName", "VIEW_MUTATORS",
        "VIEW_WALKERS", "VIEW_LIVE_WALKERS", "BUILTIN_METHODS", "INTERNAL_RESERVED_KEYS", "ARR_METHODS",
        "ARR_UNSUPPORTED", "STR_UNSUPPORTED", "STR_METHODS", "FN_METHODS", "OBJPROTO_METHODS", "NUM_METHODS",
      ],
    },
  },
  keepLead: [
    // invoke's own doc follows a detached one about view method calls.
    { name: "BUILTIN_METHODS", upTo: "/** The methods an untyped Map, WeakMap or WeakSet answers" },
    // The prototype-method DISPATCH section header.
    { name: "ARR_METHODS", upTo: "/** Array.prototype names with a real arm below. */" },
  ],
  external: true,
};

const PARTS = {
  base: {
    header:
      "DynBuilder part: the builder kits objmodel.ts and the dyn-arr-*.ts\n" +
      " * modules emit with, ToPropertyKey, the $dyn and $dynPath types, and the\n" +
      " * ARR payload.",
    exportName: "dynBasePart",
    methods: [
      "omKit", "arrKit", "toPropertyKey", "dynT", "dynRef", "pathT", "pathRef", "pushPathKey", "pushPathIndex",
      "arrRef", "boxArr", "arrPayload", "arrLen", "arrGet", "arrHas", "arrMove", "arrOwn", "arrSet", "pushNewArr",
    ],
  },
  obj: {
    header:
      "DynBuilder part: the OBJ payload: its entry and object types, the\n" +
      " * object model's base fields, the box and its payload, and member reads\n" +
      " * and writes over the entry table.",
    exportName: "dynObjPart",
    methods: [
      "entryT", "entryRef", "objT", "objBaseFields", "entriesArrayTypeRaw", "objBaseCount", "objShapeField",
      "objProotField", "pushObjBaseWith", "pushObjBase", "shapesKit", "objPayloadSlot", "objRef", "entriesArrayType",
      "pushNewObj", "boxObj", "objPayload", "arrPush", "objGet", "emitObjGetBody", "objPut", "objAppend",
      "objPutBody", "emitEntryPush",
    ],
  },
  "builtin-methods": {
    header:
      "DynBuilder part: an untyped container's builtin prototype (GH\n" +
      " * #183/#185): its proto code, the iterator source, and the bound method\n" +
      " * values a member read of Map, WeakMap, WeakSet, RegExp or Promise\n" +
      " * methods answers.",
    exportName: "dynBuiltinMethodsPart",
    methods: [
      "protoIsNull", "pushByBuiltinProto", "builtinOf", "iterSrc", "builtinMethodFn", "regexMethodFn",
      "promiseMethodFn", "builtinMember", "builtinProtoHas",
    ],
  },
  "for-of-maps": {
    header:
      "DynBuilder part: for-of over a dynamic value (its length, element and\n" +
      " * done steps, holes as undefined), and an untyped Map's size, deep\n" +
      " * equality, entries and walk.",
    exportName: "dynForOfMapsPart",
    methods: [
      "iterHoleBox", "forOfLen", "forOfAt", "forOfDone", "builtinMapSize", "builtinMapDeepEq", "builtinWeakSize",
      "builtinMapEntries", "builtinMapWalk", "emitIterSrc",
    ],
  },
  "typed-url": {
    header:
      "DynBuilder part: the URL box (Unit I), typed arrays held in a dynamic\n" +
      " * value (their box, kind test, length and keyed reads; the constructor\n" +
      " * values), and the BYTES payload.",
    exportName: "dynTypedUrlPart",
    methods: [
      "objUrlT", "boxUrl", "urlOf", "urlKey", "typedT", "typedElemSize", "boxTyped", "isTyped", "typedArm",
      "typedLength", "typedFence", "typedKey", "bytesCtorFn", "urlHref", "urlWriteFence", "bytesPayloadT",
      "bytesPayloadRef", "pushNewBytesPayload", "boxBytes", "bytesPayload", "bytesPayloadBytes", "bytesLenI32",
    ],
  },
  regex: {
    header:
      "DynBuilder part: the island's RegExp box (Unit F1): its payload, the\n" +
      " * write fences that keep a RegExp's and a URL's members read-only, and\n" +
      " * its keyed reads and string form.",
    exportName: "dynRegexPart",
    methods: [
      "objRegexT", "boxRegex", "regexBox", "regexWriteFence", "isRegexPayload", "regexOrNull", "regexOf", "regexKey",
      "regexStr",
    ],
  },
  "linked-objects": {
    header:
      "DynBuilder part: the island's linked objects (unit A2 and the object\n" +
      " * model): prototype links, the builtin-table and template-strings\n" +
      " * subtypes, accessor cells, getter calls, Object.create and member\n" +
      " * lookup up the chain.",
    exportName: "dynLinkedObjectsPart",
    methods: [
      "objLinkedT", "olProto", "pushNewLinkedObj", "pushOmTail", "objBuiltinT", "builtinTableField",
      "pushNewBuiltinObj", "builtinMapOf", "builtinSetOf", "builtinProtoOf", "builtinTableFn", "tplT",
      "pushAccessorCell", "protoOf", "callGetter", "objGetRaw", "memberLookup", "objCreate", "refuseAccessor",
      "guardCell", "isAccessorCell", "resolveCellInto",
    ],
  },
  func: {
    header:
      "DynBuilder part: the FUNC payload: the thunk signature, the function\n" +
      " * box, the placeholder fences, and callFn.",
    exportName: "dynFuncPart",
    methods: [
      "thunkSig", "fnT", "fnFields", "fnRef", "boxFunc", "fnPayload", "stubFence", "boxFn", "callFn",
      "pushPlaceholderFence", "pushUnmodeledNumberMethodFence",
    ],
  },
  "receiver-consts": {
    header:
      "DynBuilder part: the ambient receiver stack (dyn.this), the interned\n" +
      " * constants (undefined, null, booleans), scalar boxing, and the helper\n" +
      " * cache every helper goes through.",
    exportName: "dynReceiverConstsPart",
    methods: [
      "thisStackBufType", "thisStackBuf", "thisStackLen", "thisPush", "thisPop", "thisGet", "undefinedGlobal",
      "nullGlobal", "boolGlobal", "constGlobal", "boxNum", "boxBool", "boxStr", "built", "fnNameProp", "cached",
      "arm",
    ],
  },
  views: {
    header:
      "DynBuilder part: live views (unit H, SEMANTICS.md S115): the view\n" +
      " * payload and box, its walk token, the class-view fences, and a view's\n" +
      " * length, elements, keys and snapshots.",
    exportName: "dynViewsPart",
    methods: [
      "walkTok", "walkVec", "viewT", "boxView", "isView", "classViewPrintFence", "classViewHasMember", "viewField",
      "viewArgs", "viewCall", "viewLen", "viewGetI", "viewSetI", "viewTrunc", "viewKeys", "viewGetK", "viewSetK",
      "viewArrSnap", "viewObjSnap", "arrOf", "objOf",
    ],
  },
  "view-ops": {
    header:
      "DynBuilder part: views' keyed reads and writes, the write-back and\n" +
      " * identity of a snapshot, and the view-aware method calls (walkers,\n" +
      " * push, pop).",
    exportName: "dynViewOpsPart",
    methods: [
      "viewKeyGet", "viewKeySet", "viewWriteBack", "viewSame", "viewFront", "viewWalk", "viewPush", "viewPop",
    ],
  },
  fronts: {
    header:
      "DynBuilder part: the view-aware fronts of keyGet, keySet, strictEq,\n" +
      " * assign and defineProps, and invoke, the receiver-kind dispatch of a\n" +
      " * method call.",
    exportName: "dynFrontsPart",
    methods: [
      "keyGet", "keySet", "strictEq", "assignExcept", "assign", "defineProps", "invoke", "invokeInner",
    ],
  },
  equality: {
    header:
      "DynBuilder part: strict equality, SameValueZero and SameValue over\n" +
      " * dynamic values, the object test, and the operator morph check.",
    exportName: "dynEqualityPart",
    methods: [
      "strictEqRaw", "svZero", "isObject", "checkOperatorMorph", "sameValueDyn",
    ],
  },
  "deep-equal": {
    header:
      "DynBuilder part: deepEqDyn: assert.deepStrictEqual over dynamic\n" +
      " * values.",
    exportName: "dynDeepEqualPart",
    methods: [
      "deepEqDyn",
    ],
  },
  "to-string": {
    header:
      "DynBuilder part: truthiness, typeof, and toStr, the total ToString of\n" +
      " * a dynamic value.",
    exportName: "dynToStringPart",
    methods: [
      "truthy", "typeOf", "toStr",
    ],
  },
  "to-string-user": {
    header:
      "DynBuilder part: the user-visible string forms: primitive members, the\n" +
      " * join stack's cycle check, util.format's %s, and String(x) over a\n" +
      " * value's own toString.",
    exportName: "dynToStringUserPart",
    methods: [
      "primMemberInto", "joinStack", "joinEnter", "joinLeave", "fmtSUser", "toStrMember", "toStrUser",
    ],
  },
  "error-strings": {
    header:
      "DynBuilder part: an error's string form and its name and message\n" +
      " * parts, and the error view's write-through and live members.",
    exportName: "dynErrorStringsPart",
    methods: [
      "errStr", "errPart", "errNamePart", "errMsgPart", "objPutW", "errExtraGlobal", "errWriteThrough",
      "errLiveMember", "errLiveMemberCall", "errFieldSync", "errNameOwned", "errMessageWriting",
    ],
  },
  "error-guards": {
    header:
      "DynBuilder part: the error view's guards (stack, slot keys, mirrors),\n" +
      " * its list box, and the isError test.",
    exportName: "dynErrorGuardsPart",
    methods: [
      "errStackReset", "errViewKind", "errStackGuard", "errSlotKeyGuard", "errMirrorGuard", "errListBox",
      "errListView", "errBoxOf", "isError",
    ],
  },
  "keys-order": {
    header:
      "DynBuilder part: key canonicalization (canonIdx), ordered own-key\n" +
      " * walks, own symbols, and the reserved-key and store guards.",
    exportName: "dynKeysOrderPart",
    methods: [
      "canonIdx", "tplWriteGuard", "pushIsLength", "walkOrderedEntries", "reservedKey", "ownSymbols",
      "storeKeyGuard", "storeKeyCheck", "keyGuard", "walkPush",
    ],
  },
  "key-get": {
    header:
      "DynBuilder part: keyGetRaw: the keyed read %w.dyn.keyGet, one build\n" +
      " * over shared locals.",
    exportName: "dynKeyGetPart",
    methods: [
      "keyGetRaw",
    ],
  },
  kinds: {
    header:
      "DynBuilder part: the BIGINT and SYMBOL kinds' arms, payloads, boxes\n" +
      " * and fences, and the unmodeled-kind fence.",
    exportName: "dynKindsPart",
    methods: [
      "bigArm", "symArm", "symPayload", "symFence", "boxSym", "symToStr", "symKeyText", "bigPayload", "bigFence",
      "boxBig", "unmodeledKindFence",
    ],
  },
  "key-set": {
    header:
      "DynBuilder part: keySetRaw: the keyed write %w.dyn.keySet.",
    exportName: "dynKeySetPart",
    methods: [
      "keySetRaw",
    ],
  },
  "has-key": {
    header:
      "DynBuilder part: hasOwn, the sloppy-mode set, the binary-like test,\n" +
      " * `in` (hasKey), and the index key.",
    exportName: "dynHasKeyPart",
    methods: [
      "hasOwn", "sloppySet", "isBinaryLike", "hasKey", "pushToObjectFail", "idxKey",
    ],
  },
  "error-user": {
    header:
      "DynBuilder part: errors as user objects: the user view of an error,\n" +
      " * its hidden entries, name fences, the user walk, Error.prototype, and\n" +
      " * the global box's guards.",
    exportName: "dynErrorUserPart",
    methods: [
      "errUserView", "errHiddenEntry", "errNameFence", "errNameListFence", "objWalkUser", "errProtoG", "errorProto",
      "isErrProto", "errProtoGuard", "globalBoxG", "globalReflectGuard",
    ],
  },
  "obj-walk": {
    header:
      "DynBuilder part: objWalk: the ordered walk over an object's members.",
    exportName: "dynObjWalkPart",
    methods: [
      "objWalk",
    ],
  },
  assign: {
    header:
      "DynBuilder part: Object.assign (assignRaw) and spread's source.",
    exportName: "dynAssignPart",
    methods: [
      "assignRaw", "spreadSource",
    ],
  },
  "iter-protocol": {
    header:
      "DynBuilder part: the iteration protocol over a dynamic value: the\n" +
      " * failure messages, V8's descriptions, the step loop and its locals, and\n" +
      " * the live iterator.",
    exportName: "dynIterProtocolPart",
    methods: [
      "iterFail", "v8Desc", "v8Str", "emitIterSteps", "iterLocals", "iterLocalTypes", "iterN", "iterPack",
      "iterLive",
    ],
  },
  spread: {
    header:
      "DynBuilder part: spread into an array or call, assignAll, and the kind\n" +
      " * names the messages use.",
    exportName: "dynSpreadPart",
    methods: [
      "spreadPush", "assignAll", "kindName",
    ],
  },
  "type-check": {
    header:
      "DynBuilder part: the checked-dynamic exit's type check: the specific\n" +
      " * type, the path's rendering, and the failure.",
    exportName: "dynTypeCheckPart",
    methods: [
      "specificType", "pathRender", "checkFail",
    ],
  },
  "error-encoding": {
    header:
      "DynBuilder part: the ERROR encoding, and the identity that rides it:\n" +
      " * the error link and dyn-error types, from and to an error, and the\n" +
      " * cache.",
    exportName: "dynErrorEncodingPart",
    methods: [
      "errLinkT", "errDynT", "errDynHead", "fromError", "errCachePut", "toError", "errProtoFence", "errLinkOf",
    ],
  },
  "fn-props": {
    header:
      "DynBuilder part: a function's own members (P4's side table), and\n" +
      " * defineProps.",
    exportName: "dynFnPropsPart",
    methods: [
      "fnPropsT", "fnPropsHead", "inheritsFromObjectProto", "fnOwnGet", "fnPropsFind", "fnPropsEnsure",
      "definePropsRaw",
    ],
  },
  dispatch: {
    header:
      "DynBuilder part: prototype-method dispatch's shared pieces: the HANDLE\n" +
      " * kind's names and fences, not-a-function, the callback gate and call,\n" +
      " * index arguments, and the nullish receiver.",
    exportName: "dynDispatchPart",
    methods: [
      "handleLive", "handleNoun", "handleFence", "handleClassName", "notFn", "cbGate", "callCb", "idxArg", "relIdx",
      "strLastIdx", "nullishRecv",
    ],
  },
  "invoke-raw": {
    header:
      "DynBuilder part: invokeRaw: %w.dyn.invoke:<method>, the per-name\n" +
      " * prototype-method ladder, one build over shared locals and closures.",
    exportName: "dynInvokeRawPart",
    methods: [
      "invokeRaw",
    ],
  },
  "str-replace": {
    header:
      "DynBuilder part: String.prototype.replace and replaceAll over a\n" +
      " * dynamic receiver, and GetSubstitution.",
    exportName: "dynStrReplacePart",
    methods: [
      "strReplaceHelper", "getSubstitutionHelper",
    ],
  },
  accessors: {
    header:
      "DynBuilder part: the get-only accessors: the lazily made helpers (the\n" +
      " * object model, the typed-array constructor box, the frozen strings\n" +
      " * arrays, error own keys, shapes, the prototype IC) and the flags that\n" +
      " * say which optional surfaces a module builds.",
    exportName: "dynAccessorsPart",
    accessors: [
      "objModelLive", "om", "typedCtor", "tpl", "errOwn", "shapes", "protoIc", "builtinObjsLive", "accessorsLive",
      "protoLinkLive", "tplLive", "regexLive", "urlLive", "typedLive", "builtinTablesLive", "viewsLive",
      "errViewLive", "symLive",
    ],
  },
};

const INIT = {
  installComment: "/* DynBuilder's methods and accessors that live in part files (dynb/, assembler/install-part.ts). */",
  testImports: [
    'import { DynBuilder } from "../src/backend/wasm/dyn.js";',
  ],
  testBlock: `describe("the DynBuilder's parts", () => {
  const dynParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts dyn.ts installs", () => {
    const listed = dynParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DynBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on DynBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dynParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(DynBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, \`\${name}.\${key}\`).toBe(own.get);
          expect(d?.set, \`\${name}.\${key}\`).toBeUndefined();
        } else expect(d?.value, \`\${name}.\${key}\`).toBe(own?.value);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a DynBuilder instance has no own property named like a member installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof DynBuilder>[1]; // the constructor only stores it
    const dyn = new DynBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(DynBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(dyn, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(dyn, "fns")).toBe(true);
  });
});
`,
};

const W = "packages/compiler/src/backend/wasm";
const REPOINTS = [
  // dyn.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does); invoke-raw.ts
  // takes its place (method-move-unit's oversize).
  ["eslint.config.mjs", '  "backend/wasm/dyn.ts",\n', ""],
  // invokeRaw's doc points at the DISPATCH section header, which now heads
  // dynb/dispatch.ts.
  [
    `${W}/dynb/invoke-raw.ts`,
    "null with an exception pending. See the section header for the\n   * ladder",
    "null with an exception pending. See the section header in\n   * dynb/dispatch.ts for the ladder",
  ],
  // Comments naming dyn.ts for a static that moved.
  [`${W}/dyn-typed.ts`, "/** The `$dynTyped` elem code of a non-u8 kind (dyn.ts TYPED_ELEMS). */", "/** The `$dynTyped` elem code of a non-u8 kind (dynb/names.ts TYPED_ELEMS). */"],
  [`${W}/assembler/expr/jsop/call-method.ts`, "// toFixed/toString — see dyn.ts's NUM_METHODS/STR_METHODS).", "// toFixed/toString — see dynb/names.ts's NUM_METHODS/STR_METHODS)."],
  [
    "packages/compiler/src/frontend/lowering/calls/dyn-receiver.ts",
    " * STR_UNSUPPORTED set (backend/wasm/dyn.ts). */",
    " * STR_UNSUPPORTED set (backend/wasm/dynb/names.ts). */",
  ],
  [
    "packages/compiler/src/frontend/lowering/calls/dyn-receiver.ts",
    " * from its table (dyn.ts's BUILTIN_METHODS). */",
    " * from its table (dynb/names.ts's BUILTIN_METHODS). */",
  ],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * and the same for BytesBuilder (typedarrays.ts, parts under typed/). */",
    " * and the same for BytesBuilder (typedarrays.ts, parts under typed/) and\n * DynBuilder (dyn.ts, parts under dynb/). */",
  ],
  [
    "AGENTS.md",
    "`BytesBuilder` (`backend/wasm/typedarrays.ts`, parts under `backend/wasm/typed/`)\nis split the same way.\n",
    "`BytesBuilder` (`backend/wasm/typedarrays.ts`, parts under `backend/wasm/typed/`)\n" +
      "and `DynBuilder` (`backend/wasm/dyn.ts`, parts under `backend/wasm/dynb/`)\nare split the same way.\n",
  ],
];

const OVERSIZE = {
  "invoke-raw":
    "one 1452-line method (invokeRaw: the per-name prototype-method ladder) whose body is one build over shared locals\n" +
    "  // and closures (argAt, bailIfPending, loadArr, forLoop, ...); not cut by a pure move",
  "key-get": "one 712-line method (keyGetRaw: the keyed read) whose body is one build over shared locals; not cut by a pure move",
};

const KEPT_COMMENTS = [
  { in: "accessorsLive", startsWith: "/* ── unit A2: island accessors" },
  { in: "viewsLive", startsWith: "/* ── unit H: VIEWS" },
];

// The three steps; if a later one refuses, the files the earlier ones
// wrote get their text back and the modules they created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  created.push(...staticsToModules({ tag: TAG, host: HOST, ...STATICS, backup }));
  runMethodMoveUnit({
    tag: TAG, host: HOST, init: INIT, parts: PARTS, keptComments: KEPT_COMMENTS, repoints: REPOINTS, oversize: OVERSIZE,
  });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

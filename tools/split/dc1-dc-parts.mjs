/* Unit DC1's modules of dc.ts's top-level declarations (dcb/layout.ts,
 * dcb/als-blocked.ts, dcb/deps.ts), DcBuilder's parts (dcb/) and its
 * bookkeeping repoints; tools/split/dc1-dc.mjs runs them. */
export const DECLS = {
  layout: {
    header:
      "The diagnostics_channel / AsyncLocalStorage records' layout: the anyref\n" +
      " * type, the five tracing events (and their indices), and the field\n" +
      " * indices of the channel record, the ALS frame and the runStores body,\n" +
      " * with the body ops.",
    names: [
      "ANY_HEAP", "ANY_REF", "TRACE_EVENTS", "EV_START", "EV_END", "EV_ASYNC_START", "EV_ASYNC_END", "EV_ERROR", "CH_NAME",
      "CH_ACTIVE", "CH_SUBS", "CH_SIDS", "CH_SFNS", "FR_IDS", "FR_VALS", "B_OP", "B_TC", "B_FN", "B_CTX", "B_THIS", "B_ARGS",
      "OP_APPLY", "OP_SYNC", "OP_PROMISE", "OP_CALLBACK", "OP_WRAPPED",
    ],
  },
  "als-blocked": {
    header:
      "The libCall families a module that reaches AsyncLocalStorage refuses\n" +
      " * by name (alsBlockedFamily): their callbacks would not carry the\n" +
      " * AsyncContextFrame.",
    names: ["ALS_BLOCKED_FAMILIES", "alsBlockedFamily"],
  },
  deps: {
    header:
      "What dc.ts's DcBuilder needs from the module it builds into: DcDeps\n" +
      " * (the runtime fence, strings, the dyn vector, the exception cell, the\n" +
      " * job queues and the promise machinery).",
    names: ["DcDeps"],
  },
};

export const PARTS = {
  types: {
    header:
      "DcBuilder part: the lazily defined types: the dyn and i32 buffers, the\n" +
      " * channel record and its array, the tracing channel, the ALS frame,\n" +
      " * the runStores body, and the closure environments.",
    exportName: "dcTypesPart",
    methods: [
      "dynBufT", "dynBufRef", "i32ArrT", "i32ArrRef", "chanT", "chanRef", "chanArrT", "tcT", "tcRef", "frameT", "frameRef",
      "bodyT", "bodyRef", "voidEnv", "thunkEnv",
    ],
  },
  code: {
    header:
      "DcBuilder part: the inline code helpers: undefined and null values, a\n" +
      " * dyn value's kind, the pending exception (test, early return,\n" +
      " * snapshot and restore), vector reads and the not-a-function\n" +
      " * argument error.",
    exportName: "dcCodePart",
    methods: [
      "undef", "kindOf", "pending", "returnIfPending", "nullDyn", "newVec", "argAt", "snap", "snapRef", "restore",
      "throwNotFunctionArg", "vecOf",
    ],
  },
  call: {
    header:
      "DcBuilder part: calling dyn functions (ReflectApply and its TypeError,\n" +
      " * a plain call) and the uncaught re-raise from a nextTick job.",
    exportName: "dcCallPart",
    methods: ["applyNotFn", "apply", "callPlain", "deferUncaught"],
  },
  channels: {
    header:
      "DcBuilder part: the channel registry (lookup, channel(name),\n" +
      " * hasSubscribers, active and name, markActive / maybeMarkInactive),\n" +
      " * the copy-on-write list edits, subscribe, unsubscribe and publish.",
    exportName: "dcChannelsPart",
    methods: [
      "chansG", "nChansG", "chanAt", "lookup", "channelIdx", "hasSubscribersName", "active", "name", "markActive",
      "maybeInactive", "appendCopy", "removeCopy", "subscribe", "unsubscribe", "publish", "publishKeeping",
    ],
  },
  stores: {
    header: "DcBuilder part: a channel's bound stores: bindStore and unbindStore.",
    exportName: "dcStoresPart",
    methods: ["storeIndex", "bindStore", "unbindStore"],
  },
  "run-stores": {
    header:
      "DcBuilder part: runStores (the wrapStoreRun chain over a channel's\n" +
      " * bound stores), the innermost body's dispatch, and what the traced\n" +
      " * bodies share: a tracing event's channel, the default context and\n" +
      " * the catch path.",
    exportName: "dcRunStoresPart",
    methods: ["newBody", "runStores", "runStoresAt", "runBody", "tcCh", "defaultCtx", "catchPath"],
  },
  "trace-bodies": {
    header:
      "DcBuilder part: the traced bodies runStores runs: traceSync's,\n" +
      " * traceCallback's and its wrapped callback's, and tracePromise's with\n" +
      " * its resolve and reject handlers.",
    exportName: "dcTraceBodiesPart",
    methods: [
      "syncBody", "callbackBody", "wrappedBody", "resolvedBox", "thenableFence", "promiseBody", "tpEnv", "tpResolve",
      "tpReject",
    ],
  },
  tracing: {
    header:
      "DcBuilder part: tracing channels: their registry, tracingChannel (both\n" +
      " * forms), a channel of one event, hasSubscribers, subscribe and\n" +
      " * unsubscribe, traceSync, tracePromise, traceCallback and\n" +
      " * Channel.runStores' apply.",
    exportName: "dcTracingPart",
    methods: [
      "tcArrT", "tcsG", "nTcsG", "tcNew", "tracingChannel", "tracingChannelOf", "tcChannel", "tcHas", "tcSubscribe",
      "tcUnsubscribe", "traceSync", "tracePromise", "wrapEnv", "tcWrapped", "traceCallback", "runStoresApply",
    ],
  },
  immediate: {
    header: "DcBuilder part: setImmediate as a value, and new Promise(setImmediate).",
    exportName: "dcImmediatePart",
    methods: ["setImmediateValue", "setImmThunk", "immediatePromise"],
  },
  als: {
    header:
      "DcBuilder part: AsyncLocalStorage: the current AsyncContextFrame, a\n" +
      " * store's id, getStore, enterWith, disable, run, and the void-callback\n" +
      " * wrapper that carries the frame into a job.",
    exportName: "dcAlsPart",
    methods: ["alsCurGlobal", "alsCountG", "alsNew", "curFrame", "alsGetI", "alsEnterWithI", "alsDisableI", "alsRunI", "wrapVoid"],
  },
};

export const DETACHED_DOCS = [];

export const TEST_FILE = "packages/compiler/test/wasm-install-part-dc.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the DcBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split node:diagnostics_channel and AsyncLocalStorage\n" +
  " * builder, as its file installs them, and a real instance, whose fields\n" +
  " * must not hide them: DcBuilder (dc.ts, parts under dcb/). installPart\n" +
  " * itself: wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

const DYN_ACCESS = "packages/compiler/test/wasm-dyn-array-access.test.ts";

export const REPOINTS = [
  // dc.ts ends within the 700-line limit, so it leaves the list of files
  // still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/dc.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * interpreter, the WHATWG URL engine, the resumable-function lowering\n * and the regex compiler) and wasm-install-part-events.test.ts (the\n * node:events registry). */",
    " * interpreter, the WHATWG URL engine, the resumable-function lowering\n * and the regex compiler), wasm-install-part-events.test.ts (the\n * node:events registry) and wasm-install-part-dc.test.ts\n * (diagnostics_channel and AsyncLocalStorage). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`HostEvBuilder` (`backend/wasm/hostev.ts`, parts under `backend/wasm/hostevb/`) and\n`EventsBuilder` (`backend/wasm/events.ts`, parts under `backend/wasm/eventsb/`)\nare split the same way.\n",
    "`HostEvBuilder` (`backend/wasm/hostev.ts`, parts under `backend/wasm/hostevb/`),\n`EventsBuilder` (`backend/wasm/events.ts`, parts under `backend/wasm/eventsb/`) and\n`DcBuilder` (`backend/wasm/dc.ts`, parts under `backend/wasm/dcb/`)\nare split the same way.\n",
  ],
  // The dyn-array access scan: DcBuilder's raw reads of its own frame and
  // subscriber lists go through dynBufT, which now lives in dcb/types.ts
  // while the reads are in other parts. A part calls a method another
  // part of its class defines, so the scan reads the handle-returning
  // methods of a parts directory, and of the root file that installs its
  // parts (dc.ts for dcb/, fs.ts for fsb/, ...), as one class's; the
  // classed reads are listed under the parts that now hold them.
  [
    DYN_ACCESS,
    "  { file: \"dc.ts\", op: \"arrayGet(bufT)\", n: 2, why: \"unsubscribe/publish: a channel's subscriber list (functions, never null)\" },\n" +
      "  { file: \"dc.ts\", op: \"arrayCopy(bufT)\", n: 2, why: \"bindStore/alsEnterWith: copy-on-write of a transform or frame value list\" },\n" +
      "  { file: \"dc.ts\", op: \"arrayGet(this.dynBufT())\", n: 2, why: \"runStores/als getStore: a frame's value list, read at an index found present\" },\n",
    "  { file: \"dcb/channels.ts\", op: \"arrayGet(bufT)\", n: 2, why: \"unsubscribe/publish: a channel's subscriber list (functions, never null)\" },\n" +
      "  { file: \"dcb/stores.ts\", op: \"arrayCopy(bufT)\", n: 1, why: \"bindStore: copy-on-write of a transform list\" },\n" +
      "  { file: \"dcb/als.ts\", op: \"arrayCopy(bufT)\", n: 1, why: \"alsEnterWith: copy-on-write of a frame value list\" },\n" +
      "  { file: \"dcb/run-stores.ts\", op: \"arrayGet(this.dynBufT())\", n: 1, why: \"runStores: a frame's value list, read at an index found present\" },\n" +
      "  { file: \"dcb/als.ts\", op: \"arrayGet(this.dynBufT())\", n: 1, why: \"als getStore: a frame's value list, read at an index found present\" },\n",
  ],
  // node:path's posix, for the parts directory a root file's import names.
  [
    DYN_ACCESS,
    "import { join } from \"node:path\";\n",
    "import { join, posix } from \"node:path\";\n",
  ],
  [
    DYN_ACCESS,
    "/** Every raw slot read or run copy whose type operand is a dyn vector\n" +
      " * handle or a rebuilt dyn buffer type — directly, through a method of the\n" +
      " * file that returns one, or through a local bound to one earlier in the\n",
    "/** The methods in `text` that return a dyn vector handle or a rebuilt dyn\n" +
      " * buffer type (a one-statement body). */\n" +
      "function handleMethods(text: string): Set<string> {\n" +
      "  const methods = new Set<string>();\n" +
      "  for (const m of code(text).matchAll(/\\b(\\w+)\\(\\)(?::[^{;]*)?\\{([^{}]*)\\}/g)) {\n" +
      "    if (/\\breturn\\b|\\?\\?=/.test(m[2]!) && (REBUILT.test(m[2]!) || HANDLES.some((h) => new RegExp(`\\\\b${h}\\\\(`).test(m[2]!)))) methods.add(m[1]!);\n" +
      "  }\n" +
      "  return methods;\n" +
      "}\n" +
      "\n" +
      "/** The top-level directory of a backend file (`dcb/types.ts` → `dcb`), or\n" +
      " * null for a file at the top. */\n" +
      "function dirOf(f: string): string | null {\n" +
      "  return f.includes(\"/\") ? f.slice(0, f.indexOf(\"/\")) : null;\n" +
      "}\n" +
      "\n" +
      "/** Each `installPart(` call in a file, with the top-level directory of the\n" +
      " * module its part is imported from (`installPart(DcBuilder, dcTypesPart)`\n" +
      " * with `import { dcTypesPart } from \"./dcb/types.js\"` \u2192 `dcb`), or null\n" +
      " * for a call this cannot read: not `installPart(Class, part)`, or a part\n" +
      " * not imported from a module in a directory. */\n" +
      "function installPartCalls(file: string, text: string): { call: string; dir: string | null }[] {\n" +
      "  const t = code(text);\n" +
      "  const from = new Map<string, string>();\n" +
      "  for (const m of t.matchAll(/\\bimport\\s+(?:type\\s+)?\\{([^}]*)\\}\\s*from\\s*\"(\\.[^\"]+)\"/g)) {\n" +
      "    for (const spec of m[1]!.split(\",\")) {\n" +
      "      const local = spec.trim().split(/\\s+as\\s+/).pop()!;\n" +
      "      if (local !== \"\") from.set(local, m[2]!);\n" +
      "    }\n" +
      "  }\n" +
      "  return [...t.matchAll(/\\binstallPart\\(([^()]*)\\)?/g)].map((m) => {\n" +
      "    const part = m[0].endsWith(\")\") ? /^\\s*\\w+\\s*,\\s*(\\w+)\\s*$/.exec(m[1]!)?.[1] : undefined;\n" +
      "    const rel = part === undefined ? undefined : from.get(part);\n" +
      "    return { call: m[0], dir: rel === undefined ? null : dirOf(posix.join(posix.dirname(file), rel)) };\n" +
      "  });\n" +
      "}\n" +
      "\n" +
      "/** The parts directories of a split class's root file: the top-level\n" +
      " * directories of the modules its `installPart(Class, part)` calls take\n" +
      " * their parts from. */\n" +
      "function partDirs(file: string, text: string): Set<string> {\n" +
      "  return new Set(installPartCalls(file, text).flatMap((c) => (c.dir === null ? [] : [c.dir])));\n" +
      "}\n" +
      "\n" +
      "/** For each file, the handle-returning methods its class defines in OTHER\n" +
      " * files. A split class's parts directory (dcb/, assembler/, ...) holds one\n" +
      " * class's members, installed on one prototype, so a part calls a method\n" +
      " * another part defines: every file under a top-level directory gets that\n" +
      " * directory's methods. The class's root file (dc.ts, fs.ts, ...), which\n" +
      " * installs the parts, shares them both ways: it gets the methods of every\n" +
      " * parts directory it installs from, and they get its own. */\n" +
      "function classMethodSets(files: string[], src: Map<string, string>): Map<string, Set<string>> {\n" +
      "  const byDir = new Map<string, Set<string>>();\n" +
      "  const add = (d: string, ms: Iterable<string>): void => {\n" +
      "    const set = byDir.get(d) ?? new Set<string>();\n" +
      "    for (const m of ms) set.add(m);\n" +
      "    byDir.set(d, set);\n" +
      "  };\n" +
      "  for (const f of files) {\n" +
      "    const d = dirOf(f);\n" +
      "    if (d !== null) add(d, handleMethods(src.get(f)!));\n" +
      "  }\n" +
      "  const roots = new Map(files.map((f) => [f, partDirs(f, src.get(f)!)] as const).filter(([, ds]) => ds.size > 0));\n" +
      "  for (const [r, ds] of roots) for (const d of ds) add(d, handleMethods(src.get(r)!));\n" +
      "  const out = new Map<string, Set<string>>();\n" +
      "  for (const f of files) {\n" +
      "    const d = dirOf(f);\n" +
      "    const set = new Set(d === null ? [] : byDir.get(d));\n" +
      "    for (const rd of roots.get(f) ?? []) for (const m of byDir.get(rd)!) set.add(m);\n" +
      "    out.set(f, set);\n" +
      "  }\n" +
      "  return out;\n" +
      "}\n" +
      "\n" +
      "/** Every raw slot read or run copy whose type operand is a dyn vector\n" +
      " * handle or a rebuilt dyn buffer type — directly, through a method of the\n" +
      " * file (or one of `classMethods`, those of the other parts of its class)\n" +
      " * that returns one, or through a local bound to one earlier in the\n",
  ],
  [
    DYN_ACCESS,
    "function rawDynAccesses(file: string, text: string): string[] {\n" +
      "  const t = code(text);\n" +
      "  const lineOf = (at: number): number => t.slice(0, at).split(\"\\n\").length;\n" +
      "  const methods = new Set<string>();\n" +
      "  for (const m of t.matchAll(/\\b(\\w+)\\(\\)(?::[^{;]*)?\\{([^{}]*)\\}/g)) {\n" +
      "    if (/\\breturn\\b|\\?\\?=/.test(m[2]!) && (REBUILT.test(m[2]!) || HANDLES.some((h) => new RegExp(`\\\\b${h}\\\\(`).test(m[2]!)))) methods.add(m[1]!);\n" +
      "  }\n" +
      "  const names = [...HANDLES, ...methods];\n",
    "function rawDynAccesses(file: string, text: string, classMethods: Iterable<string> = []): string[] {\n" +
      "  const t = code(text);\n" +
      "  const lineOf = (at: number): number => t.slice(0, at).split(\"\\n\").length;\n" +
      "  const names = [...HANDLES, ...handleMethods(text), ...classMethods];\n",
  ],
  [
    DYN_ACCESS,
    "  test(\"no raw read or copy of the dyn vector's buffer outside dyn-array.ts\", () => {\n" +
      "    const hits = files.filter((f) => f !== HOME).flatMap((f) => rawDynAccesses(f, src.get(f)!));\n",
    "  test(\"no raw read or copy of the dyn vector's buffer outside dyn-array.ts\", () => {\n" +
      "    const classMethods = classMethodSets(files, src);\n" +
      "    const hits = files.filter((f) => f !== HOME).flatMap((f) => rawDynAccesses(f, src.get(f)!, classMethods.get(f)));\n",
  ],
  [
    DYN_ACCESS,
    "    expect(rawDynAccesses(\"probe.ts\", probe).map((h) => h.split(\":\")[1])).toEqual([\"3\", \"4\", \"6\", \"10\", \"16\", \"18\"]);\n",
    "    expect(rawDynAccesses(\"probe.ts\", probe).map((h) => h.split(\":\")[1])).toEqual([\"3\", \"4\", \"6\", \"10\", \"16\", \"18\"]);\n" +
      "    // A part's call of a method another part of its class defines.\n" +
      "    const other = \"private ownT(): number {\\n  return this.mb.arrayType(this.dyn.dynRef(), true);\\n}\";\n" +
      "    const part = \"const t = this.ownT();\\nc.arrayGet(t);\\nc.arrayCopy(this.ownT(), this.ownT());\";\n" +
      "    expect(rawDynAccesses(\"p/a.ts\", part)).toEqual([]);\n" +
      "    expect(rawDynAccesses(\"p/a.ts\", part, handleMethods(other)).map((h) => h.split(\":\")[1])).toEqual([\"2\", \"3\"]);\n" +
      "    // The class's root file, which installs the parts, calls a method a\n" +
      "    // part defines, and a part calls one the root defines.\n" +
      "    const root = [\n" +
      "      'import { pPart } from \"./p/b.js\";',\n" +
      "      \"installPart(PBuilder, pPart);\",\n" +
      "      \"const t = this.ownT();\",\n" +
      "      \"c.arrayGet(t);\",\n" +
      "      \"c.arrayCopy(this.ownT(), this.ownT());\",\n" +
      "    ].join(\"\\n\");\n" +
      "    const rootT = \"private rootT(): number {\\n  return this.mb.arrayType(this.dyn.dynRef(), true);\\n}\";\n" +
      "    const tree = new Map([\n" +
      "      [\"p/a.ts\", \"c.arrayGet(this.rootT());\"],\n" +
      "      [\"p/b.ts\", other],\n" +
      "      [\"r.ts\", `${root}\\n${rootT}`],\n" +
      "      [\"s.ts\", part],\n" +
      "    ]);\n" +
      "    const sets = classMethodSets([...tree.keys()], tree);\n" +
      "    const at = (f: string): string[] => rawDynAccesses(f, tree.get(f)!, sets.get(f)).map((h) => h.split(\":\")[1]!);\n" +
      "    expect(at(\"r.ts\")).toEqual([\"4\", \"5\"]);\n" +
      "    expect(at(\"p/a.ts\")).toEqual([\"1\"]);\n" +
      "    // A top-level file that installs nothing from p/ does not get its methods.\n" +
      "    expect(at(\"s.ts\")).toEqual([]);\n",
  ],
  // Every installPart call is one partDirs reads.
  [
    DYN_ACCESS,
    "  test(\"the scan catches a raw read when there is one\", () => {\n",
    "  // partDirs pairs a split class's root file with its parts directories\n" +
      "  // by reading its installPart calls: a call in a form it cannot read\n" +
      "  // would unpair them silently, and the scan above would miss reads.\n" +
      "  test(\"every installPart call in the backend names a part from a parts directory\", () => {\n" +
      "    const calls = files\n" +
      "      .filter((f) => f !== \"assembler/install-part.ts\")\n" +
      "      .flatMap((f) => installPartCalls(f, src.get(f)!).map((c) => ({ f, ...c })));\n" +
      "    expect(calls.length).toBeGreaterThan(0);\n" +
      "    expect(calls.filter((c) => c.dir === null).map((c) => `${c.f}: ${c.call}`)).toEqual([]);\n" +
      "  });\n" +
      "\n" +
      "  test(\"the scan catches a raw read when there is one\", () => {\n",
  ],
];

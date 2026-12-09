/* Unit EV1's modules of events.ts's top-level declarations
 * (eventsb/layout.ts, eventsb/deps.ts), EventsBuilder's parts (eventsb/)
 * and its bookkeeping repoints; tools/split/ev1-events.mjs runs them. */
export const DECLS = {
  layout: {
    header:
      "The node:events registry's struct layout: the eq heap type, the field\n" +
      " * indices of the registry, the general and 'error' bucket and entry\n" +
      " * families and the dynamic-mode listener env, and the emitter root\n" +
      " * struct's injected prefix fields.",
    names: [
      "EQ_HEAP", "EQ_REF", "REG_HEAD", "REG_ERRBUCKET", "REG_MAX", "REG_SHAPE", "REG_SEQ", "BUCKETERR_EHEAD",
      "BUCKETERR_ETAIL", "BUCKETERR_N", "BUCKETERR_WARNED", "BUCKETERR_SEQ", "BUCKETERR_RESERVED", "ENTRYERR_CLOS",
      "ENTRYERR_THUNK", "ENTRYERR_ORIG", "ENTRYERR_ONCE", "ENTRYERR_FIRED", "ENTRYERR_NEXT", "BUCKET_NAME",
      "BUCKET_EHEAD", "BUCKET_ETAIL", "BUCKET_N", "BUCKET_WARNED", "BUCKET_NEXT", "BUCKET_SEQ", "BUCKET_RESERVED",
      "ENTRY_CLOS", "ENTRY_THUNK", "ENTRY_ORIG", "ENTRY_ONCE", "ENTRY_FIRED", "ENTRY_NEXT", "LENV_FN", "LENV_SELF",
      "EMITTER_REG", "EMITTER_NAME", "EMITTER_PREFIX_FIELDS",
    ],
  },
  deps: {
    header:
      "What events.ts's EventsBuilder needs from the module it builds into:\n" +
      " * EventsDeps (the runtime fence, the emitter's strings, closures, dyn\n" +
      " * values and errors).",
    names: ["EventsDeps"],
  },
};

export const PARTS = {
  types: {
    header:
      "EventsBuilder part: the build-once memo (cached and its recursive\n" +
      " * twin) and the registry's lazily defined types: the general entry and\n" +
      " * bucket, the 'error' family's thunk signature, entry and bucket, and\n" +
      " * the registry itself.",
    exportName: "evTypesPart",
    methods: [
      "cached", "cachedRecursive", "entryT", "entryRef", "bucketT", "bucketRef", "errThunkSig", "entryErrT", "entryErrRef",
      "bucketErrT", "bucketErrRef", "regT", "regRef",
    ],
  },
  registry: {
    header:
      "EventsBuilder part: the registry and its general buckets: the lazily\n" +
      " * allocated registry, the insertion-sequence stamp, and a bucket's\n" +
      " * lookup, find-or-create and drop.",
    exportName: "evRegistryPart",
    methods: ["regEnsure", "nextSeq", "bucketFind", "bucketEnsure", "bucketDrop"],
  },
  add: {
    header:
      "EventsBuilder part: adding a listener to the general family: the meta\n" +
      " * events ('newListener' / 'removeListener'), the dynamic-mode listener\n" +
      " * env and its thunk, the leak warning's named stop and the append.",
    exportName: "evAddPart",
    methods: ["fireMetaHelper", "listenerEnvT", "listenerEnvThunk", "leakStop", "entryAppend"],
  },
  emit: {
    header: "EventsBuilder part: emit's snapshot dispatch over the general family.",
    exportName: "evEmitPart",
    methods: ["emitDispatch"],
  },
  introspection: {
    header:
      "EventsBuilder part: reading the general family: listenerCount (both\n" +
      " * forms), an entry's identity, listeners() / rawListeners() and their\n" +
      " * declared-prefix cascade, and eventNames().",
    exportName: "evIntrospectionPart",
    methods: ["countOf", "entryIdentity", "listenersOf", "emitListenerAdapterCascade", "countFnOf", "namesArr"],
  },
  remove: {
    header:
      "EventsBuilder part: removing from the general family: one entry's\n" +
      " * unlink, off / removeListener, the live-list presence check and\n" +
      " * removeAllListeners (named, with its meta-aware ordering, and whole).",
    exportName: "evRemovePart",
    methods: ["unlinkEntry", "removeLast", "entryPresent", "removeAllNamedMeta", "removeAllNamed", "removeAllWhole"],
  },
  "error-bucket": {
    header:
      "EventsBuilder part: the 'error' event's dedicated bucket: its lazy\n" +
      " * creation, an entry's append and identity, and one entry's unlink.",
    exportName: "evErrorBucketPart",
    methods: ["errBucketEnsure", "errEntryAppend", "errEntryIdentity", "errUnlinkEntry"],
  },
  "error-ops": {
    header:
      "EventsBuilder part: the 'error' event's operations: whether it has a\n" +
      " * listener, its dispatch, removeAllListeners('error'), listenerCount\n" +
      " * (both forms) and off('error', cb).",
    exportName: "evErrorOpsPart",
    methods: ["hasErrorListeners", "errDispatch", "errRemoveAll", "errCountOf", "errCountFnOf", "errRemoveLast"],
  },
  "max-listeners": {
    header:
      "EventsBuilder part: the maxListeners surface: the process-wide\n" +
      " * default, the range check's throw, and the getters and setters of\n" +
      " * the default and the per-instance cap.",
    exportName: "evMaxListenersPart",
    methods: [
      "defaultMaxGlobal", "throwOutOfRange", "getDefaultMax", "getMaxOf", "setMaxOf", "setDefaultMax", "setDefaultMaxNamed",
    ],
  },
};

// The maxListeners section comment leads the field defaultMaxG (which
// stays in the class) but documents the methods; it goes with the first
// of them.
export const DETACHED_DOCS = [{ in: "defaultMaxG", startsWith: "/* ── maxListeners", to: "defaultMaxGlobal" }];

export const TEST_FILE = "packages/compiler/test/wasm-install-part-events.test.ts";

// The new test file's text before the parts are listed (the run then adds
// the EventsBuilder import and its describe block).
export const TEST_FILE_HEAD =
  "/* The parts of the split node:events builder, as its file installs\n" +
  " * them, and a real instance, whose fields must not hide them:\n" +
  " * EventsBuilder (events.ts, parts under eventsb/). installPart itself:\n" +
  " * wasm-install-part.test.ts. */\n" +
  'import { describe, expect, test } from "vitest";\n' +
  'import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";\n';

export const REPOINTS = [
  // events.ts ends within the 700-line limit, so it leaves the list of
  // files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/events.ts",\n', ""],
  // Where each split class's parts are checked.
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * Node library modules) and wasm-install-part-engines.test.ts (the regex\n * interpreter, the WHATWG URL engine, the resumable-function lowering\n * and the regex compiler). */",
    " * Node library modules), wasm-install-part-engines.test.ts (the regex\n * interpreter, the WHATWG URL engine, the resumable-function lowering\n * and the regex compiler) and wasm-install-part-events.test.ts (the\n * node:events registry). */",
  ],
  // The list of split classes.
  [
    "AGENTS.md",
    "`RegexCompilerBuilder` (`backend/wasm/regex-compiler.ts`, parts under `backend/wasm/rxc/`) and\n`HostEvBuilder` (`backend/wasm/hostev.ts`, parts under `backend/wasm/hostevb/`)\nare split the same way.\n",
    "`RegexCompilerBuilder` (`backend/wasm/regex-compiler.ts`, parts under `backend/wasm/rxc/`),\n`HostEvBuilder` (`backend/wasm/hostev.ts`, parts under `backend/wasm/hostevb/`) and\n`EventsBuilder` (`backend/wasm/events.ts`, parts under `backend/wasm/eventsb/`)\nare split the same way.\n",
  ],
];

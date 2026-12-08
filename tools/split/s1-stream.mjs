#!/usr/bin/env node
/* Unit S1: backend/wasm/stream.ts (8,877 lines, almost all of it class
 * StreamBuilder, node:stream's Readable/Writable/Duplex machinery over
 * WasmGC) is split into parts under backend/wasm/streamb/, the
 * partial-class pattern of the Assembler, DynBuilder and ObjModel splits
 * (assembler/install-part.ts). Three steps, each refusing before it writes:
 *
 *   1. stream.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): the stream state struct's field
 *      indices to streamb/state.ts, the other struct layouts, tick op
 *      codes and encodings to streamb/layout.ts, and the StreamDeps
 *      interface to streamb/deps.ts. A part cannot import a value from
 *      stream.ts (stream.ts imports the parts: a cycle), so the consts the
 *      methods read must live elsewhere first. Every importer of a moved
 *      name imports it from its new module.
 *   2. StreamBuilder's two statics (Readable.from's closure field indices)
 *      become exported module-level consts in streamb/from-array-fields.ts
 *      (lib/statics-to-module.mjs): every `StreamBuilder.X` becomes the
 *      bare `X`. The PASS 2 section header above them stays in stream.ts
 *      (keepLead `upTo`) and then leads fromArrClosT into its part.
 *   3. The methods move into parts (lib/method-move-unit.mjs with
 *      StreamBuilder's host and `init`, its first unit): `private` comes
 *      off what stays, the parts are installed after the class and listed
 *      in wasm-install-part.test.ts, with the check that a real
 *      StreamBuilder has no field hiding a part method. finCleanupStruct's
 *      doc comment, which sits on the two fields declared just above it,
 *      moves with the method (detachedDocs).
 *
 * What stays in stream.ts: its header (the design of the stream port),
 * the fields and the constructor (a part carries methods only), and the
 * installPart calls.
 *
 * Comments elsewhere that name stream.ts for a moved method or
 * declaration are repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/s1-stream.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { staticsToModules } from "./lib/statics-to-module.mjs";
import { PARTS, REPOINTS } from "./s1-stream-parts.mjs";

const TAG = "s1";
const HOST = {
  src: join(WASM, "stream.ts"),
  out: join(WASM, "streamb"),
  className: "StreamBuilder",
  listStart: "  const streamParts: [string, object][] = [\n",
};

const RS = [
  "STREAM_STATE", "RS_HWM", "RS_LENGTH", "RS_HEAD", "RS_TAIL", "RS_FLOWING", "RS_READING", "RS_SYNC", "RS_ENDED",
  "RS_END_EMITTED", "RS_END_SCHEDULED", "RS_NEED_READABLE", "RS_EMITTED_READABLE", "RS_RESUME_SCHEDULED",
  "RS_DESTROYED", "RS_ERROR", "RS_EMIT_CLOSE", "RS_AUTO_DESTROY", "RS_READ_CLOS", "RS_READ_THUNK",
  "RS_READABLE_LISTENING", "RS_READING_MORE", "RS_ENCODING", "RS_DEC_PENDING", "RS_PUSH_ENC", "RS_WAITER",
  "RS_CONSUMER_KIND", "RS_CONSUMER_PROMISE", "RS_CONSUMER_ACC", "RS_OBJECT_MODE", "RS_CHECKING_WAITER",
  "RS_CLOSE_EMITTED", "RS_FIELD_COUNT",
];
const WS = [
  "WS_HWM", "WS_LENGTH", "WS_HEAD", "WS_TAIL", "WS_CORKED", "WS_WRITING", "WS_SYNC", "WS_ENDING", "WS_ENDED",
  "WS_FINISHED", "WS_NEED_DRAIN", "WS_PREFINISHED", "WS_WRITE_CLOS", "WS_WRITE_THUNK", "WS_FINAL_CLOS",
  "WS_FINAL_THUNK", "WS_END_CLOS", "RS_DESTROY_CLOS", "RS_DESTROY_THUNK", "WS_DISCARDED", "WS_DESTROY_SYNC",
  "RS_PIPE_DEST", "RS_PIPE_ONDATA", "RS_PIPE_ONDRAIN", "RS_PIPE_ONEND", "WS_ALLOW_HALF_OPEN", "WS_DUPLEX_SHAPED",
  "RS_SIDES", "FIN_HEAD", "WS_SYNC_ERRORED", "RS_ERROR_ABORT_SILENT", "WS_FIELD_COUNT",
];

const DECLS = {
  state: {
    header:
      "The stream state struct's field indices: `$w.rs.state`'s readable\n" +
      " * side (RS_*), then the writable side and the fields every later pass\n" +
      " * appended (WS_*, the destroy, pipe and finished() slots). What\n" +
      " * stream.ts's StreamBuilder, its parts (streamb/) and the Assembler's\n" +
      " * stream parts that build or read a stream share.",
    names: [...RS, ...WS],
  },
  layout: {
    header:
      "The stream runtime's other layouts: the eq heap type, finished()'s\n" +
      " * sides and kinds and its entry's fields, pipeline()'s context, the\n" +
      " * write request, stream/consumers' kinds, the encodings, the chunk,\n" +
      " * tick and write-completion nodes, the tick op codes, and the $bytes\n" +
      " * and pipe-closure fields. What stream.ts's StreamBuilder, its parts\n" +
      " * (streamb/) and the modules that build streams share.",
    names: [
      "EQ_HEAP", "EQ_REF", "FIN_SIDE_R", "FIN_SIDE_W", "FIN_SIDE_RW", "FIN_SIDE_UNSET", "FIN_KIND_CB", "FIN_KIND_DYN",
      "FIN_KIND_PROMISE", "FIN_KIND_PIPELINE", "FE_NEXT", "FE_KIND", "FE_CLOS", "FE_THUNK", "FE_ROLE", "PCTX_N",
      "PCTX_CLOSED_COUNT", "PCTX_ERRORSET", "PCTX_ERROR_IS_PLACEHOLDER", "PCTX_ERROR", "PCTX_FINAL_KIND",
      "PCTX_FINAL_CLOS", "PCTX_FINAL_THUNK", "PCTX_STAGES", "WREQ_BYTES", "WREQ_CB_CLOS", "WREQ_NEXT", "SC_KIND_TEXT",
      "SC_KIND_BUFFER", "SC_KIND_JSON", "ENC_NAMES", "encTagOf", "CHUNK_BYTES", "CHUNK_OFF", "CHUNK_NEXT", "RT_ROOT",
      "RT_OP", "RT_NEXT", "PT_CTX", "PT_NEXT", "WCT_ROOT", "WCT_ERR", "WCT_CB_CLOS", "WCT_NEXT", "OP_READABLE",
      "OP_RESUME", "OP_END", "OP_ERROR", "OP_CLOSE", "OP_READMORE", "OP_PRIME_READ", "OP_DRAIN", "OP_FINISH",
      "OP_FIRE_DISCARDED", "OP_AUTO_END", "OP_FIN", "BYTES_STORAGE", "BYTES_OFF", "BYTES_LEN", "PIPE_SRC", "PIPE_DST",
    ],
  },
  deps: {
    header:
      "What stream.ts's StreamBuilder needs from the module it builds into:\n" +
      " * StreamDeps (the emitter's types, helpers and the surfaces of\n" +
      " * events.ts, dyn.ts and nexttick.ts it calls).",
    names: ["StreamDeps"],
  },
};

const STATICS = {
  modules: {
    "from-array-fields": {
      header:
        "Readable.from(array)'s closure (`$w.rs.fromArrClos`) field indices,\n" +
        " * which StreamBuilder's from-array part (streamb/from-array.ts) reads.",
      names: ["FAC_VEC", "FAC_IDX"],
    },
  },
  keepLead: [
    // The PASS 2 section header over Readable.from: it stays and leads
    // fromArrClosT into its part.
    { name: "FAC_VEC", upTo: "// %w.rs.fromArrClos's field indices" },
  ],
};

const TEST_BLOCK = `describe("the StreamBuilder's parts", () => {
  const streamParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts stream.ts installs", () => {
    const listed = streamParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(StreamBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on StreamBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of streamParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(StreamBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a StreamBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof StreamBuilder>[0];
    const deps = {} as ConstructorParameters<typeof StreamBuilder>[1];
    const sb = new StreamBuilder(mb, deps);
    const names = installedPartMethods(StreamBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(sb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(sb, "fns")).toBe(true);
    expect(Object.hasOwn(sb, "finCleanupStructField")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* StreamBuilder's methods that live in part files (streamb/, assembler/install-part.ts). */",
  testImports: ['import { StreamBuilder } from "../src/backend/wasm/stream.js";'],
  testBlock: TEST_BLOCK,
};

const DETACHED_DOCS = [
  // finCleanupStruct's doc sits on the two fields declared above it.
  { in: "finCleanupStructField", startsWith: "/** finished()'s own return value", to: "finCleanupStruct" },
];

// The three steps; if a later one refuses, the files the earlier ones
// wrote get their text back and the modules they created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  created.push(...staticsToModules({ tag: TAG, host: HOST, ...STATICS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, detachedDocs: DETACHED_DOCS, repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

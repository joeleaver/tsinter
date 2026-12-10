/* Unit LE1's comment repoints (tools/split/le1-lower-emitter.mjs): [file,
 * exact text, replacement]. Each text must occur exactly once. A comment
 * that named lower-emitter.ts names the module now holding the code it
 * means (`events/<module>.ts` from inside frontend/lowering/,
 * `lowering/events/<module>.ts` from elsewhere), or the `events/`
 * directory when it means the whole spoke. A comment that named a line
 * of lower-emitter.ts names the module and the function instead. Dated
 * design docs and earlier units' codemods are left as written. */
const LOWERING = "packages/compiler/src/frontend/lowering";
const BACKEND = "packages/compiler/src/backend/wasm";
const EVDYN = `${BACKEND}/assembler/libcall-node/events-dyn.ts`;
const EVLIB = `${BACKEND}/assembler/libcall-node/events-lib-call.ts`;
const DIFF = "tests/harness/wasm-differential.test.ts";

export const REPOINTS = [
  ["SEMANTICS.md", "lower-emitter.ts's own header) rather than merely computing an equal",
    "lowering/events/methods.ts's lowerEmitterMethodCall) rather than merely computing an equal"],
  ["SEMANTICS.md", "(lower-emitter.ts), so the two halves compose to cover this entry's",
    "(lowering/events/methods.ts), so the two halves compose to cover this entry's"],
  ["SEMANTICS.md", "class family uses dynamic event names (lower-emitter.ts's family rule)",
    "class family uses dynamic event names (lowering/events/dynamic.ts's family rule)"],
  [`${BACKEND}/events.ts`, " * (lower-emitter.ts) enforce byte-exact typeEquals between a listener's",
    " * (lowering/events/) enforce byte-exact typeEquals between a listener's"],
  [EVDYN, "— lower-emitter.\n      // ts:356's own stream-'data' special case",
    "— lowering/events/\n      // listeners.ts's own stream-'data' special case"],
  [EVDYN, "a strLit — lower-emitter.ts's `lowerDynListenerCall` compiles",
    "a strLit — lowering/events/listeners.ts's `lowerDynListenerCall` compiles"],
  [EVDYN, "/* ── DYNAMIC-MODE EMITTERS (lower-emitter.ts's family rule) ───────",
    "/* ── DYNAMIC-MODE EMITTERS (lowering/events/dynamic.ts's family rule) ───────"],
  [EVDYN, "The lifted helpers (lower-emitter.ts) already ran checkListener",
    "The lifted helpers (lowering/events/dynamic.ts) already ran checkListener"],
  [`${BACKEND}/assembler/expr/libcall/errors-regex.ts`, "// lower-emitter.ts's EventEmitter target-type check are both",
    "// lowering/events/methods.ts's EventEmitter target-type check are both"],
  [`${BACKEND}/eventsb/deps.ts`, "/** DYNAMIC-MODE EMITTERS (lower-emitter.ts's family rule): the dyn",
    "/** DYNAMIC-MODE EMITTERS (lowering/events/dynamic.ts's family rule): the dyn"],
  [`${BACKEND}/eventsb/introspection.ts`, "lower-emitter.ts's own header: \"Both members answer the ORIGINALS\")",
    "lowering/events/methods.ts's own comment: \"Both members answer the ORIGINALS\")"],
  [`${BACKEND}/eventsb/add.ts`, "(lower-emitter.ts's own fence).",
    "(lowering/events/listeners.ts's own fence)."],
  [`${BACKEND}/eventsb/add.ts`, "/* ── dynamic-mode listeners (lower-emitter.ts's family rule) ────────── */",
    "/* ── dynamic-mode listeners (lowering/events/dynamic.ts's family rule) ────────── */"],
  [EVLIB, "// emitter.onData: lower-emitter.ts's OWN special case for a",
    "// emitter.onData: lowering/events/methods.ts's OWN special case for a"],
  [EVLIB, "* lower-emitter.ts's own header: BOTH members lower to this ONE",
    "* lowering/events/methods.ts's own comment: BOTH members lower to this ONE"],
  ["packages/compiler/src/ir/nodes/lib-fn/emitter-stream.ts", "/** Dynamic-mode emitters (lower-emitter.ts's family rule): one general",
    "/** Dynamic-mode emitters (lowering/events/dynamic.ts's family rule): one general"],
  [`${LOWERING}/lowerer.ts`, "(`%C.emit:<event>` — lower-emitter.ts's\n",
    "(`%C.emit:<event>` — events/emit-overrides.ts's\n"],
  [`${LOWERING}/classes/builtin-bases.ts`, "   * lower-emitter.ts, and user classes extend it like any base (the",
    "   * events/, and user classes extend it like any base (the"],
  [`${LOWERING}/classes/builtin-bases.ts`, "lower through lower-emitter.ts. */",
    "lower through events/. */"],
  [`${LOWERING}/classes/class-info.ts`, "(on/emit/...) lowers through lower-emitter.ts over any class rooted",
    "(on/emit/...) lowers through events/ over any class rooted"],
  [`${LOWERING}/classes/class-info.ts`, "(lower-emitter.ts's emit-overrides block has the whole story)",
    "(events/emit-overrides.ts's emit-overrides block has the whole story)"],
  [`${LOWERING}/classes/shape-inner.ts`, "// (lower-emitter.ts's emit-overrides block).",
    "// (events/emit-overrides.ts's emit-overrides block)."],
  [`${LOWERING}/stream/shared.ts`, " * lower-emitter.ts): construction of the five runtime stream classes",
    " * events/): construction of the five runtime stream classes"],
  ["packages/compiler/test/wasm-emitter-dynamic.test.ts", "emitted arguments boxed (lower-emitter.ts's\n",
    "emitted arguments boxed (lowering/events/dynamic.ts's\n"],
  ["packages/compiler/test/wasm-dyn-specifictype.test.ts", "named claim) and lower-emitter.ts's EventEmitter.setMaxListeners",
    "named claim) and lowering/events/methods.ts's EventEmitter.setMaxListeners"],
  [DIFF, "// listeners()/rawListeners(): lower-emitter.ts ALREADY unifies both",
    "// listeners()/rawListeners(): lowering/events/methods.ts ALREADY unifies both"],
  [DIFF, "// alongside the renderer: lower-emitter.ts's EventEmitter.",
    "// alongside the renderer: lowering/events/methods.ts's EventEmitter."],
  [DIFF, "RESOLVED for THIS lane: lower-emitter.ts now excludes a",
    "RESOLVED for THIS lane: lowering/events/methods.ts now excludes a"],
];

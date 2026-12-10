/* Unit LS1's module table (tools/split/ls1-lower-stream.mjs): each module
 * of frontend/lowering/stream/ (no extension) → its header comment and
 * the top-level declarations of lower-stream.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. The original file's
 * header (the spoke's design) heads shared.ts, the spoke's shared tables. */
export const MODULES = {
  "shared": {
    header:
      "The node:stream lowering (the spoke-module pattern, like\n" +
      " * lower-emitter.ts): construction of the five runtime stream classes\n" +
      " * (`new Readable({ read() {} })` et al — the OPTIONS-OBJECT form), user\n" +
      " * subclasses (`class My extends Readable { _read() {...} }` — the\n" +
      " * underscore-override form: super(options) lowers to a stream.init\n" +
      " * libCall over the already-allocated subclass struct, and overridden\n" +
      " * underscore methods bind as compiler-synthesized wrapper closures that\n" +
      " * dispatch through the vtable, so a further-derived override wins even\n" +
      " * under an inherited constructor), the stream method surface\n" +
      " * (push/read/pause/resume/pipe/write/end/destroy/...) on stream-rooted\n" +
      " * receivers, the readableEnded-family property reads, and the per-base\n" +
      " * FORCED event tuples the emitter spoke consults ('data' is one Buffer,\n" +
      " * 'pipe'/'unpipe' one Readable, the lifecycle events empty — runtime-\n" +
      " * emitted payloads must be typed without colliding with user events of\n" +
      " * the same names on plain emitters; the 'error' forced-tuple precedent,\n" +
      " * scoped per runtime base).\n" +
      " *\n" +
      " * THE TYPING STANCE. Chunks are BYTES: 'data' delivers Buffers, read()\n" +
      " * answers `Buffer | null`, and push/write accept a Buffer or a utf8\n" +
      " * string (converted at the call, Node's decodeStrings default).\n" +
      " * objectMode, setEncoding, and non-utf8 encodings have no static story\n" +
      " * yet and fence with their own words. Option callbacks (`read`, `write`,\n" +
      " * `final`, `destroy`, `transform`, `flush`) lower as closures with a\n" +
      " * LEADING `this` parameter — Node binds `this` to the stream when it\n" +
      " * calls them, so method-shorthand bodies (`read() { this.push(...) }`)\n" +
      " * resolve `this` to that parameter; the runtime passes the stream through\n" +
      " * compiler-emitted invoke adapters. A callback may declare any PREFIX of\n" +
      " * its Node signature (the emitter listener rule).\n" +
      " *\n" +
      " * This module: the stream hierarchy and member tables the rest of the\n" +
      " * lowerer consults (streamSidesOf, the method/property/underscore-method\n" +
      " * sets, streamCtorShape, the forced event tuples) and the spoke's IR\n" +
      " * literal shorthand; the rest of the spoke is the other modules of this\n" +
      " * directory.",
    decls: [
      "BYTES", "streamSidesOf", "STREAM_API_MEMBERS", "STREAM_PROP_MEMBERS", "UNDERSCORE_METHODS",
      "streamCtorShape", "streamForcedTuple", "strLit", "boolLit", "f64Lit",
    ],
  },
  "callbacks": {
    header:
      "The stream option callbacks: inline callbacks lowered as closures with\n" +
      " * a leading `this` (lowerStreamCallback), callback values adapted through\n" +
      " * the checked-dynamic boundary (lowerStreamCallbackValue), the Node\n" +
      " * parameter tuples both are checked against (cbTuples), and the\n" +
      " * island-parameter rule (markIslandParamsDyn).",
    decls: ["lowerStreamCallback", "cbTuples", "unionOf", "errorOrNull", "lowerStreamCallbackValue", "markIslandParamsDyn"],
  },
  "construct": {
    header:
      "Stream construction (`new Readable({ ... })`, the OPTIONS-OBJECT form):\n" +
      " * following the options argument to its literal (followOptionsArg), the\n" +
      " * static option walk (parseStreamOptions), the checked-dynamic options\n" +
      " * value (dynOptionsValue), and lowerStreamNew.",
    decls: [
      "StreamOptions", "propMutatedSymbols", "followOptionsArg", "dynOptionsValue", "parseStreamOptions",
      "streamCtorArgs", "lowerStreamNew",
    ],
  },
  "subclass": {
    header:
      "User stream subclasses (`class My extends Readable`, the underscore-\n" +
      " * override form): the synthesized underscore-method wrapper closures\n" +
      " * (streamMethodWrapper), super(options) (lowerStreamSuperCall), and the\n" +
      " * underscore-method assignment surface (lowerStreamUnderscoreAssign).",
    decls: ["streamMethodWrapper", "lowerStreamSuperCall", "lowerStreamUnderscoreAssign"],
  },
  "module-calls": {
    header:
      "The stream statics and module functions: Readable.from and the stream\n" +
      " * class aliases (lowerStreamStaticCall, streamClassAliasDecl), and\n" +
      " * finished/pipeline in their callback forms (lowerStreamModuleCall,\n" +
      " * with its stage-argument ladders and completion callbacks).",
    decls: [
      "lowerStreamStaticCall", "streamClassAliasDecl", "PIPELINE_STAGE_EXPECTED", "lowerStreamArg",
      "StreamArgTypeThrow", "lowerEosCallback", "lowerStreamModuleCall",
    ],
  },
  "methods": {
    header:
      "The stream method surface on stream-rooted receivers\n" +
      " * (push/read/pause/resume/pipe/write/end/destroy/...):\n" +
      " * lowerStreamMethodCall and its utf8-encoding fence.",
    decls: ["checkUtf8Encoding", "lowerStreamMethodCall"],
  },
  "properties": {
    header:
      "The stream property reads: the internal-state surface\n" +
      " * (_readableState/_writableState, lowerStreamStateProperty) and the\n" +
      " * readableEnded-family properties (lowerStreamProperty).",
    decls: [
      "RS_BOOL_PROPS", "RS_NUM_PROPS", "WS_BOOL_PROPS", "WS_NUM_PROPS", "lowerStreamStateProperty",
      "READABLE_BOOL_PROPS", "WRITABLE_BOOL_PROPS", "SHARED_BOOL_PROPS", "READABLE_NUM_PROPS",
      "WRITABLE_NUM_PROPS", "lowerStreamProperty",
    ],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, lowerStreamMethodCall, is 367 lines). */
export const OVERSIZE_REASONS = {};

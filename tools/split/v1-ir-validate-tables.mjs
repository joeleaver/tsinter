/* Unit V1's tables (tools/split/v1-ir-validate.mjs): the context, the
 * segments cut out of validateFunction's closures, LIB_FN_SIGS's parts,
 * and the modules of ir/validate/. Segments and parts are named by their
 * first (and last) label or key, never by line, so a clause or entry added
 * inside a run joins that run. */

/* validateFunction's context (lib/closure-switch.mjs). Member types that
 * no host parameter annotation gives; typecheck proves each. */
export const CTX = {
  name: "cx",
  type: "CheckCx",
  doc:
    "What the check segments (ir/validate/expr-*.ts, libcall-*.ts, stmt-*.ts)\n" +
    "read of validateFunction's parameters and bindings: one per function\n" +
    "validated, built once every binding it lists holds its final value (none\n" +
    "is ever reassigned).",
  comment: "Everything the check segments read of this function's bindings (CheckCx).",
  types: {
    undefSlots: "boolean",
    locals: 'Map<string, IrFunction["locals"][number]>',
    err: "(message: string, loc: SrcLoc) => number",
    isStrictSubclass: "(sub: string, sup: string) => boolean",
    hierarchy: "Set<string>",
    expectType: "(expr: IrExpr, want: IrType, what: string) => void",
    checkTruthyUnion: "(unionId: string, loc: SrcLoc) => void",
    activeChains: "Map<string, IrType>",
    checkExpr: "(e: IrExpr) => void",
    checkStmt: "(s: IrStmt) => void",
    checkStmts: "(stmts: IrStmt[]) => void",
    checkLoopBody: "(stmts: IrStmt[], labels: string[] | undefined) => void",
  },
};

const SIG_TYPE = "{ argTypes: (IrType | null)[]; result: IrType }";

export const CLOSURES = [
  {
    name: "checkExpr",
    segments: [
      { name: "checkOperatorExprs", from: "numLit", to: "ternary",
        doc: "checkExpr's literals, locals and operators (numLit … ternary)." },
      { name: "checkChainStringExprs", from: "optChain", to: "arrayGet",
        doc: "checkExpr's optional chains, defaults, strings, regexes and arrays\n(optChain … arrayGet)." },
      { name: "checkCollectionExprs", from: "bytesNew", to: "setIntrinsic",
        doc: "checkExpr's bytes, array intrinsics, maps and sets (bytesNew … setIntrinsic)." },
      { name: "checkCallClassExprs", from: "call", to: "virtualCall",
        doc: "checkExpr's calls, closures and classes (call … virtualCall)." },
      { name: "checkRecordDynUnionExprs", from: "recordLit", to: "intrinsic",
        doc: "checkExpr's records, dynamic values, caught values, unions and\nintrinsics (recordLit … intrinsic)." },
      {
        name: "checkLibCallExpr", from: "libCall", to: "libCall",
        doc: "checkExpr's libCall: arity and argument types against LIB_FN_SIGS, then\nthe per-function checks (the libcall-*.ts chain segments), then the result.",
        chain: {
          label: "libCall",
          prop: "fn",
          types: { sig: SIG_TYPE, variadic: "boolean" },
          segments: [
            { name: "checkLibCallArgsHttp", from: "console.call",
              doc: "libCall's chain from console.call: variadic arguments, and the interned\nresult and callback types of process, http, net and tls functions." },
            { name: "checkLibCallServersFs", from: "net.createServerCb",
              doc: "libCall's chain from net.createServerCb: server, dgram and dns callbacks,\naddresses, and fs/os/qs index-signature results." },
            { name: "checkLibCallChildErrors", from: "child.onExit",
              doc: "libCall's chain from child.onExit: child processes, exit hooks, url and\nsearch params, symbols, island casts, bytes, errors, classes and assert." },
            { name: "checkLibCallStreams", from: "readable.",
              doc: "libCall's chain from the stream functions: streams, emitters, error\nconstructors and file handles." },
          ],
        },
      },
      { name: "checkAsyncJsExprs", from: "jsonStringify", to: "jsBridgePromise",
        doc: "checkExpr's JSON, dynamic checks, async/generator expressions, promises\nand JS-island bridges (jsonStringify … jsBridgePromise)." },
    ],
  },
  {
    name: "checkStmt",
    segments: [
      { name: "checkStoreStmts", from: "arraySet", to: "recordKeySet",
        doc: "checkStmt's stores into arrays, bytes, fields and records (arraySet …\nrecordKeySet)." },
    ],
  },
];

/* LIB_FN_SIGS's parts (lib/table-parts.mjs), each from its first key. */
export const SIG_PARTS = [
  { file: "lib-fn-sigs-basics", exportName: "LIB_FN_SIGS_BASICS", from: "island.eval", spreadBy: "ir/validate/sigs.ts",
    header: "LIB_FN_SIGS, part 1: islands, JSON, dynamic values, timers, process, fs,\n * path, os, math, numbers, symbols, bigint, URLs and crypto." },
  { file: "lib-fn-sigs-net", exportName: "LIB_FN_SIGS_NET", from: "cp.spawnSync", spreadBy: "ir/validate/sigs.ts",
    header: "LIB_FN_SIGS, part 2: child processes, net, dgram, dns, test, http, tls,\n * https and http2." },
  { file: "lib-fn-sigs-objects", exportName: "LIB_FN_SIGS_OBJECTS", from: "crypto.randomUUID", spreadBy: "ir/validate/sigs.ts",
    header: "LIB_FN_SIGS, part 3: buffers, fs promises, errors, object model, console,\n * emitters, streams, assert, inspect, diagnostics channels and typed data." },
];

/* The modules of ir/validate/ (lib/module-split-unit.mjs). */
export const MODULES = {
  "module": {
    header: "IR validation — runs on every compile as the backstop for frontend bugs.\n" +
      " * A violation is an internal compiler error (the frontend should never\n" +
      " * produce invalid IR), but it still carries the user's source location:\n" +
      " * an ICE that points at source is a gift to whoever debugs it.\n" +
      " *\n" +
      " * The module-level checks (validateModule) and the library-mode state the\n" +
      " * function checks read.",
    decls: ["IrValidationError", "hostImports", "seqIfOk", "validateModule"],
  },
  "sigs": {
    header: "The closed-union signature tables: strIntrinsic and regexIntrinsic per\n * method, and libCall per library function (spread from lib-fn-sigs-*.ts).",
    decls: ["STR_INTRINSIC_SIGS", "REGEX_INTRINSIC_SIGS", "LIB_FN_SIGS"],
  },
  "helpers": {
    header: "Small pure helpers of the validator: builtin errors, call-site return\n * types, FFI classes, and the all-paths-return / break-at-this-level scans.",
    decls: ["isBuiltinErrorObject", "callSiteReturnType", "ffiClassType", "alwaysReturns", "containsBreak"],
  },
  "context": {
    header: "CheckCx: what the check segments read of validateFunction.",
    decls: ["CheckCx"],
  },
  "function": {
    header: "Per-function validation: validateFunction, its context and its closures\n * (checkExpr and checkStmt route most of their cases to the segments in\n * expr-*.ts and stmt-*.ts).",
    decls: ["validateFunction"],
  },
  "expr-operators": { header: "checkExpr segment: literals, locals and operators.", decls: ["checkOperatorExprs"] },
  "expr-chains-strings": { header: "checkExpr segment: optional chains, defaults, strings, regexes and arrays.", decls: ["checkChainStringExprs"] },
  "expr-collections": { header: "checkExpr segment: bytes, array intrinsics, maps and sets.", decls: ["checkCollectionExprs"] },
  "expr-calls-classes": { header: "checkExpr segment: calls, closures and classes.", decls: ["checkCallClassExprs"] },
  "expr-records-dyn-unions": {
    header: "checkExpr segment: records, dynamic values, caught values, unions and intrinsics.",
    decls: ["checkRecordDynUnionExprs"],
  },
  "expr-libcall": { header: "checkExpr segment: libCall (its per-function chain is in libcall-*.ts).", decls: ["checkLibCallExpr"] },
  "libcall-args-http": { header: "libCall chain segment: variadic arguments; process, http, net and tls results.", decls: ["checkLibCallArgsHttp"] },
  "libcall-servers-fs": { header: "libCall chain segment: servers, dgram, dns, addresses, fs/os/qs results.", decls: ["checkLibCallServersFs"] },
  "libcall-child-errors": {
    header: "libCall chain segment: child processes, exit hooks, URLs, symbols, bytes,\n * errors, classes and assert.",
    decls: ["checkLibCallChildErrors"],
  },
  "libcall-streams": { header: "libCall chain segment: streams, emitters, error constructors, file handles.", decls: ["checkLibCallStreams"] },
  "expr-async-js": { header: "checkExpr segment: JSON, dynamic checks, async, generators, promises, JS islands.", decls: ["checkAsyncJsExprs"] },
  "stmt-stores": { header: "checkStmt segment: stores into arrays, bytes, fields and records.", decls: ["checkStoreStmts"] },
};

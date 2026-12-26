/* THE program lifecycle: load → preflight — tsconfig adoption, the tsc
 * gate with its project-world second chance, the import/export form
 * fences, CommonJS require discipline, and the module evaluation order —
 * on the native TypeScript compiler (one spawned tsgo server behind
 * Ts7Host, through the ts7/ adapter) with scriptc's OWN resolver
 * (resolve.ts) standing in for ts.resolveModuleName /
 * ts.resolveTypeReferenceDirective, which typescript@7.0.2 no longer
 * ships.
 *
 * HISTORY. This began as a deliberately MECHANICAL PORT of the
 * typescript@5.9.3 checkPreflight (the adapter's design: swap the ts
 * import, keep every spelling), shipped alongside it for phases 2-3 with
 * the order-parity suite holding both lanes to identical diagnostics and
 * module order over the whole corpus. The phase-4 flip deleted the 5.9.3
 * pipeline; its recorded verdicts live on as the canary baselines
 * (test/ts7/baselines/order-parity/), and the rationale prose the old
 * program.ts carried was folded in here where behavior demands it.
 *
 * Differences from the retired 5.9.3 lane, each deliberate and each
 * pinned by the canary baselines:
 *  - Module resolution is resolve.ts (answer-parity proven by its suite).
 *  - Diagnostics carry pos/end and flat text + messageChain; toPassthrough
 *    renders through the adapter's flattenDiagnosticMessageText, whose
 *    output shape matches 5.9.3's flattener byte for byte.
 *  - Finding 5 (tsgo models CommonJS strictly): TS2309 joins the JS-file
 *    relaxation here — 5.9.3 never fires it on JS CJS files, tsgo does on
 *    the table-then-member pattern. The EXPORT-IDENTITY fences do not live
 *    in tsc codes at all: cjsExportDiscardReason (lowering) names every
 *    genuinely discarded export, so relaxing the checker's stricter
 *    modeling loses nothing.
 *  - isNodeEsmFile: 5.9.3 under bundler sets impliedNodeFormat ONLY for
 *    .mjs/.cjs-family files (probed) and falls back to syntactic module
 *    detection for .js/.ts; 7's client SourceFile has no impliedNodeFormat,
 *    so this lane spells exactly that observed behavior: extensions first,
 *    then externalModuleIndicator — and since board #281, Node's own
 *    package.json "type" between the two.
 *  - Malformed tsconfig.json: tsgo's parseConfigFile swallows JSONC syntax
 *    errors (recovers to empty options) where 5.9.3 reported a passthrough
 *    diagnostic, so this lane validates the config's JSONC syntax itself
 *    (jsoncSyntaxError) and fails preflight like 5.9.3 does — with
 *    JSON.parse's wording rather than tsc's, the one message-text delta on
 *    that path (no snapshot pins it). */

export { type LoadResult, type StartupCrash, EntryLoadError } from "./program/load-result.js";
export { loadProgram } from "./program/load-program.js";
export { isCjsJsFile, isJsSourceFile } from "./program/module-forms.js";
export { type CycleEdge, makeCycleAdmission } from "./program/cycle-admission.js";
export { orderedImportsOf, npmStaticDepSf7 } from "./program/import-targets.js";
export { clearImportEdgeMemo } from "./program/import-edge-memo.js";
export { checkPreflight, checkPreflightTs7, mayHaveWrittenTypes, preflightWrittenTypes } from "./program/preflight.js";
export {
  isModuleExportsAccess,
  cjsExportAssignmentOf,
  cjsExportDiscardReason,
  cjsExportTargetLiteral,
  cjsClassExprWholeExportOf,
  isCjsExportTableLiteral,
} from "./program/cjs-exports.js";

/* ── the lowering-facing surface ─────────────────────────────────────────
 * A family of world-typed helpers the LOWERING imports (require
 * recognizers, the CJS export-identity analysis, ordered imports,
 * resolution, locations), exported under the names the 5.9.3 program.ts
 * established (the phase-2 port kept every spelling); the world-neutral
 * helpers re-export from shared.ts. */

export {
  ambientDtsPath,
  builtinDefaultImportModule,
  canonicalBuiltinModule,
  fallbackDtsPath,
  fetchInitDtsPath,
  isNodeTypesPath,
  npmPackageNameOf,
  overridesDtsPath,
  stubBuiltinModuleOf,
  SUPPORTED_BUILTIN_MODULES,
  workspacePackageOfPath,
} from "./shared.js";

export {
  requireSpecOf7 as requireSpecOf,
  isRequireStatement7 as isRequireStatement,
  requiresOf7 as requiresOf,
  isNodeEsmFile7 as isNodeEsmFile,
  locOf7 as locOf,
} from "./program/module-forms.js";

export {
  resolveImport7 as resolveImport,
  resolveNpmImport7 as resolveNpmImport,
} from "./program/import-targets.js";

export {
  nonInertTopLevel7 as nonInertTopLevel,
  makeInertPredicates7 as makeInertPredicates,
} from "./program/cycle-admission.js";

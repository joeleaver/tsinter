export { compile } from "./driver/compile.js";
export { analyze } from "./driver/analyze.js";
export { compileLibrary } from "./driver/compile-library.js";
export { FORMAT1_PROFILE_REMOVED } from "./library/wasm-profile.js";
export { buildTargetPlatform } from "./driver/target-platform.js";
export type {
  CompileOptions,
  WasmLibContract,
  CompileResult,
  AnalyzeResult,
  AnalyzeOptions,
  CompileLibraryOptions,
  CompileLibraryResult,
} from "./driver/options.js";

export const VERSION = "0.0.1";

export { compileC } from "./backend/cc/compile.js";
export { runtimeSrcDir } from "./backend/cc/toolchain.js";
export { type CcOptions } from "./backend/cc/options.js";
export { emitModule } from "./backend/emission/emitter.js";
export type { ScrDiagnostic } from "./diagnostics/registry/diagnostic.js";
export { renderAll, renderDiagnostic } from "./diagnostics/render.js";
export { renderCoverage, type CoverageInput } from "./coverage/report.js";
export {
  generateSurfaceManifest,
  renderSurfaceManifest,
  MANIFEST_SCHEMA_VERSION,
  type SurfaceManifest,
  type SurfaceManifestEntry,
} from "./coverage/surface-manifest.js";
export { LIB_FN_SIGS } from "./ir/validate/sigs.js";
export { validateModule } from "./ir/validate/module.js";
export { resolveLibraryFences, type LibraryFenceDecl, type ResolvedLibraryFence } from "./library/fence-eval.js";
export {
  loadLibraryProfile,
  profileTeaching,
  profileRemediation,
  LIB_PARAM_CLASSES,
  LIB_RETURN_CLASSES,
  type LibraryProfile,
  type LibraryExportEntry,
  type LibrarySidecarConfig,
  type LibParamClass,
  type LibReturnClass,
} from "./library/profile.js";
export {
  loadFfiProfile,
  FFI_PARAM_CLASSES,
  FFI_RETURN_CLASSES,
  type FfiFunction,
  type FfiParamClass,
  type FfiProfile,
  type FfiReturnClass,
} from "./ffi/profile.js";
export {
  assembleTrapTeaching,
  TRAP_TEACHING_MARKER,
  TRAP_TEACHING_SEP,
} from "./library/trap-teaching.js";
export {
  abiExportSuffixes,
  buildSidecar,
  canonicalModuleGraph,
  canonicalPath,
  compilerReleaseVersion,
  libraryIdentityHashes,
  SIDECAR_FORMAT,
  type SidecarDoc,
  type SidecarBuildInput,
  type SidecarBuildResult,
  type TypeRef,
  type PayloadDescriptor,
} from "./library/sidecar.js";
export { validateSidecar } from "./library/sidecar-validate.js";
export { BUILD_ID_SEED, SOURCE_HASH_SEED, hex16, lengthPrefixedStream, wyhash64 } from "./library/wyhash.js";
export { ISLAND_SURFACE, type IslandFnEntry } from "./frontend/lowering/surfaces/island.js";
export { MATH_CONSTANTS, STATIC_MATH_FNS } from "./frontend/lowering/surfaces/math-number.js";
export { ambientDtsPath, overridesDtsPath } from "./frontend/program.js";
export { resolveProvenanceSources } from "./frontend/provenance.js";
export {
  setProvenanceSources,
  type ProvenancePackageSource,
  type ProvenanceSources,
} from "./frontend/provenance-registry.js";
export * as ir from "./ir/nodes.js";

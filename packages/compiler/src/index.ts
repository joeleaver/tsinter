export { compile } from "./driver/compile.js";
export { analyze } from "./driver/analyze.js";
export { FORMAT1_PROFILE_REMOVED } from "./library/wasm-profile.js";
export { buildTargetPlatform } from "./driver/target-platform.js";
export type {
  CompileOptions,
  WasmLibContract,
  CompileResult,
  AnalyzeResult,
  AnalyzeOptions,
} from "./driver/options.js";

export const VERSION = "0.0.1";

export { runtimeSrcDir } from "./backend/cc/toolchain.js";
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

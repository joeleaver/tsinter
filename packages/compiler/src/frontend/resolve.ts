/* scriptc's OWN module resolver — the bounded reimplementation of the three
 * ts.resolve* entry points the program lifecycle leans on, for the TS7 world
 * (typescript@7.0.2 ships no client-side resolution API at all). Pure
 * strings and node:fs — no AST, checker, or enum objects from either
 * TypeScript world cross this module, so both lanes may share it.
 *
 * The contract is PARITY with typescript@5.9.3's answers under scriptc's
 * fixed resolution options (moduleResolution bundler, allowJs, checkJs,
 * resolveJsonModule, allowImportingTsExtensions — program.ts's
 * COMPILER_OPTIONS): candidate lists (resolve/) are transcribed from probed
 * failedLookupLocations of ts.resolveModuleName / the resolved answers on
 * the fixture tree, and the resolver parity suite (test/ts7/resolver-
 * parity.test.ts) sweeps every specifier of the whole corpus through BOTH
 * implementations and requires identical answers. Change 5.9.3's options
 * and these tables are wrong — that is what the suite is for. */

export { projectPkgJsonShadow, nearestPkgJsonPath } from "./resolve/package-json.js";
export { setProjectRealm, projectDtsRuntimeSibling, resolveRelativeModule } from "./resolve/relative.js";
export { resolveProjectImport } from "./resolve/project-imports.js";
export {
  type BareResolution,
  packagePrefixOf,
  resolveBareModule,
  resolveTypeDirective,
} from "./resolve/bare-packages.js";
export { isNodeModulesPath } from "./resolve/paths.js";
export { clearResolveCaches } from "./resolve/caches.js";

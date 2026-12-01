/* Path predicates over a resolved file's name. */

import { isAbsolute } from "node:path";

/** True when `path` is under a node_modules directory (the
 * isExternalLibraryImport test 5.9.3 answers on resolutions). */
export function isNodeModulesPath(path: string): boolean {
  return isAbsolute(path) && path.split("/").includes("node_modules");
}

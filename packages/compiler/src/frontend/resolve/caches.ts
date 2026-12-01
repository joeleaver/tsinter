/* Clears the resolver's process-lived caches. */

import { pkgJsonCache } from "./package-json.js";
import { workspaceMembersCache } from "./workspace-members.js";

/** Test hook: the package.json cache holds across programs (fine within one
 * compile; a long-lived test process editing fixtures must reset it). */
export function clearResolveCaches(): void {
  pkgJsonCache.clear();
  workspaceMembersCache.clear();
}

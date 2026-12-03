/* Tests that call frontend helpers directly — outside any compile — give
 * them a source world (src/frontend/world/source-world.ts), as a compile's
 * driver does. */

import { withSourceWorld } from "../src/frontend/world/source-world.js";

/** `fn`, each call run in a fresh source world. */
export function inSourceWorld<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return (...args: A): R => withSourceWorld(() => fn(...args));
}

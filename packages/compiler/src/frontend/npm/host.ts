/* The npm runtime graph's view of the file system: the compile's source
 * world (world/source-world.ts). */

import { currentWorld } from "../world/source-world.js";

export interface Host {
  readFile: (path: string) => string | null;
  isFile: (path: string) => boolean;
  isDirectory: (path: string) => boolean;
  /** fs.realpathSync semantics; returns the input when resolution fails. */
  realpath: (path: string) => string;
}

export const realHost: Host = {
  readFile: (path) => {
    const world = currentWorld();
    try {
      return world.readText(path);
    } catch {
      return null;
    }
  },
  isFile: (path) => currentWorld().isFile(path),
  isDirectory: (path) => currentWorld().isDirectory(path),
  realpath: (path) => currentWorld().realpathOr(path),
};

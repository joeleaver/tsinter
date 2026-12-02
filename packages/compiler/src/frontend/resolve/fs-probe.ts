/* The resolver's file-system probes, answered by the compile's source world. */

import { currentWorld } from "../world/source-world.js";

export function isFile(path: string): boolean {
  return currentWorld().isFile(path);
}

export function isDirectory(path: string): boolean {
  return currentWorld().isDirectory(path);
}

export function realpathOr(path: string): string {
  return currentWorld().realpathOr(path);
}

/**
 * The file name a runtime fence's message carries (`<message> [SC#### at
 * <file>:<line>]`, GH #86).
 *
 * A fence's text is compiled into the module as a string constant, so the
 * name it carries is part of the output bytes. An absolute path would make
 * the same project build to different bytes in different checkouts or
 * temp directories (GH #223), which breaks reproducible builds and
 * Playweft's one-deterministic-module requirement
 * (docs/design/wasm-library-mode.md). The name is therefore the file's
 * path relative to the entry file's directory, with `/` separators on
 * every platform: `main.ts`, `util/bump.ts`, `../node_modules/p/index.js`.
 *
 * Both paths are resolved through symlinks first, as Node resolves a
 * module's own path. The resolver hands over package files by real path
 * and the project's files as the entry spelled them; without this a
 * project reached through a symlinked directory would name its packages
 * by the way out of the link and back in.
 *
 * Two different files never share a name for one entry. A file outside
 * the entry's directory is named with `..`, so its name depends on where
 * it lies relative to the entry; on Windows a file on another drive has
 * no relative path and keeps its absolute one.
 *
 * Compile-time diagnostics are not affected: they are printed by the
 * compiler, never stored in the module, and keep the path as the program
 * names it.
 */
import { dirname, relative, sep } from "node:path";
import { realpathSafe } from "../real-path.js";

export function fenceSitePath(file: string, entryFile: string): string {
  const rel = relative(dirname(realpathSafe(entryFile)), realpathSafe(file));
  return sep === "/" ? rel : rel.split(sep).join("/");
}

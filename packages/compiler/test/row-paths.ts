/** Rows that compare a program's output as text name the row's own files
 * by a placeholder, since the files sit in a fresh temp directory.
 *
 * A file can appear two ways: by its absolute path (Node's own messages,
 * compile diagnostics) and, in a runtime fence's `[SC#### at <file>:<line>]`,
 * by its path relative to the entry's directory (diagnostics/site-path.ts,
 * GH #223). `rowPaths` replaces both with `label`. */
import { fenceSitePath } from "../src/diagnostics/site-path.js";

export function rowPaths(text: string, file: string, label = "<ROW>", entry: string = file): string {
  const site = fenceSitePath(file, entry);
  return text.split(file).join(label).split(` at ${site}:`).join(` at ${label}:`).split(` at ${site}]`).join(` at ${label}]`);
}

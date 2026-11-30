/** Rows that compare a program's output as text name the row's own files
 * by a placeholder, since the files sit in a fresh temp directory.
 *
 * A file can appear two ways: by its absolute path (Node's own messages,
 * compile diagnostics) and, in a runtime fence's `[SC#### at <file>:<line>]`,
 * by the name diagnostics/site-path.ts gives it (GH #223). `rowPaths`
 * replaces both with `label`, each only in its own place: an absolute path in
 * a fence's site stays as it is, so a row that meets one fails. The name is
 * worked out here, not by site-path.ts, so the rows check that file too. */
import { dirname, relative } from "node:path";

export function rowPaths(text: string, file: string, label = "<ROW>", entry: string = file): string {
  const site = relative(dirname(entry), file);
  const literal = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .split(` at ${site}:`).join(` at ${label}:`)
    .split(` at ${site}]`).join(` at ${label}]`)
    .replace(new RegExp(`(\\[SC\\d+ at )?${literal}`, "g"), (all, tag?: string) => (tag === undefined ? label : all));
}

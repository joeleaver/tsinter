/* Which opted-in package a preflight diagnostic belongs to. */

import type { ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { npmStaticPackageOfPath } from "../frontend/npm-static.js";

/** One diagnostic's identity across loads of the same program (a type error
 * the base program and a probe load both report has the same anchor and
 * text). */
export function diagKey(d: ScrDiagnostic): string {
  return `${d.code} ${d.loc.file}:${d.loc.start}:${d.loc.end} ${d.message}`;
}

/** The SC0001 (type-check) diagnostics of one load, as diagKeys. */
export function sc0001Keys(diags: readonly ScrDiagnostic[]): Set<string> {
  return new Set(diags.filter((d) => d.code === "SC0001").map(diagKey));
}

/** The opted-in packages a consumer-anchored tsc message NAMES: module
 * specifiers in `Module '"spec"'` phrasings, and resolved file paths in
 * `import("…")` type spellings — the two ways the checker points at an
 * import surface from the importer's side. */
export function packagesNamedByDiag(message: string, optedIn: ReadonlySet<string>): Set<string> {
  const hits = new Set<string>();
  for (const m of message.matchAll(/Module '"([^"]+)"'/g)) {
    const spec = m[1]!;
    const parts = spec.split("/");
    const prefix = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
    if (optedIn.has(prefix)) hits.add(prefix);
  }
  for (const m of message.matchAll(/import\("([^"]+)"\)/g)) {
    const pkg = npmStaticPackageOfPath(m[1]!);
    if (pkg !== null && optedIn.has(pkg)) hits.add(pkg);
  }
  return hits;
}

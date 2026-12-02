/* A monorepo's workspace members, and their cache. */

import { dirname, join } from "node:path";
import { isDirectory, realpathOr } from "./fs-probe.js";
import { type PkgJson, pkgJsonOf } from "./package-json.js";
import { currentWorld } from "../world/source-world.js";
import { WorldMap } from "../world/world-cache.js";

/* ── workspace member declarations ───────────────────────────────────────
 *
 * Most workspace installs LINK internal packages into node_modules, so a
 * resolved answer's realpath escapes node_modules and
 * withWorkspace (bare-packages.ts)
 * classifies it from the link alone. Workspace trees that COPY instead of
 * symlink leave the realpath inside node_modules — but the tree still
 * declares its members: the workspace ROOT's package.json "workspaces"
 * globs. These helpers answer the declared member directory for a package
 * NAME, so a copied install classifies workspace-linked exactly like a
 * symlinked one. */

/** The "workspaces" patterns of a package.json — the array form or the
 * `{ packages: [...] }` object twin. Null when absent/malformed. */
function workspacePatternsOf(pkg: PkgJson | null): string[] | null {
  const raw =
    pkg === null
      ? undefined
      : Array.isArray(pkg.workspaces)
        ? pkg.workspaces
        : typeof pkg.workspaces === "object" && pkg.workspaces !== null
          ? (pkg.workspaces as { packages?: unknown }).packages
          : undefined;
  if (!Array.isArray(raw)) return null;
  const patterns = raw.filter((p): p is string => typeof p === "string" && !p.startsWith("!"));
  return patterns.length > 0 ? patterns : null;
}

/** Expands one workspaces glob under `root` to existing directories.
 * Segment-wise: `*` expands one directory level, everything else is
 * literal — the "packages/*" convention (a trailing "/" is tolerated;
 * node_modules never enumerates). Directories only. */
function expandWorkspacePattern(root: string, pattern: string): string[] {
  let dirs = [root];
  for (const seg of pattern.split("/")) {
    if (seg === "" || seg === ".") continue;
    const next: string[] = [];
    for (const dir of dirs) {
      if (seg === "*") {
        let entries: string[];
        const world = currentWorld();
        try {
          entries = world.readDir(dir);
        } catch {
          continue;
        }
        for (const e of entries) {
          if (e === "node_modules" || e.startsWith(".")) continue;
          const child = join(dir, e);
          if (isDirectory(child)) next.push(child);
        }
      } else {
        const child = join(dir, seg);
        if (isDirectory(child)) next.push(child);
      }
    }
    dirs = next;
  }
  return dirs.filter((d) => d !== root);
}

/** Declared workspace members by package NAME under a workspaces-bearing
 * root — each glob-matched directory whose package.json carries a name.
 * Cached per root, on the compile's source world. */
const workspaceMembersCache = new WorldMap<string, Map<string, string>>();

function workspaceMembersOf(root: string, patterns: string[]): Map<string, string> {
  let members = workspaceMembersCache.get(root);
  if (members === undefined) {
    members = new Map();
    for (const pattern of patterns) {
      for (const dir of expandWorkspacePattern(root, pattern)) {
        const name = pkgJsonOf(dir)?.name;
        if (typeof name === "string" && name !== "" && !members.has(name)) members.set(name, dir);
      }
    }
    workspaceMembersCache.set(root, members);
  }
  return members;
}

/** The declared workspace-member directory for `packageName`, found by
 * walking UP from the directory holding the node_modules that answered —
 * the nearest workspaces-bearing package.json decides (workspace roots
 * don't nest; a root whose globs don't name the package answers null).
 * Realpath'd like the symlink classification stamps. */
export function workspaceMemberDirOf(fromDir: string, packageName: string): string | null {
  for (let dir = fromDir; ; ) {
    const patterns = workspacePatternsOf(pkgJsonOf(dir));
    if (patterns !== null) {
      const member = workspaceMembersOf(dir, patterns).get(packageName);
      return member !== undefined ? realpathOr(member) : null;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

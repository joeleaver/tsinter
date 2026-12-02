/* The provenance source cache: where `--provenance-sources` keeps the
 * source trees it fetches, content-addressed by the attested commit
 * (frontend/provenance.ts decides what to fetch). It is the one place
 * those trees enter the machine, so it lives beside the source world that
 * then reads them. */

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Is the cached tree there? The cache is the tool's own directory, not a
 * compile's source, so it is asked of the disk directly, not of a world. */
async function cachedTree(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

function cacheRoot(): string {
  return process.env["SCRIPTC_PROVENANCE_CACHE"] ?? join(homedir(), ".cache", "scriptc", "provenance");
}

/** The cached source tree for an attested commit, fetching it once from
 * codeload (github repos only in the prototype). Returns the tree root. */
export async function fetchSourceTree(repo: string, commit: string): Promise<string> {
  const dest = join(cacheRoot(), commit);
  if (await cachedTree(dest)) return dest;
  const m = /github\.com\/([^/]+)\/([^/@#]+)/.exec(repo);
  if (m === null) throw new Error(`source repository is not a github URL (${repo})`);
  const url = `https://codeload.github.com/${m[1]}/${m[2]}/tar.gz/${commit}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`source fetch failed (HTTP ${res.status} for ${url})`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await mkdir(cacheRoot(), { recursive: true });
  const tmp = await mkdtemp(join(tmpdir(), "scriptc-provenance-"));
  try {
    const tarball = join(tmp, "src.tgz");
    await writeFile(tarball, bytes);
    const extractDir = join(tmp, "tree");
    await mkdir(extractDir);
    await execFileAsync("tar", ["-xzf", tarball, "-C", extractDir, "--strip-components=1"]);
    try {
      await rename(extractDir, dest);
    } catch {
      // A parallel compile won the rename — its tree is the same content.
      if (!(await cachedTree(dest))) throw new Error("source cache rename failed");
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return dest;
}

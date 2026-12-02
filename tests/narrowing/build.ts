/* Which compiler a run used. A sweep over the built compiler refuses a build older than its sources, and a log says
 * the sources it was made from, so `record` cannot write tables from another compiler's results. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "../..");
/** What a program's build and run depend on: the compiler and the runtime it links. */
const SOURCES = ["packages/compiler/src", "packages/runtime/src"];

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** A digest of every source file's path and text, the same on any machine for the same checkout. */
export function sourceDigest(): string {
  const hash = createHash("sha256");
  for (const dir of SOURCES) {
    for (const file of filesUnder(join(ROOT, dir))) hash.update(`${relative(ROOT, file)}\0`).update(readFileSync(file)).update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

const newest = (dir: string): number => Math.max(0, ...filesUnder(dir).map((f) => statSync(f).mtimeMs));

/** Why the built compiler cannot be the one measured, or null. */
export function staleBuild(): string | null {
  const dist = join(ROOT, "packages/compiler/dist");
  let built: number;
  try {
    built = newest(dist);
  } catch {
    return "there is no build: run pnpm -r build";
  }
  const source = newest(join(ROOT, "packages/compiler/src"));
  return source > built ? "packages/compiler/src is newer than its build: run pnpm -r build" : null;
}

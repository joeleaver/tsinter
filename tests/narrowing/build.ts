/* Which compiler a run used. A sweep over the built compiler refuses a build made from other sources than these (the
 * build stamps what it was made from: scripts/source-digest.mjs), and a log says the sources it was made from, so
 * `record` cannot write tables from another compiler's results. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, STAMP, buildDigest, digestOf } from "../../scripts/source-digest.mjs";

/** What a program's build and run depend on: the compiler and the runtime it reads while compiling. */
const SOURCES = ["packages/compiler/src", "packages/runtime/src"];

/** A digest of every source file's path and text, the same on any machine for the same checkout. */
export const sourceDigest = (): string => digestOf(ROOT, SOURCES);

const REBUILD = "run pnpm -r build";

/** Why the compiler built in `root` cannot be the one measured, or null. */
export function staleBuild(root: string = ROOT): string | null {
  if (!existsSync(join(root, "packages/compiler/dist/index.js"))) return `there is no build: ${REBUILD}`;
  const stamp = join(root, STAMP);
  if (!existsSync(stamp)) return `the build does not say which sources it was made from (no ${STAMP}): ${REBUILD}`;
  const built = readFileSync(stamp, "utf8").trim();
  const here = buildDigest(root);
  return built === here ? null : `packages/compiler/dist was built from other sources (${built}, these are ${here}): ${REBUILD}`;
}

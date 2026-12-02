/* Which sources a build of the compiler was made from. The compiler's build ends by running this script, which writes
 * the digest of what tsc read into packages/compiler/dist/source-digest; tests/narrowing compares that stamp with the
 * sources in the checkout, so it measures only a compiler built from them.
 *
 * A stamp, not file times: tsc builds incrementally and does not rewrite an output whose text is unchanged, so after a
 * touch, a branch switch or a rebase the sources can be newer than a build that is right for them, and a build made from
 * other sources can be newer than these.
 *
 * What the stamp cannot see: outputs replaced behind tsc's back (copied in from another build) while its build info
 * still says they are current. tsc then rewrites nothing and the stamp names these sources. Only `pnpm build:fresh`,
 * which removes the build info, makes such a build whole again. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The checkout this script is in. */
export const ROOT = join(fileURLToPath(import.meta.url), "../..");

/** What tsc reads to build packages/compiler/dist. */
export const BUILD_INPUTS = ["packages/compiler/src", "packages/compiler/tsconfig.json", "tsconfig.base.json"];

/** Where the build writes the digest of BUILD_INPUTS it was made from. */
export const STAMP = "packages/compiler/dist/source-digest";

function filesUnder(path) {
  const entries = readdirSync(path, { withFileTypes: true, recursive: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** A digest of every file's path (relative to root) and text under the given paths, the same on any machine for the
 * same checkout. A path may be a file or a directory. */
export function digestOf(root, paths) {
  const hash = createHash("sha256");
  for (const path of paths) {
    const full = join(root, path);
    for (const file of statSync(full).isDirectory() ? filesUnder(full) : [full]) {
      hash.update(`${relative(root, file)}\0`).update(readFileSync(file)).update("\0");
    }
  }
  return hash.digest("hex").slice(0, 16);
}

/** The digest the build stamps: of what tsc read. */
export const buildDigest = (root = ROOT) => digestOf(root, BUILD_INPUTS);

/** Writes the stamp. Run by the compiler's build after tsc succeeds; a failed tsc leaves the old stamp, which then no
 * longer matches. */
export function stamp(root = ROOT) {
  writeFileSync(join(root, STAMP), `${buildDigest(root)}\n`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) stamp();

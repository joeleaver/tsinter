/* Puts the files of a finished build where the build was asked to write them,
 * all of them or none. Whatever stops it, every file that was there before is
 * there afterwards, as it was. */
import { randomUUID } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, readlink, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

/** One file: where it is, and the path asked for. */
export interface Placement {
  from: string;
  to: string;
}

/** The files cannot be put in place, and none was. */
export class PlacementError extends Error {}

/** The file a write to `path` ends up in: `path`, or what it links to, there
 * or not. */
async function writtenAt(path: string): Promise<string> {
  let at = resolve(path);
  for (let hops = 0; hops < 40; hops++) {
    at = join(await realpath(dirname(at)), basename(at));
    const there = await lstat(at).catch(() => null);
    if (there === null || !there.isSymbolicLink()) return at;
    at = resolve(dirname(at), await readlink(at));
  }
  throw new Error(`too many symbolic links: ${path}`);
}

/** Why the file at `at` cannot be replaced, or null. One with a second name (a
 * hard link) would keep its old content under that name. */
async function inTheWay(at: string, sources: ReadonlySet<string>): Promise<string | null> {
  const there = await lstat(at).catch(() => null);
  if (there === null) return null;
  if (!there.isFile()) return `${at} is no regular file`;
  if (sources.has(`${there.dev}:${there.ino}`)) return `${at} is a source file of the program`;
  return there.nlink > 1 ? `${at} has another name (a hard link)` : null;
}

/** Puts `files` in place. Of two for the same file the later one is put there:
 * a build writes the program itself after what it is made from. `sources`: the
 * program's own files, never replaced.
 *
 * What cannot be replaced is found first. Then every file is copied beside the
 * place it is for, where a full disk or a closed folder shows. Only then each
 * takes its place by a rename, a copy of what was there kept beside it until
 * the last has (an executable that is running cannot be written over, but it
 * can be replaced). If one fails, the ones before are taken back. */
export async function placeFiles(files: readonly Placement[], sources: Iterable<string> = []): Promise<void> {
  const tag = `.tsinter-${randomUUID()}`;
  const steps: { from: string; at: string; fresh: string; old: string; kept: boolean; placed: boolean }[] = [];
  try {
    const known = new Set<string>();
    for (const path of sources) {
      const s = await stat(path).catch(() => null);
      if (s !== null) known.add(`${s.dev}:${s.ino}`);
    }
    const byPlace = new Map<string, string>();
    for (const { from, to } of files) {
      await mkdir(dirname(resolve(to)), { recursive: true });
      byPlace.set(await writtenAt(to), from);
    }
    for (const [at, from] of byPlace) {
      const why = await inTheWay(at, known);
      if (why !== null) throw new Error(why);
      // (each name its own: a file system may take two spellings for one)
      const name = `${at}${tag}-${steps.length}`;
      steps.push({ from, at, fresh: `${name}.new`, old: `${name}.old`, kept: false, placed: false });
    }
    for (const step of steps) {
      await copyFile(step.from, step.fresh);
      await chmod(step.fresh, (await stat(step.from)).mode);
    }
    for (const step of steps) {
      if ((await lstat(step.at).catch(() => null)) !== null) {
        // A copy: moved away, the name would be without a file for a moment,
        // and a second name (a hard link) would look to another build at the
        // same time, or after this one was killed, like one of the user's.
        step.kept = true;
        await copyFile(step.at, step.old);
      }
      await rename(step.fresh, step.at);
      step.placed = true;
    }
  } catch (e) {
    for (const step of [...steps].reverse()) {
      if (step.placed) await (step.kept ? rename(step.old, step.at) : rm(step.at, { force: true })).catch(() => {});
      else if (step.kept) await rm(step.old, { force: true }).catch(() => {});
      await rm(step.fresh, { force: true }).catch(() => {});
    }
    throw new PlacementError(e instanceof Error ? e.message : String(e));
  }
  for (const step of steps) if (step.kept) await rm(step.old, { force: true }).catch(() => {});
}

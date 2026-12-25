/* Puts the files of a finished build where the build was asked to write them,
 * all of them or none. */
import { chmod, copyFile, lstat, mkdir, readlink, realpath, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

/** One file: where it is, and the path asked for. */
export interface Placement {
  from: string;
  to: string;
}

/** The file a write to `path` ends up in: `path`, or what it links to, there
 * or not. */
async function writtenAt(path: string): Promise<string> {
  let at = resolve(path);
  for (let hops = 0; hops < 40; hops++) {
    at = join(await realpath(dirname(at)), basename(at));
    const link = await lstat(at).catch(() => null);
    if (link === null || !link.isSymbolicLink()) return at;
    at = resolve(dirname(at), await readlink(at));
  }
  throw new Error(`too many symbolic links: ${path}`);
}

/** Every file is first copied beside the place it is for, where a full disk or
 * a closed folder shows before anything is replaced. Then each takes its
 * place by a rename, what was there kept until the last has (an executable
 * that is running cannot be written over, but it can be moved). If one fails,
 * the ones before are taken back, and it throws. */
export async function placeFiles(files: readonly Placement[]): Promise<void> {
  const tag = `.tsinter-${process.pid}-${Date.now().toString(36)}`;
  const steps: { at: string; fresh: string; old: string; moved: boolean; placed: boolean }[] = [];
  try {
    for (const { from, to } of files) {
      await mkdir(dirname(resolve(to)), { recursive: true });
      const at = await writtenAt(to);
      const step = { at, fresh: `${at}${tag}.new`, old: `${at}${tag}.old`, moved: false, placed: false };
      steps.push(step);
      await copyFile(from, step.fresh);
      await chmod(step.fresh, (await stat(from)).mode);
    }
    for (const step of steps) {
      const there = await lstat(step.at).catch(() => null);
      if (there !== null) {
        if (there.isDirectory()) throw new Error(`a folder is in the way: ${step.at}`);
        await rename(step.at, step.old);
        step.moved = true;
      }
      await rename(step.fresh, step.at);
      step.placed = true;
    }
  } catch (e) {
    for (const step of [...steps].reverse()) {
      if (step.placed) await rm(step.at, { force: true }).catch(() => {});
      if (step.moved) await rename(step.old, step.at).catch(() => {});
      await rm(step.fresh, { force: true }).catch(() => {});
    }
    throw e;
  }
  for (const step of steps) if (step.moved) await rm(step.old, { force: true }).catch(() => {});
}

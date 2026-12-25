/* The build of a program in which a variable's type is what the code writes to
 * it: `let nearest = null`, then `nearest = box` (GH #1047).
 *
 * tsc gives each read the type of the writes before it. The lowering may hold
 * such a variable as a dynamic value all the same, for two reasons, and then
 * correct code around it can be refused:
 *
 * - The declaration's own type is `any`. A `let` can have the type of its
 *   writes instead (lowering/stmts/written-lets.ts, SEMANTICS.md S115).
 * - The project's folders have different tsconfig options. It is lowered from
 *   a program checked with noImplicitAny off, which types no read by the
 *   writes. Another program has the option on (S136).
 *
 * Both compile other code differently too, and some programs that build today
 * would then be refused, or stop where they run. So both are only for a build
 * that is refused without them, at any step: the lowering, a driver's check,
 * the backend. That build runs from the start, its own fallbacks included,
 * and is taken whole or not at all: a program refused both ways gets the
 * answer of the first, and the files of the first. Every build mode asks here;
 * analyze() goes by the same rule. */
import { copyFile, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import type { CompileOptions, CompileResult } from "./options.js";

/** What a build says of itself while it runs. */
export interface WrittenTypesBuild {
  /** Are such variables held as the types written to them? */
  readonly on: boolean;
  /** Set by the frontend of a build that is not `on`, when it is disposed of
   * and has lowered the program: that may change the type of some variable. */
  possible: boolean;
}

/** The build without the written types, or, where that is refused, the one
 * with them if it succeeds. `build` writes where the options it is given say. */
export async function buildWrittenTypes(opts: CompileOptions, build: (types: WrittenTypesBuild, opts: CompileOptions) => Promise<CompileResult>): Promise<CompileResult> {
  const types: WrittenTypesBuild = { on: false, possible: false };
  const built = await build(types, opts);
  if (built.ok || !types.possible) return built;
  // Built elsewhere, so that nothing of it is left if it is not taken.
  const stage = await mkdtemp(join(tmpdir(), "tsinter-build-"));
  try {
    const dirs: [from: string, to: string][] = [[join(stage, "out"), opts.outDir], [join(stage, "bin"), dirname(opts.outPath)]];
    const outPath = join(dirs[1]![0], basename(opts.outPath));
    let typed: CompileResult;
    try {
      for (const [from] of dirs) await mkdir(from);
      typed = await build({ on: true, possible: false }, { ...opts, outDir: dirs[0]![0], outPath });
    } catch {
      // Whatever it died of, the program has the answer of the first.
      return built;
    }
    if (!typed.ok) return built;
    for (const [from, to] of dirs) {
      await mkdir(to, { recursive: true });
      for (const name of await readdir(from)) await moveFile(join(from, name), join(to, name));
    }
    const placed = (path: string): string => {
      if (path === outPath) return opts.outPath;
      const [from, to] = dirs.find(([dir]) => dirname(path) === dir)!;
      return join(to, relative(from, path));
    };
    return { ...typed, binaryPath: placed(typed.binaryPath), cPath: placed(typed.cPath), ...(typed.irPath !== undefined ? { irPath: placed(typed.irPath) } : {}) };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    // Another disk. An executable that is running cannot be written over.
    await rm(to, { force: true });
    await copyFile(from, to);
  }
}

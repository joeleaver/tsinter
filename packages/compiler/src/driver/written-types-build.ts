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
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import type { CompileOptions, CompileResult } from "./options.js";
import { type Placement, PlacementError, placeFiles } from "./place-files.js";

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
export async function buildWrittenTypes(entryPath: string, opts: CompileOptions, build: (types: WrittenTypesBuild, opts: CompileOptions) => Promise<CompileResult>): Promise<CompileResult> {
  const types: WrittenTypesBuild = { on: false, possible: false };
  const built = await build(types, opts);
  if (built.ok || !types.possible) return built;
  // The program was refused, and that is its answer whatever goes wrong here:
  // the second build may die. Where only its files cannot be put in place, that
  // is said too, since the program itself is not what is wrong then.
  try {
    return (await buildElsewhere(opts, [entryPath, ...built.sourceTexts.keys()], build)) ?? built;
  } catch (e) {
    if (!(e instanceof PlacementError)) return built;
    const message = `the program builds with its variables typed by what is written to them, but nothing was written: ${e.message} (written-types:place)`;
    return { ...built, diagnostics: [...built.diagnostics, { code: "SC3001", message, loc: { file: entryPath, start: 0, end: 0 } }] };
  }
}

/** The build with the written types, its files put in place, or null where it
 * is refused. It runs elsewhere, so that nothing of it is left if it is not
 * taken. The executable is last in `dirs`: named like a file it is made from,
 * it is what stays, as in a build that runs in place. */
async function buildElsewhere(opts: CompileOptions, sources: readonly string[], build: (types: WrittenTypesBuild, opts: CompileOptions) => Promise<CompileResult>): Promise<CompileResult | null> {
  const stage = await mkdtemp(join(tmpdir(), "tsinter-build-"));
  try {
    const dirs: [from: string, to: string][] = [[join(stage, "out"), opts.outDir], [join(stage, "bin"), dirname(opts.outPath)]];
    const outPath = join(dirs[1]![0], basename(opts.outPath));
    for (const [from] of dirs) await mkdir(from);
    const typed = await build({ on: true, possible: false }, { ...opts, outDir: dirs[0]![0], outPath });
    if (!typed.ok) return null;
    const files: Placement[] = [];
    for (const [from, to] of dirs) for (const name of await readdir(from)) files.push({ from: join(from, name), to: join(to, name) });
    await placeFiles(files, sources);
    const placed = (path: string): string => {
      if (path === outPath) return opts.outPath;
      const [from, to] = dirs.find(([dir]) => dirname(path) === dir)!;
      return join(to, relative(from, path));
    };
    return { ...typed, binaryPath: placed(typed.binaryPath), cPath: placed(typed.cPath), ...(typed.irPath !== undefined ? { irPath: placed(typed.irPath) } : {}) };
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

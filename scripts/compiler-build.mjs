/* The compiler's build, and the record that says whether packages/compiler/dist is a finished, successful build of
 * the sources checked out. `pnpm build` in packages/compiler runs this script; tests/narrowing asks `builtCompiler`
 * before it measures dist, so it never measures a stale or broken compiler.
 *
 * The record (beside tsc's build info, never in dist, so it is not published) holds three things:
 *   - how the build ended: "ok" (tsc exited 0 and its inputs did not change while it ran), "failed" (tsc finished and
 *     reported errors; it still emitted, since the config has no noEmitOnError) or "edited" (tsc exited 0 but its inputs
 *     changed while it ran, so it may have read some of each);
 *   - the digest of tsc's inputs, taken BEFORE tsc starts: every file it compiles, the tsconfig files, the package.json
 *     files that decide each file's module format, and the version of the tsc that ran;
 *   - the digest of everything in dist, taken after tsc exits.
 * dist is the built compiler of these sources exactly when the record says "ok", its input digest is that of the
 * inputs now, and its dist digest is that of dist now.
 *
 * Why that is right whatever came before:
 *   - The record is removed before tsc starts and written (temp file + rename) only after tsc finishes. A build that
 *     is interrupted (Ctrl-C, a killed job, tsc dying of a signal or a crash) leaves no record, so dist is refused.
 *   - A build that fails records "failed", so dist is refused; reverting the sources does not change that, and if the
 *     revert also restored dist's text, the dist digest would match but "failed" still refuses until a build passes.
 *   - The dist digest makes any later change to dist refuse it: outputs copied in, a removed dist, a half-written file.
 *   - The input digest is taken before tsc reads anything, so an edit made while tsc runs leaves a record of the older
 *     inputs, which no longer match; the build also records "edited" when its inputs differ after tsc from before.
 *   - Contents, not file times: a touched source, a branch switch or a stash/pop that restores the same text leaves a
 *     right build right, and a build of other text is refused whatever its times.
 *
 * Incremental tsc trusts its build info to describe dist, and does not re-emit an output it believes current. That
 * trust holds only for a dist tsc itself left: so a build first checks that dist is the one the record describes
 * (after an ok, failed or edited build that ran to its end), and otherwise removes dist and the build info, and tsc
 * builds everything from nothing. Without that, a build after an interrupted one, or after dist was replaced, could
 * re-emit nothing and then stamp outputs it never wrote.
 *
 * What it cannot see: an edit made while tsc runs and reverted, byte for byte, before tsc exits (tsc may have read the
 * edited text, and the inputs before and after match); and two builds of one checkout at once. The JS tsc emits under
 * isolatedModules depends only on each file's text, the config and the tsc version, all in the digest; dependencies'
 * type declarations can change whether the build type-checks, not what it emits, and are not in the digest. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** The checkout this script is in. */
export const ROOT = join(fileURLToPath(import.meta.url), "../..");

/** The compiler package, relative to the checkout. */
const PACKAGE = "packages/compiler";

/** How a finished build ended. Only "ok" is a build to measure. */
const ENDINGS = ["ok", "failed", "edited"];

/** tsc's exit status when it reported errors and still emitted (ExitStatus.DiagnosticsPresent_OutputsGenerated). Any
 * other non-zero status may come from a crash part-way through, after which dist and the build info can disagree. */
const TSC_ERRORS_EMITTED = 2;

function filesUnder(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

/** A digest of the given lines and of every file's path (relative to root) and bytes, the same on any machine for the
 * same checkout. Files are sorted, so the order they are given in does not matter. A path may be a file or a
 * directory; a missing one counts as empty. */
export function digestOf(root, paths, lines = []) {
  const hash = createHash("sha256");
  for (const line of lines) hash.update(`${line}\n`);
  const files = [...new Set(paths.flatMap((p) => filesUnder(join(root, p))).map((f) => relative(root, f)))].sort();
  for (const file of files) hash.update(`${file}\0`).update(readFileSync(join(root, file))).update("\0");
  return hash.digest("hex");
}

/** The TypeScript that builds the compiler (the package's typescript5), and what its tsconfig says. */
function project(root) {
  const dir = join(root, PACKAGE);
  const ts = createRequire(join(dir, "package.json"))("typescript5");
  const configPath = join(dir, "tsconfig.json");
  const configFile = ts.readJsonConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonSourceFileConfigFileContent(configFile, ts.sys, dir, undefined, configPath);
  if (parsed.errors.length > 0) {
    const why = parsed.errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("; ");
    throw new Error(`${relative(root, configPath)} cannot be read: ${why}`);
  }
  const outDir = parsed.options.outDir;
  const buildInfo = ts.getTsBuildInfoEmitOutputFilePath(parsed.options);
  if (outDir === undefined || buildInfo === undefined) throw new Error(`${relative(root, configPath)} names no outDir or no build info file`);
  return {
    ts,
    dir,
    tsc: join(dirname(createRequire(join(dir, "package.json")).resolve("typescript5/package.json")), "bin/tsc"),
    configs: [configPath, ...(configFile.extendedSourceFiles ?? [])],
    fileNames: parsed.fileNames,
    outDir,
    buildInfo,
    record: `${buildInfo}.record.json`,
  };
}

/** The package.json nearest above each file: it says whether a .ts file is an ES module or CommonJS, which decides
 * what tsc emits for it. */
function packageScopes(fileNames) {
  const scopes = new Map();
  const scopeOf = (dir) => {
    if (scopes.has(dir)) return scopes.get(dir);
    const here = join(dir, "package.json");
    const scope = existsSync(here) ? here : dirname(dir) === dir ? null : scopeOf(dirname(dir));
    scopes.set(dir, scope);
    return scope;
  };
  return [...new Set(fileNames.map((f) => scopeOf(dirname(f))).filter((s) => s !== null))];
}

/** The digest of what tsc reads to build dist: see the comment at the top. */
function inputsDigest(root, p) {
  const files = [...p.fileNames, ...p.configs, ...packageScopes(p.fileNames)].map((f) => relative(root, f));
  return digestOf(root, files, [`tsc ${p.ts.version}`]);
}

const distDigest = (root, p) => digestOf(root, [relative(root, p.outDir)]);

/** The record of the last build that ran to its end, or why there is none to trust. */
function readRecord(p) {
  if (!existsSync(p.record)) return { missing: true };
  try {
    const r = JSON.parse(readFileSync(p.record, "utf8"));
    if (ENDINGS.includes(r.ended) && typeof r.inputs === "string" && typeof r.dist === "string") return { record: r };
  } catch {
    // An unreadable record is treated like a corrupt one below.
  }
  return { corrupt: true };
}

/** Writes the record so that a reader sees either none or a whole one. */
function writeRecord(p, record) {
  mkdirSync(dirname(p.record), { recursive: true });
  const temp = `${p.record}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(record)}\n`);
  renameSync(temp, p.record);
}

const REBUILD = "run pnpm build";

/** Why the compiler in dist is not the built compiler of the sources in `root`, or null when it is. */
export function builtCompiler(root = ROOT) {
  const p = project(root);
  if (!existsSync(join(p.outDir, "index.js"))) return `there is no build: ${REBUILD}`;
  const { record, missing } = readRecord(p);
  const at = relative(root, p.record);
  if (missing) return `no build of ${PACKAGE} ran to its end (no ${at}; one was interrupted, or dist was built otherwise): ${REBUILD}`;
  if (record === undefined) return `the record of the last build (${at}) is unreadable: ${REBUILD}`;
  if (record.ended === "failed") return `the last build of ${PACKAGE} failed: fix it and ${REBUILD}`;
  if (record.ended === "edited") return `${PACKAGE}'s sources changed while it was being built: ${REBUILD}`;
  if (record.dist !== distDigest(root, p)) return `${relative(root, p.outDir)} changed after it was built: ${REBUILD}`;
  const here = inputsDigest(root, p);
  if (record.inputs !== here) return `${relative(root, p.outDir)} was built from other sources (${record.inputs.slice(0, 16)}, these are ${here.slice(0, 16)}): ${REBUILD}`;
  return null;
}

/** Builds the compiler and records how the build ended; returns the exit status for the build. */
export function build(root = ROOT) {
  const p = project(root);
  const { record } = readRecord(p);
  if (record === undefined || record.dist !== distDigest(root, p)) {
    // dist is not the one tsc last left, so its build info cannot be trusted to say what is current: build from nothing.
    rmSync(p.outDir, { recursive: true, force: true });
    rmSync(p.buildInfo, { force: true });
  }
  rmSync(p.record, { force: true });
  const before = inputsDigest(root, p);
  const run = spawnSync(process.execPath, [p.tsc, "-p", join(p.dir, "tsconfig.json")], { cwd: p.dir, stdio: "inherit" });
  if (run.status === 0 || run.status === TSC_ERRORS_EMITTED) {
    const ended = run.status !== 0 ? "failed" : inputsDigest(root, p) === before ? "ok" : "edited";
    writeRecord(p, { ended, inputs: before, dist: distDigest(root, p) });
    if (ended === "edited") console.error(`${PACKAGE}: sources changed during the build; build again before measuring it`);
  }
  if (run.error !== undefined) throw run.error;
  return run.status ?? 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = build();
}

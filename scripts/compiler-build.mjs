/* The compiler's build, and the record that says whether packages/compiler/dist is a finished, successful build of
 * the sources checked out. `pnpm build` in packages/compiler runs this script; tests/narrowing asks `builtCompiler`
 * before it measures dist, so it never measures a stale or broken compiler.
 *
 * The build runs TypeScript's incremental compiler in this process, through its public API (what `tsc -p` does),
 * with one difference: TypeScript reads every file through a reader that reads it from disk once and then gives the
 * same text every time it is asked again. So each file tsc reads has exactly one text in the build, and the build
 * knows what it is. (tsc's own state, dist and the build info, is read afresh: it is output, not input.)
 *
 * The record (beside tsc's build info, never in dist, so it is not published) holds four things:
 *   - how the build ended: "ok" (no errors, and every file tsc read is on disk now as tsc read it), "failed" (tsc
 *     reported errors; it still emitted, since the config has no noEmitOnError) or "edited" (no errors, but some file
 *     on disk after the build differs from the text tsc read);
 *   - the files tsc read: every source of the program (the compiler's own, files it imports such as JSON, the
 *     dependencies' type declarations, TypeScript's lib files), the tsconfig files, and the package.json files it read
 *     (which decide each file's module format and how imports resolve), with the package.json nearest above each
 *     source whether or not tsc read it;
 *   - the digest of those files AS TSC READ THEM (each path, and its text or that it was not there), and of the
 *     version of the TypeScript that ran;
 *   - the digest of everything in dist, taken after the build.
 * dist is the built compiler of these sources exactly when the record says "ok", every file tsc would start from now
 * (the tsconfig's files, the tsconfig files, the nearest package.json files) is among the files it read, the digest
 * of those files now (read the way TypeScript reads them) is the recorded one, and dist's digest is the recorded one.
 *
 * Why that is right whatever came before:
 *   - The record is removed before the build starts and written (temp file + rename) only after it finishes. A build
 *     that is interrupted (Ctrl-C, a killed job, a crash) leaves no record, so dist is refused.
 *   - A build that fails records "failed", so dist is refused; reverting the sources does not change that, and if the
 *     revert also restored dist's text, the dist digest would match but "failed" still refuses until a build passes.
 *   - The dist digest makes any later change to dist refuse it: outputs copied in, a removed dist, a half-written file.
 *   - The input digest is of the text tsc compiled, not of what was on disk before or after it ran. An edit made while
 *     the build runs either lands before tsc reads that file (tsc compiles the edit, and the record says so) or after
 *     (tsc compiles the old text). Either way the record names the text dist was built from, so an edit made during a
 *     build and reverted before it ends (a stash and pop, a checkout and back) leaves a record of the edited text,
 *     which the sources no longer match. A build whose sources changed under it also ends "edited" and exits non-zero.
 *   - A source added since the build (a new file under src, a new package.json) is not among the files it read, so
 *     the build is refused; one removed, or one tsc found missing and that is there now, changes the digest.
 *   - Contents, not file times: a touched source, a branch switch or a stash/pop that restores the same text leaves a
 *     right build right, and a build of other text is refused whatever its times.
 *
 * dist is what a build from nothing would leave. Incremental tsc trusts its build info to describe dist, and does not
 * re-emit an output it believes current. That trust holds only for a dist tsc itself left: so a build first checks
 * that dist is the one the record describes (after an ok, failed or edited build that ran to its end), and otherwise
 * removes dist and the build info, and tsc builds everything from nothing. Without that, a build after an interrupted
 * one, or after dist was replaced, could re-emit nothing and then stamp outputs it never wrote. Incremental tsc also
 * never removes an output: one whose source was deleted, or that the config no longer asks for, stays. So after tsc
 * emits, a build that finds in dist a file that is not an output of a source of the program (as TypeScript names its
 * outputs) builds again from nothing; if dist still holds such a file then, the build fails loudly and records
 * nothing, since its idea of the outputs is wrong.
 *
 * What it cannot see: two builds of one checkout at once; and a file appearing where tsc only asked whether a file
 * exists (module resolution probes many paths that way, under node_modules above all), when that would change what
 * an import resolves to without changing any file tsc read. Installing or removing a dependency so is not seen; the
 * dependency's files that were read are in the digest, so changing them is. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The checkout this script is in. */
export const ROOT = join(fileURLToPath(import.meta.url), "../..");

/** The compiler package, relative to the checkout. */
const PACKAGE = "packages/compiler";

/** How a finished build ended. Only "ok" is a build to measure. */
const ENDINGS = ["ok", "failed", "edited"];

/** The build's exit statuses, as tsc's: 0 built, 2 errors reported and outputs emitted, 1 anything else that did not
 * build these sources (errors and nothing emitted, or sources edited during the build). */
const EXIT = { ok: 0, failed: 2, notBuilt: 1 };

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

/** The TypeScript that builds the compiler: the package's typescript5. */
const typescriptOf = (root) => createRequire(join(root, PACKAGE, "package.json"))("typescript5");

/** A TypeScript System that reads each file from disk once: every later read of that file, and every later question
 * whether it exists, gets the first answer. `texts` maps each absolute path read to the text it was given (undefined
 * for a file that was not there). Paths passed to `afresh` (a file, or a directory and all under it) are read from
 * disk every time and are not in `texts`: tsc's own outputs and build info. */
function readingOnce(ts, dir) {
  const texts = new Map();
  const exists = new Map();
  const fresh = [];
  const isFresh = (key) => fresh.some((f) => key === f || key.startsWith(f + sep));
  const system = {
    ...ts.sys,
    getCurrentDirectory: () => dir,
    readFile(path, encoding) {
      const key = resolve(dir, path);
      if (isFresh(key)) return ts.sys.readFile(key, encoding);
      if (!texts.has(key)) texts.set(key, ts.sys.readFile(key, encoding));
      return texts.get(key);
    },
    fileExists(path) {
      const key = resolve(dir, path);
      if (isFresh(key)) return ts.sys.fileExists(key);
      if (texts.has(key)) return texts.get(key) !== undefined;
      if (!exists.has(key)) exists.set(key, ts.sys.fileExists(key));
      return exists.get(key);
    },
  };
  return { system, texts, afresh: (...paths) => fresh.push(...paths.map((p) => resolve(p))) };
}

/** What the compiler's tsconfig says, read through `system`. */
function project(root, ts, system) {
  const dir = join(root, PACKAGE);
  const configPath = join(dir, "tsconfig.json");
  const configFile = ts.readJsonConfigFile(configPath, (path) => system.readFile(path));
  const parsed = ts.parseJsonSourceFileConfigFileContent(configFile, system, dir, undefined, configPath);
  if (parsed.errors.length > 0) {
    const why = parsed.errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("; ");
    throw new Error(`${relative(root, configPath)} cannot be read: ${why}`);
  }
  const outDir = parsed.options.outDir;
  const buildInfo = ts.getTsBuildInfoEmitOutputFilePath(parsed.options);
  if (outDir === undefined || buildInfo === undefined) throw new Error(`${relative(root, configPath)} names no outDir or no build info file`);
  return {
    ts,
    system,
    dir,
    parsed,
    configs: [configPath, ...(configFile.extendedSourceFiles ?? [])],
    fileNames: parsed.fileNames,
    outDir,
    buildInfo,
    record: `${buildInfo}.record.json`,
  };
}

/** The package.json nearest above each file: it says whether a .ts file is an ES module or CommonJS, which decides
 * what tsc emits for it. */
function packageScopes(fileNames, system) {
  const scopes = new Map();
  const scopeOf = (dir) => {
    if (scopes.has(dir)) return scopes.get(dir);
    const here = join(dir, "package.json");
    const scope = system.fileExists(here) ? here : dirname(dir) === dir ? null : scopeOf(dirname(dir));
    scopes.set(dir, scope);
    return scope;
  };
  return [...new Set(fileNames.map((f) => scopeOf(dirname(f))).filter((s) => s !== null))];
}

/** The files any build of `p` starts from, relative to root: the tsconfig's files, the tsconfig files, and the
 * package.json nearest above each source. */
const startingFiles = (root, p) =>
  [...p.fileNames, ...p.configs, ...packageScopes(p.fileNames, p.system)].map((f) => relative(root, resolve(f)));

/** The digest of `files` (paths relative to root), each as `system` reads it, and of the TypeScript version: see the
 * comment at the top. A file that is not there counts as absent, which differs from any text, the empty one too. */
function filesDigest(root, ts, system, files) {
  const hash = createHash("sha256").update(`tsc ${ts.version}\n`);
  for (const name of [...files].sort()) {
    const text = system.readFile(resolve(root, name));
    hash.update(`${name}\0`).update(text === undefined ? "absent\0" : `${Buffer.byteLength(text)}\0`);
    if (text !== undefined) hash.update(text);
  }
  return hash.digest("hex");
}

/** The compiler's project as it is on disk now. */
const onDisk = (root) => {
  const ts = typescriptOf(root);
  return project(root, ts, ts.sys);
};

/** Why the files a build read (`files`, with their digest `inputs`) are not the sources on disk now, or null. */
function sourcesChanged(root, p, files, inputs) {
  const read = new Set(files);
  const unread = startingFiles(root, p).filter((f) => !read.has(f));
  if (unread.length > 0) return `it did not read ${unread[0]}${unread.length > 1 ? ` and ${unread.length - 1} more` : ""}`;
  const here = filesDigest(root, p.ts, p.ts.sys, files);
  return inputs === here ? null : `${inputs.slice(0, 16)}, these are ${here.slice(0, 16)}`;
}

const distDigest = (root, p) => digestOf(root, [relative(root, p.outDir)]);

/** The record of the last build that ran to its end, or why there is none to trust. */
function readRecord(p) {
  if (!existsSync(p.record)) return { missing: true };
  try {
    const r = JSON.parse(readFileSync(p.record, "utf8"));
    const files = Array.isArray(r.files) && r.files.every((f) => typeof f === "string");
    if (ENDINGS.includes(r.ended) && files && typeof r.inputs === "string" && typeof r.dist === "string") return { record: r };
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
  const p = onDisk(root);
  if (!existsSync(join(p.outDir, "index.js"))) return `there is no build: ${REBUILD}`;
  const { record, missing } = readRecord(p);
  const at = relative(root, p.record);
  if (missing) return `no build of ${PACKAGE} ran to its end (no ${at}; one was interrupted, or dist was built otherwise): ${REBUILD}`;
  if (record === undefined) return `the record of the last build (${at}) is unreadable: ${REBUILD}`;
  if (record.ended === "failed") return `the last build of ${PACKAGE} failed: fix it and ${REBUILD}`;
  if (record.ended === "edited") return `${PACKAGE}'s sources changed while it was being built: ${REBUILD}`;
  if (record.dist !== distDigest(root, p)) return `${relative(root, p.outDir)} changed after it was built: ${REBUILD}`;
  const changed = sourcesChanged(root, p, record.files, record.inputs);
  if (changed !== null) return `${relative(root, p.outDir)} was built from other sources (${changed}): ${REBUILD}`;
  return null;
}

/** Compiles `p` as `tsc -p` does (performIncrementalCompilation: the same diagnostics, in the same order, and the same
 * emit), reporting diagnostics on stdout. Returns whether tsc reported errors, whether it emitted, and the program. */
function compile(p) {
  const { ts, system, parsed } = p;
  const host = ts.createIncrementalCompilerHost(parsed.options, system);
  host.jsDocParsingMode = ts.JSDocParsingMode.ParseForTypeErrors;
  const builder = ts.createIncrementalProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    configFileParsingDiagnostics: ts.getConfigFileParsingDiagnostics(parsed),
    projectReferences: parsed.projectReferences,
    host,
  });
  const diagnostics = [...builder.getConfigFileParsingDiagnostics()];
  const fromConfig = diagnostics.length;
  diagnostics.push(...builder.getSyntacticDiagnostics());
  if (diagnostics.length === fromConfig) {
    diagnostics.push(...builder.getOptionsDiagnostics(), ...builder.getGlobalDiagnostics());
    if (diagnostics.length === fromConfig) diagnostics.push(...builder.getSemanticDiagnostics());
  }
  const emitted = builder.emit();
  diagnostics.push(...emitted.diagnostics);
  const all = ts.sortAndDeduplicateDiagnostics(diagnostics);
  const pretty = parsed.options.pretty ?? system.writeOutputIsTTY?.() ?? false;
  const format = { getCanonicalFileName: (f) => f, getCurrentDirectory: () => p.dir, getNewLine: () => system.newLine };
  for (const d of all) system.write(pretty ? ts.formatDiagnosticsWithColorAndContext([d], format) : ts.formatDiagnostic(d, format));
  const errors = all.filter((d) => d.category === ts.DiagnosticCategory.Error).length;
  if (pretty && errors > 0) system.write(`${system.newLine}Found ${errors} error${errors === 1 ? "" : "s"}.${system.newLine}`);
  return { errors: errors > 0, emitted: !emitted.emitSkipped, program: builder.getProgram() };
}

/** The files in dist that are not outputs of a source of `program`, as TypeScript names each source's outputs. */
function strays(p, program) {
  const { ts } = p;
  const sources = program
    .getSourceFiles()
    .filter((sf) => !sf.isDeclarationFile && !program.isSourceFileDefaultLibrary(sf) && !program.isSourceFileFromExternalLibrary(sf))
    .map((sf) => sf.fileName);
  const line = { ...p.parsed, fileNames: [...new Set([...p.parsed.fileNames, ...sources])] };
  const ignoreCase = !p.system.useCaseSensitiveFileNames;
  const outputs = new Set(sources.flatMap((f) => ts.getOutputFileNames(line, f, ignoreCase)).map((f) => resolve(f)));
  return filesUnder(p.outDir).filter((f) => !outputs.has(resolve(f)) && resolve(f) !== resolve(p.buildInfo));
}

/** Removes dist and the build info, so that tsc builds everything from nothing. */
function startOver(p) {
  rmSync(p.outDir, { recursive: true, force: true });
  rmSync(p.buildInfo, { force: true });
}

/** Builds the compiler and records how the build ended; returns the exit status for the build. */
export function build(root = ROOT) {
  const ts = typescriptOf(root);
  const { system, texts, afresh } = readingOnce(ts, join(root, PACKAGE));
  const p = project(root, ts, system);
  afresh(p.outDir, p.buildInfo, p.record);
  const { record } = readRecord(p);
  // dist is not the one tsc last left, so its build info cannot be trusted to say what is current: build from nothing.
  let fromNothing = record === undefined || record.dist !== distDigest(root, p);
  if (fromNothing) startOver(p);
  rmSync(p.record, { force: true });
  let run = compile(p);
  if (!run.errors && !fromNothing && strays(p, run.program).length > 0) {
    // Incremental tsc left outputs no source makes now (a deleted source's, say): build from nothing.
    startOver(p);
    fromNothing = true;
    run = compile(p);
  }
  const left = run.errors ? [] : strays(p, run.program);
  if (left.length > 0) {
    throw new Error(`a build from nothing left files in dist that are not outputs of a source: ${left.map((f) => relative(root, f)).join(", ")}`);
  }
  // tsc gets every source's text through `system`; one it read some other way would not be the text the record names.
  const unread = run.program.getSourceFiles().filter((sf) => !texts.has(resolve(sf.fileName)));
  if (unread.length > 0) throw new Error(`TypeScript read ${unread.map((sf) => relative(root, sf.fileName)).join(", ")} other than through the build`);
  const files = [...new Set([...startingFiles(root, p), ...[...texts.keys()].map((f) => relative(root, f))])].sort();
  const inputs = filesDigest(root, ts, system, files);
  const ended = run.errors ? "failed" : sourcesChanged(root, onDisk(root), files, inputs) === null ? "ok" : "edited";
  writeRecord(p, { ended, files, inputs, dist: distDigest(root, p) });
  if (ended === "edited") console.error(`${PACKAGE}: sources changed during the build; build again before measuring it`);
  if (ended === "ok") return EXIT.ok;
  return ended === "failed" && run.emitted ? EXIT.failed : EXIT.notBuilt;
}

/** Whether this file is the script node was asked to run, however the path to it was spelled (a symlink, `..`). */
const isMain = () => process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));

if (isMain()) {
  process.exitCode = build();
}

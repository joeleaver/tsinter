#!/usr/bin/env node
/* split-equiv: the corpus-equivalence gate for pure-move units (the oversize-file split).
 *
 * A pure move changes where code lives, never what the compiler does. This script proves that on the whole corpus:
 * it builds the compiler at a base commit and the compiler in the working tree, compiles every program the wasm
 * differential harness compiles (tests/harness/wasm-differential.test.ts: each tests/corpus/<name>.{ts,js,mjs,cjs}
 * and tests/corpus/<dir>/main.{ts,js,mjs,cjs}, same options: backend "wasm", `dynamic` from the `// @dynamic` directive) with
 * each, and compares, per program:
 *   - outcome: the census classification (claimed, refused:<kind> as the harness reads the SC3001 kind, or
 *     failed:<codes>), and a thrown compile as threw:<name>: <message>;
 *   - diagnostics: every diagnostic, whole;
 *   - survey: the wasm survey a refusal carries, in order;
 *   - ir: the lowered IR as JSON (CompileOptions.emitIr; written for backend refusals too);
 *   - wasm: the emitted module's bytes.
 * Both compilers compile the same files (the working tree's corpus) from the same cwd, so no path differs between the
 * two runs except the compilers' own locations (their packages/ and node_modules/) and the output dirs; those are
 * replaced by <compiler> and <out> in the text artifacts before they are compared. The .wasm bytes are compared raw.
 *
 * Usage (from a checkout, after `pnpm install`):
 *   node scripts/split-equiv.mjs --base <ref|sha> [--jobs N] [--show N] [--filter TEXT] [--limit N] [--keep]
 *                                [--no-head-build] [--repo-url URL]
 *   --base      the commit to compare against: for a unit, its merge-base with origin/develop. A ref or sha that
 *               does not resolve in this checkout is fetched (depth 1) from --repo-url, an `origin/` prefix
 *               stripped (`origin/develop` fetches GitHub's current develop).
 *   --jobs      compile processes at once, both sides together (default $SCRIPTC_TEST_WORKERS, else 4).
 *   --show      how many differences to print (default 20).
 *   --filter    only programs whose corpus path contains TEXT; --limit: only the first N programs (smoke runs).
 *   --keep      keep the scratch dir (both builds and every program's artifacts) and print its path.
 *   --no-head-build  use the working tree's existing build (it must still be a finished build of its sources).
 * Exit status: 0 every program identical; 1 some program differs; 2 the comparison could not run.
 *
 * On nico (the way to run it; nico.sh syncs the working tree but no git history, so the base is fetched from GitHub;
 * pass the exact merge-base so nico compares against what the laptop sees):
 *   ~/dev/tsinter-tools/nico.sh <worktree> -- node scripts/split-equiv.mjs --base "$(git -C <worktree> merge-base HEAD origin/develop)"
 *   ~/dev/tsinter-tools/nico.sh <worktree> -- node scripts/split-equiv.mjs --base origin/develop
 * Start it with ~/dev/tsinter-tools/bgrun.sh and wait with waitdone.sh, as every long nico run.
 *
 * The base is extracted with `git archive` into a temporary dir under $TMPDIR, installed with
 * `pnpm install --frozen-lockfile --prefer-offline` and built with `pnpm build`; the dir is removed afterwards. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const SELF = fileURLToPath(import.meta.url);
const ROOT = resolve(dirname(SELF), "..");
const DEFAULT_REPO_URL = "https://github.com/joeleaver/tsinter.git";
/** The artifacts compared, in the order a difference is reported. */
const FIELDS = ["outcome", "diagnostics", "survey", "ir", "wasm"];

class SetupError extends Error {}

// ---- the worker: one compiler, one list of programs ------------------------------------------------------------

/* `node split-equiv.mjs --worker <compilerRoot> <outDir> <listFile> <resultFile>`: compiles each program in the list
 * with the compiler built in <compilerRoot>, in order, and appends one JSON line per program to <resultFile>. */
async function worker([compilerRoot, outDir, listFile, resultFile, keep]) {
  const { compile } = await import(pathToFileURL(join(compilerRoot, "packages/compiler/dist/index.js")).href);
  const programs = JSON.parse(readFileSync(listFile, "utf8"));
  const replacements = pathReplacements(compilerRoot, outDir);
  const norm = (text) => replacements.reduce((t, [from, to]) => t.split(from).join(to), text);
  for (const { index, name, file } of programs) {
    const dir = join(outDir, String(index));
    const record = { name };
    try {
      const res = await compile(file, {
        outPath: join(dir, "program.wasm"),
        outDir: dir,
        dynamic: wantsDynamic(file),
        backend: "wasm",
        emitIr: true,
      });
      record.outcome = res.ok ? "claimed" : classifyRefusal(res.diagnostics);
      record.diagnostics = res.ok ? "" : norm(JSON.stringify(res.diagnostics));
      record.survey = res.ok ? "" : JSON.stringify(res.wasmSurvey ?? null);
      record.ir = res.irPath !== undefined ? digest(norm(readFileSync(res.irPath, "utf8"))) : "";
      record.wasm = res.ok ? digest(readFileSync(res.binaryPath)) : "";
    } catch (err) {
      // The stack is left out on purpose: a pure move changes the compiler's line numbers.
      record.outcome = norm(`threw:${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`);
      for (const f of FIELDS.slice(1)) record[f] = "";
    }
    appendFileSync(resultFile, `${JSON.stringify(record)}\n`);
    if (keep !== "keep") rmSync(dir, { recursive: true, force: true });
  }
}

/** The census classification, read exactly as the wasm differential harness reads a refusal. */
function classifyRefusal(diagnostics) {
  const codes = diagnostics.map((d) => d.code);
  if (codes.length === 1 && codes[0] === "SC3001") {
    return `refused:${/\(([^)]+)\)/.exec(diagnostics[0].message)?.[1] ?? "?"}`;
  }
  return `failed:${codes.join(",")}`;
}

/** The harness's `wantsDynamic`: a `// @dynamic` line among the first two. */
function wantsDynamic(file) {
  return readFileSync(file, "utf8").split("\n", 2).some((l) => /^\/\/ @dynamic\s*$/.test(l));
}

/** Each path that differs between the two runs, as written and resolved, with its stand-in. The compiler's root
 * itself is not one: the head compiler's root is the checkout the corpus is in. Longest first, so a path inside
 * another is replaced before the shorter one. */
function pathReplacements(compilerRoot, outDir) {
  const pairs = [];
  const paths = [
    [join(compilerRoot, "packages"), "<compiler>/packages"],
    [join(compilerRoot, "node_modules"), "<compiler>/node_modules"],
    [outDir, "<out>"],
  ];
  for (const [path, to] of paths) {
    for (const p of new Set([resolve(path), realpathSync(path)])) pairs.push([p, to]);
  }
  return pairs.sort((a, b) => b[0].length - a[0].length);
}

function digest(data) {
  return createHash("sha256").update(data).digest("hex");
}

// ---- the driver ------------------------------------------------------------------------------------------------

function log(message) {
  process.stderr.write(`split-equiv ${new Date().toISOString().slice(11, 19)}  ${message}\n`);
}

/** Runs a command; resolves with its stdout, rejects with the tail of its output when it fails. */
function run(cmd, args, { cwd, input } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    if (input !== undefined) input(child.stdin);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      const stdout = Buffer.concat(out).toString("utf8");
      if (code === 0) return resolvePromise(stdout);
      const tail = `${stdout}${Buffer.concat(err).toString("utf8")}`.trimEnd().split("\n").slice(-30).join("\n");
      reject(new SetupError(`${cmd} ${args.join(" ")} (in ${cwd ?? process.cwd()}) failed (${signal ?? `exit ${code}`}):\n${tail}`));
    });
  });
}

async function revParse(rev) {
  try {
    return (await run("git", ["-C", ROOT, "rev-parse", "--verify", "--quiet", `${rev}^{commit}`])).trim();
  } catch {
    return null;
  }
}

/** The base commit's sha, fetching it from `repoUrl` when this checkout does not have it. */
async function resolveBase(base, repoUrl) {
  const local = await revParse(base);
  if (local !== null) return local;
  const wanted = base.replace(/^origin\//, "");
  log(`${base} is not in this checkout; fetching ${wanted} from ${repoUrl}`);
  await run("git", ["-C", ROOT, "fetch", "--quiet", "--no-tags", "--depth=1", repoUrl, wanted]);
  const fetched = /^[0-9a-f]{40}$/.test(wanted) ? await revParse(wanted) : await revParse("FETCH_HEAD");
  if (fetched === null) throw new SetupError(`fetched ${wanted} from ${repoUrl}, but it does not resolve to a commit`);
  return fetched;
}

/** Extracts the base commit's tree into `dir` (git archive | tar). */
async function extractBase(sha, dir) {
  mkdirSync(dir, { recursive: true });
  const archive = spawn("git", ["-C", ROOT, "archive", "--format=tar", sha], { stdio: ["ignore", "pipe", "inherit"] });
  const archived = new Promise((res, rej) => {
    archive.on("error", rej);
    archive.on("close", (code) => (code === 0 ? res() : rej(new SetupError(`git archive ${sha} failed (exit ${code})`))));
  });
  await Promise.all([run("tar", ["-x", "-C", dir], { input: (stdin) => archive.stdout.pipe(stdin) }), archived]);
}

/** Builds the compiler in `root` and insists the build is a finished build of exactly the sources there. */
async function buildCompiler(root, label, { install, build }) {
  if (install) {
    log(`${label}: pnpm install`);
    await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: root });
  }
  if (build) {
    log(`${label}: pnpm build`);
    await run("pnpm", ["build"], { cwd: root });
  }
  const { builtCompiler } = await import(pathToFileURL(join(root, "scripts/compiler-build.mjs")).href);
  const why = builtCompiler(root);
  if (why !== null) throw new SetupError(`${label}: packages/compiler/dist is not a build of its sources: ${why}`);
}

/** The corpus programs, enumerated exactly as the wasm differential harness enumerates them. */
function corpusPrograms() {
  const corpusDir = join(ROOT, "tests/corpus");
  const files = ["ts", "js", "mjs", "cjs"]
    .flatMap((ext) => [...globSync(join(corpusDir, `*.${ext}`)), ...globSync(join(corpusDir, `*/main.${ext}`))])
    .sort();
  return files.map((file) => ({ name: file.slice(corpusDir.length + 1), file }));
}

/** Runs `tasks` (functions returning promises), at most `limit` at once. */
async function pool(tasks, limit) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) await tasks[next++]();
  });
  await Promise.all(lanes);
}

/** The worker runs that compile `programs` with the compiler in `compilerRoot`, split over `shards` processes, and
 * the files their records land in. */
function compileTasks(side, compilerRoot, programs, shards, scratch, keep) {
  const sideDir = join(scratch, side);
  const tasks = [];
  const resultFiles = [];
  for (let s = 0; s < shards; s++) {
    const slice = programs.filter((p) => p.index % shards === s);
    if (slice.length === 0) continue;
    const listFile = join(sideDir, `list-${s}.json`);
    const resultFile = join(sideDir, `result-${s}.jsonl`);
    const outDir = join(sideDir, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(listFile, JSON.stringify(slice));
    writeFileSync(resultFile, "");
    resultFiles.push(resultFile);
    tasks.push(() =>
      run(process.execPath, [SELF, "--worker", compilerRoot, outDir, listFile, resultFile, keep ? "keep" : "drop"], {
        cwd: ROOT,
      }).catch((err) => {
        throw new SetupError(`${side} compile worker ${s} died: ${err.message}`);
      }),
    );
  }
  return { tasks, resultFiles };
}

function readRecords(resultFiles) {
  const records = new Map();
  for (const f of resultFiles) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (line === "") continue;
      const r = JSON.parse(line);
      records.set(r.name, r);
    }
  }
  return records;
}

function short(value) {
  const s = value === undefined ? "(no result)" : value === "" ? "(none)" : value;
  return s.length > 300 ? `${s.slice(0, 300)}… (${s.length} chars)` : s;
}

function compare(programs, baseRecords, headRecords) {
  const differences = [];
  const outcomes = new Map();
  for (const { name } of programs) {
    const b = baseRecords.get(name);
    const h = headRecords.get(name);
    if (b === undefined || h === undefined) {
      differences.push({ name, fields: ["result"], b, h });
      continue;
    }
    const fields = FIELDS.filter((f) => b[f] !== h[f]);
    if (fields.length > 0) differences.push({ name, fields, b, h });
    const kind = h.outcome.split(":", 1)[0];
    outcomes.set(kind, (outcomes.get(kind) ?? 0) + 1);
  }
  return { differences, outcomes };
}

function report(differences, outcomes, programs, show) {
  const tally = [...outcomes].map(([k, n]) => `${k} ${n}`).join(", ");
  const lines = [`${programs.length} programs compared (head: ${tally}); artifacts per program: ${FIELDS.join(", ")}`];
  if (differences.length === 0) {
    lines.push("IDENTICAL: every program's outcome, diagnostics, survey, IR and .wasm bytes match");
  } else {
    lines.push(`DIFFERENT: ${differences.length} program(s) differ; the first ${Math.min(show, differences.length)}:`);
    for (const d of differences.slice(0, show)) {
      lines.push(`  ${d.name}: ${d.fields.join(", ")}`);
      for (const f of d.fields) {
        if (f === "result") {
          lines.push(`      base ${d.b === undefined ? "has no result" : "ok"}; head ${d.h === undefined ? "has no result" : "ok"}`);
        } else if (f === "outcome" || f === "diagnostics" || f === "survey") {
          lines.push(`      ${f} base: ${short(d.b[f])}`, `      ${f} head: ${short(d.h[f])}`);
        }
      }
    }
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function main() {
  if (process.argv[2] === "--worker") return worker(process.argv.slice(3));
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      jobs: { type: "string" },
      show: { type: "string", default: "20" },
      filter: { type: "string" },
      limit: { type: "string" },
      keep: { type: "boolean", default: false },
      "no-head-build": { type: "boolean", default: false },
      "repo-url": { type: "string", default: DEFAULT_REPO_URL },
    },
  });
  if (values.base === undefined) throw new SetupError("--base <ref|sha> is required (see the header of scripts/split-equiv.mjs)");
  const jobs = Number(values.jobs ?? process.env["SCRIPTC_TEST_WORKERS"] ?? 4);
  const show = Number(values.show);
  if (!Number.isInteger(jobs) || jobs < 1) throw new SetupError(`--jobs must be a positive integer, not ${values.jobs}`);
  if (!Number.isInteger(show) || show < 0) throw new SetupError(`--show must be a non-negative integer, not ${values.show}`);

  const baseSha = await resolveBase(values.base, values["repo-url"]);
  const headSha = await revParse("HEAD");
  const headStatus = headSha === null ? "" : (await run("git", ["-C", ROOT, "status", "--porcelain"])).trim();
  const headLabel = headSha === null ? "the working tree (no git history here)" : `${headSha}${headStatus === "" ? "" : " + uncommitted changes"}`;
  log(`base ${baseSha}; head ${headLabel}`);

  let programs = corpusPrograms();
  if (values.filter !== undefined) programs = programs.filter((p) => p.name.includes(values.filter));
  if (values.limit !== undefined) programs = programs.slice(0, Number(values.limit));
  programs = programs.map((p, index) => ({ ...p, index }));
  if (programs.length === 0) throw new SetupError("no corpus program matches");

  const scratch = mkdtempSync(join(tmpdir(), "split-equiv-"));
  const cleanup = () => {
    if (!values.keep) rmSync(scratch, { recursive: true, force: true });
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      cleanup();
      process.exit(2);
    });
  }
  try {
    const baseRoot = join(scratch, "base-src");
    log(`extracting ${baseSha.slice(0, 12)} into ${baseRoot}`);
    await extractBase(baseSha, baseRoot);
    // The two builds run one after the other: each is a whole tsc build, and nico runs one heavy job at a time.
    await buildCompiler(baseRoot, "base", { install: true, build: true });
    await buildCompiler(ROOT, "head", { install: false, build: !values["no-head-build"] });

    const shards = Math.max(1, Math.ceil(jobs / 2));
    log(`compiling ${programs.length} programs with each compiler (${shards} processes per side, ${jobs} at once)`);
    const base = compileTasks("base", baseRoot, programs, shards, scratch, values.keep);
    const head = compileTasks("head", ROOT, programs, shards, scratch, values.keep);
    await pool([...base.tasks, ...head.tasks], jobs);

    const { differences, outcomes } = compare(programs, readRecords(base.resultFiles), readRecords(head.resultFiles));
    process.stdout.write(`split-equiv: base ${baseSha} vs head ${headLabel}\n`);
    report(differences, outcomes, programs, show);
    if (values.keep) process.stdout.write(`scratch kept: ${scratch}\n`);
    return differences.length === 0 ? 0 : 1;
  } finally {
    cleanup();
  }
}

main().then(
  (code) => process.exit(code ?? 0),
  (err) => {
    process.stderr.write(`split-equiv: ${err instanceof SetupError ? err.message : (err?.stack ?? String(err))}\n`);
    process.exit(2);
  },
);

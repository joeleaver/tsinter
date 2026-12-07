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
 *   - wasm: the emitted module's bytes;
 *   - native: the wasm-native lane's translation (on by default; --no-native skips it). The wasm-native differential
 *     harness (tests/harness/wasmnative-differential.test.ts) compiles the same programs with the same options but
 *     `backend: "wasm-native"`, which lowers and emits exactly as `backend: "wasm"` does (driver/compile.ts takes one
 *     path for both up to the emitted module) and then translates that module to C (backend/wasm-native.ts
 *     translateForNativeRunner over backend/wasm2c.ts) and links it with clang. So for every program the wasm lane
 *     claims, the gate checks the runner's target (nativeTargetOs) and translates the module with each side's own
 *     translator, comparing the C text, or the refusal (error name, message and the missing host import) when the
 *     translator refuses. The clang link is not run: it compiles C the comparison has already proved identical. A
 *     program the wasm lane refuses never reaches the translator on either lane; its refusal is already compared.
 *     If the native target refuses on this host so that no module is translated, the run exits 2 (it compared nothing).
 *     Not covered: wasm2c's other entry point, `wasmToC` (the regex-engine subset, backend/regex-native.ts). A unit
 *     that moves wasm2c code also runs packages/compiler/test/native-regex-engine-drift.test.ts (a legacy-lane file:
 *     SCRIPTC_LEGACY_LANES=1, tests/harness/legacy-lanes.ts), which checks that
 *     path against the checked-in scr_regex_engine.h.
 * Each side's workers get their own fresh provenance source cache (SCRIPTC_PROVENANCE_CACHE, under the scratch dir),
 * so neither side reads trees the other (or an earlier run) fetched.
 * Both compilers compile the same files (the working tree's corpus) from the same cwd, so no path differs between the
 * two runs except the compilers' own locations (their packages/ and node_modules/) and the output dirs; those (and
 * each side's provenance cache) are replaced by <compiler>, <out> and <provenance> in the text artifacts (the C text
 * included) before they are compared. The .wasm bytes are compared raw.
 *
 * Usage (from a checkout, after `pnpm install`):
 *   node scripts/split-equiv.mjs --base <ref|sha> [--jobs N] [--show N] [--filter TEXT] [--limit N] [--keep]
 *                                [--no-native] [--no-head-build] [--repo-url URL]
 *   --base      the commit to compare against: for a unit, its merge-base with origin/develop,
 *               `--base "$(git merge-base HEAD origin/develop)"`. The base must contain U0's driver/compile.ts change
 *               (the wasm lane writing the IR before it emits, so a refusal carries its IR), i.e. be any develop
 *               commit after U0 merged: an older base writes no IR for refused programs, and every refused program
 *               then differs. A ref or sha that does not resolve in this checkout is fetched (depth 1) from
 *               --repo-url, an `origin/` prefix stripped (`origin/develop` fetches GitHub's current develop).
 *   --jobs      compile processes at once, both sides together (default $SCRIPTC_TEST_WORKERS, else 4).
 *   --show      how many differences to print (default 20).
 *   --filter    only programs whose corpus path contains TEXT; --limit: only the first N programs (smoke runs).
 *   --keep      keep the scratch dir (both builds and every program's artifacts) and print its path.
 *   --no-native skip the wasm-native translation comparison (the native field). Only for a unit that cannot touch
 *               the translator; the default compares it.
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
const FIELDS = ["outcome", "diagnostics", "survey", "ir", "wasm", "native"];

class SetupError extends Error {}

// ---- the worker: one compiler, one list of programs ------------------------------------------------------------

/* `node split-equiv.mjs --worker <compilerRoot> <outDir> <listFile> <resultFile> <keep|drop> <native|no-native>`:
 * compiles each program in the list with the compiler built in <compilerRoot>, in order, and appends one JSON line
 * per program to <resultFile>. The driver sets SCRIPTC_PROVENANCE_CACHE to the side's own cache dir. */
async function worker([compilerRoot, outDir, listFile, resultFile, keep, nativeMode]) {
  const dist = join(compilerRoot, "packages/compiler/dist");
  const { compile } = await import(pathToFileURL(join(dist, "index.js")).href);
  // The wasm-native lane's own steps after the module (driver/compile.ts's wasm-native branch). They are not on the
  // package's public surface, so they come from the built file; a side missing them fails the run, never skips.
  const native = nativeMode === "native" ? await nativeTranslator(dist) : null;
  const programs = JSON.parse(readFileSync(listFile, "utf8"));
  const provenance = process.env["SCRIPTC_PROVENANCE_CACHE"];
  if (provenance === undefined) throw new Error("the worker needs SCRIPTC_PROVENANCE_CACHE (the driver sets it)");
  const replacements = pathReplacements(compilerRoot, outDir, provenance);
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
      const bytes = res.ok ? readFileSync(res.binaryPath) : null;
      record.wasm = bytes !== null ? digest(bytes) : "";
      record.native = bytes !== null && native !== null ? native(bytes, norm) : "";
    } catch (err) {
      // The stack is left out on purpose: a pure move changes the compiler's line numbers.
      record.outcome = norm(`threw:${describeError(err)}`);
      for (const f of FIELDS.slice(1)) record[f] = "";
    }
    appendFileSync(resultFile, `${JSON.stringify(record)}\n`);
    if (keep !== "keep") rmSync(dir, { recursive: true, force: true });
  }
}

/** Loads a compiler's wasm-native translation steps; returns the per-program translation (the C text's digest, or
 * the refusal, as the lane's driver would meet it: target check first, then the translation). */
async function nativeTranslator(dist) {
  const file = join(dist, "backend/wasm-native.js");
  if (!existsSync(file)) throw new Error(`${file} does not exist: the wasm-native lane's entry moved; update split-equiv`);
  const mod = await import(pathToFileURL(file).href);
  for (const name of ["nativeTargetOs", "translateForNativeRunner"]) {
    if (typeof mod[name] !== "function") throw new Error(`${file} does not export ${name}: update split-equiv`);
  }
  return (bytes, norm) => {
    try {
      mod.nativeTargetOs();
    } catch (err) {
      return norm(`refused-target:${describeError(err)}`);
    }
    try {
      return `c:${digest(norm(mod.translateForNativeRunner(bytes)))}`;
    } catch (err) {
      const host = err !== null && typeof err === "object" && typeof err.importName === "string" ? ` [host:${err.importName}]` : "";
      return norm(`refused:${describeError(err)}${host}`);
    }
  };
}

function describeError(err) {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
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
function pathReplacements(compilerRoot, outDir, provenance) {
  const pairs = [];
  mkdirSync(provenance, { recursive: true });
  const paths = [
    [join(compilerRoot, "packages"), "<compiler>/packages"],
    [join(compilerRoot, "node_modules"), "<compiler>/node_modules"],
    [outDir, "<out>"],
    [provenance, "<provenance>"],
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
function run(cmd, args, { cwd, input, env } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, { cwd, env: env ?? process.env, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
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
 * the files their records land in. The side's workers share one provenance cache of their own, fresh for this run
 * (it lives in the scratch dir, removed with it). */
function compileTasks(side, compilerRoot, programs, shards, scratch, { keep, native }) {
  const sideDir = join(scratch, side);
  const provenance = join(sideDir, "provenance");
  mkdirSync(provenance, { recursive: true });
  const env = { ...process.env, SCRIPTC_PROVENANCE_CACHE: provenance };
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
      run(
        process.execPath,
        [SELF, "--worker", compilerRoot, outDir, listFile, resultFile, keep ? "keep" : "drop", native ? "native" : "no-native"],
        { cwd: ROOT, env },
      ).catch((err) => {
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
  const natives = new Map();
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
    if (h.native !== "") {
      const nativeKind = h.native.startsWith("c:") ? "translated" : h.native.split(":", 1)[0];
      natives.set(nativeKind, (natives.get(nativeKind) ?? 0) + 1);
    }
  }
  return { differences, outcomes, natives };
}

function report(differences, outcomes, natives, programs, show, native) {
  const tally = (counts) => [...counts].map(([k, n]) => `${k} ${n}`).join(", ") || "none";
  const fields = native ? FIELDS : FIELDS.filter((f) => f !== "native");
  const lines = [
    `${programs.length} programs compared (head: ${tally(outcomes)}); artifacts per program: ${fields.join(", ")}`,
    native
      ? `wasm-native lane: the head's claimed modules translated with each side's translator (head: ${tally(natives)})`
      : "wasm-native lane: NOT compared (--no-native)",
  ];
  if (differences.length === 0) {
    lines.push(
      `IDENTICAL: every program's outcome, diagnostics, survey, IR and .wasm bytes match${native ? ", and every wasm-native translation (C text or refusal)" : ""}`,
    );
  } else {
    lines.push(`DIFFERENT: ${differences.length} program(s) differ; the first ${Math.min(show, differences.length)}:`);
    for (const d of differences.slice(0, show)) {
      lines.push(`  ${d.name}: ${d.fields.join(", ")}`);
      for (const f of d.fields) {
        if (f === "result") {
          lines.push(`      base ${d.b === undefined ? "has no result" : "ok"}; head ${d.h === undefined ? "has no result" : "ok"}`);
        } else if (f === "outcome" || f === "diagnostics" || f === "survey" || f === "native") {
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
      "no-native": { type: "boolean", default: false },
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
    const native = !values["no-native"];
    const base = compileTasks("base", baseRoot, programs, shards, scratch, { keep: values.keep, native });
    const head = compileTasks("head", ROOT, programs, shards, scratch, { keep: values.keep, native });
    await pool([...base.tasks, ...head.tasks], jobs);

    const { differences, outcomes, natives } = compare(programs, readRecords(base.resultFiles), readRecords(head.resultFiles));
    process.stdout.write(`split-equiv: base ${baseSha} vs head ${headLabel}\n`);
    report(differences, outcomes, natives, programs, show, native);
    // A native lane that translated nothing proved nothing: if the runner's target refuses on this host (non-Linux,
    // or SCRIPTC_TARGET/SCRIPTC_CC naming another target), every claimed program records the same refused-target on
    // both sides and would read as identical. That is a run that could not compare, not a pass.
    if (native && (outcomes.get("claimed") ?? 0) > 0 && (natives.get("translated") ?? 0) === 0) {
      process.stderr.write(
        `split-equiv: the wasm-native lane translated no module (head: ${[...natives].map(([k, n]) => `${k} ${n}`).join(", ") || "none"}); fix the host's native target or pass --no-native for a unit that cannot touch the translator\n`,
      );
      return 2;
    }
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

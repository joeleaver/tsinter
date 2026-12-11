#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { analyze, compile, FORMAT1_PROFILE_REMOVED, renderAll, renderCoverage, resolveProvenanceSources, setProvenanceSources } from "@tsinter/compiler";
import { defaultExecutableName } from "./paths.js";

const USAGE = `scriptc — TypeScript/JavaScript to native executables (experimental)

Usage:
  scriptc build <file.ts|.js> [options]     compile to a native executable
  scriptc run <file.ts|.js> [options]       compile and run
  scriptc coverage <file.ts|.js>            how much compiles statically, and why not
  scriptc coverage <file.ts|.js> --dynamic  what a --dynamic build compiles, and what still blocks it
  scriptc build <entry.ts> --lib [--profile <p.json>]
                                            library mode: a WebAssembly module
                                            whose exports are the entry's
                                            export functions and whose imports
                                            are its host modules, plus its
                                            contract (<module>.lib.json); the
                                            profile, if any, is format 2

Options:
  -o, --out <path>   output path (default: .scriptc/<name>)
      --backend <b>  wasm-native (the default): the program compiles to a
                     WebAssembly module, translated to C and linked with
                     the native runner into an executable; Linux hosts and
                     targets only so far. wasm: the module itself (.wasm),
                     no clang, no link, for any host that instantiates it.
                     A construct outside the tier fails the build with that
                     construct named; there is no fallback lane
      --keep-c       keep the module's C translation (<name>.c) next to the
                     executable (default; the module <name>.wasm is always kept)
      --no-keep-c    delete the C translation after linking
      --emit-ir      also write the IR as JSON next to the output
      --sanitize     link the native build with UBSan
      --dynamic      embed the dynamic engine (static stays the default)
      --npm-static <pkg[,pkg…]|auto>
                     compile the named npm packages' shipped JS statically as
                     program modules (repeatable; "auto" opts in every eligible
                     direct import: own .d.ts, unminified JS, no build-transform
                     markers). A package preflight refuses falls back to the
                     island (--dynamic) with a coverage-report note — opt-in,
                     experimental
      --provenance-sources
                     EXPERIMENTAL: compile npm dependencies from their
                     provenance-attested SOURCE (fetched at the attested
                     commit) as static program modules; packages without a
                     usable attestation keep the island path (a note, never
                     a failure)
  -h, --help         show this help
  -v, --version      print the version

Removed at N4 (native), each an error naming it: --backend c, --backend llvm,
--from-c, --ffi, and --lib with a format-1 profile (the C static archive).
`;

/** The flags N4 (native) removed with the C and LLVM backends (design D5):
 * each is a hard error naming it, never an alias, since what a build
 * makes differs. Still declared to parseArgs so the error can name them. */
const REMOVED_BACKENDS: Record<string, string> = {
  c: "the C backend",
  llvm: "the LLVM backend",
};
const removed = (what: string, why: string): string => `scriptc: ${what} was removed at N4 (native): ${why}`;

/** The version of the installed package. Read from the manifest rather than
 * baked in by the build, so a stamped release and a source checkout answer
 * the same way. */
function version(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/main.js at install time, src/main.ts under tsx: the manifest is
  // one level up from either.
  const manifest = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { version?: string };
  return manifest.version ?? "unknown";
}

/* The exit discipline: NEVER process.exit() after writing output. stdout/
 * stderr to a PIPE are async streams — process.exit() drops whatever libuv
 * hasn't flushed yet, which truncates large diagnostic renders at the pipe
 * buffer (observed: 64KB cut mid-code-frame). Every path sets
 * process.exitCode and returns instead; Node exits naturally once the
 * streams drain. */
class CliExit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

function fail(msg: string): never {
  process.stderr.write(msg + "\n");
  throw new CliExit(1);
}

/** parseArgs, with its throw turned into the CLI's own one-line error.
 * Unparseable arguments are a USER error — an unknown flag or a missing
 * value used to reach the top level as an uncaught ERR_PARSE_ARGS_* and
 * print a Node stack trace over the user's terminal. */
function parseCli(): ReturnType<typeof parseArgs<{ options: typeof CLI_OPTIONS; allowPositionals: true; allowNegative: true }>> {
  try {
    return parseArgs({ options: CLI_OPTIONS, allowPositionals: true, allowNegative: true });
  } catch (err) {
    // parseArgs appends a paragraph about `--` and positionals to the
    // unknown-option message; the first sentence is the part that names
    // what was wrong, and USAGE below already covers what was meant.
    const raw = err instanceof Error ? err.message : String(err);
    const msg = raw.split("\n")[0]!.split(". ")[0]!;
    fail(`scriptc: ${msg}\n\n${USAGE}`);
  }
}

const CLI_OPTIONS = {
  out: { type: "string", short: "o" },
  // No parseArgs default: unset means the compiler's default lane
  // (wasm-native); an explicit value pins.
  backend: { type: "string" },
  // Removed (REMOVED_BACKENDS above): declared only to be named.
  "from-c": { type: "boolean", default: false },
  "keep-c": { type: "boolean", default: true },
  "emit-ir": { type: "boolean", default: false },
  sanitize: { type: "boolean", default: false },
  dynamic: { type: "boolean", default: false },
  ffi: { type: "string" },
  "npm-static": { type: "string", multiple: true },
  "provenance-sources": { type: "boolean", default: false },
  lib: { type: "boolean", default: false },
  profile: { type: "string" },
  help: { type: "boolean", short: "h", default: false },
  version: { type: "boolean", short: "v", default: false },
} as const;

/** A --profile's `profile_format`, or undefined when it cannot be read
 * (compile() reports an unreadable profile with its own diagnostic). */
function profileFormat(path: string): unknown {
  try {
    return (JSON.parse(readFileSync(path, "utf8")) as { profile_format?: unknown }).profile_format;
  } catch {
    return undefined;
  }
}

async function main(): Promise<number> {
  const { values, positionals } = parseCli();

  if (values.version) {
    process.stdout.write(`${version()}\n`);
    return 0;
  }

  if (values.help || positionals.length === 0) {
    process.stdout.write(USAGE);
    return values.help ? 0 : 1;
  }

  const [command, inputArg] = positionals;
  if (command !== "build" && command !== "run" && command !== "coverage") {
    fail(`unknown command "${command}"\n\n${USAGE}`);
  }
  const backend = values.backend;
  if (backend !== undefined && Object.hasOwn(REMOVED_BACKENDS, backend)) {
    fail(removed(`--backend ${backend}`, `${REMOVED_BACKENDS[backend]} is gone; the native build is wasm-native (the default), and --backend takes wasm or wasm-native`));
  }
  if (backend !== undefined && backend !== "wasm" && backend !== "wasm-native") {
    fail(`unknown backend "${backend}" (supported: wasm-native, the default, and wasm)\n\n${USAGE}`);
  }
  if (values["from-c"]) fail(removed("--from-c", "it linked a C or .ll file against the C runtime, which is gone with the C and LLVM backends"));
  if (values.ffi !== undefined) fail(removed("--ffi", "outbound native FFI belonged to the C and LLVM backends; the WasmGC lanes have none"));
  if (values.lib) {
    // LIBRARY mode, the WasmGC lane's (docs/design/wasm-library-mode.md):
    // the entry's `export function`s become the module's exports and its
    // host modules its imports; the format-2 profile is optional. The
    // module's boundary contract is written beside it as <module>.lib.json.
    // A format-1 profile is refused first, by name, whatever else the
    // command line says: its mode took no entry positional, so the usual
    // "needs the entry module" would not name what is wrong.
    if (values.profile !== undefined && profileFormat(resolve(values.profile)) === 1) fail(`scriptc: ${FORMAT1_PROFILE_REMOVED}`);
    if (backend === "wasm-native") {
      fail("SC4026 library mode on --backend wasm-native is not available in library mode: library mode builds one WebAssembly module for --backend wasm; the same module runs on every host");
    }
    if (command !== "build") fail(`--lib is a build mode (scriptc build <entry.ts> --lib [--profile <p.json>])\n\n${USAGE}`);
    if (!inputArg) fail(`scriptc build --lib needs the entry module\n\n${USAGE}`);
    if (values.dynamic) fail("scriptc build --lib takes no --dynamic: a library module is static code with a closed import world");
    const input = resolve(inputArg);
    const stem = basename(input).replace(/\.(ts|js|mjs|cjs)$/, "");
    const outPath = values.out ? resolve(values.out) : join(dirname(input), ".scriptc", `${stem}.wasm`);
    const result = await compile(input, {
      backend: "wasm",
      outPath,
      outDir: dirname(outPath),
      emitIr: values["emit-ir"],
      library: values.profile !== undefined ? { profilePath: resolve(values.profile) } : {},
    });
    if (!result.ok) {
      const color = process.stderr.isTTY ?? false;
      process.stderr.write(renderAll(result.diagnostics, result.sourceTexts, { color }) + "\n");
      const n = result.diagnostics.length;
      process.stderr.write(`\n${n} error${n === 1 ? "" : "s"}.\n`);
      return 1;
    }
    process.stdout.write(`${result.binaryPath}\n`);
    return 0;
  }
  if (!inputArg) fail(`missing input file\n\n${USAGE}`);
  const input = resolve(inputArg);
  // `run` spawns the build's output as a process; a wasm module needs a
  // host to instantiate it and this CLI ships none, so the combination is
  // rejected up front rather than failing at spawn with an exec error.
  if (backend === "wasm" && command === "run") {
    fail(`tsinter run cannot run a wasm module — build it with --backend wasm and instantiate it in a host\n\n${USAGE}`);
  }

  // --npm-static: repeatable and comma-splittable; the literal "auto"
  // switches to eligibility-based detection (mixing "auto" with names
  // is rejected — the shapes answer different questions).
  const npmStaticRaw = (values["npm-static"] ?? []).flatMap((v) => v.split(",")).map((v) => v.trim()).filter((v) => v !== "");
  let npmStatic: string[] | "auto" | undefined;
  if (npmStaticRaw.includes("auto")) {
    if (npmStaticRaw.length > 1) fail(`--npm-static auto cannot be combined with package names\n\n${USAGE}`);
    npmStatic = "auto";
  } else if (npmStaticRaw.length > 0) {
    npmStatic = npmStaticRaw;
  }

  // --provenance-sources resolves BEFORE the program loads (tsgo needs the
  // source "paths" at creation): attestations and source trees fetch (or
  // ride the content-addressed cache / the offline manifest), the registry
  // installs, and every fallback prints as a note — never a failure.
  const provenance = values["provenance-sources"] ? await resolveProvenanceSources(input) : null;
  if (provenance !== null) {
    setProvenanceSources(provenance);
    for (const pkg of provenance.packages) {
      process.stderr.write(
        `provenance: ${pkg.name}@${pkg.version} ← ${pkg.repo.replace(/^git\+/, "")} @ ${pkg.commit.slice(0, 12)} (source compiles statically)\n`,
      );
    }
    for (const note of provenance.notes) process.stderr.write(`provenance: ${note}\n`);
  }

  if (command === "coverage") {
    const { coverage, sourceTexts } = analyze(input, {
      dynamic: values.dynamic,
      ...(backend !== undefined ? { backend } : {}),
      ...(npmStatic !== undefined ? { npmStatic } : {}),
    });
    const color = process.stdout.isTTY ?? false;
    process.stdout.write(renderCoverage(coverage, { color, sourceTexts }) + "\n");
    return coverage.preflightFailed ? 1 : 0;
  }

  const outDir = values.out ? dirname(resolve(values.out)) : join(dirname(input), ".scriptc");
  const stem = basename(input).replace(/\.(ts|js|mjs|cjs)$/, "");
  const outPath = values.out ? resolve(values.out) : join(outDir, defaultExecutableName(stem));

  const build = async (): Promise<string> => {
    const result = await compile(input, {
      outPath,
      outDir,
      emitIr: values["emit-ir"],
      sanitize: values.sanitize,
      dynamic: values.dynamic,
      ...(backend !== undefined ? { backend } : {}),
      ...(npmStatic !== undefined ? { npmStatic } : {}),
    });
    if (!result.ok) {
      const color = process.stderr.isTTY ?? false;
      process.stderr.write(renderAll(result.diagnostics, result.sourceTexts, { color }) + "\n");
      const n = result.diagnostics.length;
      process.stderr.write(`\n${n} error${n === 1 ? "" : "s"}.\n`);
      throw new CliExit(1);
    }
    // --no-keep-c drops the C translation. Under --backend wasm the module
    // IS the artifact — cPath and binaryPath name the same file — so the
    // structural test keeps the flag from deleting the output.
    if (!values["keep-c"] && result.cPath !== result.binaryPath) {
      rmSync(result.cPath, { force: true });
    }
    return result.binaryPath;
  };

  const binary = await build();

  if (command === "run") {
    return new Promise<number>((resolveExit) => {
      const child = spawn(binary, [], { stdio: "inherit" });
      child.on("exit", (code, signal) => {
        if (signal) {
          process.stderr.write(`scriptc: program killed by ${signal}\n`);
          resolveExit(1);
        } else {
          resolveExit(code ?? 0);
        }
      });
    });
  }
  process.stdout.write(`${binary}\n`);
  return 0;
}

try {
  process.exitCode = await main();
} catch (err) {
  if (err instanceof CliExit) process.exitCode = err.code;
  else throw err;
}

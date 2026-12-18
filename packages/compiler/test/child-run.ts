/* Spawning Node and built binaries for differential tests, with failures
 * that explain themselves (GH #748).
 *
 * A process that could not start (ENOENT, EACCES, EAGAIN under load) or was
 * killed by a signal (SIGKILL, SIGSEGV) is not a divergence from Node: it
 * throws an error naming the cause, with whatever output the process wrote,
 * instead of coming back as an `Out` that then fails as a bare mismatch.
 * A process that ran to an exit status returns that status unchanged, so a
 * row that passed before still passes. */
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export interface Out {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** The output a failed process left, for the error message. */
function leftOutput(stdout: unknown, stderr: unknown): string {
  return `\n--- stdout ---\n${String(stdout ?? "")}\n--- stderr ---\n${String(stderr ?? "")}`;
}

/** Runs `file` under Node with types stripped, stdin closed. */
export function nodeRun(file: string): Out {
  const r = spawnSync(process.execPath, ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", file], { encoding: "utf8", input: "" });
  const what = `node ${file}`;
  if (r.error !== undefined) {
    const code = (r.error as NodeJS.ErrnoException).code ?? r.error.name;
    throw new Error(`${what}: could not run (${code}): ${r.error.message}${leftOutput(r.stdout, r.stderr)}`);
  }
  if (r.signal !== null) throw new Error(`${what}: killed by ${r.signal}${leftOutput(r.stdout, r.stderr)}`);
  if (r.status === null) throw new Error(`${what}: ended with neither an exit status nor a signal${leftOutput(r.stdout, r.stderr)}`);
  return { stdout: r.stdout, stderr: r.stderr, exitCode: r.status };
}

/** Runs a built binary with no arguments, stdin closed. */
export async function binaryRun(binary: string): Promise<Out> {
  try {
    const p = execFileP(binary, [], { encoding: "utf8" });
    p.child.stdin?.end();
    const r = await p;
    return { stdout: r.stdout, stderr: r.stderr, exitCode: 0 };
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: number | string; signal?: NodeJS.Signals | null };
    if (err.signal !== undefined && err.signal !== null) throw new Error(`${binary}: killed by ${err.signal}${leftOutput(err.stdout, err.stderr)}`);
    if (typeof err.code !== "number") throw new Error(`${binary}: could not run (${String(err.code ?? err.name)}): ${err.message}${leftOutput(err.stdout, err.stderr)}`);
    return { stdout: err.stdout ?? "", stderr: err.stderr ?? "", exitCode: err.code };
  }
}

/** An assertion message carrying both sides in full, so a mismatch keeps
 * every byte of stdout and stderr even where a diff would be cut short. */
export function bothSides(got: Out, node: Out): string {
  const side = (name: string, o: Out): string => `=== ${name}: exit ${o.exitCode}\n--- stdout ---\n${o.stdout}\n--- stderr ---\n${o.stderr}`;
  return `${side("tsinter", got)}\n${side("node", node)}\n`;
}

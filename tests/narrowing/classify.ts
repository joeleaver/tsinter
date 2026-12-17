/* What a program's build and runs amount to. Only a run that agrees with Node in stdout, exit code and (for a run that
 * succeeds) stderr is right: everything unexpected is some other class, so nothing can be right by accident. */

export const CLASSES = [
  "right", // agrees with Node
  "wrong", // runs and disagrees, with no word about it
  "stop", // ends by name (`tsinter: unsupported`), having printed only what Node prints first
  "trap", // ends by a wasm trap or a signal
  "refused", // the compiler refuses it by name
  "crash", // the compiler fails: SC9001, an exception, or the process dies
  "rejected", // does not type-check, so it says nothing
  "no-oracle", // Node cannot run it (syntax that type stripping does not handle)
  "timeout", // the compiler or the program did not finish
  "oracle-timeout", // Node did not finish
  "mute", // Node prints nothing and exits 0: right and wrong cannot be told apart, so the program has to change
] as const;

export type Class = (typeof CLASSES)[number];

/** Classes that are never a recorded result: the run itself failed, or must be looked at. */
export const UNRECORDABLE: ReadonlySet<Class> = new Set<Class>(["timeout", "oracle-timeout", "mute"]);

export interface Verdict {
  class: Class;
  detail: string;
  /** class `stop` only: the whole line it ended with (`tsinter: unsupported: … [SC####…]`) */
  stop?: string;
  /** `pnpm narrowing assert` only: what narrowing assert mode checked (unit N1), when the program built. */
  assert?: AssertResult;
}

/** One program's build and run in narrowing assert mode (CompileOptions.narrowingAssert). */
export interface AssertResult {
  /** narrowed reads the analysis proved fresh: each checked at run time (SC9003) */
  checked: number;
  /** narrowed reads it did not prove: after a stale read, or stale (checked too, SC9004) */
  afterStale: number;
  stale: number;
  /** validated scalar extractions, checked already (not by this mode) */
  validated: number;
  /** why the analysis gave the program up, or null; and how many of its units it could not follow */
  gaveUp: string | null;
  unitsGivenUp: number;
  /** the SC9003 stop a check made, or null: a read the analysis proved fresh was not */
  fired: string | null;
  /** the SC9004 stop a check made, or null: a read the analysis called stale was indeed replaced */
  caught: string | null;
}

export interface Run {
  stdout: string;
  stderr: string;
  status: number | null;
  signal: string | null;
  timedOut: boolean;
}

export interface Diagnostic {
  code: string;
  message: string;
}

const oneLine = (s: string): string => s.replace(/\s+/g, " ").slice(0, 300);

export function classifyRefusal(diagnostics: readonly Diagnostic[]): Verdict {
  if (diagnostics.length === 0) return { class: "crash", detail: "the build failed without a diagnostic" };
  const has = (test: (code: string) => boolean): Diagnostic | undefined => diagnostics.find((d) => test(d.code));
  // A compiler that fails in itself is a crash, whatever else it said: the program's type errors must not hide it.
  const internal = has((c) => c === "SC9001" || !/^(TS|SC)\d+$/.test(c));
  if (internal !== undefined) {
    return { class: "crash", detail: oneLine(internal.code === "SC9001" ? `SC9001 ${internal.message}` : `a diagnostic with no code: ${internal.message}`) };
  }
  const typeError = has((c) => /^TS/.test(c) || c === "SC0001");
  const d = typeError ?? diagnostics[0]!;
  return { class: typeError !== undefined ? "rejected" : "refused", detail: oneLine(`${d.code} ${d.message}`) };
}

/** Node's report of an uncaught error: what the program wrote to stderr before it, and the error as this build names it
 * (`Name: message`, or the thrown value). Null when Node's stderr is not one. */
export function uncaughtOfNode(stderr: string): { before: string; error: string } | null {
  if (!/\n\nNode\.js v[\d.]+\n$/.test(stderr)) return null;
  // Where it was thrown: `<file>:<line>` (`<anonymous_script>:1` or `undefined:1` for text JSON.parse read), then the
  // source line and, when Node knows the column, a caret.
  const at = stderr.search(/^(?:(?:file:\/\/)?\/\S+|<anonymous_script>|undefined):\d+$/m);
  if (at < 0) return null;
  const lines = stderr.slice(at).split("\n");
  let i = 2;
  if (/^ *\^+ *$/.test(lines[i] ?? "")) i++;
  let before = stderr.slice(0, at);
  // An Error follows a blank line. Any other value follows at once, and Node starts the report with a blank line of
  // its own.
  if (lines[i] === "") i++;
  else if (before.endsWith("\n")) before = before.slice(0, -1);
  else return null;
  const rest = lines.slice(i).join("\n");
  const end = rest.search(/\n {4}at |\n\(Use `node --trace-uncaught|\n\nNode\.js v/);
  return { before, error: rest.slice(0, end) };
}

/** A program that ended by an uncaught error: Node's, said as this build says it. A module whose top-level await
 * rejects reports it as an unhandled rejection instead (SEMANTICS.md S010), the same error by name and message. */
const uncaughtOfOurs = (before: string, error: string): readonly string[] => [
  `${before}Uncaught ${error}\nRuntimeError: unreachable\n`,
  `${before}Unhandled promise rejection: ${error}\nRuntimeError: unreachable\n`,
];

/** The syntax Node's type stripping does not take: Node cannot be the oracle. A SyntaxError the program throws
 * while running (`JSON.parse`) is no such thing: it has a frame of the program's own file. */
function strippingFailed(node: Run): boolean {
  if (/\[ERR_(UNSUPPORTED|INVALID)_TYPESCRIPT_SYNTAX\]/.test(node.stderr)) return true;
  const thrown = uncaughtOfNode(node.stderr);
  return thrown !== null && /^SyntaxError\b/.test(thrown.error) && !/^ {4}at .*\.[cm]?ts:\d+:\d+\)?$/m.test(node.stderr);
}

export function classifyRun(node: Run, ours: Run): Verdict {
  if (node.timedOut) return { class: "oracle-timeout", detail: "Node did not finish" };
  if (node.status === null) return { class: "oracle-timeout", detail: `Node ended by ${node.signal}` };
  if (node.status !== 0 && strippingFailed(node)) {
    return { class: "no-oracle", detail: oneLine(node.stderr.match(/.*(SyntaxError|TYPESCRIPT_SYNTAX).*/)?.[0] ?? "") };
  }
  const detail = oneLine(
    `node=${JSON.stringify(node.stdout.slice(0, 70))} ours=${JSON.stringify(ours.stdout.slice(0, 70))} ` +
      `exit ${node.status}/${ours.status ?? ours.signal} ${ours.stderr.split("\n")[0]!.slice(0, 110)}`,
  );
  if (node.status === 0 && node.stdout === "" && node.stderr === "") {
    return { class: "mute", detail: "Node printed nothing: the program cannot tell right from wrong" };
  }
  if (ours.signal === "SPAWN") return { class: "crash", detail: `the build's executable did not start: ${ours.stderr.slice(0, 200)}` };
  if (ours.timedOut) return { class: "timeout", detail };
  // Node's stderr must be ours: whole when Node exits 0 or exits by itself, and when it ends by an uncaught error,
  // what the program wrote first and the same error by name and message. Stops and traps are never that.
  const thrown = node.status === 0 ? null : uncaughtOfNode(node.stderr);
  const sameStderr = thrown === null ? ours.stderr === node.stderr : uncaughtOfOurs(thrown.before, thrown.error).includes(ours.stderr);
  if (ours.status === node.status && ours.stdout === node.stdout && sameStderr) return { class: "right", detail: "" };
  // A stop is named: the message and its SC code, after printing nothing Node does not print first.
  const stop = /^tsinter: unsupported: .*\[SC\d{4}\b.*/m.exec(ours.stderr)?.[0];
  if (ours.status === 1 && stop !== undefined && node.stdout.startsWith(ours.stdout)) return { class: "stop", detail, stop };
  // An uncaught error is reported as `Uncaught …` before the module ends itself with `unreachable`: no trap of the
  // program's, but an error Node does not make there.
  const trapped = /^RuntimeError:/m.test(ours.stderr) && !/^Uncaught /m.test(ours.stderr);
  if (ours.status === null || (ours.status !== 0 && trapped)) {
    return { class: "trap", detail };
  }
  return { class: "wrong", detail };
}

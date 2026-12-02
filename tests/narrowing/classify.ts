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

/** Node's report of an uncaught error: what the program wrote to stderr before it, and the error's `Name: message`.
 * Null when Node's stderr is not one. */
export function uncaughtOfNode(stderr: string): { before: string; error: string } | null {
  if (!/\n\nNode\.js v[\d.]+\n$/.test(stderr)) return null;
  // `<file>:<line>`, the source line, the caret, a blank line, then the error up to its stack.
  const at = stderr.search(/^(?:file:\/\/)?\/\S+:\d+\n/m);
  if (at < 0) return null;
  const block = stderr.slice(at);
  const start = block.indexOf("\n\n");
  if (start < 0) return null;
  const rest = block.slice(start + 2);
  const end = rest.search(/\n {4}at |\n\nNode\.js v|\n\(Use `node --trace-uncaught/);
  return { before: stderr.slice(0, at), error: rest.slice(0, end) };
}

/** A program that ended by an uncaught error: Node's, said as this build says it. */
const uncaughtOfOurs = (before: string, error: string): string => `${before}Uncaught ${error}\nRuntimeError: unreachable\n`;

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
  const sameStderr = thrown === null ? ours.stderr === node.stderr : ours.stderr === uncaughtOfOurs(thrown.before, thrown.error);
  if (ours.status === node.status && ours.stdout === node.stdout && sameStderr) return { class: "right", detail: "" };
  // A stop is named: the message and its SC code, after printing nothing Node does not print first.
  const named = /^tsinter: unsupported: .*\[SC\d{4}\b/m.test(ours.stderr);
  if (ours.status === 1 && named && node.stdout.startsWith(ours.stdout)) return { class: "stop", detail };
  // An uncaught error is reported as `Uncaught …` before the module ends itself with `unreachable`: no trap of the
  // program's, but an error Node does not make there.
  const trapped = /^RuntimeError:/m.test(ours.stderr) && !/^Uncaught /m.test(ours.stderr);
  if (ours.status === null || (ours.status !== 0 && trapped)) {
    return { class: "trap", detail };
  }
  return { class: "wrong", detail };
}

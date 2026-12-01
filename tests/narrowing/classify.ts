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
] as const;

export type Class = (typeof CLASSES)[number];

/** Classes that are never a recorded result: the run itself failed, or must be looked at. */
export const UNRECORDABLE: ReadonlySet<Class> = new Set<Class>(["timeout", "oracle-timeout"]);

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
  const first = diagnostics[0];
  if (first === undefined) return { class: "crash", detail: "the build failed without a diagnostic" };
  const has = (test: (code: string) => boolean): Diagnostic | undefined => diagnostics.find((d) => test(d.code));
  const typeError = has((c) => /^TS/.test(c) || c === "SC0001");
  const internal = has((c) => c === "SC9001");
  const d = typeError ?? internal ?? first;
  const name = typeError !== undefined ? "rejected" : internal !== undefined ? "crash" : "refused";
  return { class: name, detail: oneLine(`${d.code} ${d.message}`) };
}

export function classifyRun(node: Run, ours: Run): Verdict {
  if (node.timedOut) return { class: "oracle-timeout", detail: "Node did not finish" };
  if (node.status === null) return { class: "oracle-timeout", detail: `Node ended by ${node.signal}` };
  if (node.status !== 0 && /^SyntaxError|\[ERR_(UNSUPPORTED|INVALID)_TYPESCRIPT_SYNTAX\]/m.test(node.stderr)) {
    return { class: "no-oracle", detail: oneLine(node.stderr.match(/.*(SyntaxError|TYPESCRIPT_SYNTAX).*/)?.[0] ?? "") };
  }
  const detail = oneLine(
    `node=${JSON.stringify(node.stdout.slice(0, 70))} ours=${JSON.stringify(ours.stdout.slice(0, 70))} ` +
      `exit ${node.status}/${ours.status ?? ours.signal} ${ours.stderr.split("\n")[0]!.slice(0, 110)}`,
  );
  if (ours.timedOut) return { class: "timeout", detail };
  const sameStderr = node.status !== 0 || ours.stderr === node.stderr;
  if (ours.status === node.status && ours.stdout === node.stdout && sameStderr) return { class: "right", detail: "" };
  const agreesSoFar = node.stdout.startsWith(ours.stdout.replace(/\n$/, ""));
  if (ours.status === 1 && /^tsinter: unsupported/m.test(ours.stderr) && agreesSoFar) return { class: "stop", detail };
  // An uncaught error is reported as `Uncaught …` before the module ends itself with `unreachable`: no trap of the
  // program's, but an error Node does not make there.
  const trapped = /^RuntimeError:/m.test(ours.stderr) && !/^Uncaught /m.test(ours.stderr);
  if (ours.status === null || (ours.status !== 0 && trapped)) {
    return { class: "trap", detail };
  }
  return { class: "wrong", detail };
}

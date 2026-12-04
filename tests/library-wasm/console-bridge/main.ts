// SEMANTICS.md S155: a bridge-style console, installed on globalThis at
// module evaluation, forwards every console call to the host's log import.
import * as pw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
const str = (v: unknown): string => {
  if (typeof v === "string") return v;
  try {
    const j = JSON.stringify(v);
    if (j !== undefined) return j;
  } catch (_) {
    // A cycle, or a bigint: fall through to String.
  }
  return String(v);
};
// The bridge's `(...args: unknown[])` has no compiled form yet (a rest
// parameter in a function value, SC2009): four fixed parameters stand in.
const emitAt = (lvl: string) => (a?: unknown, b?: unknown, c?: unknown, d?: unknown): void =>
  pw.log(lvl + " " + str(a) + " " + str(b) + " " + str(c) + " " + str(d));
G.console = { log: emitAt("I"), info: emitAt("I"), debug: emitAt("I"), warn: emitAt("W"), error: emitAt("E") };

export function run(n: number): void {
  console.log("tick", n, { at: [n, n * 2] });
  console.warn("careful");
  console.error(new Error("bad " + n).message);
  console.info(10n);
  console.debug("x", undefined, null, true);
  console.log("%s raw", "no formatting");
}

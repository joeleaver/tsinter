/* Named refusal pins for the fixture suites the native build cannot run in
 * full yet (server, fetch, node-test, npm). Until N4 those suites ran on the
 * legacy c lane; on wasm-native a fixture outside the WasmGC tier fails its
 * build by name (SC3001 with the tier's key, or a frontend diagnostic). Each
 * suite lists those fixtures with the refusal they draw, and holds the list
 * exact in both directions: a listed fixture must refuse with exactly that
 * refusal (so the day the tier gains the construct the row fails until it
 * leaves the list and joins the differential), and an unlisted one must
 * build and match Node. */
import { expect } from "vitest";

interface Diag {
  code: string;
  message: string;
}

/** A build's refusal, as the pins spell it: "SC3001 <key>" for the wasm
 * tier's refusal (the key its message ends with, e.g.
 * "libCall:test.register"), otherwise the first diagnostic's code. */
export function refusalOf(diagnostics: readonly Diag[]): string {
  const first = diagnostics[0];
  if (first === undefined) return "(no diagnostics)";
  if (first.code === "SC3001") {
    const m = /\(([A-Za-z-]+:[^()]*)\)\s*$/.exec(first.message);
    return `SC3001 ${m !== null ? m[1] : first.message}`;
  }
  return first.code;
}

/** Asserts a build refused with exactly `want` (see refusalOf). */
export function expectRefusal(
  result: { ok: true } | { ok: false; diagnostics: readonly Diag[] },
  want: string,
  name: string,
): void {
  expect(result.ok, `${name} is pinned as refused (${want}) but now builds: remove its pin so the differential runs`).toBe(false);
  if (result.ok) return;
  const all = result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n");
  expect(refusalOf(result.diagnostics), `${name}:\n${all}`).toBe(want);
}

/** Every pinned name must name a fixture the suite has (a pin outliving its
 * fixture is a stale entry). `all` is the suite's full, unsharded list. */
export function expectPinsNameFixtures(pins: Readonly<Record<string, string>>, all: readonly string[]): void {
  const have = new Set(all);
  expect(Object.keys(pins).filter((n) => !have.has(n))).toEqual([]);
}

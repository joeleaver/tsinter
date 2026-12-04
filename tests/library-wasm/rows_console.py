from rowlib import dts, profile, row

# ── A console the program puts on globalThis (SEMANTICS.md S155) ─────────
# Playweft's bridge (pw-api/ts/tsinter/bridge.ts) installs a console that
# forwards to a host import, at module evaluation, before any console call.
# Library mode has no console of its own: a console call that runs before
# the program's console is in place stops by name (an expect.txt row: Node
# has a console there, and S140's stop is the registered divergence).
BRIDGE = '''// SEMANTICS.md S155: a bridge-style console, installed on globalThis at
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
'''
row("console-bridge", {"pw.d.ts": dts(["log","report"]), "main.ts": BRIDGE},
 "call run f64:1\ncall run f64:2.5\n", profile(["log","report"], {"run": {"params": [["n","f64"]]}}),
 comment="Playweft's bridge shape: the program's console forwards to pw.log")

EARLY = '''// SEMANTICS.md S155: in library mode a console call that runs before the
// program put its console on globalThis stops by name; after, it reaches
// the program's console.
import * as pw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
export function install(): void {
  G.console = { log: (m?: unknown): void => pw.log("I " + String(m)) };
}
export function say(m: string): void {
  console.log(m);
}
'''
STOP = "tsinter: unsupported: the console is not available in library mode: a library module writes through its host's imports (a log import, or a console object the program puts on globalThis before its first console call) (SEMANTICS.md S155)"
EARLY_PROFILE = profile(["log","report"], {"install": {"params": []}, "say": {"params": [["m","string"]]}})
row("console-installed", {"pw.d.ts": dts(["log","report"]), "main.ts": EARLY},
 'call install\ncall say string:"hello"\n', EARLY_PROFILE,
 comment="the program's console is in place before the call")
row("console-before-install", {"pw.d.ts": dts(["log","report"]), "main.ts": EARLY},
 'call say string:"early"\n', EARLY_PROFILE,
 expect=f'report 2 "{STOP}"\nsay trapped\nerror "{STOP}"\n',
 comment="a console call before the program's console is in place stops by name")

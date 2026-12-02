/* A fake compiler for tests/harness/narrowing.test.ts: what it does is named by the program's first line, `// <case>`.
 * Its executables are Node scripts. */
import { chmodSync, readFileSync, writeFileSync } from "node:fs";

const RUNS = {
  right: 'console.log("ok");',
  "wrong-output": 'console.log("no");',
  "no-output": "",
  "more-output": 'console.log("ok"); console.log("ok");',
  "wrong-exit": 'console.log("ok"); process.exit(3);',
  "wrong-stderr": 'console.log("ok"); console.error("warning");',
  stop: 'console.error("tsinter: unsupported: x [SC1090]"); process.exit(1);',
  "stop-after-wrong-output": 'console.log("no"); console.error("tsinter: unsupported: x [SC1090]"); process.exit(1);',
  "stop-exit-0": 'console.error("tsinter: unsupported: x [SC1090]");',
  trap: 'console.error("RuntimeError: illegal cast"); process.exit(1);',
  uncaught: 'console.error("Uncaught TypeError: x"); console.error("RuntimeError: unreachable"); process.exit(1);',
  "throws-right": 'console.log("ok"); console.error("Uncaught TypeError: x"); console.error("RuntimeError: unreachable"); process.exit(1);',
  "throws-stop": 'console.log("ok"); console.error("tsinter: unsupported: x [SC1100 at main.ts:2]"); console.error("RuntimeError: unreachable"); process.exit(1);',
  "throws-trap": 'console.log("ok"); console.error("RuntimeError: illegal cast"); process.exit(1);',
  "throws-other-error": 'console.log("ok"); console.error("Uncaught RangeError: x"); console.error("RuntimeError: unreachable"); process.exit(1);',
  "throws-other-message": 'console.log("ok"); console.error("Uncaught TypeError: y"); console.error("RuntimeError: unreachable"); process.exit(1);',
  "throws-silently": 'console.log("ok"); process.exit(1);',
  "throws-after-stderr": `console.error("w"); console.log("ok"); console.error("Uncaught TypeError: x"); console.error("RuntimeError: unreachable"); process.exit(1);`,
  "throws-dropping-stderr": `console.log("ok"); console.error("Uncaught TypeError: x"); console.error("RuntimeError: unreachable"); process.exit(1);`,
  "throws-value": `console.error("w"); console.error("Uncaught 5"); console.error("RuntimeError: unreachable"); process.exit(1);`,
  "exits-silently": 'console.log("ok"); process.exit(1);',
  "exits-saying-syntax-error": 'console.error("SyntaxError: x"); process.exit(1);',
  "stop-no-code": 'console.error("tsinter: unsupported: x"); process.exit(1);',
  "stop-mid-line": 'console.log("1"); console.error("tsinter: unsupported: x [SC1090]"); process.exit(1);',
  "runtime-syntax-error": 'console.error("Uncaught SyntaxError: x"); console.error("RuntimeError: unreachable"); process.exit(1);',
  mute: "",
  killed: 'process.kill(process.pid, "SIGSEGV"); setInterval(() => {}, 1000);',
  hangs: "setInterval(() => {}, 1000);",
  "oracle-hangs": 'console.log("ok");',
  "no-oracle": 'console.log("ok");',
};

export async function compile(entry, options) {
  const name = readFileSync(entry, "utf8").match(/^\/\/ ([\w-]+)/)[1];
  if (name === "type-error") return { ok: false, diagnostics: [{ code: "SC1090", message: "x" }, { code: "SC0001", message: "x" }] };
  if (name === "refuses") return { ok: false, diagnostics: [{ code: "SC1090", message: "x" }] };
  if (name === "internal-error") return { ok: false, diagnostics: [{ code: "SC9001", message: "x" }] };
  if (name === "type-error-and-internal") return { ok: false, diagnostics: [{ code: "SC0001", message: "x" }, { code: "SC9001", message: "x" }] };
  if (name === "no-code") return { ok: false, diagnostics: [{ code: "", message: "x" }] };
  if (name === "no-diagnostic") return { ok: false, diagnostics: [] };
  if (name === "throws") throw new Error("the compiler threw");
  if (name === "exits") process.exit(0);
  if (name === "dies") process.kill(process.pid, "SIGKILL");
  if (name === "loops") for (;;);
  if (name === "no-binary") return { ok: true, binaryPath: options.outPath };
  writeFileSync(options.outPath, `#!${process.execPath}\n${RUNS[name]}\n`);
  chmodSync(options.outPath, 0o755);
  return { ok: true, binaryPath: options.outPath };
}

/* process.umask's argument validation, observed through a COMPILED program
 * against Node (M-27, POST-ACK #17). A direct call of the host's umask can
 * never show the gap this row guards: a compiled call site that skips the
 * pending-exception check after a throwing library call. So the masks Node
 * refuses (1.5: not an integer; -1: out of range) are thrown from a real
 * program, caught as RangeError, and their messages printed; the native
 * build must print what Node prints. Until N4 the legacy C runtime's tests
 * ran this program on the c and llvm lanes; here it builds wasm-native. */
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { compile } from "@tsinter/compiler";

const execFileAsync = promisify(execFile);

const PROGRAM = `try {
  process.umask(1.5);
  console.log("no-throw");
} catch (e) {
  if (e instanceof RangeError) console.log("caught:", e.message);
}
try {
  process.umask(-1);
  console.log("no-throw2");
} catch (e) {
  if (e instanceof RangeError) console.log("caught2:", e.message);
}
`;

test("process.umask's validation is observable through a compiled program, as Node's (M-27)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scriptc-umask-"));
  try {
    const entry = join(dir, "main.ts");
    writeFileSync(entry, PROGRAM);
    const result = await compile(entry, { outPath: join(dir, "out", "program"), outDir: join(dir, "out"), backend: "wasm-native" });
    if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
    const node = await execFileAsync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", entry], { encoding: "utf8" });
    const native = await execFileAsync(result.binaryPath, [], { encoding: "utf8" });
    // Node's own texts, so a Node upgrade that rewords them shows here first.
    expect(node.stdout).toBe(
      'caught: The value of "mask" is out of range. It must be an integer. Received 1.5\n' +
        'caught2: The value of "mask" is out of range. It must be >= 0 && <= 4294967295. Received -1\n',
    );
    expect(native.stdout).toBe(node.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

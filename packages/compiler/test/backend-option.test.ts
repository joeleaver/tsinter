/* compile() and analyze() refuse a backend N4 (native) removed, by name,
 * instead of building wasm for it (driver/backend-option.ts). */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { analyze, compile } from "../src/index.js";
import { checkBackendOption } from "../src/driver/backend-option.js";

const dir = mkdtempSync(join(tmpdir(), "tsinter-backend-option-"));
const entry = join(dir, "main.ts");
writeFileSync(entry, 'console.log("hi");\n');

describe("the backend option", () => {
  for (const [backend, what] of [
    ["c", "the C backend"],
    ["llvm", "the LLVM backend"],
  ] as const) {
    test(`compile refuses backend "${backend}" by name`, async () => {
      const opts = { outPath: join(dir, `out-${backend}`), outDir: dir, backend } as unknown as Parameters<typeof compile>[1];
      await expect(compile(entry, opts)).rejects.toThrow(
        `scriptc: backend "${backend}" was removed at N4 (native): ${what} is gone; the native build is wasm-native (the default), and backend takes wasm or wasm-native`,
      );
    });

    test(`analyze refuses backend "${backend}" by name`, () => {
      expect(() => analyze(entry, { backend } as unknown as Parameters<typeof analyze>[1])).toThrow(`backend "${backend}" was removed at N4 (native)`);
    });
  }

  test("an unknown backend is refused", async () => {
    const opts = { outPath: join(dir, "out-x"), outDir: dir, backend: "js" } as unknown as Parameters<typeof compile>[1];
    await expect(compile(entry, opts)).rejects.toThrow('scriptc: unknown backend "js" (supported: wasm-native, the default, and wasm)');
  });

  test("undefined, wasm and wasm-native pass", () => {
    for (const b of [undefined, "wasm", "wasm-native"]) expect(() => checkBackendOption(b)).not.toThrow();
  });
});

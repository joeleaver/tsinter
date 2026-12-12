/* compile() and analyze() refuse a backend N4 (native) removed, by name,
 * instead of building wasm for it (driver/backend-option.ts): compile()
 * as an SC3001 diagnostic result, analyze() by throwing. */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { analyze, compile } from "../src/index.js";
import { backendOptionRefusal } from "../src/driver/backend-option.js";

const dir = mkdtempSync(join(tmpdir(), "tsinter-backend-option-"));
const entry = join(dir, "main.ts");
writeFileSync(entry, 'console.log("hi");\n');

type CompileOpts = Parameters<typeof compile>[1];
const withBackend = (name: string, backend: unknown): CompileOpts =>
  ({ outPath: join(dir, `out-${name}`), outDir: dir, backend }) as unknown as CompileOpts;

/** compile()'s one diagnostic for a refused backend; fails the test if the
 * build did not refuse. */
async function refusal(name: string, backend: unknown): Promise<string> {
  const res = await compile(entry, withBackend(name, backend));
  expect(res.ok).toBe(false);
  if (res.ok) return "";
  expect(res.diagnostics).toHaveLength(1);
  expect(res.diagnostics[0]!.code).toBe("SC3001");
  expect(existsSync(join(dir, `out-${name}`))).toBe(false);
  return res.diagnostics[0]!.message;
}

describe("the backend option", () => {
  for (const [backend, what] of [
    ["c", "the C backend"],
    ["llvm", "the LLVM backend"],
  ] as const) {
    test(`compile refuses backend "${backend}" by name`, async () => {
      expect(await refusal(backend, backend)).toBe(
        `scriptc: backend "${backend}" was removed at N4 (native): ${what} is gone; the native build is wasm-native (the default), and backend takes wasm or wasm-native (backend:removed)`,
      );
    });

    test(`analyze refuses backend "${backend}" by name`, () => {
      expect(() => analyze(entry, { backend } as unknown as Parameters<typeof analyze>[1])).toThrow(`backend "${backend}" was removed at N4 (native)`);
    });
  }

  test("an unknown backend is refused", async () => {
    expect(await refusal("js", "js")).toBe('scriptc: unknown backend "js" (supported: wasm-native, the default, and wasm) (backend:unknown)');
  });

  test("a symbol or a bigint backend is named, not mangled or thrown on", async () => {
    expect(await refusal("sym", Symbol("x"))).toContain("unknown backend Symbol(x) ");
    expect(await refusal("big", 10n)).toContain("unknown backend 10 ");
    expect(() => analyze(entry, { backend: 10n } as unknown as Parameters<typeof analyze>[1])).toThrow("unknown backend 10 ");
  });

  test("undefined, wasm and wasm-native pass the guard", () => {
    for (const backend of [undefined, "wasm", "wasm-native"]) expect(backendOptionRefusal(backend)).toBeNull();
    expect(() => analyze(entry, {})).not.toThrow();
    expect(() => analyze(entry, { backend: "wasm-native" })).not.toThrow();
  });

  test("an accepted backend builds", async () => {
    const res = await compile(entry, { outPath: join(dir, "ok.wasm"), outDir: dir, backend: "wasm" });
    expect(res.ok).toBe(true);
    if (res.ok) expect(existsSync(res.binaryPath)).toBe(true);
  });
});

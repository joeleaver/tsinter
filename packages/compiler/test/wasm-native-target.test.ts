// The wasm-native target refusal (SC3001 wasm-native:target): an OS the
// runner's host is not ported to gets the --backend wasm advice; a toolchain
// that cannot be resolved is named as itself, without that advice. Neither
// needs zig: the unported case swaps the resolved driver for a macOS one
// (resolveCc mocked, only while `unported` is set), and the toolchain case is
// a cross target without SCRIPTC_CC=zigcc.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { compile } from "../src/index.js";
import { NativeTargetUnportedError, nativeTargetOs } from "../src/backend/wasm-native.js";

const unported = vi.hoisted(() => ({ target: null as string | null }));
vi.mock("../src/backend/cc/toolchain.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/backend/cc/toolchain.js")>();
  return {
    ...real,
    resolveCc: (...args: Parameters<typeof real.resolveCc>) =>
      unported.target === null ? real.resolveCc(...args) : { argv: ["zig", "cc"], target: unported.target, targetArgs: [], linkArgs: [] },
  };
});

function scratch(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), "wn-target-"));
  const file = join(dir, "main.ts");
  writeFileSync(file, 'console.log("hi");\n');
  return { dir, file };
}

test.each(["aarch64-macos", "x86_64-windows-gnu"])("a %s target is unported, by its own error class", (target) => {
  const driver = { argv: ["zig", "cc"], target, targetArgs: [], linkArgs: [] };
  expect(() => nativeTargetOs(driver)).toThrow(NativeTargetUnportedError);
});

test("a linux target is the runner's", () => {
  expect(nativeTargetOs({ argv: ["zig", "cc"], target: "aarch64-linux-gnu", targetArgs: [], linkArgs: [] })).toBe("linux");
});

test.each([["aarch64-macos", "darwin"], ["x86_64-windows-gnu", "win32"]])("a %s build refuses by name, advising --backend wasm", async (target, os) => {
  const { dir, file } = scratch();
  unported.target = target;
  try {
    const r = await compile(file, { outPath: join(dir, "p"), outDir: dir });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.diagnostics[0]!.code).toBe("SC3001");
      expect(r.diagnostics[0]!.message).toBe(`the wasm-native runner's host is not yet ported to ${os} (${target}); the native build needs a Linux host or target, and --backend wasm builds a WebAssembly module on every host (wasm-native:target)`);
    }
  } finally {
    unported.target = null;
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

test("an unresolvable toolchain is named as itself, without the --backend wasm advice", async () => {
  const { dir, file } = scratch();
  const saved = { cc: process.env["SCRIPTC_CC"], target: process.env["SCRIPTC_TARGET"] };
  try {
    delete process.env["SCRIPTC_CC"];
    process.env["SCRIPTC_TARGET"] = "aarch64-macos";
    const r = await compile(file, { outPath: join(dir, "p"), outDir: dir });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.diagnostics[0]!.code).toBe("SC3001");
      expect(r.diagnostics[0]!.message).toBe("SCRIPTC_TARGET=aarch64-macos requires SCRIPTC_CC=zigcc — the default clang path has no cross-target sysroots. (wasm-native:target)");
    }
  } finally {
    if (saved.cc === undefined) delete process.env["SCRIPTC_CC"]; else process.env["SCRIPTC_CC"] = saved.cc;
    if (saved.target === undefined) delete process.env["SCRIPTC_TARGET"]; else process.env["SCRIPTC_TARGET"] = saved.target;
    rmSync(dir, { recursive: true, force: true });
  }
}, 120_000);

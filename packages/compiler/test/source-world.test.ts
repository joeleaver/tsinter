/* The source world (src/frontend/world/, GH #223 U1;
 * docs/design/location-independent-bytes.md §4.1 and §6.3).
 *
 * - The world is the frontend's one way to the file system, and the
 *   frontend's file-keyed caches live on it: a compile never sees what an
 *   earlier or a concurrent compile learned.
 * - Each compile reads its project anew: a tsconfig or package.json changed
 *   between two compiles in one process changes what the second one builds.
 * - Two different projects compiled in one process, one after the other and
 *   started together, each give the bytes they give alone.
 * - The same source compiled again in the same place gives the same bytes,
 *   lambdas included (GH #223's report). */

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts5 from "typescript5";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { pkgJsonOf } from "../src/frontend/resolve/package-json.js";
import { currentWorld, SourceWorld, withSourceWorld } from "../src/frontend/world/source-world.js";
import { WorldMap, WorldSet } from "../src/frontend/world/world-cache.js";
import { runWasm } from "./wasm-host.js";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "tsinter-world-"));
  roots.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  return root;
}

describe("the world's scope", () => {
  test("frontend file access outside any world is an internal error, not the process's file system", () => {
    expect(() => currentWorld()).toThrow(/outside a source world/);
    expect(() => pkgJsonOf(tmpdir())).toThrow(/outside a source world/);
  });

  test("a cache lives on its world: a new world starts empty, and the old one keeps its entries", () => {
    const cache = new WorldMap<string, number>();
    const seen = new WorldSet<string>();
    const first = new SourceWorld();
    first.run(() => {
      cache.set("a", 1);
      seen.add("x");
    });
    withSourceWorld(() => {
      expect(cache.size).toBe(0);
      expect(cache.get("a")).toBeUndefined();
      expect(seen.has("x")).toBe(false);
    });
    first.run(() => {
      expect([...cache]).toEqual([["a", 1]]);
      expect([...seen]).toEqual(["x"]);
    });
  });

  test("interleaved async callers each keep their own world across awaits", async () => {
    const cache = new WorldMap<string, string>();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const a = withSourceWorld(async () => {
      cache.set("who", "a");
      await gate;
      return cache.get("who");
    });
    const b = withSourceWorld(async () => {
      cache.set("who", "b");
      release();
      await Promise.resolve();
      return cache.get("who");
    });
    expect(await Promise.all([a, b])).toEqual(["a", "b"]);
  });

  test("a package.json answer does not outlive its compile: a changed file reads anew in the next world", () => {
    const root = tree({ "package.json": JSON.stringify({ name: "before" }) });
    expect(withSourceWorld(() => pkgJsonOf(root)?.name)).toBe("before");
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "after" }));
    expect(withSourceWorld(() => pkgJsonOf(root)?.name)).toBe("after");
  });
});

describe("the world's answers are the file system's (U1: names are real paths)", () => {
  test("probes, reads and realpath", () => {
    const root = tree({ "a/f.txt": "text é\n", "a/b/.keep": "" });
    symlinkSync(join(root, "a"), join(root, "link"));
    const w = new SourceWorld();
    expect(w.readText(join(root, "a/f.txt"))).toBe("text é\n");
    expect(() => w.readText(join(root, "missing"))).toThrow(/ENOENT/);
    expect([w.isFile(join(root, "a/f.txt")), w.isDirectory(join(root, "a/f.txt"))]).toEqual([true, false]);
    expect([w.isFile(join(root, "link")), w.isDirectory(join(root, "link"))]).toEqual([false, true]);
    expect([w.exists(join(root, "nope")), w.isFile(join(root, "nope")), w.isDirectory(join(root, "nope"))]).toEqual([false, false, false]);
    expect(w.readDir(join(root, "a")).sort()).toEqual(["b", "f.txt"]);
    expect(w.readDirEntries(join(root, "a")).map((d) => [d.name, d.isDirectory()]).sort()).toEqual([["b", true], ["f.txt", false]]);
    expect(w.realpath(join(root, "link/f.txt"))).toBe(join(root, "a/f.txt"));
    expect(() => w.realpath(join(root, "nope"))).toThrow(/ENOENT/);
    expect(w.realpathOr(join(root, "nope"))).toBe(join(root, "nope"));
  });

  test("subdirectories answers what typescript's ts.sys.getDirectories answered (provenance's walk)", () => {
    const root = tree({ "d/zeta/.keep": "", "d/Alpha/.keep": "", "d/file.js": "", "target/.keep": "" });
    symlinkSync(join(root, "target"), join(root, "d/linked-dir"));
    symlinkSync(join(root, "d/file.js"), join(root, "d/linked-file"));
    symlinkSync(join(root, "gone"), join(root, "d/broken"));
    const ours = new SourceWorld().subdirectories(join(root, "d"));
    expect(ours).toEqual(ts5.sys.getDirectories(join(root, "d")));
    expect(ours).toEqual(["Alpha", "linked-dir", "zeta"]);
    expect(new SourceWorld().subdirectories(join(root, "missing"))).toEqual([]);
  });
});

/* ── whole compiles ─────────────────────────────────────────────────── */

async function build(
  entry: string,
  out: string,
  opts: { narrowingOverlay?: boolean } = {},
): Promise<{ bytes: Buffer; hash: string; overlay?: { widened: number; putBack: number; rounds: number } }> {
  const res = await compile(entry, { outPath: out, outDir: dirname(out), backend: "wasm", npmStatic: "auto", ...opts });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
  const bytes = readFileSync(out);
  return { bytes, hash: createHash("sha256").update(bytes).digest("hex"), ...(res.narrowingOverlay !== undefined ? { overlay: res.narrowingOverlay } : {}) };
}

async function stdoutOf(wasm: string): Promise<string> {
  return (await runWasm(wasm)).stdout;
}

/** A project whose files sit at the same relative names as its twin's —
 * the case where U2's canonical names coincide, so any cache a compile
 * leaked would answer the other project's question. */
function project(tag: string, value: number): string {
  return tree({
    "package.json": JSON.stringify({ name: "app", type: "module" }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, baseUrl: ".", paths: { "@lib/*": [`src/${tag}/*`] } } }),
    [`src/${tag}/y.ts`]: `export const tag = ${JSON.stringify(tag)};\n`,
    "node_modules/dep/package.json": JSON.stringify({ name: "dep", version: `${value}.0.0`, type: "module", exports: "./index.js" }),
    "node_modules/dep/index.js": `export const value = ${value};\n`,
    "node_modules/dep/index.d.ts": "export declare const value: number;\n",
    "main.ts": [
      'import { tag } from "@lib/y";',
      'import { value } from "dep";',
      "const scale = (k: number) => (x: number) => x * k;",
      "console.log(tag, [1, 2].map(scale(value)).join(\",\"));",
      "",
    ].join("\n"),
  });
}

describe("each compile is a fresh world", () => {
  test("a tsconfig paths target and a package's exports changed between two compiles are both followed", async () => {
    const root = project("alpha", 2);
    mkdirSync(join(root, "src/beta"), { recursive: true });
    writeFileSync(join(root, "src/beta/y.ts"), 'export const tag = "beta";\n');
    writeFileSync(join(root, "node_modules/dep/other.js"), "export const value = 5;\n");
    writeFileSync(join(root, "node_modules/dep/other.d.ts"), "export declare const value: number;\n");
    await build(join(root, "main.ts"), join(root, "1.wasm"));
    expect(await stdoutOf(join(root, "1.wasm"))).toBe("alpha 2,4\n");

    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, baseUrl: ".", paths: { "@lib/*": ["src/beta/*"] } } }));
    writeFileSync(join(root, "node_modules/dep/package.json"), JSON.stringify({ name: "dep", version: "5.0.0", type: "module", exports: "./other.js" }));
    await build(join(root, "main.ts"), join(root, "2.wasm"));
    expect(await stdoutOf(join(root, "2.wasm"))).toBe("beta 5,10\n");
  }, 240_000);
});

describe("two different projects in one process (design §6.3)", () => {
  test("each compiles to its own program, alone, one after the other, and started together", async () => {
    const a = project("alpha", 2);
    const b = project("beta", 3);
    const soloA = await build(join(a, "main.ts"), join(a, "solo.wasm"));
    expect(await stdoutOf(join(a, "solo.wasm"))).toBe("alpha 2,4\n");
    const soloB = await build(join(b, "main.ts"), join(b, "solo.wasm"));
    expect(await stdoutOf(join(b, "solo.wasm"))).toBe("beta 3,6\n");

    const againA = await build(join(a, "main.ts"), join(a, "again.wasm"));
    expect(againA.hash).toBe(soloA.hash);

    const [both1, both2] = await Promise.all([
      build(join(b, "main.ts"), join(b, "both.wasm")),
      build(join(a, "main.ts"), join(a, "both.wasm")),
    ]);
    expect([both1.hash, both2.hash]).toEqual([soloB.hash, soloA.hash]);
    expect(await stdoutOf(join(a, "both.wasm"))).toBe("alpha 2,4\n");
    expect(await stdoutOf(join(b, "both.wasm"))).toBe("beta 3,6\n");
  }, 240_000);
});

describe("the same source in the same place gives the same bytes (GH #223's report)", () => {
  test("a program with lambdas and iteration, compiled three times with another compile between", async () => {
    const root = tree({
      "main.ts": [
        "const add = (a: number) => (b: number) => a + b;",
        "const inc = add(1);",
        "const xs = [3, 1, 2].map((x) => inc(x)).sort((p, q) => p - q);",
        "for (const v of new Set(xs)) console.log(v);",
        "",
      ].join("\n"),
    });
    const other = tree({ "main.ts": "const f = (s: string) => s.length;\nconsole.log([\"ab\"].map(f)[0]);\n" });
    const first = await build(join(root, "main.ts"), join(root, "1.wasm"));
    expect(await stdoutOf(join(root, "1.wasm"))).toBe("2\n3\n4\n");
    const second = await build(join(root, "main.ts"), join(root, "2.wasm"));
    await build(join(other, "main.ts"), join(other, "o.wasm"));
    const third = await build(join(root, "main.ts"), join(root, "3.wasm"));
    expect(second.bytes.equals(first.bytes)).toBe(true);
    expect(third.bytes.equals(first.bytes)).toBe(true);
  }, 240_000);

  // Unit N3 (docs/design/narrowing-after-calls.md §6): a build with a
  // stale narrowed read asks the overlay's checker, after rounds that put
  // reads back; its bytes are the same every time too.
  test("a program with stale narrowed reads, built with the narrowing overlay three times", async () => {
    const root = tree({
      "main.ts": [
        "class B { n = 1; }",
        "class D1 extends B { a = 11; }",
        "class D2 extends B { b = 22; }",
        "let x: B = new D1();",
        "const put = (): void => { x = new D2(); };",
        "function id<T>(v: T): T { return v; }",
        "function go(): void { if (x instanceof D1) { put(); const y = id(x); [y].forEach((v) => console.log(v instanceof D1)); } }",
        "go();",
        "",
      ].join("\n"),
    });
    const other = tree({ "main.ts": "let s: string | number = 'a';\nconst w = (): void => { s = 1; };\nif (typeof s === 'string') { w(); const t = s; console.log(typeof t); }\n" });
    const first = await build(join(root, "main.ts"), join(root, "1.wasm"), { narrowingOverlay: true });
    expect(first.overlay).toMatchObject({ widened: 1 });
    expect(await stdoutOf(join(root, "1.wasm"))).toBe("false\n");
    const second = await build(join(root, "main.ts"), join(root, "2.wasm"), { narrowingOverlay: true });
    await build(join(other, "main.ts"), join(other, "o.wasm"), { narrowingOverlay: true });
    await build(join(root, "main.ts"), join(root, "plain.wasm"));
    const third = await build(join(root, "main.ts"), join(root, "3.wasm"), { narrowingOverlay: true });
    expect(second.bytes.equals(first.bytes)).toBe(true);
    expect(third.bytes.equals(first.bytes)).toBe(true);
  }, 240_000);
});

/* Where a build with the variables typed by their writes puts its files
 * (src/driver/place-files.ts, GH #1047): all of them or none, and whatever
 * was there before a build that is refused or fails is there after it. */
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import type * as Fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { placeFiles, PlacementError } from "../src/driver/place-files.js";
import { compile } from "../src/index.js";
import type { CompileOptions } from "../src/driver/options.js";
import { scratchDir } from "./top10-paperclip-rows.js";

/** Renames that may still succeed. */
const disk = vi.hoisted(() => ({ renames: Infinity }));
vi.mock("node:fs/promises", async (original) => {
  const own = await original<typeof Fs>();
  return {
    ...own,
    rename: async (from: string, to: string) => {
      if (disk.renames-- === 0) throw new Error("a test's");
      return own.rename(from, to);
    },
  };
});
beforeEach(() => Object.assign(disk, { renames: Infinity }));

const scratch = scratchDir("place-files");
/** A folder with these files, and one `new` of the files to place. */
const folder = (name: string, files: Record<string, string>): string => {
  const dir = join(scratch, name);
  mkdirSync(join(dir, "new"), { recursive: true });
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
};
const under = (dir: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [relative(dir, join(e.parentPath, e.name)), readFileSync(join(e.parentPath, e.name), "utf8")]));
const NEW = { "new/a": "A", "new/b": "B", "new/c": "C" };

/** Placing `to` (file of `new` → path) is refused, saying `why`, and leaves all as it was. */
async function refused(dir: string, to: [string, string][], why: RegExp, sources: string[] = []): Promise<void> {
  const before = under(dir);
  const placing = placeFiles(to.map(([from, path]) => ({ from: join(dir, "new", from), to: join(dir, path) })), sources);
  await expect(placing).rejects.toThrow(PlacementError);
  await expect(placing).rejects.toThrow(why);
  expect(under(dir)).toEqual(before);
}
const placed = (dir: string, to: [string, string][]): Promise<void> => placeFiles(to.map(([from, path]) => ({ from: join(dir, "new", from), to: join(dir, path) })));

describe("two files for one place", () => {
  test("the later one is put there", async () => {
    const dir = folder("twice", { ...NEW, main: "old" });
    await placed(dir, [["a", "main"], ["b", "other"], ["c", "main"]]);
    expect(under(dir)).toEqual({ ...NEW, main: "C", other: "B" });
  });
  test("also where the two paths differ by a link", async () => {
    const dir = folder("twice-linked", { ...NEW, "real/main": "old" });
    symlinkSync("real", join(dir, "way"));
    symlinkSync("main", join(dir, "real/name"));
    await placed(dir, [["a", "real/main"], ["b", "way/main"], ["c", "way/name"]]);
    expect(under(dir)).toEqual({ ...NEW, "real/main": "C", "way/main": "C" });
    expect(lstatSync(join(dir, "real/name")).isSymbolicLink()).toBe(true);
  });
  test("and if a rename fails what was there is there again", async () => {
    const to: [string, string][] = [["a", "main"], ["b", "other"], ["c", "main"]];
    let failures = 0;
    for (let ok = 0; ; ok++) {
      const dir = folder(`twice-fails-${ok}`, { ...NEW, main: "old", other: "old too" });
      const before = under(dir);
      disk.renames = ok;
      const end = await placed(dir, to).then(() => "placed", () => "refused");
      disk.renames = Infinity;
      if (end === "placed") break;
      failures++;
      expect(under(dir), `after ${ok} renames`).toEqual(before);
    }
    expect(failures).toBe(2);
  });
  test("builds at the same time do not take each other's files for the user's", async () => {
    const dir = folder("at-once", { ...NEW, main: "old", other: "old" });
    await Promise.all(Array.from({ length: 12 }, () => placed(dir, [["a", "main"], ["b", "other"]])));
    expect(under(dir)).toEqual({ ...NEW, main: "A", other: "B" });
  });
});

describe("what is not replaced", () => {
  test("a folder", async () => {
    await refused(folder("a-folder", { ...NEW, one: "old", "main/x": "old" }), [["a", "one"], ["b", "main"]], /main is no regular file/);
  });
  test("a file with a second name", async () => {
    const dir = folder("hard", { ...NEW, one: "old", main: "old" });
    linkSync(join(dir, "main"), join(dir, "kept"));
    await refused(dir, [["a", "one"], ["b", "main"]], /main has another name/);
  });
  test("a file of the program, by any path", async () => {
    const dir = folder("source", { ...NEW, one: "old", "main.ts": "source" });
    symlinkSync("main.ts", join(dir, "out"));
    for (const path of ["main.ts", "out"]) await refused(dir, [["a", "one"], ["b", path]], /main\.ts is a source file/, [join(dir, "main.ts"), join(dir, "gone.ts")]);
  });
  test("a link to itself", async () => {
    const dir = folder("loop", { ...NEW, one: "old" });
    symlinkSync("main", join(dir, "main"));
    await refused(dir, [["a", "one"], ["b", "main"]], /too many symbolic links/);
  });
  test.skipIf(process.getuid?.() === 0)("a file in a folder that cannot be written", async () => {
    const dir = folder("closed", { ...NEW, one: "old", "shut/main": "old" });
    chmodSync(join(dir, "shut"), 0o555);
    try {
      await refused(dir, [["a", "one"], ["b", "shut/main"]], /EACCES/);
    } finally {
      chmodSync(join(dir, "shut"), 0o755);
    }
  });
});

/** Refused with `r` dynamic; `more` is refused either way. */
const program = (more: string): Record<string, string> => ({
  "tsconfig.json": '{"compilerOptions":{"strict":true}}',
  "lib/tsconfig.json": '{"compilerOptions":{"strict":true,"noImplicitOverride":true}}',
  "lib/l.ts": `interface Box { layers: string[] }
const boxes: Box[] = [{ layers: ["x"] }];
export const run = (): void => { let r = null; for (const b of boxes) r = b; if (r === null) return; const k: string[] = r.layers; k.push("y"); console.log(r); ${more} };
`,
  "main.ts": 'import { run } from "./lib/l.ts";\nrun();\n',
});
const TWICE = "let e: Box; (e = boxes[0]!).layers.length++; console.log(e);";

/** Everything beside the program's own files. */
const build = async (dir: string, name: string, backend: "wasm" | "wasm-native"): Promise<string> => {
  const opts: CompileOptions = { outPath: join(dir, name), outDir: dir, backend };
  const r = await compile(join(dir, "main.ts"), opts);
  return r.ok ? "built" : r.diagnostics.map((d) => d.message).join(" | ");
};

describe("an output named like a file it is made from", () => {
  test.each(["main.wasm", "main.c"])("a refused native build leaves the old %s", async (name) => {
    const dir = folder(`refused-${name}`, { ...program(TWICE), [name]: "OLD" });
    expect(await build(dir, name, "wasm-native")).toContain("reading 'layers' from a value of type 'never'");
    expect(readFileSync(join(dir, name), "utf8")).toBe("OLD");
  }, 600_000);
  test.each(["main.wasm", "main.c"])("a native build puts the program at %s", async (name) => {
    const dir = folder(`built-${name}`, { ...program(""), [name]: "OLD" });
    expect(await build(dir, name, "wasm-native")).toBe("built");
    const ran = spawnSync(join(dir, name), [], { encoding: "utf8", timeout: 20_000 });
    expect(ran.stdout).toBe("{ layers: [ 'x', 'y' ] }\n");
  }, 600_000);
  test("an output that is the program's own source is refused, by name", async () => {
    for (const name of ["main.ts", "lib/l.ts"]) {
      const dir = folder(`own-${name.replace("/", "-")}`, program(""));
      const text = readFileSync(join(dir, name), "utf8");
      const said = await build(dir, name, "wasm-native");
      expect(said).toContain("reading 'layers' from a value of type 'never'");
      expect(said).toMatch(/nothing was written: .* is a source file of the program \(written-types:place\)/);
      expect(readFileSync(join(dir, name), "utf8")).toBe(text);
      expect(existsSync(join(dir, "main.wasm"))).toBe(false);
    }
  }, 600_000);
});

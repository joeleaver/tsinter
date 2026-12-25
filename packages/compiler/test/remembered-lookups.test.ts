/* The two answers the frontend remembers instead of asking again: a type's
 * constituents (ts7/constituents.ts) and whether a file is the standard
 * library's (lowering/stdlib-files.ts). Each is asked once, and never
 * answers for another program, another snapshot or an older package
 * registry. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test as plainTest } from "vitest";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { Lowerer } from "../src/frontend/lowering/lowerer.js";
import { clearWorkspacePackages, registerWorkspacePackage } from "../src/frontend/shared.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import * as ad from "../src/frontend/ts7/adapter.js";
import { options7 } from "./ts7/harness.js";

type Union = { id: number; getTypes(): readonly ad.Type[] };
type Client = { apiRequest(method: string, params: unknown): unknown };

const host = new ad.Ts7Host();
const programs: ad.Ts7Program[] = [];
afterAll(() => {
  for (const p of programs.reverse()) p.dispose();
  host.close();
});
/** Each test in a source world of its own, as each compile is. */
const test = (name: string, body: () => void): void => plainTest(name, () => withSourceWorld(body));

function load(text: string, options: ad.Ts7CompilerOptions = options7(), more: readonly string[] = [ambientDtsPath(), fallbackDtsPath()]): { p: ad.Ts7Program; main: string } {
  const main = join(mkdtempSync(join(tmpdir(), "remembered-")), "main.ts");
  writeFileSync(main, text);
  const p = host.createProgram([main, ...more], options);
  programs.push(p);
  return { p, main };
}

/** The types of the file's aliases, in order. */
function aliases(p: ad.Ts7Program, main: string): Union[] {
  const checker = p.getTypeChecker();
  return p.getSourceFile(main)!.statements.filter(ad.isTypeAliasDeclaration)
    .map((a) => checker.getTypeAtLocation(a.name) as unknown as Union);
}

const clientOf = (p: ad.Ts7Program): Client => (p.project as unknown as { client: Client }).client;

/** The constituents' ids as the server gives them now. */
function asked(p: ad.Ts7Program, t: Union): number[] {
  const snapshot = (p.project.program as unknown as { snapshotId: unknown }).snapshotId;
  const data = clientOf(p).apiRequest("getTypesOfType", { snapshot, project: (p.project as unknown as { id: unknown }).id, objectId: t.id });
  return (data as { id: number }[]).map((d) => d.id);
}

const ids = (ts: readonly ad.Type[]): number[] => ts.map((t) => (t as unknown as Union).id);
const literals = (t: Union): unknown[] => t.getTypes().map((x) => (x as unknown as { value: unknown }).value);

/** How many getTypesOfType requests `run` makes. */
function requests(p: ad.Ts7Program, run: () => void): number {
  const client = clientOf(p);
  const real = client.apiRequest;
  let n = 0;
  client.apiRequest = function (method, params) {
    if (method === "getTypesOfType") n++;
    return real.call(this, method, params);
  };
  try {
    run();
  } finally {
    client.apiRequest = real;
  }
  return n;
}

test("a type's constituents are asked for once, by whichever checker or program view", () => {
  const { p, main } = load(`type U = "a" | "b" | 3; type I = { a: 1 } & { b: 2 }; type T = \`x\${string}\`; export {};\n`);
  const all = aliases(p, main);
  expect(all.length).toBe(3);
  expect(requests(p, () => {
    for (const t of all) for (let i = 0; i < 3; i++) t.getTypes();
    p.withChecker(p.getTypeChecker());
    for (const t of all) t.getTypes();
  })).toBe(3);
  for (const t of all) expect(ids(t.getTypes())).toEqual(asked(p, t));
  // One caller cannot change what the next one gets.
  expect(() => (all[0]!.getTypes() as ad.Type[]).pop()).toThrow(TypeError);
});

/** Forty unions of `width` literals each, named after `tag`. */
const unions = (tag: string, width: number): { text: string; want: string[][] } => {
  const want = Array.from({ length: 40 }, (_, i) => Array.from({ length: width }, (_, k) => `${tag}${i}_${k}`));
  return { text: want.map((u, i) => `type U${i} = ${u.map((x) => `"${x}"`).join(" | ")};\n`).join("") + "export {};\n", want };
};

/** The ids both programs use for their unions. Ids start again in every
 * snapshot; an answer kept by id would be the other program's. */
const sharedIds = (a: Union[], b: Union[]): number => a.filter((x) => b.some((y) => y.id === x.id)).length;

test("two programs whose types share ids each get their own constituents", () => {
  const [u, v] = [unions("a", 2), unions("b", 3)];
  const [one, two] = [load(u.text), load(v.text)];
  const [a, b] = [aliases(one.p, one.main), aliases(two.p, two.main)];
  expect(sharedIds(a, b)).toBeGreaterThan(0);
  expect(a.map(literals)).toEqual(u.want);
  expect(b.map(literals)).toEqual(v.want);
  expect(a.map(literals)).toEqual(u.want);
});

test("an overlay's snapshot gets its own constituents, and leaves the base's alone", () => {
  const [u, v] = [unions("a", 2), unions("z", 3)];
  const { p, main } = load(u.text);
  const before = aliases(p, main);
  expect(before.map(literals)).toEqual(u.want);
  const overlay = p.overlay(new Map([[main, v.text]]));
  try {
    const over = aliases(overlay, main);
    expect(sharedIds(before, over)).toBeGreaterThan(0);
    expect(over.map(literals)).toEqual(v.want);
    expect(before.map(literals)).toEqual(u.want);
  } finally {
    overlay.dispose();
  }
});

function lowererOf(p: ad.Ts7Program, main: string): Lowerer {
  const entry = p.getSourceFile(main)!;
  return new Lowerer(p, entry, [entry], false, { sharedDynamic: true });
}

test("one file object in two programs: each lowering answers for its own", () => {
  const { p, main } = load("export {};\n");
  const lib = p.getSourceFiles().find((sf) => sf.fileName.endsWith("/lib.es5.d.ts"))!;
  // The same file as a root of a program that has no default library.
  const { lib: _lib, ...rest } = options7();
  const other = load("export {};\n", { ...rest, noLib: true }, [lib.fileName]);
  expect(other.p.getSourceFile(lib.fileName)).toBe(lib);
  expect(other.p.isSourceFileDefaultLibrary(lib)).toBe(false);
  const here = lowererOf(p, main);
  const there = lowererOf(other.p, other.main);
  for (let i = 0; i < 2; i++) {
    expect(here.isStdlibFile(lib)).toBe(true);
    expect(there.isStdlibFile(lib)).toBe(false);
  }
});

test("a package linked while a lowering runs changes the answer for its files", () => {
  const { p, main } = load("export {};\n");
  const dir = mkdtempSync(join(tmpdir(), "linked-"));
  const dts = join(dir, "index.d.ts");
  writeFileSync(dts, "export declare const x: number;\n");
  const { p: q, main: entry } = load(`import { x } from ${JSON.stringify(dts)}; export const y = x;\n`);
  const l = lowererOf(q, entry);
  const file = q.getSourceFile(dts)!;
  expect(l.isStdlibFile(file)).toBe(false);
  registerWorkspacePackage("@types/node", dir);
  expect(l.isStdlibFile(file)).toBe(true);
  clearWorkspacePackages();
  expect(l.isStdlibFile(file)).toBe(false);
  // A user's own file is never the library's, linked or not.
  expect(lowererOf(p, main).isStdlibFile(p.getSourceFile(main)!)).toBe(false);
});

test("the file's name is not read again for a remembered answer", () => {
  const { p, main } = load("export {};\n");
  const l = lowererOf(p, main);
  let reads = 0;
  const file = new Proxy(p.getSourceFile(main)!, {
    get(target, key) {
      if (key === "fileName") reads++;
      return Reflect.get(target, key, target) as unknown;
    },
  });
  l.isStdlibFile(file);
  const first = reads;
  expect(first).toBe(1);
  for (let i = 0; i < 5; i++) l.isStdlibFile(file);
  expect(reads).toBe(first);
});

/* Programs that build without opened types (frontend/types/opened-types.ts)
 * keep their bytes: where nothing is opened, and where a module with them is
 * given up after the lowering (driver/kept-defaults-build.ts). */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { OpenedChoice } from "../src/frontend/lowering/opened-choice.js";
import { compile } from "../src/index.js";
import type { Row } from "./two-lane-rows.js";

/** Refuses the program in develop's own rounds. */
const GENERIC = `interface Gen { get<T extends string>(k: T): { n: number }; v: number }
const gen: Gen = { get(k: string) { return { n: k.length }; }, v: 1 };
console.log(gen.get("ab").n);
`;

/** Programs that are not opened: those that develop's own rounds build with a
 * stop at an interface (a, b), a union without a pair, and one each that
 * closed slots (S173) and record families (S179) lift. */
const SAME: readonly { id: string; src: string }[] = [
  { id: "a", src: `interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const minted = new WeakSet<object>();
const mint = <T extends Real>(t: T): T => { minted.add(t); return t; };
interface Bank { coin(cents: number): Token; known(t: Token): boolean }
const bank: Bank = {
  coin(cents: number): Real { return mint(Object.freeze({ kind: "coin", cents: cents })); },
  known(t: Token): boolean { return minted.has(t); },
};
const five = bank.coin(5);
console.log(five.kind, bank.known(five));
` },
  { id: "b", src: `interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const need: (t: unknown) => asserts t is Real = (t) => {
  if (typeof t !== "object" || t === null) throw new TypeError("not a token");
};
const weight = (r: Real): number => (r.kind === "coin" ? 1 : 2);
const weigh = (t: Token): number => { need(t); return weight(t); };
const plain: Token = { kind: "coin" };
console.log(weigh(plain));
` },
  { id: "union", src: `interface Token { readonly kind: "coin" | "note" }
type Real = Readonly<{ kind: "coin"; cents: number }> | Readonly<{ kind: "note"; cents: number; serial: string }>;
const plain: Token = { kind: "coin" };
const all: Real[] = [{ kind: "coin", cents: 1 }, { kind: "note", cents: 2, serial: "x" }];
console.log(plain.kind, all.map((r) => (r.kind === "note" ? r.serial : r.cents)).join());
` },
  { id: "closed-slot", src: `interface Api { get<T extends string>(k: T): { n: number }; v: number }
const api: Api = { get(k: string) { return { n: k.length }; }, v: 1 };
console.log(api.get("ab").n);
` },
  { id: "family", src: `interface W { w: number }
interface S { w: number; s?: string }
const a: W = { w: 1 };
const list: S[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a, list[0]);
` },
];

/** Builds with a stop, which opening removes; the backend gives the opened
 * module up for the copy (OpenedCheck), and the program is built again. */
const DROPPED: Row = { id: "opened-dropped", src: `${GENERIC}interface Token { readonly id: number }
const l: Token[] = [{ id: 4 }]; console.log(structuredClone(l));
type P = { id: number; a: string }; interface Lib { p(): Token; n: number }
const lib: Lib = { p(): P { return { id: 1, a: "aa" }; }, n: 3 }; console.log(lib.n); console.log(lib.p().id);
` };

describe("a program that builds without opening", () => {
  afterEach(() => vi.restoreAllMocks());

  test.each([...SAME, DROPPED])("$id keeps its bytes", async ({ id, src }) => {
    const attempts = vi.spyOn(OpenedChoice.prototype, "attempt");
    const dir = mkdtempSync(join(tmpdir(), "opened-same-"));
    try {
      const entry = join(dir, `${id}.ts`);
      writeFileSync(entry, `${src}export {};\n`);
      const bytes = async (): Promise<Buffer> => {
        const built = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
        if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("\n"));
        return readFileSync(built.binaryPath!);
      };
      const now = await bytes();
      const opened = attempts.mock.results.map((r) => (r.value as { built: unknown }).built !== null);
      if (id === DROPPED.id) expect(opened).toEqual([true, false]);
      vi.spyOn(OpenedChoice.prototype, "attempt").mockReturnValue({ built: null, hint: null });
      expect(now.equals(await bytes())).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

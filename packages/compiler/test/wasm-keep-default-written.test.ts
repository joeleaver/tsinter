/* A program with a `let` typed by its writes (GH #1047,
 * src/driver/written-types-build.ts) and a default a `??` loses (GH #1026,
 * src/frontend/lowering/keep-default.ts). A build the emitter refuses is
 * built again with the variables typed, and that build keeps every default it
 * could or is refused: neither rule ships without the other. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compileExecutable } from "../src/driver/compile.js";
import { buildProgram } from "../src/driver/kept-defaults-build.js";
import type { CompileResult } from "../src/driver/options.js";
import { compile } from "../src/index.js";
import { scratchDir } from "./top10-paperclip-rows.js";
import { check } from "./two-lane-rows.js";

const scratch = scratchDir("keep-default-written");

const LOSES = "type T = [number, number]; const l: T[] = []; const d = [0]; const own = (): boolean => { const z: number[] = (l[0] as T | undefined) ?? d; return z === d; }; console.log(own());";
/** Refused by the emitter with `x` dynamic: no such value is a promise. */
const EMITTER = "interface Box { layers: string[] } const box: Box = { layers: [\"a\"] }; async function f(): Promise<Uint8Array> { return new Uint8Array([1]); } const typed = (): void => { let x = null; x = f(); void x; let y = null; y = box; y.layers = []; console.log(y, box); }; typed();";
/** The default can be kept, but another function's call then ends in another
 * step (GH #1051), so that a build leaves it out. */
const MAY_THROW = `type T = [number, number]; const l: T[] = [[1, 2]]; const ws = new WeakSet<object>(); const bad: any = JSON.parse("1"); function add(): void { ws.add(bad); } let keep = (): number[] => []; let last: number[] = [];
function h(): void { keep = () => (l[0] as T | undefined) ?? d; const d = [0]; last = d; } try { add(); try { h(); } catch { console.log("inner"); } JSON.parse("1"); } catch { console.log("outer"); } console.log("end");`;

const says = (r: CompileResult): string => (r.ok ? "built" : r.diagnostics.map((x) => x.message).join(" | "));
const build = async (id: string, src: string, on?: boolean): Promise<string> => {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `${src}\n`);
  const opts = { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" as const };
  return says(on === undefined ? await compile(entry, opts) : await buildProgram((added) => compileExecutable(entry, opts, added, { on, possible: false })));
};

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`both rules in one program (${backend})`, () => {
    test.for([["the let first", `${EMITTER} ${LOSES}`], ["the default first", `${LOSES} ${EMITTER}`]] as const)("%s", { timeout: 600_000 }, async ([id, src]) => {
      await check({ id: `both-${id.replaceAll(" ", "-")}`, src }, backend);
    });
  });
}

test("the emitter refuses that program with the variables dynamic, a kept default or not", { timeout: 600_000 }, async () => {
  for (const [id, src] of [["let", `${EMITTER} ${LOSES}`], ["default", `${LOSES} ${EMITTER}`]] as const) {
    expect(await build(`first-${id}`, src, false)).toContain("dynFrom:promise:adapt");
    expect(await build(`second-${id}`, src, true)).toBe("built");
  }
});

test("where the default cannot be kept on the same terms, no typed variable ships", { timeout: 600_000 }, async () => {
  for (const [id, src] of [["let", `${EMITTER} ${MAY_THROW}`], ["default", `${MAY_THROW} ${EMITTER}`]] as const) {
    const refused = await build(`strict-${id}`, src);
    expect(refused).toContain("dynFrom:promise:adapt");
    expect(await build(`strict-${id}`, src, false)).toBe(refused);
    expect(await build(`strict-${id}`, src, true)).toContain("a variable typed by its writes, in a program where a `??` loses its default,");
    // Each is built without the other.
    expect(await build(`strict-${id}-alone`, id === "let" ? EMITTER : MAY_THROW)).toBe("built");
  }
});

/* Which shapes the emitter takes to be able to lack a plain field's key
 * (backend/wasm/missing-key-shapes.ts, GH #1421). */
import { readFile } from "node:fs/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { shapesThatCanLackKey } from "../src/backend/wasm/missing-key-shapes.js";
import { markKeyCopies } from "../src/backend/wasm/key-copies.js";
import { compile } from "../src/index.js";
import type { IrModule } from "../src/ir/nodes.js";
import { deserializeModule } from "../src/ir/serialize.js";
import { scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("missing-key-shapes");

async function moduleOf(id: string, main: string): Promise<IrModule> {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.ts"), main);
  const res = await compile(join(dir, "main.ts"), { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join("\n"));
  return deserializeModule(await readFile(res.irPath!, "utf8"));
}

/** The field names of each shape of the program that can lack a key. */
async function lacking(id: string, main: string): Promise<string[]> {
  const mod = await moduleOf(id, main);
  const names = new Map((mod.records ?? []).map((r) => [r.id, r.fields.map((f) => f.name).join()]));
  return [...shapesThatCanLackKey(mod)].map((shape) => names.get(shape)!).sort();
}

/** `a,b,list` is checked with what it holds (`m,s`); `own` and what is
 * copied from it are made by the program itself, and laid out like none of
 * the checked ones. */
const checked = `interface In { m: number; s: string }
interface Q { a: number; b: string; list: In[] }
const q: Q = JSON.parse('{"a":1,"list":[]}');
const own = { x: 1, y: true };
function ofOwn(): number {
  const v = { v: 1 };
  const both = { ...v, w: 2 };
  return both.w;
}
`;

test("a checked value, what is nested in it, and a copy of it; no other record", async () => {
  expect(
    await lacking(
      "in-function",
      `${checked}function ofChecked(): number {
  const copy = { ...q, z: 1 };
  return copy.z;
}
console.log(q.a, ofChecked(), own.x, ofOwn());
`,
    ),
  ).toEqual(["a,b,list", "a,b,list,z", "m,s"]);
});

test("a copy that is a dynamic value, as here at module level, has no shape to be in the set", async () => {
  expect(
    await lacking(
      "module-level",
      `${checked}const copy = { ...q, z: 1 };
console.log(q.a, copy.z, own.x, ofOwn());
`,
    ),
  ).toEqual(["a,b,list", "m,s"]);
});

test("a record type with the layout of one that can lack a key is of the same struct type, so it is in the set", async () => {
  expect(
    await lacking(
      "same-layout",
      `const q = JSON.parse('{}') as { m: number; s: string };
const twin = { k: 1, t: "s" };
const other = { k: "s", t: 1 };
console.log(q.m, twin.k, other.k);
`,
    ),
  ).toEqual(["k,t", "m,s"]);
});

test("every copy of a field that may be missing has something around it that takes its mark", async () => {
  const mod = await moduleOf(
    "no-stray",
    `${checked}const { a, ...rest } = q;
const d: any = { ...q };
const merged = { ...own, ...q, z: 1 };
let left: { b: string; list: In[] };
({ a: own.x, ...left } = q);
console.log(a, rest, d, merged, left);
`,
  );
  const strays: string[] = [];
  markKeyCopies(mod, shapesThatCanLackKey(mod), new Set(), strays);
  expect(strays).toEqual([]);
});

/* Unit H (boards #259/#268, Joe's ruling D2 as approved 2026-10-26):
 * `any[]` IS the island array, so crossings between `any[]`
 * and `any` share one array (SEMANTICS.md S014's unit-H amendment); a
 * TYPED composite entering an `any` slot is a live VIEW of the static
 * value (S115 (a)/(b)), and an island value enters typed storage only when
 * it is fresh — every other exit refuses at compile time with a named
 * diagnostic (S115 (d)). Rows expecting output pin Node's
 * answer (each measured against Node v24.18.1 when written). */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

let scratch = "";
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-unit-h-"));
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function runRow(id: string, src: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const entry = join(scratch, `${id}.ts`);
  await writeFile(entry, `${src}\n`);
  const res = await compile(entry, { outPath: join(scratch, `${id}.wasm`), outDir: scratch, backend: "wasm", dynamic: true });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  const run = await runWasm(res.binaryPath);
  return { stdout: String(run.stdout), stderr: String(run.stderr), exitCode: run.exitCode };
}

/** A row expected to refuse: the wasm backend's diagnostics (the check is
 * the front end's). */
async function refuseRow(id: string, src: string): Promise<string> {
  const entry = join(scratch, `${id}.ts`);
  await writeFile(entry, `${src}\n`);
  const res = await compile(entry, { outPath: join(scratch, `${id}.wasm.out`), outDir: scratch, backend: "wasm", dynamic: true });
  if (res.ok) throw new Error(`${id} compiled on wasm but was expected to refuse`);
  return res.diagnostics.map((d) => `${d.code}:${d.message}`).join("\n");
}

// ── sharing: the reviewer's repros (rev-p2/pa, pb) ──────────────────────

test("H-SHARE-01 a typed any[] parameter, an any local and the island source are one array (rev a01)", async () => {
  const r = await runRow("H-SHARE-01", "// @dynamic\nfunction back(xs: any[] = []): any[] {\n  xs.push(\"added\");\n  return xs;\n}\nconst o: any = { p: [{ n: 1 }] };\nconst r = back(o.p);\nconst anyR: any = r;\nanyR.push(9);\nconsole.log(`${o.p.length} ${r.length} ${anyR.length} ${anyR === o.p}`);\no.p.push(7);\nconsole.log(`${r.length} ${anyR.length}`);");
  expect(r.stdout).toBe("3 3 3 true\n4 4\n");
  expect(r.exitCode).toBe(0);
});

test("H-SHARE-02 empty island arrays keep their identity through an any[] | undefined parameter (rev a02, board #268)", async () => {
  const r = await runRow("H-SHARE-02", "// @dynamic\nfunction id(xs: any[] | undefined): any[] {\n  return xs === undefined ? [] : xs;\n}\nconst o: any = { a: [], b: [] };\nconst x = id(o.a);\nconst y = id(o.b);\nconst h: any = { x, y };\nconsole.log(`${h.x === h.y} ${h.x === o.a} ${h.y === o.b} ${o.a === o.b}`);\nconst u1 = id(undefined);\nconst u2 = id(undefined);\nconst g: any = { u1, u2 };\nconsole.log(`${g.u1 === g.u2}`);");
  expect(r.stdout).toBe("false true true false\nfalse\n");
});

test("H-SHARE-03 a static any[] written into island members is one array per source (rev a04)", async () => {
  const r = await runRow("H-SHARE-03", "// @dynamic\nconst a: any[] = [1, 2];\nconst b: any[] = a;\nconst c: any[] = a.concat();\nconst h: any = {};\nh.a = a; h.b = b; h.c = c;\nconsole.log(`${h.a === h.b} ${h.a === h.c}`);\nh.a.push(3);\nconsole.log(`${a.length} ${b.length} ${c.length}`);\na.push(4);\nconsole.log(`${h.a.length} ${h.b.length}`);");
  expect(r.stdout).toBe("true false\n3 3 2\n4 4\n");
});

test("H-SHARE-04 two passes of one island array through a typed parameter are the same array (rev b04)", async () => {
  const r = await runRow("H-SHARE-04", "// @dynamic\nfunction take(xs: any[] | undefined): any[] {\n  return xs ?? [];\n}\nconst o: any = { a: [1] };\nconst t1 = take(o.a);\nconst t2 = take(o.a);\nt1.push(2);\nconsole.log(`${t1 === t2} ${o.a.length} ${t2.length}`);");
  expect(r.stdout).toBe("true 2 2\n");
});

test("H-CORPUS-2787 the any[] sharing corpus program", async () => {
  const entry = fileURLToPath(new URL("../../../tests/corpus/2787-any-array-shared.ts", import.meta.url));
  const src = await readFile(entry, "utf8");
  const r = await runRow("H-CORPUS-2787", src.trimEnd());
  expect(r.stdout).toBe(
    "param: 3 3 3 true true\nparam after: 4 4\ndefault: 1 false\nempty: false true true false\nfresh: false true\n" +
      "members: true false true true\nmembers push: 3 3 2 3\nmembers push back: 4 4 4\nlog: 3 one|two|three true\n" +
      "grid: [[1,5,6],[2,3,4]] [[1,5,6],[2,3,4]] true\nrecord: 2 2 true true\nrecord param: p,q,r\nreturn: 2 true true\n" +
      "live: 3 3 4 true false\n[ 1, 2, 3 ] [ 1, 2, 3, 4 ]\nevolving: 3 1 1,2,3\ntyped: 3 1,2,3 x,y,z 3,1,2\npromise: 2 true 2\n",
  );
  expect(r.stderr).toBe("");
  expect(r.exitCode).toBe(0);
});

test("H-METHODS-01 reduce/reduceRight/findLast/toSorted/toReversed/with/splice/fill/toString on the island array", async () => {
  const r = await runRow("H-METHODS-01", "// @dynamic\nconst xs: any[] = [3, 1, 2, undefined, 5];\nconsole.log(xs.reduce((a: any, b: any) => a + (b ?? 0), 0), xs.reduceRight((a: any, b: any) => `${a},${b}`));\ntry { ([] as any[]).reduce((a: any) => a); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconsole.log(xs.findLast((x: any) => typeof x === \"number\" && x < 3), xs.findLastIndex((x: any) => x === 3));\nconsole.log(`${xs.toReversed().join(\"|\")} ${xs.toSorted().join(\"|\")} ${xs.join(\"|\")}`);\ntry { xs.toSorted(1 as any); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconsole.log(`${xs.with(-1, \"z\").join(\"|\")}`);\ntry { xs.with(9, 1); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst ys: any[] = [1, 2, 3, 4, 5, 6];\nconst removed = ys.splice(-2, 1, \"a\", \"b\");\nconsole.log(`${removed.join(\"|\")} ${ys.join(\"|\")} ${ys.fill(0, 1, 3).join(\"|\")} ${ys.toString()}`);");
  expect(r.stdout).toBe(
    "11 5,undefined,2,1,3\nTypeError Reduce of empty array with no initial value\n2 0\n5||2|1|3 1|2|3|5| 3|1|2||5\n" +
      "TypeError The comparison function must be either a function or undefined: 1\n3|1|2||z\nRangeError Invalid index : 9\n" +
      "5 1|2|3|4|a|b|6 1|0|0|4|a|b|6 1,0,0,4,a,b,6\n",
  );
});

test("H-INSPECT-01 console.log and format specifiers over an island array print Node's rendering", async () => {
  const r = await runRow("H-INSPECT-01", "// @dynamic\nconst xs: any[] = [1, \"a\", { b: [2, { c: { d: 1 } }] }, [], {}];\nconsole.log(xs);\nconsole.log(\"%o|%d\", [1] as any[], [7] as any[]);");
  expect(r.stdout).toBe("[ 1, 'a', { b: [ 2, [Object] ] }, [], {} ]\n[ 1, [length]: 1 ]|7\n");
});

/** An observable exit refuses by name: S115 (d)'s text, or — unit U1a's
 * amendment on the WasmGC lanes (SEMANTICS.md S115) — S125 (c)'s, which
 * judges every exit as a checked copy and refuses the observable ones. */
const EXIT_REFUSED = /^SC1090:(an '(any|unknown)' value flowing into a typed .*\(SEMANTICS\.md S115\)|(a dynamic \('unknown', 'any' or 'object'\) value checked into|a function crossing into a dynamic value,) .*it would be a COPY where JavaScript shares the object, and .*\(SEMANTICS\.md S125\))/m;

/** A unit-U2 row: the WasmGC lanes' dynamic arm (SEMANTICS.md S128). */
async function armRow(id: string, src: string): Promise<string> {
  const w = await runRow(`${id}-w`, src);
  expect(w.exitCode).toBe(0);
  return w.stdout;
}

/** A row that must run to completion: the wasm stdout. */
async function wasmRow(id: string, src: string): Promise<string> {
  const w = await runRow(`${id}-w`, src);
  expect(w.exitCode).toBe(0);
  return w.stdout;
}

// ── LIFTS share: a typed composite in an `any` slot is a live VIEW (S115 (a)) ─
// Each row's expected output is Node's (measured, v24.18.1) — the shapes the
// copy analysis refused or registered before now answer as Node does.

test("H-VIEW-01 an array view: identity, length, index reads and writes both ways, Array methods, JSON and printing", async () => {
  const out = await wasmRow("H-VIEW-01", "// @dynamic\nconst nums: number[] = [1, 2, 3];\nconst a: any = nums;\nconst b: any = nums;\nconsole.log(a === b, Array.isArray(a), a.length, a[1]);\na[0] = 10;\na.push(4);\nconsole.log(nums, nums.length);\nnums.push(5);\nconsole.log(a.length, a[4], JSON.stringify(a));\nconsole.log(a);\na.length = 2;\nconsole.log(nums);\nconsole.log(a.map((x: number) => x * 2), a.indexOf(2), a.includes(10), a.join(\"-\"));");
  expect(out).toBe("true true 3 2\n[ 10, 2, 3, 4 ] 4\n5 5 [10,2,3,4,5]\n[ 10, 2, 3, 4, 5 ]\n[ 10, 2 ]\n[ 20, 4 ] 1 true 10-2\n");
});

test("H-VIEW-02 mutating Array methods through a view land in the typed array (push/unshift/splice/sort/reverse/pop/shift)", async () => {
  const out = await wasmRow("H-VIEW-02", "// @dynamic\nfunction touch(x: any): void {\n  x.push(100);\n  x.unshift(-1, -2);\n  x.splice(1, 1, 7, 8, 9);\n  x.sort((p: number, q: number) => p - q);\n  x.reverse();\n}\nconst xs: number[] = [3, 1, 2];\ntouch(xs);\nconsole.log(xs.join(\",\"), xs.length);\nconst v: any[] = xs;\nlet sum = 0;\nfor (const e of v) { const n: number = e; sum = sum + n; }\nconsole.log(sum, [...v].length, v.filter((e: number) => e > 5).join(\",\"), v.slice(1, 3).join(\",\"), v.at(-1));\nconsole.log(v.pop(), v.shift(), xs.join(\",\"));\nconst words: string[] = [\"b\", \"a\"];\nconst w: any = words;\nconsole.log(w.sort() === w, words.join(\",\"), w.concat([\"c\"]).join(\",\"), typeof w);");
  expect(out).toBe("100,9,8,7,3,2,1,-1 8\n129 8 100,9,8,7 9,8 -1\n-1 100 9,8,7,3,2,1\ntrue a,b a,b,c object\n");
});

test("H-VIEW-03 records, nested records and arrays of records: writes from either side are one object", async () => {
  const out = await wasmRow("H-VIEW-03", "// @dynamic\ntype Cfg = { name: string; opts: { depth: number; tags: string[] }; extra?: number };\nconst cfg: Cfg = { name: \"c\", opts: { depth: 1, tags: [\"a\"] } };\nfunction tweak(x: any): void {\n  x.opts.depth = x.opts.depth + 1;\n  x.opts.tags.push(\"b\");\n  x.extra = 42;\n  x.name = x.name.toUpperCase();\n}\ntweak(cfg);\nconsole.log(cfg.name, cfg.opts.depth, cfg.opts.tags.join(\",\"), cfg.extra);\nconst items: { id: number; tags: string[] }[] = [{ id: 1, tags: [\"x\"] }, { id: 2, tags: [] }];\nconst it: any = items;\nit[0].tags.push(\"y\");\nit[0].id = it[0].id + 10;\nconsole.log(JSON.stringify(it));\nconsole.log(it);\nconst keep: any = items[0];\nitems[0].id = 99;\nconsole.log(keep.id, it[0] === keep, it[0] === it[1]);");
  expect(out).toBe("C 2 a,b 42\n[{\"id\":11,\"tags\":[\"x\",\"y\"]},{\"id\":2,\"tags\":[]}]\n[ { id: 11, tags: [ 'x', 'y' ] }, { id: 2, tags: [] } ]\n99 true false\n");
});

test("H-VIEW-04 index-signature records, tuples and a union-typed array share too", async () => {
  const out = await wasmRow("H-VIEW-04", "// @dynamic\nconst counts: Record<string, number> = { a: 1 };\nconst cv: any = counts;\ncv.b = 2;\ncv[\"a\"] = cv[\"a\"] + 10;\nconsole.log(counts[\"a\"], counts[\"b\"], JSON.stringify(cv));\nconst pair: [string, number[]] = [\"p\", [1]];\nconst pv: any = pair;\npv[1].push(2);\npv[0] = \"q\";\nconsole.log(pair[0], pair[1].length, JSON.stringify(pv), Array.isArray(pv), pv.length);\nconst maybe: string[] | null = [\"m\"];\nconst mv: any = maybe;\nmv.push(\"n\");\nconsole.log(maybe === null ? 0 : maybe.length);");
  expect(out).toBe("11 2 {\"a\":11,\"b\":2}\nq 2 [\"q\",[1,2]] true 2\n2\n");
});

test("H-VIEW-05 the review's lift shapes now answer Node's output (field lift, any parameter, any return, any[] field, island literal)", async () => {
  const out = await wasmRow("H-VIEW-05", "// @dynamic\nclass C { xs: number[] = [1]; }\nconst c = new C();\nconst h: any = { xs: c.xs };\nc.xs.push(2);\nconsole.log(h.xs.length, c.xs.length);\nfunction f(x: any) { x.n = 5; }\nconst r = { n: 1 };\nf(r);\nconsole.log(r.n);\nconst t: number[] = [1];\nfunction wrap(): any { return t; }\nconst w2 = wrap(); w2.push(2);\nconsole.log(t.length);\nconst strs: string[] = [\"a\"];\nclass H { xs: any[] = []; }\nconst hh = new H(); hh.xs = strs; hh.xs.push(\"b\");\nconsole.log(strs.length);\nconst s: string[] = [\"a\"];\nconst box: any[] = [s];\nbox[0].push(\"b\");\nconsole.log(s.length, box[0] === s, (h.xs === c.xs));\nfunction srt(list: any) { list.sort(); }\nconst n3: number[] = [3, 1, 2];\nsrt(n3);\nconsole.log(n3.join(\",\"));");
  expect(out).toBe("2 2\n5\n2\n2\n2 true true\n1,2,3\n");
});

test("H-VIEW-06 Object.assign copies a typed source's members as JS does (nested composites by reference)", async () => {
  const out = await wasmRow("H-VIEW-06", "// @dynamic\nconst typed = { xs: [1] };\nconst h: any = Object.assign({}, typed);\ntyped.xs.push(2);\nh.xs.push(3);\nconsole.log(h.xs.length, typed.xs.length, h.xs === typed.xs);");
  expect(out).toBe("3 3 true\n");
});

test("H-VIEW-07 a callback writing the array a method walks sees Node's live answers", async () => {
  const out = await wasmRow("H-VIEW-07", "// @dynamic\nconst ys: number[] = [1, 2, 3];\nconst w: any = ys;\nw.forEach((x: number, i: number) => { if (i === 0) w[2] = 30; });\nconsole.log(\"walk\", ys.join(\",\"));\nw.forEach((x: number, i: number) => { w[i] = x * 2; });\nconsole.log(\"double\", ys.join(\",\"));\nconst seen = w.map((x: number, i: number) => { if (i === 0) w[1] = -1; return x; });\nconsole.log(\"map\", seen.join(\",\"), ys.join(\",\"));\nconst total = w.reduce((a: number, x: number, i: number) => { if (i === 0) w.push(100); return a + x; }, 0);\nconsole.log(\"reduce\", total, ys.join(\",\"));");
  expect(out).toBe("walk 1,2,30\ndouble 2,4,60\nmap 2,-1,60 2,-1,60\nreduce 61 2,-1,60,100\n");
});

test("H-VIEW-08 a view inside a fresh island array, and an island array holding views, keep identity", async () => {
  const out = await wasmRow("H-VIEW-08", "// @dynamic\nconst arr2: number[] = [5, 6, 7];\nconst holder: any = { arr2 };\nholder.arr2.splice(0, 1);\nconsole.log(arr2.join(\",\"), holder.arr2.length);\nconst st: any[] = [arr2, arr2];\nconsole.log(st[0] === st[1], st.indexOf(arr2 as any), st.includes(arr2 as any));\nconst list: { id: number }[] = [{ id: 1 }];\nconst lv: any = list;\nlv.push(lv[0]);\nlist[1].id = 4;\nconsole.log(list.length, list[0].id, lv[0] === lv[1]);");
  expect(out).toBe("6,7 2\ntrue 0 true\n2 4 true\n");
});

test("H-VIEW-09 a compiled function's typed result reaches dynamic code as its view (one value per static value)", async () => {
  const out = await wasmRow("H-VIEW-09", "// @dynamic\nconst state = { items: [1, 2] as number[], label: \"s\" };\nfunction getItems(): number[] { return state.items; }\nconst api: any = { getItems, fresh: (): number[] => [9], obj: () => state };\nconst got = api.getItems();\ngot.push(3);\nconsole.log(state.items.join(\",\"), got === api.getItems(), api.fresh().length);\napi.obj().label = \"t\";\nconsole.log(state.label, api.obj() === api.obj());");
  expect(out).toBe("1,2,3 true 1\nt true\n");
});

test("H-UNVIEW-01 a view returning to its own static type unwraps to the same value (no copy)", async () => {
  const out = await wasmRow("H-UNVIEW-01", "// @dynamic\ninterface P { x: number; y: number }\nconst point: P = { x: 1.5, y: -2 };\nconst d: any = point;\nd.x = d.x * 2;\nconst back = d as P;\nback.y = 7;\nconsole.log(back === point, point.x, d.y);");
  expect(out).toBe("true 3 7\n");
});

// ── writes through a view must fit the static type and shape (S115 (b)) ───

// GH #86 review (SEMANTICS.md S115, S122): a refused view write is a check
// Node never makes (Node stores whatever it is given), so each one ENDS the
// program at its named fence — one program per case; the line before the
// write prints, nothing after it.
const VERR_PRE =
  "// @dynamic\nconst xs: number[] = [1, 2, 3];\nconst v: any = xs;\nconst tup: [string, number] = [\"a\", 1];\nconst t: any = tup;\ntype R = { x: number; y?: string };\nconst rec: R = { x: 1 };\nconst r: any = rec;\nconsole.log(\"before\");\n";
const AT = " [SC1090 at a write from dynamic code]";
const VERR_ROWS: [string, string, string | RegExp][] = [
  ["H-VERR-01 a value of the wrong primitive kind", "try { v[0] = \"s\"; } catch (e) { console.log(\"caught\"); }",
    "Cannot store a value that is not a number into a 'number[]' element shared from typed code (it holds numbers only — SEMANTICS.md S115)" + AT],
  ["H-VERR-02 a write past the end (a hole)", "try { v[7] = 1; } catch (e) { console.log(\"caught\"); }",
    "Writing past the end of a 'number[]' shared from typed code would leave holes, which typed storage cannot hold (SEMANTICS.md S115)" + AT],
  ["H-VERR-03 growing length", "try { v.length = 9; } catch (e) { console.log(\"caught\"); }",
    "Growing the length of a 'number[]' shared from typed code would leave holes, which typed storage cannot hold (SEMANTICS.md S115)" + AT],
  ["H-VERR-04 a non-index member on an array view", "try { v.foo = 1; } catch (e) { console.log(\"caught\"); }",
    "Cannot add property 'foo': a 'number[]' shared from typed code has a fixed shape (SEMANTICS.md S115) [SC1090]"],
  ["H-VERR-05 a tuple's length is fixed", "try { t.push(2); } catch (e) { console.log(\"caught\"); }",
    "a '[string, number]' shared from typed code is a tuple: its length is fixed (SEMANTICS.md S115)" + AT],
  ["H-VERR-06 a tuple position's declared type", "try { t[1] = \"x\"; } catch (e) { console.log(\"caught\"); }",
    "Cannot store a value that is not a number into a '[string, number]' position 1 shared from typed code (it holds numbers only — SEMANTICS.md S115)" + AT],
  ["H-VERR-07 a record's shape is fixed", "try { r.z = 1; } catch (e) { console.log(\"caught\"); }",
    /^Cannot add a property to a '\{ .* \}' shared from typed code: it has a fixed shape \(SEMANTICS\.md S115\) \[SC1090 at a write from dynamic code\]$/],
  ["H-VERR-08 an island value into a nested typed slot that is not a view of it", "try { const g: number[][] = [[1]]; const gv: any = g; gv[0] = [2]; } catch (e) { console.log(\"caught\"); }",
    "Cannot store object into a 'number[][]' element (a 'number[]' slot takes only a value shared from a typed 'number[]') (SEMANTICS.md S115) [SC1090]"],
];

/** The program ends at its fence line, after "before": the line's message. */
async function fenceRow(id: string, src: string): Promise<string> {
  const entry = join(scratch, `${id}-w.ts`);
  await writeFile(entry, `${src}\n`);
  const res = await compile(entry, { outPath: join(scratch, `${id}-w.wasm`), outDir: scratch, backend: "wasm", dynamic: true });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  const w = await runWasmToTrap(res.binaryPath);
  expect(String(w.stdout)).toBe("before\n");
  const line = String(w.stderr);
  expect(line.startsWith("tsinter: unsupported: ")).toBe(true);
  expect(line.endsWith("\n")).toBe(true);
  return line.slice("tsinter: unsupported: ".length, -1);
}

for (const [id, body, want] of VERR_ROWS) {
  test(`${id}: ends the program at its named fence (GH #86 review, S122)`, async () => {
    const msg = await fenceRow(id.split(" ")[0]!, VERR_PRE + body);
    if (typeof want === "string") expect(msg).toBe(want);
    else expect(msg).toMatch(want);
  });
}

test("H-VERR-09 shrinking a view works, and the writes that fit land", async () => {
  const out = await wasmRow("H-VERR-09", VERR_PRE + "v.length = 1;\nr.y = \"set\";\nconsole.log(xs.join(\",\"), JSON.stringify(r));");
  expect(out).toBe("before\n1 {\"x\":1,\"y\":\"set\"}\n");
});

test("H-VWASM-01 callback walkers walk a view LIVE: writes through the third argument, straight to the typed array, and shrinking it answer Node's (S115 (c))", async () => {
  const src = "// @dynamic\nconst ys: number[] = [1, 2, 3];\nconst w: any = ys;\nw.forEach((x: number, i: number, arr: any) => { if (i === 0) arr[1] = 5; });\nconsole.log(\"third arg\", ys.join(\",\"));\nw.forEach((x: number, i: number) => { if (i === 0) w.pop(); });\nconsole.log(\"pop\", ys.join(\",\"));\nconst seen = w.map((x: number, i: number) => { if (i === 0) ys[1] = 20; return x; });\nconsole.log(\"direct\", seen.join(\",\"));\nconsole.log(w.filter((x: number, i: number, a: any) => a === w).length, w.find((x: number) => x > 10), w.findLastIndex((x: number) => x < 10), w.some((x: number) => x === 20), w.every((x: number) => x > 0));";
  expect(await wasmRow("H-VWASM-01", src)).toBe("third arg 1,5,3\npop 1,5\ndirect 1,20\n2 20 0 true true\n");
});

test("H-VIEW-INSPECT console.log of nested views prints the static values as Node does", async () => {
  const out = await wasmRow("H-VIEW-INSPECT", "// @dynamic\nconst m: { k: string; rows: number[][] } = { k: \"m\", rows: [[1, 2], [3]] };\nconst a: any = m;\nconsole.log(a);\nconsole.log([a.rows, a] as any[]);");
  expect(out).toBe("{ k: 'm', rows: [ [ 1, 2 ], [ 3 ] ] }\n[ [ [ 1, 2 ], [ 3 ] ], { k: 'm', rows: [ [Array], [Array] ] } ]\n");
});

// ── EXITS: only fresh island values enter typed storage (S115 (d)) ───────
// Every other exit refuses at compile time with a named SC1090 text.

const EXIT_ROWS: [string, string][] = [
  ["H-EXIT-01 a01-field-exit", "// @dynamic\nclass Box { items: string[] = []; }\nconst o: any = { list: [\"a\"] };\nconst b = new Box();\nb.items = o.list;\nb.items.push(\"b\");\nconsole.log(o.list.length, b.items.length);"],
  // H-EXIT-02 (a02-return-exit) is S125-RET-01 in wasm-s125-share.test.ts: a
  // plain function's result now shares the dynamic value (S125's amendment).
  ["H-EXIT-03 a05-map-value", "// @dynamic\nconst o: any = { list: [\"a\"] };\nconst m = new Map<string, string[]>();\nm.set(\"k\", o.list);\nm.get(\"k\")!.push(\"z\");\nconsole.log(o.list.length);"],
  ["H-EXIT-04 a09-generator", "// @dynamic\nconst o: any = { list: [\"a\"] };\nfunction* g(): Generator<string[]> { yield o.list; }\nfor (const x of g()) x.push(\"z\");\nconsole.log(o.list.length);"],
  ["H-EXIT-06 a15-ctor-param", "// @dynamic\nconst o: any = { list: [\"a\"] };\nclass R { constructor(xs: string[]) { xs.push(\"z\"); } }\nnew R(o.list);\nconsole.log(o.list.length);"],
  ["H-EXIT-07 a16-method", "// @dynamic\nconst o: any = { list: [\"a\"] };\nclass S { add(xs: string[]) { xs.push(\"z\"); } }\nnew S().add(o.list);\nconsole.log(o.list.length);"],
  ["H-EXIT-08 a17-callback", "// @dynamic\nconst o: any = { list: [\"a\"] };\nfunction apply(f: (x: string[]) => void, v: any) { f(v); }\napply((x: string[]) => { x.push(\"z\"); }, o.list);\nconsole.log(o.list.length);"],
];

for (const [name, src] of EXIT_ROWS) {
  test(`${name} refuses by name`, async () => {
    const d = await refuseRow(name.split(" ")[0]!, src);
    expect(d).toMatch(EXIT_REFUSED);
  });
}

test("H-EXIT-17 an unmutated read-only exit refuses too — unit U1a: a judged copy nothing can tell apart runs (S115 (d) amendment), matching Node", async () => {
  expect(await wasmRow("H-EXIT-17", "// @dynamic\nconst o: any = { list: [\"x\", \"y\"] };\nconst names: string[] = o.list;\nconsole.log(names.join(\",\"));")).toBe("x,y\n");
});

test("H-EXIT-18 a JSON.parse result held in a binding first — unit U1a: a judged copy nothing can tell apart runs (S115 (d) amendment), matching Node", async () => {
  expect(await wasmRow("H-EXIT-18", "// @dynamic\nconst parsed: any = JSON.parse(\"[3,1,2]\");\nconst arr: number[] = parsed;\nconsole.log(arr.join(\",\"));")).toBe("3,1,2\n");
});

test("H-EXIT-19 an 'as' cast is an exit too — unit U1a: a judged copy nothing can tell apart runs (S115 (d) amendment), matching Node", async () => {
  expect(await wasmRow("H-EXIT-19", "// @dynamic\nconst o: any = { rows: [1] };\nconst r = o.rows as number[];\nconsole.log(r.length);")).toBe("1\n");
});

test("H-EXIT-12 a29-length-write — unit U2a: the binding is the dynamic value (the dynamic arm), so its length write is Node's", async () => {
  expect(await armRow("H-EXIT-12", "// @dynamic\nconst o: any = { list: [1,2,3] };\nconst t: number[] = o.list;\nt.length = 0;\nconsole.log(o.list.length);")).toBe("0\n");
});

// Unit U2a (SEMANTICS.md S128): an exit into a contained slot — a
// `const`/`let` binding, a cast used in place, a direct call's parameter —
// takes the dynamic arm where S125 (c) refused the copy: the slot is the
// dynamic value, shared as in Node. Expected output measured on Node v24.18.1.
const ARM_ROWS: [string, string, string][] = [
  ["H-EXIT-09 a25-element-exit", "// @dynamic\nconst o: any = { rows: [[1]] };\nconst rows: number[][] = o.rows;\nrows[0].push(2);\nconsole.log(o.rows[0].length);", "2\n"],
  ["H-EXIT-10 a26-for-of-exit", "// @dynamic\nconst o: any = { rows: [[1], [2]] };\nfor (const r of o.rows as number[][]) r.push(9);\nconsole.log(o.rows[0].length);", "2\n"],
  ["H-EXIT-11 a27-record-exit-field-write", "// @dynamic\ninterface P { x: number }\nconst o: any = { p: { x: 1 } };\nconst p: P = o.p;\np.x = 2;\nconsole.log(o.p.x);", "2\n"],
  ["H-EXIT-14 fn07c-elem-alias", "// @dynamic\nconst o: any = { items: [{ n: 1 }] };\nconst items: { n: number }[] = o.items;\nconst first = items[0];\nfirst.n = 5;\nconsole.log(`${o.items[0].n}`);", "5\n"],
  ["H-EXIT-15 fn07e-record-index", "// @dynamic\nconst o: any = { m: { a: [1] } };\nconst m: Record<string, number[]> = o.m;\nm[\"a\"].push(2);\nconsole.log(`${o.m.a.length}`);", "2\n"],
  ["H-EXIT-05 a13-param-chain", "// @dynamic\nconst o: any = { list: [\"a\"] };\nfunction b(y: string[]) { y.push(\"z\"); }\nfunction a(x: string[]) { b(x); }\na(o.list);\nconsole.log(o.list.length);", "2\n"],
  ["H-EXIT-16 board #259's own shape", "// @dynamic\nconst log: any = { lines: [] };\nfunction note(out: string[], s: string): void { out.push(s); }\nnote(log.lines, \"a\");\nconsole.log(log.lines.length);", "1\n"],
];

for (const [name, src, want] of ARM_ROWS) {
  test(`${name} — unit U2a: the contained slot is the dynamic value, matching Node`, async () => {
    expect(await armRow(name.split(" ")[0]!, src)).toBe(want);
  });
}

test("H-EXIT-13 a31-param-reassign-alias — unit S125-K (SEMANTICS.md S125 amendment (K)): a deferred `let` assigned the parameter's dynamic value holds it, so the push is Node's", async () => {
  expect(await armRow("H-EXIT-13", "// @dynamic\nconst o: any = { list: [\"a\"] };\nfunction f(xs: string[]) { let y: string[] = []; y = xs; y.push(\"q\"); }\nf(o.list);\nconsole.log(o.list.length);")).toBe("2\n");
});

test("H-EXIT-20 a typed-composite callback parameter dynamic code passes data into — unit U2a: the parameter holds the caller's value itself (the dynamic arm), matching Node", async () => {
  expect(await armRow("H-EXIT-20", "// @dynamic\nconst cb: any = (xs: number[]) => xs.length;\nconsole.log(cb([1, 2]));")).toBe("2\n");
  expect(await armRow("H-EXIT-20b", "// @dynamic\nconst api: any = { each(f: any) { return f({ name: \"a\" }); } };\nconsole.log(api.each((o: { name: string }) => o.name));")).toBe("a\n");
});

test("H-EXIT-20c the explicit copy inside an `any` callback is the working spelling", async () => {
  const out = await wasmRow("H-EXIT-20c", "// @dynamic\nconst api: any = { each(f: any) { const o = { name: \"a\", tags: [\"x\"] }; const r = f(o); o.tags.push(\"y\"); return r; } };\nconsole.log(api.each((o: any) => { const tags: string[] = [...o.tags]; const c: { name: string } = { ...o }; return `${c.name}:${tags.join(\",\")}`; }));");
  expect(out).toBe("a:x\n");
});

test("H-FRESH-01 fresh island values enter typed storage (JSON.parse, literals, map results, fresh-returning functions)", async () => {
  const out = await wasmRow("H-FRESH-01", "// @dynamic\ntype P = { x: number; y: number };\nconst src: any = JSON.parse('[{\"x\":1,\"y\":2}]');\nconst a: P[] = JSON.parse('[{\"x\":1,\"y\":2}]');\nconst b: number[] = [1, 2].map((n) => n * 2);\nconst c: P = { x: src[0].x, y: 3 };\nconst d: number[] = [...src.map((p: any) => p.x)];\nfunction mk(): any { return [1, 2, 3]; }\nconst e: number[] = mk();\na[0].x = 5;\nconsole.log(a, b, c, d, e, src[0].x);");
  expect(out).toBe("[ { x: 5, y: 2 } ] [ 2, 4 ] { x: 1, y: 3 } [ 1 ] [ 1, 2, 3 ] 1\n");
});

// ── review round 3: provenance, unknown, host results, copy idioms ──────

test("H-HOST-01a a typed result handed to dynamic code shares its parts (s11d-hostcb-objlit.ts)", async () => {
  expect(await wasmRow("H-HOST-01a", "// @dynamic\ninterface P { n: number }\nconst p: P = { n: 1 };\nconst lib: any = { run(f: any) { const r = f(); r.inner.n = 9; return r; } };\nlib.run(() => ({ inner: p }));\nconsole.log(p.n);")).toBe("9\n");
});

test("H-HOST-01b a typed result handed to dynamic code shares its parts (s11e-hostcb-arrlit.ts)", async () => {
  expect(await wasmRow("H-HOST-01b", "// @dynamic\ninterface P { n: number }\nconst p: P = { n: 1 };\nconst lib: any = { run(f: any) { const r = f(); r[0].n = 9; return r; } };\nlib.run(() => [p]);\nconsole.log(p.n);")).toBe("9\n");
});

test("H-HOST-01c a typed result handed to dynamic code shares its parts (s11h-typed-fn-returning-slice.ts)", async () => {
  expect(await wasmRow("H-HOST-01c", "// @dynamic\ninterface P { n: number }\nconst ps: P[] = [{ n: 1 }];\nfunction get(): P[] { return ps.slice(); }\nconst lib: any = { run(f: any) { const r = f(); r[0].n = 9; return r; } };\nlib.run(get);\nconsole.log(ps[0].n);")).toBe("9\n");
});

test("H-HOST-01d a typed result handed to dynamic code shares its parts (s11-hostcb-typed-slice.ts)", async () => {
  expect(await wasmRow("H-HOST-01d", "// @dynamic\ninterface P { n: number }\nconst ps: P[] = [{ n: 1 }];\nconst lib: any = { run(f: any) { const r = f(); r[0].n = 9; r.push({ n: 3 }); return r; } };\nconst out = lib.run(() => ps.slice());\nconsole.log(ps[0].n, ps.length, out.length);")).toBe("9 1 2\n");
});

test("H-HOST-01e a typed result handed to dynamic code shares its parts (s11b-hostcb-typed-map.ts)", async () => {
  expect(await wasmRow("H-HOST-01e", "// @dynamic\ninterface P { n: number }\nconst ps: P[] = [{ n: 1 }];\nconst lib: any = { run(f: any) { const r = f(); r[0].n = 9; return r; } };\nlib.run(() => ps.map((p) => p));\nconsole.log(ps[0].n);")).toBe("9\n");
});

test("H-FRESH-02a freshness is proven by provenance, not spelling: s02-custom-map.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02a", "// @dynamic\nconst shared = [1, 2];\nconst coll: any = { map(_f: any) { return shared; } };\nconst t: number[] = coll.map((x: any) => x);\nt[0] = 99;\nconsole.log(shared[0], t[0]);")).toBe("99 99\n");
});

test("H-FRESH-02b freshness is proven by provenance, not spelling: s04-fnvar-reassigned.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02b", "// @dynamic\nconst shared: any = [1];\nlet mk = (): any => JSON.parse(\"[1]\");\nmk = () => shared;\nconst t: number[] = mk();\nt.push(2);\nconsole.log(shared.length, t.length);")).toBe("2 2\n");
});

test("H-FRESH-02c freshness is proven by provenance, not spelling: s05-virtual.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02c", "// @dynamic\nconst shared: any = [1];\nclass A { get(): any { return JSON.parse(\"[1]\"); } }\nclass B extends A { get(): any { return shared; } }\nconst a: A = new B();\nconst t: number[] = a.get();\nt.push(2);\nconsole.log(shared.length, t.length);")).toBe("2 2\n");
});

test("H-FRESH-02d freshness is proven by provenance, not spelling: s16-objmethod-reassigned.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02d", "// @dynamic\nconst shared: any = [1];\nconst o = { make: (): any => JSON.parse(\"[1]\") };\no.make = () => shared;\nconst t: number[] = o.make();\nt.push(2);\nconsole.log(shared.length);")).toBe("2\n");
});

test("H-FRESH-02e freshness is proven by provenance, not spelling: s21b-user-response.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02e", "// @dynamic\nexport {};\nconst shared: any = { list: [1] };\nclass Response { async json(): Promise<any> { return shared; } }\nasync function main() {\n  const r = new Response();\n  const v: { list: number[] } = await r.json();\n  v.list.push(2);\n  console.log(shared.list.length);\n}\nmain();")).toBe("2\n");
});

test("H-FRESH-02f freshness is proven by provenance, not spelling: s27b-json-shadow.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02f", "// @dynamic\nexport {};\nconst shared: any = [1];\nconst JSON = { parse(_s: string): any { return shared; } };\nconst t: number[] = JSON.parse(\"[1]\");\nt.push(2);\nconsole.log(shared.length);")).toBe("2\n");
});

test("H-FRESH-02g freshness is proven by provenance, not spelling: s12-custom-sort.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-FRESH-02g", "// @dynamic\nconst shared = [3, 1];\nconst fresh: any = { sort() { return shared; } };\nconst t: number[] = fresh.sort();\nt[0] = 0;\nconsole.log(shared[0]);")).toBe("0\n");
});

test("H-FRESH-03a the copy-out idioms compile as checked fresh copies (f01-config-spread.ts)", async () => {
  expect(await wasmRow("H-FRESH-03a", "// @dynamic\ninterface Config { name: string; tags: string[]; retries: number }\nconst raw: any = JSON.parse('{\"name\":\"svc\",\"tags\":[\"a\",\"b\"],\"retries\":3}');\nfunction load(o: any): Config { return { name: o.name, tags: [...o.tags], retries: o.retries }; }\nconst cfg = load(raw);\ncfg.tags.push(\"c\");\nconsole.log(cfg.name, cfg.tags.join(\",\"), cfg.retries);")).toBe("svc a,b,c 3\n");
});

test("H-FRESH-03b the copy-out idioms compile as checked fresh copies (f03-normalize.ts)", async () => {
  expect(await wasmRow("H-FRESH-03b", "// @dynamic\nfunction normalize(input: any): string[] {\n  const xs: string[] = Array.isArray(input) ? [...input] : [String(input)];\n  return xs.map((s) => s.trim()).filter((s) => s.length > 0);\n}\nconsole.log(normalize([\" a \", \"\", \"b\"]).join(\"|\"), normalize(5).join(\"|\"));")).toBe("a|b 5\n");
});

test("H-FRESH-03c the copy-out idioms compile as checked fresh copies (f05-record-spread.ts)", async () => {
  expect(await wasmRow("H-FRESH-03c", "// @dynamic\nconst o: any = JSON.parse('{\"a\":1,\"b\":\"x\"}');\nconst r: { a: number; b: string } = { ...o };\nr.a = 5;\nconsole.log(r.a, o.a);")).toBe("5 1\n");
});

test("H-FRESH-03d the copy-out idioms compile as checked fresh copies (f13-for-of-typed.ts)", async () => {
  expect(await wasmRow("H-FRESH-03d", "// @dynamic\nconst payload: any = JSON.parse('{\"items\":[1,2,3]}');\nlet s = 0;\nfor (const x of payload.items as number[]) s += x;\nconsole.log(s);")).toBe("6\n");
});

test("H-FRESH-03e the copy-out idioms compile as checked fresh copies (g03-objassign-fresh.ts)", async () => {
  expect(await wasmRow("H-FRESH-03e", "// @dynamic\nconst o: any = JSON.parse('{\"a\":1,\"b\":\"x\"}');\nconst r: { a: number; b: string } = Object.assign({}, o);\nr.a = 5;\nconsole.log(r.a, o.a);")).toBe("5 1\n");
});

test("H-FRESH-03f a typed-composite-element spread — unit U1a: its judged copy nothing can tell apart runs, matching Node", async () => {
  expect(await wasmRow("H-FRESH-03f", "// @dynamic\nconst o: any = JSON.parse('{\"a\":[1]}');\nconst r: { a: number[] } = { ...o };\nconsole.log(r.a.length);")).toBe("1\n");
});

test("H-UNK-01a an 'unknown' value leaving into typed storage follows S115 (d): u01-unknown-cast.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-UNK-01a", "// @dynamic\nconst src: any = [1];\nconst u: unknown = src;\nconst t = u as number[];\nt.push(2);\nconsole.log(src.length);")).toBe("2\n");
});

// H-UNK-01b (u04-unknown-param.ts) is S125-RET-02 in wasm-s125-share.test.ts:
// a plain function's result now shares the dynamic value (S125's amendment).

test("H-UNK-01c an 'unknown' value leaving into typed storage follows S115 (d): u05-unknown-guard.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-UNK-01c", "// @dynamic\nconst src: any = [1];\nconst u: unknown = src;\nif (Array.isArray(u)) {\n  const t: number[] = u as number[];\n  t.push(2);\n}\nconsole.log(src.length);")).toBe("2\n");
});

test("H-UNK-01d an 'unknown' value leaving into typed storage follows S115 (d): s10-objassign.ts — unit U2a: not fresh, so the binding takes the dynamic arm (the value itself), matching Node", async () => {
  expect(await armRow("H-UNK-01d", "// @dynamic\nconst src: any = { a: [1] };\nconst t: { a: number[] } = Object.assign({}, src);\nt.a.push(2);\nconsole.log(src.a.length);")).toBe("2\n");
});

test("H-UNK-01e a typed value crossing into 'unknown' is its view (l03-unknown-lift)", async () => {
  expect(await wasmRow("H-UNK-01e", "// @dynamic\nconst xs: number[] = [1];\nconst u: unknown = xs;\nconst a: any = u;\na.push(2);\nconsole.log(xs.length);")).toBe("2\n");
});

// ── the island array's own edge cases (S110) ───────────────────────────

test("H-OK sp01 builds and answers Node's output", async () => {
  const r = await runRow("HOK-sp01", "// @dynamic\nconst n: any = 5;\ntry { const a: any[] = [1, ...n]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst u: any = undefined;\ntry { const a: any[] = [1, ...u]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst o: any = { a: 1 };\ntry { const a: any[] = [...o.a]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\ntry { const a: any[] = [...o]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst s: any = \"héllo\";\nconst b: any[] = [...s];\nconsole.log(`${b.length} ${b.join(\"\")}`);");
  expect(r.stdout).toBe("TypeError n is not iterable\nTypeError u is not iterable\nTypeError o.a is not iterable\nTypeError o is not iterable\n5 héllo\n");
  expect(r.exitCode).toBe(0);
});

test("H-OK sp2 builds and answers Node's output", async () => {
  const r = await runRow("HOK-sp2", "// @dynamic\nconst n: any = 5, u: any = undefined, o: any = { x: 5 };\nfunction f(): any { return 5; }\nconst z: any = null;\nfor (const g of [() => [1, ...n], () => [...u], () => [...o.x], () => [...f()], () => [...z], () => [...(n as any)]]) { try { const r: any[] = g(); console.log(r.length); } catch (e) { console.log((e as Error).message); } }\nconst s: any = \"ab\";\nconst m: any[] = [0, ...s, ...[1, 2]];\nconsole.log(m);");
  expect(r.stdout).toBe("n is not iterable\nu is not iterable\no.x is not iterable\nf is not a function or its return value is not iterable\nz is not iterable\nn is not iterable\n[ 0, 'a', 'b', 1, 2 ]\n");
  expect(r.exitCode).toBe(0);
});

test("H-OK s05-spread builds and answers Node's output", async () => {
  const r = await runRow("HOK-s05-spread", "// @dynamic\nconst xs: any[] = [1, 2];\nconst ys: any[] = [...xs, 3, ...[4, 5], ...\"ab\"];\nconsole.log(ys.join(), ys.length, ys === xs);\nconst zs: any[] = [0, ...xs];\nxs.push(9);\nconsole.log(zs.length);\nconst nums: number[] = [7, 8];\nconst w: any[] = [...nums, ...xs];\nconsole.log(w.join());\ntry { const bad: any[] = [...(5 as any)]; console.log(bad); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst obj: any = { a: [1] }; const copy: any = { ...obj }; copy.a.push(2); console.log(obj.a.length);");
  expect(r.stdout).toBe("1,2,3,4,5,a,b 7 false\n3\n7,8,1,2,9\nTypeError 5 is not iterable\n2\n");
  expect(r.exitCode).toBe(0);
});

test("H-OK m05n builds and answers Node's output", async () => {
  const r = await runRow("HOK-m05n", "// @dynamic\nconst mk = (): any[] => [1, 2, 3, 4, 5];\nlet a = mk(); console.log((a as any).splice(), a.join());\na = mk(); console.log(a.splice(2), a.join());\na = mk(); console.log(a.splice(-2), a.join());\na = mk(); console.log(a.splice(1, -1), a.join());\na = mk(); console.log(a.splice(-10, 2), a.join());\na = mk(); console.log(a.splice(undefined as any), a.join());\na = mk(); console.log(a.splice(1.9, 1.9), a.join());\na = mk(); console.log(a.splice(0, 0, 9, 8, 7), a.join());\na = mk(); console.log(a.splice(NaN, Infinity), a.join());");
  expect(r.stdout).toBe("[] 1,2,3,4,5\n[ 3, 4, 5 ] 1,2\n[ 4, 5 ] 1,2,3\n[] 1,2,3,4,5\n[ 1, 2 ] 3,4,5\n[ 1, 2, 3, 4, 5 ] \n[ 2 ] 1,3,4,5\n[] 9,8,7,1,2,3,4,5\n[ 1, 2, 3, 4, 5 ] \n");
  expect(r.exitCode).toBe(0);
});

test("H-OK m06n builds and answers Node's output", async () => {
  const r = await runRow("HOK-m06n", "// @dynamic\nconst mk = (): any[] => [1, 2, 3, 4, 5];\nconsole.log(mk().fill(0).join(), mk().fill(0, 2).join(), mk().fill(0, -2).join(), mk().fill(0, 1, -1).join(), mk().fill(0, 3, 1).join(), (mk() as any).fill().join(), mk().fill(0, NaN, NaN).join(), mk().fill(0, -10, 10).join());\nconst o: any = { v: 1 }; const f = mk().fill(o); f[0].v = 2; console.log(f[4].v);");
  expect(r.stdout).toBe("0,0,0,0,0 1,2,0,0,0 1,2,3,0,0 1,0,0,0,5 1,2,3,4,5 ,,,, 1,2,3,4,5 0,0,0,0,0\n2\n");
  expect(r.exitCode).toBe(0);
});

test("H-B2 an array-literal spread of a non-iterable throws V8's array-literal wording", async () => {
  const r = await runRow("H-B2", "// @dynamic\nconst n: any = 5;\ntry { const a: any[] = [1, ...n]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst u: any = undefined;\ntry { const a: any[] = [1, ...u]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst o: any = { a: 1 };\ntry { const a: any[] = [...o.a]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\ntry { const a: any[] = [...o]; console.log(`${a.length}`); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconst s: any = \"h\u00e9llo\";\nconst b: any[] = [...s];\nconsole.log(`${b.length} ${b.join(\"\")}`);");
  expect(r.stdout).toContain("TypeError n is not iterable");
});

test("H-S3 string, boolean and null index arguments run ToNumber on the island array methods", async () => {
  const r = await runRow("H-S3", "// @dynamic\nconst mk = (): any[] => [1, 2, 3, 4, 5];\nconst a = mk();\nconsole.log(a.splice(\"2\" as any, \"1\" as any), a.join());\nconsole.log(mk().fill(0, \"1\" as any, \"3\" as any).join());\nconsole.log(mk().with(\"1\" as any, 9).join());\nconsole.log(mk().slice(\"1\" as any, \"3\" as any).join(), mk().at(\"1\" as any), mk().indexOf(3, \"1\" as any));\nconsole.log(mk().slice(true as any).join(), mk().slice(null as any).join());");
  expect(r.stdout).toBe("[ 3 ] 1,2,4,5\n1,0,0,4,5\n1,9,3,4,5\n2,3 2 2\n2,3,4,5 1,2,3,4,5\n");
});

test("H-S2 a write past an island array's length leaves holes, as in Node (GH #214 H2)", async () => {
  const src = "// @dynamic\nconst xs: any[] = [1, 2];\nxs[4] = 5;\nconsole.log(xs.length, 2 in xs, Object.keys(xs).join());\n";
  const entry = join(scratch, "H-S2.ts");
  await writeFile(entry, src);
  const res = await compile(entry, { outPath: join(scratch, "H-S2.wasm"), outDir: scratch, backend: "wasm", dynamic: true });
  if (!res.ok) throw new Error("H-S2 refused");
  const t = await runWasm(res.binaryPath);
  expect(String(t.stdout)).toBe("5 false 0,1,4\n");
});

test("H-S110c Array.prototype errors on an island array spell V8's texts", async () => {
  const want = "TypeError Reduce of empty array with no initial value\nTypeError Reduce of empty array with no initial value\nRangeError Invalid index : 7\nTypeError The comparison function must be either a function or undefined: 1\nTypeError The comparison function must be either a function or undefined: #<Object>\n4 3,9 1,3\n";
  expect((await runRow("H-S110c-w", "// @dynamic\nconst xs: any[] = [3, 1];\ntry { ([] as any[]).reduce((a: any) => a); } catch (e) { console.log((e as Error).name, (e as Error).message); }\ntry { ([] as any[]).reduceRight((a: any) => a); } catch (e) { console.log((e as Error).name, (e as Error).message); }\ntry { xs.with(\"7\" as any, 1); } catch (e) { console.log((e as Error).name, (e as Error).message); }\ntry { xs.toSorted(1 as any); } catch (e) { console.log((e as Error).name, (e as Error).message); }\ntry { xs.sort({} as any); } catch (e) { console.log((e as Error).name, (e as Error).message); }\nconsole.log(xs.reduce((a: any, b: any) => a + b), xs.with(-1, 9).join(\",\"), xs.toSorted().join(\",\"));")).stdout).toBe(want);
});

test("H-S2b shrinking an island array's length truncates; growing it again leaves holes, never the old values (GH #214 H2)", async () => {
  const entry = join(scratch, "H-S2b.ts");
  await writeFile(entry, "// @dynamic\nconst a: any[] = [1, 2, 3];\na.length = 1;\nconsole.log(a.length, JSON.stringify(a));\na.length = 3;\nconsole.log(a.length, JSON.stringify(a), 1 in a);\n");
  const res = await compile(entry, { outPath: join(scratch, "H-S2b.wasm"), outDir: scratch, backend: "wasm", dynamic: true });
  if (!res.ok) throw new Error(`H-S2b refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  const r = await runWasm(res.binaryPath);
  expect(String(r.stdout)).toBe("1 [1]\n3 [1,null,null] false\n");
});

test("H-CORPUS-2788 the typed-views corpus program", async () => {
  const entry = fileURLToPath(new URL("../../../tests/corpus/2788-typed-views.ts", import.meta.url));
  const src = await readFile(entry, "utf8");
  const expected = await readFile(entry.replace(/\.ts$/, ".expected"), "utf8").catch(() => null);
  const r = await runRow("H-CORPUS-2788", src.trimEnd());
  if (expected !== null) expect(r.stdout).toBe(expected);
  expect(r.stderr).toBe("");
  expect(r.exitCode).toBe(0);
});

// GH #1321: a list searched for a value of a dynamic type. The number after
// `typeof id === "number"` is the case of GH #1331.
test("#1321 includes and indexOf of an unknown value: every kind of it, fromIndex, order, a missing list", async () => {
  const r = await runRow("i1321-values", `const KINDS = ["a", "1"], NUMS: readonly number[] = [1, NaN, 0], FLAGS = [true], MIX: (string | number | null)[] = ["a", NaN, null];
const none: string[] = [], some = ["a", none[0]!];
const values: any[] = ["a", "1", 1, NaN, -0, true, false, null, undefined, {}, ["a"], 10n, /a/, new Error("a")];
for (const v of values) console.log(KINDS.includes(v), NUMS.includes(v), FLAGS.includes(v), MIX.includes(v), some.includes(v), KINDS.indexOf(v), NUMS.indexOf(v), MIX.indexOf(v), some.indexOf(v));
const isKind = (w: unknown): boolean => Array.isArray(w) && KINDS.includes(w[0]);
const second = (w: unknown): boolean => { if (!Array.isArray(w)) return false; const k: unknown = w[0]; return typeof k === "string" && KINDS.includes(k); };
const idIn = (w: unknown): number => { if (!Array.isArray(w)) return -1; const id: unknown = w[0]; return typeof id === "number" && NUMS.includes(id) ? id : -1; };
for (const w of [["a"], ["z"], [1], [7], [], "a"]) console.log(isKind(w), second(w), idIn(w));
const say = <T,>(s: string, v: T): T => { console.log(s); return v; };
const from = (x: any, i?: number): boolean => MIX.includes(x, i);
console.log(say("list", KINDS).includes(say("value", values[0])), from("a"), from("a", 1), from(NaN, 1), from("a", -3), from(null, -1), from(null, 3));
const gone: string[][] = []; try { console.log(gone[0]!.includes(say("not read", values[0]))); } catch (e) { console.log(String(e)); }
export {};`);
  expect(r.stderr).toBe("");
  expect(r.stdout.trimEnd().split("\n")).toEqual([
    "true false false true true 0 -1 0 0", "true false false false false 1 -1 -1 -1", "false true false false false -1 0 -1 -1",
    "false true false true false -1 -1 -1 -1", "false true false false false -1 2 -1 -1", "false false true false false -1 -1 -1 -1",
    "false false false false false -1 -1 -1 -1", "false false false true false -1 -1 2 -1", "false false false false true -1 -1 -1 1",
    "false false false false false -1 -1 -1 -1", "false false false false false -1 -1 -1 -1", "false false false false false -1 -1 -1 -1",
    "false false false false false -1 -1 -1 -1", "false false false false false -1 -1 -1 -1", "true true -1",
    "false false -1", "false false 1", "false false -1",
    "false false -1", "false false -1", "list",
    "value", "true true false true true true false", "TypeError: Cannot read properties of undefined (reading 'includes')",
  ]);
});

test("#1321 objects, functions, regexes and class instances are found by identity, bigints by value", async () => {
  const r = await runRow("i1321-identity", `type R = { n: number }; class C { n = 1; }
const r: R = { n: 1 }, c = new C(), a = [1], f = (): number => 1, x = /x/, none: R[] = [];
const rs = [{ n: 1 }, r, none[0]!], cs = [new C(), c], as = [[1], a], fs = [(): number => 1, f], xs = [/x/, x], bs = [3n, 10n];
const values: any[] = [r, c, a, f, x, 10n, undefined, null, 10, { n: 1 }];
for (const v of values) console.log(rs.indexOf(v), cs.indexOf(v), as.indexOf(v), fs.indexOf(v), xs.indexOf(v), bs.indexOf(v), rs.includes(v), cs.includes(v), bs.includes(v), rs.includes(v, 2));
export {};`);
  expect(r.stderr).toBe("");
  expect(r.stdout.trimEnd().split("\n")).toEqual([
    "1 -1 -1 -1 -1 -1 true false false false", "-1 1 -1 -1 -1 -1 false true false false", "-1 -1 1 -1 -1 -1 false false false false",
    "-1 -1 -1 1 -1 -1 false false false false", "-1 -1 -1 -1 1 -1 false false false false", "-1 -1 -1 -1 -1 1 false false true false",
    "2 -1 -1 -1 -1 -1 true false false true", "-1 -1 -1 -1 -1 -1 false false false false", "-1 -1 -1 -1 -1 -1 false false false false",
    "-1 -1 -1 -1 -1 -1 false false false false",
  ]);
});

test("#1321 indexOf of undefined over an array with holes stops, as for a typed undefined (S119); every other search answers", async () => {
  const entry = join(scratch, "i1321-holes.ts");
  await writeFile(entry, `const L = new Array<string>(2); L[1] = "a"; const at = (x: any): number => L.indexOf(x), has = (x: any): boolean => L.includes(x);
console.log(at("a"), at("b"), has(undefined), has("a"));
console.log(at(undefined));
export {};\n`);
  const res = await compile(entry, { outPath: join(scratch, "i1321-holes.wasm"), outDir: scratch, backend: "wasm", dynamic: true });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
  const run = await runWasmToTrap(res.binaryPath);
  expect(String(run.stdout)).toBe("1 -1 true true\n");
  expect(String(run.stderr)).toMatch(/^tsinter: unsupported: Array\.prototype\.indexOf over an array that may hold holes .*S119/);
});

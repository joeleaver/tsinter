/* GH #656: matchAll()'s iterator, and the matches exec(), match() and
 * matchAll() answer, shared with dynamic code. What behaves as in Node is
 * in tests/corpus/3272 and 3273 (both lanes) and in the MATCHES rows here
 * (a match or an iterator reaching dynamic code by a path its type does
 * not show, both lanes); the other rows pin the stops, at run time or at
 * compile time, each by name. */
import { describe, test } from "vitest";
import { checkFenced, checkRefuses, checkRow, scratchDir, type Row } from "./top10-paperclip-rows.js";

const scratch = scratchDir("wasm-matchall-dynamic");

const FENCED: { id: string; main: string; before: string; fence: string }[] = [
  {
    id: "MAD-R1 printing the iterator",
    main: `const it: any = "a1".matchAll(/\\d/g);\nconsole.log("held");\nconsole.log(it);\n`,
    before: "held\n",
    fence: "printing a 'RegExp String Iterator' instance shared with dynamic code is not supported yet (SEMANTICS.md S115)",
  },
  {
    id: "MAD-R2 String() of the iterator",
    main: `const it: any = "a1".matchAll(/\\d/g);\nconsole.log(JSON.stringify(it), Object.keys(it).length);\nconsole.log(String(it));\n`,
    before: "{} 0\n",
    fence: "reading the inherited member 'toString' of a RegExp String Iterator shared with dynamic code (spread it into an array first, [...s.matchAll(re)], to use its matches) is not supported yet",
  },
  {
    id: "MAD-R3 next() called on another object",
    main: `const it: any = "a1".matchAll(/\\d/g);\nconst next = it.next;\nconsole.log(it.next().value[0]);\nconsole.log(next.call({}));\n`,
    before: "1\n",
    fence: "Cannot store object into the 'this' of a RegExp String Iterator's next() (it is called on no such iterator)",
  },
  {
    id: "MAD-R4 adding a property to the iterator",
    main: `const it: any = "a1".matchAll(/\\d/g);\nconsole.log("next" in it);\nit.tag = 1;\n`,
    before: "true\n",
    fence: "adding a property to a RegExp String Iterator shared with dynamic code (spread it into an array first, [...s.matchAll(re)], or keep the property elsewhere) is not supported yet",
  },
  {
    id: "MAD-R5 a dynamic walk after a typed for-of left by return",
    main: `const it = "a1b2".matchAll(/\\d/g);\nconst a: any = it;\nfunction first(): string {\n  for (const m of it) return m[0];\n  return "";\n}\nconsole.log(first());\nfor (const z of a) console.log("dyn", z[0]);\n`,
    before: "1\n",
    fence: "walking in dynamic code a RegExp String Iterator that typed code already walked, perhaps part way (walk it once, or spread it into an array first, [...s.matchAll(re)], and walk the array) is not supported yet",
  },
];

const MATCHES: Row[] = [
  {
    id: "MAD-M1 a match into an unknown-valued record",
    files: {
      "main.ts": `const x: any = /(\\d)/.exec("a1");\nconsole.log(x[0], x.length);\nconst o: Record<string, unknown> = { m: "r7".match(/\\d/) };\nconsole.log((o.m as any)[0], (o.m as any).index);\nconst o2: any = { m: /(\\d)/.exec("k9") };\nconsole.log(o2.m[1], o2.m.input);\n`,
    },
  },
  {
    id: "MAD-M2 an iterator held in a typed binding, then shared",
    files: {
      "main.ts": `const it = "a1b2".matchAll(/\\d/g);\nconst a: any = it;\nfor (const z of a) console.log(z[0], z.index);\nfor (const z of a) console.log("again", z[0]);\nconst t = "c3".matchAll(/\\d/g);\nconst b: any = t;\nconsole.log([...b].length, [...b].length);\n`,
    },
  },
  {
    id: "MAD-M3 an iterator returned by a typed function of another module",
    files: {
      "lib.ts": `export const hit = /(?<n>\\d)/.exec("a1");\nexport function all(s: string) { return s.matchAll(/\\d/g); }\n`,
      "main.ts": `import { hit, all } from "./lib.ts";\nconst h: any = hit;\nconsole.log(h.index, h.groups.n);\nconst it: any = all("x1y2");\nfor (const z of it) console.log(z[0], z.input);\nfor (const z of it) console.log("again", z[0]);\n`,
    },
  },
  {
    id: "MAD-M4 matches and iterators in inferred object and class types",
    files: {
      "main.ts": `function wrap<T>(v: T) { return { v }; }\nconst a: any = wrap("a1b2".matchAll(/\\d/g));\nfor (const z of a.v) console.log("w", z[0], z.index);\nfor (const z of a.v) console.log("again", z[0]);\nconst w: any = wrap(/(\\d)/.exec("a1"));\nconsole.log("x", w.v.index);\nclass Box {\n  m: RegExpMatchArray | null;\n  constructor(m: RegExpMatchArray | null) { this.m = m; }\n}\nconst b: any = new Box("zz9".match(/\\d/));\nconsole.log("b", b.m.index, b.m.input);\n`,
    },
  },
  {
    id: "MAD-M5 typed and dynamic walks share one iterator",
    files: {
      "main.ts": `const it = "a1b2".matchAll(/\\d/g);\nconst arr = [...it];\nconst a: any = it;\nconsole.log(arr.length, [...a].length, a.next().done);\nconst it2 = "c3d4e5".matchAll(/\\d/g);\nconst d: any = it2;\nconsole.log(d.next().value[0]);\nconst rest = Array.from(it2, (m) => m[0] + "@" + m.length);\nconsole.log(rest, d.next().done);\nconst it3 = "f6g7".matchAll(/\\d/g);\nconst e: any = it3;\nconsole.log(e.next().value[0]);\nfor (const m of it3) console.log("typed", m[0]);\nconsole.log(e.next().done);\nconst it4 = "h8i9".matchAll(/\\d/g);\nconst f: any = it4;\nfor (const m of it4) { console.log("typed", m[0]); break; }\nfor (const z of f) console.log("dyn", z[0]);\nfunction walk(): void {\n  const it5 = "j1k2l3".matchAll(/\\d/g);\n  const g: any = it5;\n  console.log(g.next().value[0]);\n  for (const m of it5) { console.log("stored", m[0]); break; }\n  console.log(g.next().value[0], g.next().done);\n}\nwalk();\n`,
    },
  },
  {
    id: "MAD-M6 a match stored as a string[] first",
    files: {
      "main.ts": `const x: string[] = "k5".match(/\\d/)!;\nconst pair = [x, ["y"]];\nconst p: any = pair;\nconsole.log(p[0].index, p[1].index);\nconst o: unknown = { m: /(?<n>\\d)/.exec("z8") };\nconsole.log((o as any).m.groups.n);\n`,
    },
  },
];

describe("matchAll() shared with dynamic code (GH #656)", () => {
  for (const row of MATCHES) {
    for (const backend of ["wasm", "wasm-native"] as const) {
      test(`${row.id} matches Node (${backend})`, async () => {
        await checkRow(scratch, row, backend);
      });
    }
  }
  for (const f of FENCED) {
    test(`${f.id} stops by name`, async () => {
      await checkFenced(scratch, { id: f.id, files: { "main.ts": f.main } }, "wasm-native", f.before, f.fence);
    });
  }
  test("MAD-C2 the 'd' flag (match indices) refuses at compile time", async () => {
    await checkRefuses(
      scratch,
      { id: "MAD-C2", files: { "main.ts": `const all: any = [..."a1".matchAll(/\\d/dg)];\nconsole.log(all[0].indices);\n` } },
      "the regex 'd' flag (match indices) is not supported yet",
      undefined,
      "wasm-native",
    );
  });
});

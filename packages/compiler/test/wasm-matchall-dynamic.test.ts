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
  {
    id: "MAD-R6 a dynamic walk after a typed array destructuring",
    main: `const it = "a1b2c3".matchAll(/\\d/g);\nconst d: any = it;\nconst [first] = it;\nconsole.log(first[0]);\nfor (const z of d) console.log("dyn", z[0]);\n`,
    before: "1\n",
    fence: "walking in dynamic code a RegExp String Iterator that typed code already walked, perhaps part way (walk it once, or spread it into an array first, [...s.matchAll(re)], and walk the array) is not supported yet",
  },
  {
    id: "MAD-R7 a dynamic walk after a typed for-of left by a labelled break",
    main: `const it = "a1b2c3".matchAll(/\\d/g);\nconst d: any = it;\nouter: for (const k of [1, 2]) {\n  for (const m of it) { console.log(k, m[0]); break outer; }\n}\nfor (const z of d) console.log("dyn", z[0]);\n`,
    before: "1 1\n",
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
  {
    // Round 2's blocker: a literal built straight into a dynamic object
    // (it gains a property later) never converts a typed value, so no
    // crossing of a row's type is there to see.
    id: "MAD-M7 a match in a literal built as a dynamic object",
    files: {
      "main.ts": `const o2: any = { m: /(\\d)/.exec("k9"), n: "ab".match(/b/) };\no2.z = 1; o2.m.push("w");\nconst arr: string[] = ["a"]; arr.push("b");\nconst keep: string[] = "x9".match(/\\d/)!;\nkeep.push("t");\nconst lit: any = [/(\\d)/.exec("p3"), keep];\nlit[0][0] = "Q";\nconsole.log(o2.m[1], o2.m.input, o2.m.length, o2.n.index, arr.length, lit[1].length, lit[0][0], lit[0].index);\n`,
    },
  },
  {
    // No typed value is converted for dynamic code anywhere here: the
    // dynamic value the program holds is what selects the mode.
    id: "MAD-M11 a match in a dynamic literal, no typed value crossing",
    files: {
      "main.ts": `const o2: any = { m: /(\\d)/.exec("k9") };\no2.z = o2.m;\nconsole.log(o2.m.input, o2.z.index);\n`,
    },
  },
  {
    id: "MAD-M8 a match as an element, nested twice, returned, spread",
    files: {
      "main.ts": `const a1: any = [/(\\d)/.exec("a1"), 2];\na1.push(3);\nconsole.log(a1[0].index, a1[0].input);\nconst n2: any = { o: { m: "zz5".match(/\\d/) } };\nn2.q = 1;\nconsole.log(n2.o.m.index, n2.o.m.input);\nfunction ret() { return /(?<d>\\d)/.exec("r4"); }\nconst r: any = ret();\nconsole.log(r.index, r.groups.d);\nconst inner = { m: /(\\d)/.exec("s6") };\nconst sp: any = { ...inner, k: 1 };\nconsole.log(sp.m.index, sp.m.input);\nconst arrs = [/(\\d)/.exec("t7")];\nconst sp2: any = [...arrs, 0];\nconsole.log(sp2[0].index);\nconst spm: any = { .../\\d/.exec("sp9")! };\nconsole.log(spm.index, spm.input, Object.keys(spm).join());\nconst it: any = { it: "a1b2".matchAll(/\\d/g) };\nit.z = 0;\nfor (const x of it.it) console.log("it", x[0], x.index);\nfor (const x of it.it) console.log("again", x[0]);\n`,
    },
  },
  {
    id: "MAD-M9 a match pushed, assigned, passed, thrown, held by a tuple or class",
    files: {
      "main.ts": `const arr: any[] = [];\narr.push(/(\\d)/.exec("p5"));\nconsole.log(arr[0].index, arr[0].input);\nconst o: any = {};\no.m = "q6".match(/(?<n>\\d)/);\nconsole.log(o.m.groups.n, o.m.index);\nfunction g(x: any) { return x.index + ":" + x.input; }\nconsole.log(g(/\\d/.exec("w3")));\ntry { throw /\\d/.exec("e1"); } catch (e: any) { console.log(e.index, e.input); }\nconst t: [string, RegExpExecArray | null] = ["a", /\\d/.exec("t0")];\nconst at: any = t;\nconsole.log(at[1].index);\nclass C { m = /\\d/.exec("c7"); }\nconst c: any = new C();\nconsole.log(c.m.index);\nconst u: unknown = /\\d/.exec("u4");\nconsole.log((u as any).index);\n`,
    },
  },
  {
    // An optional METHOD call on a checked-dynamic (block-local
    // JSON.parse) receiver: its match result enters the dyn tree as the
    // row's view, members kept (corpus 1574's shape; a bare copy would
    // drop them and fail S125's judge).
    id: "MAD-M12 a match from an optional method call on a dynamic receiver",
    files: {
      "main.ts": `{\n  const n = JSON.parse('{"v": "axb", "w": null}');\n  const r = n.v?.match(/(?<k>x)/);\n  console.log(r.index, r.input, r.groups.k, r.length);\n  console.log(n.w?.match(/x/), n.v?.match(/q/));\n  n.v?.match(/x/);\n  try { JSON.parse('{"v": 5}').v?.match(/x/); } catch (e) { console.log(e instanceof TypeError); }\n}\n`,
    },
  },
  {
    id: "MAD-M10 typed and dynamic walks of one iterator, broken off and resumed",
    files: {
      "main.ts": `const s = "a1 b2 c3 d4 e5 f6 g7";\nconst re = /([a-z])(\\d)/g;\nconst it = s.matchAll(re);\nconst d: any = it;\nfor (const m of it) { console.log("t1", m[0]); if (m[1] === "b") break; }\nfor (const m of d) { console.log("d1", m[0], m.index); if (m[1] === "d") break; }\nfor (const m of it) { console.log("t2", m[0]); break; }\nconsole.log("rest", JSON.stringify([...d].map((x: any) => x[0])), JSON.stringify([...it]));\nconst it3 = s.matchAll(re); const d3: any = it3;\nfor (const m of it3) { if (m[0] === "b2") break; }\nconsole.log("from", JSON.stringify(Array.from(it3, (m) => m[0])));\nconsole.log("from-dyn", JSON.stringify([...d3]));\nconst it7 = s.matchAll(re); const d7: any = it7;\nd7.next(); d7.next();\nfor (const m of it7) { console.log("typed-after-dyn", m[0], (m as any).index); break; }\nconst it8 = s.matchAll(re); const d8: any = it8;\nd8.next();\nconsole.log(new Set(it8).size, [...d8].length);\n`,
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

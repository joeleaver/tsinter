/* GH #656: matchAll()'s iterator, and the matches exec(), match() and
 * matchAll() answer, shared with dynamic code. What behaves as in Node is
 * in tests/corpus/3272 and 3273 (both lanes); these rows pin the stops,
 * at run time or at compile time, each by name. */
import { describe, test } from "vitest";
import { checkFenced, checkRefuses, scratchDir } from "./top10-paperclip-rows.js";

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
    fence: "reading the inherited member 'toString' of a RegExp String Iterator shared with dynamic code is not supported yet",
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
    fence: "adding a property to a RegExp String Iterator shared with dynamic code is not supported yet",
  },
];

describe("matchAll() shared with dynamic code (GH #656)", () => {
  for (const f of FENCED) {
    test(`${f.id} stops by name`, async () => {
      await checkFenced(scratch, { id: f.id, files: { "main.ts": f.main } }, "wasm-native", f.before, f.fence);
    });
  }
  test("MAD-C1 a matchAll() iterator held in a typed binding, then shared, refuses at compile time", async () => {
    await checkRefuses(
      scratch,
      { id: "MAD-C1", files: { "main.ts": `const t = "a1".matchAll(/\\d/g);\nconst it: any = t;\nconsole.log([...it].length);\n` } },
      "a matchAll() iterator held in a typed binding, then shared with dynamic code (only the matchAll() call itself crosses as Node's one-shot iterator) is not supported yet",
      undefined,
      "wasm-native",
    );
  });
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

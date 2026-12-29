/* A value parsed for a call of an ambient function (GH #1056, SEMANTICS.md
 * S115's *Parsed results*) where its type belongs to a record family (S179) or
 * goes through a closed slot (S173). Only a lowering that develop's rounds
 * refuse has either, so ambient-new-results.test.ts has no such program. */
import { describe, expect, test } from "vitest";
import { checkRow, runCrash, scratchDir, type Row } from "./top10-paperclip-rows.js";

const scratch = scratchDir("ambient-new-results-families");
const LANES = ["wasm", "wasm-native"] as const;

const AB = "interface A { w: number }\ninterface B { w: number; s?: string }\n";
/** Makes A and B one shape: the program could tell a copy. */
const FAMILY = `const G = globalThis as unknown as Record<string, unknown>;
export {};
const a: A = { w: 1 };
const list: B[] = [];
list.push(a);
a.w = 5;
console.log(list[0] === a);
`;
const row = (id: string, decls: string, body: string): Row => ({
  id,
  files: { "g.d.ts": decls, "main.ts": `/// <reference path="./g.d.ts" />\n${body}` },
});

const SAME: Row[] = [
  row("ANF-01 a key that only another type of the family declares is kept", `${AB}declare function f(): A;\n`, `${FAMILY}G.f = (): unknown => JSON.parse('{"w":7,"s":"q"}');
const x = f();
list.push(x);
x.w = 8;
console.log(x, JSON.stringify(x), Object.keys(x), list[1]!.s, list[1] === x, { ...x });
`),
  row("ANF-02 through a generic member's closed slot", `${AB}declare function f(): A;\n`, `const pick = <T,>(x: T): T => x;
interface Api { pick<T>(x: T): T; v: number }
const api: Api = { pick, v: 1 };
${FAMILY}G.f = (): unknown => JSON.parse('{"w":1,"s":"k"}');
const x = f();
const p = api.pick(x);
list.push(p);
p.w = 8;
console.log(p === x, list[1] === p, x, list);
`),
];

const STOPS: [Row, string][] = [
  [row("ANF-11 a key of the family that is absent", `${AB}declare function f(): A;\n`, `${FAMILY}G.f = (): unknown => JSON.parse('{"w":7}');\nconsole.log(f());\n`), "$ lacks the key 's' (needed even where the type has 's?')"],
  // The value fits the family's shape, but also the other arm's.
  [row("ANF-12 a union of a family and another record type", `${AB}interface O { w: number; s: string | null }\ndeclare function f(): (A | O)[];\n`, `${FAMILY}G.f = (): unknown => JSON.parse('[{"w":1,"s":"x"}]');\nconsole.log(f());\n`), "(it takes only a value shared from a typed"],
];

describe("parsed JSON from host functions, in a record family or a closed slot", () => {
  for (const r of SAME) {
    test(r.id, async () => {
      for (const lane of LANES) await checkRow(scratch, r, lane);
    }, 240_000);
  }
  for (const [r, stop] of STOPS) {
    test(r.id, async () => {
      for (const lane of LANES) {
        const { node, got } = await runCrash(scratch, r, lane);
        expect(node.exitCode, r.id).toBe(0);
        expect(got.stdout, r.id).toBe("true\n");
        expect(got.stderr, r.id).toContain(stop);
        expect(got.stderr, r.id).toContain("(SEMANTICS.md S115) [SC1090]");
        expect(got.exitCode, r.id).toBe(1);
      }
    }, 240_000);
  }
});

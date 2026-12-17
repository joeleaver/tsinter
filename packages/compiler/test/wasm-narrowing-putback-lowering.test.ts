/* Unit N4a of docs/design/narrowing-after-calls.md (§5.2): a stale
 * narrowed read the overlay widened to its declared type, whose use the
 * LOWERING then refuses at that type, is put back (it keeps the narrowed
 * type, and is checked), and the program builds again. One row per
 * property, on both WasmGC lanes:
 *
 *   stop        put back, then the replaced value stops by name (SC1100,
 *               S122), after Node's prefix: spreading `A[] | B[]` has no
 *               lowering, spreading `A[]` does;
 *   right       put back, and the narrowing still holds at run time: the
 *               program equals Node;
 *   rounds      two such reads, each refused in its own lowering round,
 *               both put back;
 *   kept        a widened read the lowering takes stays widened beside
 *               one put back;
 *   unrelated   a refusal no widened read causes (comparing a
 *               record union with `===`) still refuses, with its own code, once every
 *               widened read is put back;
 *   dynamic     a --dynamic build's refused import() cycle (SC1016, minted
 *               once, as the subgraph joins the module order) refuses in
 *               every lowering round, the last included. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const stop = (ref: string, assumed: string, line: number): RegExp =>
  new RegExp(
    `^tsinter: unsupported: '${ref}' was narrowed to '${assumed.replace(/[[\]]/g, "\\$&")}', and a write the checker did not track \\(such as one inside a called function\\) replaced it with a value this use cannot read as '${assumed.replace(/[[\]]/g, "\\$&")}' \\(SEMANTICS\\.md S122\\) \\[SC1100 at .*main\\.ts:${line}\\]$`,
  );

const ARRAYS = `class A { a = 1; } class B { b = 2; }
let x: A[] | B[] = [new A()];`;

const ROWS: Row[] = [
  {
    id: "stop",
    src: `${ARRAYS}\nconst put = (): void => { x = [new B(), new B()]; };\nconsole.log('pre'); put(); console.log([...x].length);`,
    overlay: { widened: 0, putBack: 1, putBackByLowering: 1 },
    fence: { text: stop("x", "A[]", 4), stdout: "pre\n" },
  },
  {
    id: "right",
    src: `${ARRAYS}\nconst put = (): void => { x = [new A(), new A()]; };\nput(); console.log([...x].length);`,
    overlay: { widened: 0, putBack: 1, putBackByLowering: 1 },
  },
  {
    id: "rounds",
    src: `${ARRAYS}\nlet y: A[] | B[] = [new B()];\nconst put = (): void => { x = [new A(), new A()]; y = [new B(), new B(), new B()]; };\nput(); console.log([...x].length); console.log([...y].length);`,
    overlay: { widened: 0, putBack: 2, putBackByLowering: 2 },
  },
  {
    id: "kept",
    src: `${ARRAYS}\nclass C { c = 3; } class D { d = 4; }\nlet z: C | D = new C();\nconst put = (): void => { x = [new A(), new A()]; z = new D(); };\nput(); console.log([...x].length, z instanceof D);`,
    overlay: { widened: 1, putBack: 1, putBackByLowering: 1 },
  },
  {
    id: "unrelated",
    src: `class C { c = 3; } class D { d = 4; }\nlet z: C | D = new C();\nconst put = (): void => { z = new D(); };\nput(); console.log(z instanceof D);\ntype R1 = { k: 'a'; n: number }; type R2 = { k: 'b'; n: number; m: string };\nconst pr = (i: number): R1 | R2 => (i > 0 ? { k: 'a', n: 1 } : { k: 'b', n: 2, m: 'z' });\nconst opt = (Date.now() > 0 ? undefined : pr(1)) as R1 | R2 | undefined;\nconsole.log((pr(1) || opt) === opt);`,
    refuses: /^SC1090$/,
  },
].map((r) => ({ ...r, narrowingOverlay: true as const }));

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`N4a put-back by lowering refusals (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}

/** tests/diagnostics/dyn-import-cycle-tdz's refused cycle, behind a main
 * with a stale read the overlay widens and the lowering refuses. */
const DYN_FILES: Record<string, string> = {
  "main.ts": `class A { a = 1; } class B { b = 2; }
let x: A[] | B[] = [new A()];
const put = (): void => { x = [new A(), new A()]; };
put(); console.log([...x].length);
async function main(): Promise<void> { const ns = await import("./a.ts"); console.log(ns.useB()); }
main();`,
  "a.ts": `import { b } from "./b.ts";\nexport const a: string = "A";\nexport function useB(): string { return b; }`,
  "b.ts": `import { a } from "./a.ts";\nexport const b: string = a + "B";`,
};

describe("N4a put-back by lowering refusals: --dynamic", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsinter-n4a-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  test("a refused import() cycle refuses in the last round too", async () => {
    mkdirSync(dir, { recursive: true });
    for (const [name, src] of Object.entries(DYN_FILES)) writeFileSync(join(dir, name), src + "\n");
    const res = await compile(join(dir, "main.ts"), {
      outPath: join(dir, "p.wasm"),
      outDir: dir,
      backend: "wasm",
      dynamic: true,
      narrowingOverlay: true,
    });
    expect(res.ok).toBe(false);
    expect(res.ok ? [] : res.diagnostics.map((d) => d.code)).toContain("SC1016");
  }, 120_000);
});

/* GH #950, SEMANTICS.md S040: a return() that only the close of a for-of
 * calls, with a construct in it that this compiler refuses. A loop that
 * runs to its end never calls it, so the program compiles and matches Node;
 * one left early stops at the construct, by name. Then the members called
 * `return` that no loop closes, which a rule about closes must leave alone,
 * and the generic ones a close calls. */
import { describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { checkFenced, checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("for-of-close-refused");

const ASYNC_GEN = "const g = async function* () { yield 1; }; console.log(typeof g);";
const DONE = "return { value: 0, done: true };";
/** A program whose iterator class S has the members `members`. */
const program = (members: string, rest: string): string => `export {};
class It { n = 0; open = true; next(): IteratorResult<number> { return { value: ++this.n, done: this.n > 2 }; } }
class S extends It { ${members} }
class T extends S {}
let make = (): It => new T();
class C { [Symbol.iterator](): It { return make(); } }
${rest}
`;
const TO_THE_END = `for (const x of new C()) console.log(x);\nconsole.log("end");`;
const EARLY = `for (const x of new C()) { console.log(x); break; }\nconsole.log("end");`;
const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

/** Bodies that do not compile, what each prints before the construct that
 * stops it, and how the stop names that. */
const REFUSED: Record<string, { members: string; before: string; names: string }> = {
  "arguments": {
    members: `return(a?: number): IteratorResult<number> { console.log("closing"); console.log(arguments.length, a); ${DONE} }`,
    before: "closing\n",
    names: "'arguments.length'",
  },
  "an instance printed": {
    members: `return(): IteratorResult<number> { console.log("closing"); console.log("it", this); ${DONE} }`,
    before: "closing\n",
    names: "console.log of 'S' values",
  },
  "a mixed ??": {
    members: `return(v: number): IteratorResult<number> { console.log("closing"); console.log(v ?? "none"); ${DONE} }`,
    before: "closing\n",
    names: "'string' values where 'number' is expected",
  },
  "a continue out of a finally": {
    members: `return(): IteratorResult<number> { console.log("closing"); for (const k of [1, 2]) { try { console.log(k); } finally { if (k > 0) continue; } } ${DONE} }`,
    before: "closing\n1\n",
    names: "'continue' out of a 'finally' block",
  },
  "a getter's body": {
    members: `get return(): () => IteratorResult<number> { console.log("closing"); const m = new Map([[1, 2]].values() as any); return () => ({ value: m.size, done: true }); }`,
    before: "closing\n",
    names: "'new Map(entries)'",
  },
  "a method the return() calls": {
    members: `flush(): number { console.log("flushing"); const g = async function* () { yield 1; }; return typeof g === "function" ? 2 : 0; } return(): IteratorResult<number> { console.log("closing"); console.log(this.flush()); ${DONE} }`,
    before: "closing\nflushing\n",
    names: "async generators",
  },
};

const NODE_LIKE: Row[] = [
  ...Object.entries(REFUSED).map(([id, r]) => row(`${id}, to the loop's end`, program(r.members, TO_THE_END))),
  // The construct stands after the way out this close takes.
  row("a return() that leaves before the construct", program(`return(): IteratorResult<number> { if (this.open) { this.open = false; console.log("left"); ${DONE} } ${ASYNC_GEN} ${DONE} }`, EARLY)),
  row("a good return() beside a refused one", program(`return(): IteratorResult<number> { ${ASYNC_GEN} ${DONE} }`, `class G extends It { return(): IteratorResult<number> { console.log("good"); ${DONE} } }
class D { [Symbol.iterator](): G { return new G(); } }
for (const x of new C()) console.log(x);
for (const x of new D()) { console.log(x); break; }`)),
  // No loop iterates these.
  row("an uncalled field whose literal has a property too many", `export {};
class Box { price = 1; return: () => { a: number } = () => ({ a: 1, b: 2 }); }
const b = new Box(); console.log(b.price, JSON.stringify({ q: 1 }));
if (b.price > 1) console.log(b.return());`),
  row("members called return that no loop closes", `export {};
class U { return(v: undefined): string { return typeof v; } }
class W extends U { return(v: undefined): string { return "W" + super.return(v); } }
for (const u of [new U(), new W()]) console.log(u.return(undefined));
class G { return<T>(v: T): T { return v; } }
console.log(new G().return(4), new G().return("s"));`),
  // A generic return() is called, by the class that redeclares it.
  row("generic return()s", program(`return<V>(v?: V): IteratorResult<number> { console.log("S", v); ${DONE} }`, `class V1 extends S { return<V>(v?: V): IteratorResult<number> { console.log("V1", v); ${DONE} } }
class V2 extends V1 {}
for (const m of [(): It => new S(), (): It => new T(), (): It => new V1(), (): It => new V2(), (): It => new It()]) { make = m; ${EARLY} }
new S().return(5);`)),
];

describe("a return() with a construct this compiler refuses (GH #950)", () => {
  for (const r of NODE_LIKE) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
  for (const [id, r] of Object.entries(REFUSED)) {
    test(`${id}: a loop left early stops there`, async () => {
      const early = row(`${id}, left early`, program(r.members, EARLY));
      await checkFenced(scratch, early, "wasm-native", `1\n${r.before}`, r.names);
      await checkFenced(scratch, early, "wasm", `1\n${r.before}`, r.names);
    });
  }
  test("a return() the program also calls keeps its build error", async () => {
    const dir = join(scratch, "called-too");
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, "main.ts");
    writeFileSync(entry, program(`return(): IteratorResult<number> { ${ASYNC_GEN} ${DONE} }`, `new S().return();\n${TO_THE_END}`));
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    expect(res.ok).toBe(false);
    expect(res.ok ? "" : res.diagnostics.map((d) => d.message).join()).toContain("async generators");
  });
});

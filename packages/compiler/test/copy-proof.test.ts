/* TSINTER_COPY_PROOF=1 (frontend/lowering/copy-proof.ts): which copies are
 * proven unseen. NOT rows are programs with one way each in which a copy could
 * be seen, or the fact be wrong about it: some copy must be "not proven" in
 * each. PROVEN rows show that each fact proves something. The switch only
 * prints, so every row must build to the same module, or the same refusal,
 * with it and without. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { compile } from "../src/index.js";

const dir = mkdtempSync(join(tmpdir(), "copy-proof-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function build(src: string, on: boolean): Promise<{ answer: string; lines: string[] }> {
  const entry = join(dir, "main.ts");
  writeFileSync(entry, `${src}\nexport {};\n`);
  vi.stubEnv("TSINTER_COPY_PROOF", on ? "1" : "");
  let printed = "";
  const spy = vi.spyOn(process.stderr, "write").mockImplementation((s) => ((printed += String(s)), true));
  try {
    const r = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
    return {
      answer: r.ok ? readFileSync(r.binaryPath).toString("base64") : r.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"),
      lines: printed.split("\n").filter((l) => l.startsWith("[copies] ")),
    };
  } finally {
    spy.mockRestore();
    vi.unstubAllEnvs();
  }
}

/** `o` goes into a `B` that a class instance keeps: nobody follows the holder. */
const KEPT = `type A = { n: number; m: number }; type B = { n: number };
class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K();
const o: A = { n: 1, m: 2 }; k.keep(o); console.log(o.m, k.b.n);`;
/** The same between two class types and between lists. */
const CLASSES = `class P { n = 1; } class Q extends P { m = 2; } type B = { n: number };
class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K();
const q = new Q(); k.keep(q);`;
const LISTS = `type A = { n: number; m: number }; type B = { n: number };
class K { b: B[] = []; keep(b: B[]): void { this.b = b; } } const k = new K();
const o: A[] = [{ n: 1, m: 2 }]; k.keep(o);`;

/** What may answer a missing value, which a copy makes a record of (#1157). */
const MAYBE = `type A = { n: number; m: number }; const there = (b: { n: number }): string => (b ? "there" : "missing");`;
/** A copy that keeps every key: only who else holds the original counts. */
const SAME_KEYS = `type P = { v: number }; type O = (P | undefined)[]; const ks: O[] = []; const keep = (b: O): void => { ks.push(b); };`;

const NOT: Record<string, string> = {
  "written through the original": `${KEPT} o.n = 5; console.log(k.b.n);`,
  "written through the copy": `${KEPT} k.b.n = 5; console.log(o.n);`,
  "written as a superclass": `${CLASSES} const p: P = q; p.n = 5; console.log(k.b.n);`,
  "written by a method": `class Q { n = 1; m = 2; up(): void { this.n++; } } type B = { n: number };
class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K(); const q = new Q(); k.keep(q); q.up(); console.log(k.b.n);`,
  "a tuple written as a list": `type A = { n: number; m: number }; class K { b: { n: number }[] = []; keep(b: { n: number }[]): void { this.b = b; } } const k = new K();
const t: [A, A] = [{ n: 1, m: 2 }, { n: 3, m: 4 }]; k.keep(t); const l: A[] = t; l[0] = { n: 5, m: 5 }; console.log(k.b[0]!.n, t[0].n);`,
  "written in a callback": `${LISTS} o.forEach((x) => { x.n = 5; }); console.log(k.b[0]!.n);`,
  "written after an await": `${KEPT} const later = async (): Promise<void> => { await null; o.n = 5; }; later().then(() => console.log(k.b.n));`,
  "written through a dynamic value": `${KEPT} const d: any = o; d.n = 5; console.log(k.b.n);`,
  "written in a closure": `${KEPT} const f = (): void => { o.n = 5; }; [f][0]!(); console.log(k.b.n);`,
  "a function that writes its own object": `type B = { n: number; up(): void }; class K { b: B | null = null; keep(b: B): void { this.b = b; } } const k = new K();
const make = (): { n: number; up(): void; m: number } => { const s = { n: 1, m: 2, up(): void { s.n++; } }; return s; };
const s = make(); k.keep(s); s.up(); console.log(k.b!.n);`,
  "a list changed by its element": `${LISTS} o[0] = { n: 5, m: 5 }; console.log(k.b[0]!.n);`,
  "a list pushed to": `${LISTS} o.push({ n: 5, m: 5 }); console.log(k.b.length);`,
  "an element written": `${LISTS} for (const x of o) x.n = 5; console.log(k.b[0]!.n);`,
  "indexOf": `${KEPT} const l: B[] = [k.b]; const b: B = o; console.log(l.indexOf(b));`,
  "includes": `${KEPT} const l: B[] = [k.b]; const b: B = o; console.log(l.includes(b));`,
  "===": `${KEPT} const b: B = o; console.log(k.b === b);`,
  "a Map's key": `${KEPT} const m = new Map<B, number>([[k.b, 1]]); console.log(m.get(o));`,
  "a Set's member": `${KEPT} const m = new Set<B>([k.b]); console.log(m.has(o));`,
  "spread": `${KEPT} const c = { ...k.b }; console.log(Object.keys(c).length);`,
  "a rest": `${KEPT} const { ...c } = k.b; console.log(JSON.stringify(c));`,
  "a rest that takes every field": `type B = { n: number }; const o = { n: 1, name: "a" };
const f = ({ n, ...r }: B): unknown => r; console.log(JSON.stringify(f(o)));`,
  "a rest taken by an assignment": `type B = { n: number }; const o = { n: 1, name: "a" };
const f = (b: B): unknown => { let n: number; let r: object; ({ n, ...r } = b); return r; }; console.log(JSON.stringify(f(o)));`,
  "a copy of a copy": `const o = { n: 1, name: "a" }; const b: { n: number } = o; const c: { n?: number } = b; c.n = 5; console.log(o.n);`,
  "JSON": `${KEPT} console.log(JSON.stringify(k.b));`,
  "in": `${KEPT} console.log("m" in k.b);`,
  "for...in": `${KEPT} for (const x in k.b) console.log(x);`,
  "printed": `${KEPT} console.log(k.b);`,
  "copied on": `${KEPT} const c: { n?: number } = k.b; k.keep(o); console.log(c.n);`,
  "a missing original": `type A = { n: number; m: number }; type B = { n: number };
class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K(); const l: A[] = []; k.keep(l[3]!); console.log(k.b === undefined);`,
  "a literal that loses a key": `type B = { n: number }; const w = { n: 1, m: 2 }; const b: B = w; console.log(Object.keys(b).length);`,
  "a literal with a part that is held": `type A = { p: { n: number; m: number } }; type B = { p: { n: number } }; class K { b: B | null = null; keep(b: B): void { this.b = b; } } const k = new K();
const p = { n: 1, m: 2 }; const a: A = { p }; k.keep(a); p.n = 5; console.log(k.b!.p.n);`,
  "a part that becomes dynamic": `const p = { n: 1 }; const a = { p, m: 1 }; const r: Record<string, unknown> = a; (r["p"] as { n: number }).n = 5; console.log(p.n);`,
  "a missing original: pop": `${MAYBE} const l: A[] = []; const b: { n: number } = l.pop()!; console.log(b === undefined);`,
  "a missing original: never assigned": `${MAYBE} let a!: A; const f = (): string => there(a); console.log(f());`,
  "a missing original: a field before its line": `${MAYBE} class Z { a: A; constructor() { this.go(); this.a = { n: 1, m: 2 }; } go(): void { console.log(there(this.a)); } } new Z();`,
  "a missing original: a part, through a binding": `${MAYBE} const l: A[] = []; const h = { p: l.pop()! };
const f = (b: { p: { n: number } }): string => (b.p ? "there" : "missing"); console.log(f(h));`,
  "kept elsewhere: a registry": `${SAME_KEYS} const reg: P[][] = []; const mk = (): P[] => { const s: P[] = [{ v: 1 }]; reg.push(s); return s; };
keep(mk()); reg[0]!.push({ v: 2 }); console.log(ks[0]!.length);`,
  "kept elsewhere: a cache": `${SAME_KEYS} let c: P[] | null = null; const mk = (): P[] => { if (c === null) c = [{ v: 1 }]; return c; };
keep(mk()); mk().push({ v: 2 }); console.log(ks[0]!.length);`,
  "copied twice: a loop": `${SAME_KEYS} const o: P[] = [{ v: 1 }]; for (let i = 0; i < 2; i++) keep(o); ks[0]!.push(undefined); console.log(ks[1]!.length);`,
  "new only where it was left out": `${SAME_KEYS} const l: P[] = [{ v: 1 }]; function f(x?: P[]): void { if (!x) x = []; keep(x); }
f(l); l.push({ v: 2 }); console.log(ks[0]!.length);`,
};

/** No copy at all: what reads or writes through an accessor is refused by name. */
const NO_COPY: Record<string, string> = {
  "a getter": `let c = 1; class G { get n(): number { return c; } m = 2; } type B = { n: number };
class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K(); k.keep(new G()); c = 5; console.log(k.b.n);`,
  "a setter": `class G { v = 1; get n(): number { return this.v; } set n(x: number) { this.v = x; } } type B = { n: number };
class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K(); const g = new G(); k.keep(g); g.n = 5; console.log(k.b.n);`,
};

const PROVEN: Record<string, { src: string; by: "A" | "C" }> = {
  "nobody writes, compares or lists": { src: KEPT, by: "C" },
  "a new literal": { src: `type B = { n: number; o?: string }; class K { b: B = { n: 0 }; keep(b: B): void { this.b = b; } } const k = new K();
function make(): { n: number } { return { n: 1 }; } k.keep(make()); k.b.n = 5; console.log(k.b.n);`, by: "A" },
};

describe("copies that could be seen are not proven", () => {
  test.each(Object.entries(NOT))("%s", async (_, src) => {
    const on = await build(src, true);
    expect(on.lines.filter((l) => l.includes("| not proven: ")), on.lines.join("\n")).not.toEqual([]);
    const off = await build(src, false);
    expect(off.lines).toEqual([]);
    expect(on.answer).toBe(off.answer);
  });
});

describe("an accessor is never copied", () => {
  test.each(Object.entries(NO_COPY))("%s", async (_, src) => {
    const { lines, answer } = await build(src, true);
    expect(lines.filter((l) => l.includes(" | width ("))).toEqual([]);
    expect(answer).toContain("SC2002");
  });
});

describe("copies nobody can see are proven", () => {
  test.each(Object.entries(PROVEN))("%s", async (_, { src, by }) => {
    const { lines } = await build(src, true);
    expect(lines.some((l) => l.includes("| width (") && l.endsWith(`| proven by ${by}`)), lines.join("\n")).toBe(true);
    expect(lines.filter((l) => l.includes("| not proven: "))).toEqual([]);
  });
});

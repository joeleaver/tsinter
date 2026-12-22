/* GH #902: `f?.()` on a function slot holding undefined (SEMANTICS.md S119)
 * skips the call for every return type. A void or dynamic result has no
 * plain-slot undefined, so those lowered as the plain call and threw; an
 * await of a skipped promise result trapped. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("optional-call-skip");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": main } });

const PRELUDE = `function arg(): number { console.log("ARG"); return 1; }
function t(name: string, f: () => void) { try { f(); console.log(name, "ok"); } catch (e) { console.log(name, String(e)); } }
const vs: ((x: number) => void)[] = [(x) => { console.log("v", x); }];
`;

const ROWS: Row[] = [
  row(
    "OC-01 void, undefined, never, unknown and any results, as statements and used",
    `${PRELUDE}const us: ((x: number) => undefined)[] = [(x) => { console.log("u", x); return undefined; }];
const nv: ((x: number) => never)[] = [(x) => { throw new Error("boom" + x); }];
const uk: ((x: number) => unknown)[] = [(x) => x];
const an: ((x: number) => any)[] = [(x) => x];
for (const i of [3, 0]) {
  t("void", () => { const h = vs[i]!; h?.(arg()); });
  t("undefined", () => { const h = us[i]!; h?.(arg()); h?.(1); });
  t("never", () => { const h = nv[i]!; h?.(arg()); });
  t("unknown", () => { const h = uk[i]!; h?.(arg()); const r = h?.(2); console.log(r, h?.(3) ?? "d", h?.(4)); });
  t("any", () => { const h = an[i]!; h?.(arg()); console.log(h?.(1) ?? "d"); });
}
t("plain call", () => { const h = vs[3]!; h(1); });
`,
  ),
  row(
    "OC-02 callee forms: parameter, fields, elements, chains and chain tails",
    `${PRELUDE}type R = { cb: (x: number) => void };
class C { n = 5; cb: (x: number) => void = vs[3]!; go: (x: number) => void = (x) => { console.log("go", this.n, x); }; }
const full: R = { cb: vs[0]! };
const rs: R[] = [full];
const d: Record<string, (x: number) => void> = { a: (x) => console.log("a", x) };
let recv = 0;
function get(): R { recv++; return { cb: vs[3]! }; }
const mk: (() => R)[] = [() => full];
t("param", () => { const go = (h: (x: number) => void) => { h?.(arg()); return h?.(1); }; go(vs[3]!); go(vs[0]!); });
t("field", () => { const o: R = { cb: vs[3]! }; o.cb?.(arg()); o?.cb?.(1); const a: { b?: R } = { b: o }; a?.b?.cb?.(arg()); a.b = full; a?.b?.cb?.(2); });
t("class", () => { const c = new C(); c.cb?.(arg()); c.go?.(2); const cs = [c]; cs[0]!.cb?.(arg()); cs[0]!.go?.(3); });
t("receiver", () => { get().cb?.(arg()); console.log(recv); });
t("element", () => { vs[0]?.(1); vs[3]?.(arg()); (vs[3])?.(arg()); d["zz"]?.(arg()); d.zz?.(arg()); d["a"]?.(2); d.a?.(3); });
t("chain", () => { rs[0]?.cb?.(4); rs[3]?.cb?.(arg()); const z = rs[3]!; z?.cb?.(arg()); });
t("tail", () => { mk[0]?.().cb(5); const g = mk[3]!; g?.().cb(arg()); g?.().cb?.(arg()); });
t("expressions", () => { const h = vs[3]!; const arrow = () => h?.(arg()); arrow(); const on = recv > 0; on && h?.(arg()); on ? h?.(arg()) : h?.(2); });
`,
  ),
  row(
    "OC-03 await of a skipped call: void and value promises, one hop each",
    `const vs: (() => Promise<void>)[] = [async () => { console.log("run"); }];
const ns: (() => Promise<number>)[] = [async () => 5];
const ss: (() => Promise<string>)[] = [async () => "S"];
const us: (() => Promise<unknown>)[] = [async (): Promise<unknown> => "U"];
const cb: ((x: number) => void)[] = [(x) => { console.log("v", x); }];
async function main() {
  for (const i of [3, 0]) {
    const p = vs[i]!; const q = ns[i]!; const s = ss[i]!; const u = us[i]!;
    Promise.resolve().then(() => console.log("tick"));
    await p?.(); console.log("a");
    const n = await q?.(); console.log(n);
    console.log((await q?.()) ?? -1, await (s?.()), await u?.());
    await vs[i]?.();
  }
  const h = cb[3]!;
  await h?.(1);
  const arrow = async () => h?.(2);
  await arrow();
  console.log("end");
}
main().catch((e) => console.log(String(e)));
`,
  ),
  row(
    "OC-04 a defined callee with an awaited argument still builds and runs",
    `const vs: ((x: number) => void)[] = [(x) => { console.log("v", x); }];
const uk: ((x: number) => unknown)[] = [(x) => x];
async function one(): Promise<number> { console.log("one"); return 1; }
async function main() {
  const h = vs[0]!;
  h?.(await one());
  const u = uk[0]!;
  console.log(u?.(await one()));
}
main();
`,
  ),
];

describe("an optional call of an empty function slot is skipped (GH #902)", () => {
  for (const r of ROWS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});

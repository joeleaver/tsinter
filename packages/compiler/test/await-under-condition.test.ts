/* GH #916, #922: an `await` or `yield` under a condition. The right operand
 * of `&&`, `||` and `??`, a ternary arm and the arguments of an optional
 * call run only when JS runs them: the skipped side evaluates nothing and
 * takes no microtask turn. Each row prints an interleaved microtask chain,
 * so a turn too many or too few changes the output. */
import { describe, test } from "vitest";
import { checkRow, type Row, scratchDir } from "./top10-paperclip-rows.js";

const scratch = scratchDir("await-under-condition");

const row = (id: string, main: string): Row => ({ id, files: { "main.ts": `${PRELUDE}${main}` } });

const PRELUDE = `export {};
let turn = 0;
function ticks(n: number): void { if (n > 0) Promise.resolve().then(() => { turn++; ticks(n - 1); }); }
async function n(x: number): Promise<number> { console.log("arg", x, "turn", turn); return x; }
async function un(x: number): Promise<number | undefined> { return x > 0 ? x : undefined; }
async function bad(x: number): Promise<number> { await null; throw new Error("bad " + x); }
`;

const ROWS: Row[] = [
  row(
    "optional-call-every-result-type",
    `const vs: ((x: number) => void)[] = [(x) => { console.log("v", x); }];
const us: ((x: number) => unknown)[] = [(x) => x + 1];
const ns: ((x: number) => number)[] = [(x) => x * 2];
const ss: ((x: number) => string)[] = [(x) => "s" + x];
const os: ((x: number) => { a: number })[] = [(x) => ({ a: x })];
const ms: ((x: number) => number | undefined)[] = [(x) => (x > 3 ? x : undefined)];
class K { v(x: number): void { console.log("K.v", x); } }
const ks: K[] = [new K()];
async function f(i: number): Promise<void> {
  vs[i]?.(await n(1));
  ks[i]?.v(await n(2));
  console.log(us[i]?.(await n(3)), ns[i]?.(await n(4)), ss[i]?.(await n(5)), os[i]?.(await n(6))?.a, ms[i]?.(await n(7)));
  await vs[i]?.(await n(8));
  console.log("end", i, turn);
}
const arrow = async (i: number) => vs[i]?.(await n(9));
ticks(60);
await f(0); await f(5); await arrow(0); await arrow(5);
console.log("total", turn);
`,
  ),
  row(
    "suspending-receiver-then-optional-call",
    `type O = { cb?: (x: number) => void; k?: (x: number) => number };
async function getO(i: number): Promise<O | undefined> { return i === 0 ? undefined : i === 1 ? {} : { cb: (x) => { console.log("cb", x); }, k: (x) => -x }; }
async function f(i: number): Promise<void> {
  (await getO(i))?.cb?.(2);
  (await getO(i))?.cb?.(await n(3));
  console.log((await getO(i))?.k?.(await n(4)) ?? await n(5), turn);
}
ticks(60);
for (let i = 0; i < 3; i++) await f(i);
`,
  ),
  row(
    "operators-in-nested-places",
    `async function f(c: boolean, i: number): Promise<string> {
  const a = c && await n(1) > 0;
  const b = c || await n(2) > 5;
  const d = await un(i) ?? await n(3);
  const e = c ? await n(4) : i;
  const g = \`\${c ? await n(5) : "-"}|\${i ? "+" : await n(6)}\`;
  const arr = [e, c ? await n(7) : 0, turn];
  let sum = 0;
  for (let k = 0; k < 2; k++) sum += k === i ? await n(8) : 1;
  switch (c ? await n(1) : 0) { case 1: sum += 10; break; default: sum += 20; }
  return [a, b, d, e, g, arr.join(), sum, c ? (i ? await n(9) : 1) : await n(10)].join(" ");
}
ticks(200);
for (const c of [true, false]) for (const i of [0, 1]) console.log(await f(c, i));
`,
  ),
  row(
    "rejection-in-a-taken-arm",
    `async function f(i: number): Promise<number> {
  try {
    const y = i > 0 ? await bad(i) : 5;
    return y + (i === 0 && await n(1) > 0 ? 1 : 0);
  } catch (e) {
    console.log(String(e));
    if (i === 2 && await n(2) > 0) throw new Error("again");
    return i || await n(3);
  } finally {
    i === 1 ? await n(4) : console.log("no");
  }
}
for (let i = 0; i < 3; i++) { try { console.log(await f(i)); } catch (e) { console.log("out", String(e)); } }
`,
  ),
  row(
    "await-of-a-plain-value-in-an-operand",
    `const v = (x: number): void => { console.log("v", x); };
async function f(c: boolean): Promise<void> {
  await v(await n(1));
  console.log(await (c ? await n(2) : 5), turn);
}
ticks(40);
await f(true); await f(false);
`,
  ),
  row(
    "yield-under-a-condition",
    `const vs: ((x: number) => void)[] = [(x) => { console.log("v", x); }];
function* g(c: boolean, i: number): Generator<number, string, number> {
  try {
    vs[i]?.(yield 1);
    const a = c ? yield 2 : 0;
    const b = c && (yield 3) > 0;
    return \`\${a} \${b} \${c ? "-" : yield 4}\`;
  } finally {
    if (c) console.log("fin", yield 5);
  }
}
for (const c of [true, false]) for (const i of [0, 4]) {
  const it = g(c, i);
  for (let r = it.next(0); ; r = it.next((r.value as number) * 10)) { console.log(r.value, r.done); if (r.done) break; }
  const q = g(c, i); q.next(0); console.log(q.return("early").value, q.next(1).value);
  const t = g(c, i); t.next(0);
  try { console.log(t.throw(new Error("in")).value); console.log(t.next(1).value); } catch (e) { console.log(String(e)); }
}
`,
  ),
];

describe("an await or yield under a condition runs only when its side is taken (GH #916, #922)", () => {
  for (const r of ROWS) {
    test(r.id, async () => {
      await checkRow(scratch, r, "wasm");
      await checkRow(scratch, r, "wasm-native");
    });
  }
});

// SEMANTICS.md S153: with budget to spare the module prints exactly what
// Node prints, and what the module built without the budget prints (the
// harness builds both): closures, methods, getters, generators (a class's
// *[Symbol.iterator] method among them), async bodies, sorts, JSON, regexes
// and maps all run as they do in Node.
import * as pw from "pw";

class Acc {
  readonly items: number[] = [];
  add(x: number): this { this.items.push(x); return this; }
  get total(): number { return this.items.reduce((a, b) => a + b, 0); }
  *[Symbol.iterator](): Generator<number> {
    for (const x of this.items) if (x % 2 === 0) yield x;
  }
}

function* pairsOf(xs: readonly number[]): Generator<[number, number]> {
  for (let i = 0; i + 1 < xs.length; i += 2) yield [xs[i]!, xs[i + 1]!];
}

function* naturals(): Generator<number> {
  let i = 0;
  while (true) yield i++;
}

async function later(x: number): Promise<number> {
  await null;
  return x * 2;
}

export function run(n: number): void {
  const acc = new Acc();
  for (const x of naturals()) {
    if (x >= n) break;
    acc.add((x * 37) % 101);
  }
  pw.log(`total ${acc.total}`);
  let evens = 0;
  for (const x of acc) evens += x;
  pw.log(`evens ${evens}`);
  let pairs = 0;
  for (const p of pairsOf(acc.items)) pairs += p[0] * p[1];
  pw.log(`pairs ${pairs}`);
  const diffs: number[] = [];
  for (const p of pairsOf(acc.items)) diffs.push(p[0] - p[1]);
  const sorted = diffs.sort((a, b) => b - a);
  pw.log(`sorted ${sorted.slice(0, 5).join(",")}`);
  const m = new Map<string, number>();
  for (let i = 0; i < n; i++) m.set("k" + (i % 50), (m.get("k" + (i % 50)) ?? 0) + i);
  pw.log(`map ${m.size} ${m.get("k7")}`);
  const json = JSON.stringify({ sorted: sorted.slice(0, 20), size: m.size });
  pw.log(`json ${json.length} ${(JSON.parse(json) as { size: number }).size}`);
  pw.log(`regex ${"a1b22c333".replace(/\d+/g, (d) => `[${d.length}]`)}`);
  void later(n).then((v) => pw.log(`later ${v}`));
}

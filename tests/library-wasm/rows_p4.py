import json, os
from rowlib import dts, profile, root, row

# ── P4: the execution budget (SEMANTICS.md S153, design §4.1, GH #172) ───
# A stop's text and the budget left are the module's: V8 and wasmtime must
# print the same; where the number depends on the code's shape the expected
# output has `?` (the harness masks it and compares the engines exactly).
B = lambda names, ex: profile(names + ["report"], ex, extra={"budget": True})
STOPPED = lambda name: f'report 4 "tsinter: {name}: the instance stopped at an earlier failure"\n{name} trapped\nerror "tsinter: {name}: the instance stopped at an earlier failure"\n'
def stop(ex, where=None):
    t = f"tsinter: {ex}: budget exhausted" + (f" in {where}" if where else "")
    return f'report 6 "{t}"\n{ex} trapped\nerror "{t}"\n'

row("p4-budget-spin", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: `while (true) {}` stops when the budget runs out, with
// code 6, and the instance is stopped for good (S140).
import * as pw from "pw";

export function ok(): void { pw.note_f64(1); }
export function spin(): void {
  while (true) {}
}
'''}, "call ok\nbudget 100000\nleft\ncall spin\ncall ok\nleft\n",
 B(["note_f64"], {"ok": {"params": []}, "spin": {"params": []}}),
 expect="note_f64 1\nleft 100000\n" + stop("spin", "spin") + STOPPED("ok") + "left 0\n")

row("p4-budget-point", {"pw.d.ts": dts(["tally","report"]), "main.ts": '''// SEMANTICS.md S153: the stop's point is the module's, not the engine's: the
// last value the loop reported is the same on V8 and wasmtime.
import * as pw from "pw";

export function count(): void {
  let i = 0;
  let j = 0;
  while (true) {
    i++;
    if (++j === 3) {
      j = 0;
      pw.tally(i);
    }
  }
}
'''}, "budget 250000\ncall count\ndump\n",
 B(["tally"], {"count": {"params": []}}),
 expect=stop("count", "count") + "entities 0\ncomponents \ntally ?\n")

row("p4-budget-nsname", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: a stop inside a namespace member names it with its
// namespace path, also when the member is not exported (its IR name carries
// the block's source position, which the name leaves out).
import * as pw from "pw";

namespace Phys {
  function step(): void {
    while (true) {}
  }
  export function spin(): void {
    pw.note_f64(1);
    step();
  }
}

export function run(): void { Phys.spin(); }
'''}, "budget 100000\ncall run\n",
 B(["note_f64"], {"run": {"params": []}}),
 expect="note_f64 1\n" + stop("run", "Phys.step"))

row("p4-budget-catch", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: a budget stop is a trap, not an exception: a catch-all
// loop around the spinning call still stops (its catch runs only for the
// script's own throws).
import * as pw from "pw";

function boom(): void { throw new Error("boom"); }
function spin(): void {
  while (true) {}
}

export function run(): void {
  let k = 0;
  while (true) {
    try {
      if (k++ < 3) boom();
      else spin();
    } catch {
      pw.note_f64(k);
    } finally {
      pw.note_f64(-k);
    }
  }
}
'''}, "budget 100000\ncall run\n",
 B(["note_f64"], {"run": {"params": []}}),
 expect="".join(f"note_f64 {k}\nnote_f64 -{k}\n" for k in (1, 2, 3)) + stop("run", "spin"))

row("p4-budget-calls", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: the budget is the host's to set; an export call does
// not reset it. work(10000) costs a little over 10000 units (one per
// iteration), so 25000 is
// two calls' worth: set once, the third call stops; set again before each
// call, every call finishes. A negative budget is unlimited.
import * as pw from "pw";

let total = 0;
export function work(n: number): number {
  let s = 0;
  for (let i = 0; i < n; i++) s += i;
  total += s;
  return s;
}
export function sum(): number { return total; }
'''}, "budget 25000\nleft\ncall work f64:10000 -> f64\nbudget 25000\ncall work f64:10000 -> f64\nbudget -1\nleft\ncall work f64:1000000 -> f64\nbudget 25000\ncall work f64:10000 -> f64\ncall work f64:10000 -> f64\ncall sum -> f64\nleft\ncall work f64:10000 -> f64\nleft\ncall sum -> f64\n",
 B(["note_f64"], {"work": {"params": [["n","f64"]], "result": "f64"}, "sum": {"params": [], "result": "f64"}}),
 expect="left 25000\nwork -> 49995000\nwork -> 49995000\nleft 9223372036854775807\nwork -> 499999500000\nwork -> 49995000\nwork -> 49995000\nsum -> 500199480000\nleft ?\n" + stop("work", "work") + "left 0\n" + STOPPED("sum"))

row("p4-budget-sort", {"pw.d.ts": dts(["tally","report"]), "main.ts": '''// SEMANTICS.md S153: the runtime's own loops are charged in proportion to
// their work: a sort stops inside the sort, at the same comparison on V8 and
// wasmtime.
import * as pw from "pw";

const xs: number[] = [];
export function build(n: number): void {
  for (let i = 0; i < n; i++) xs.push((i * 7919) % 100003);
}
export function sortIt(): void {
  let compared = 0;
  xs.sort((a, b) => {
    compared++;
    pw.tally(compared);
    return a - b;
  });
  pw.tally(-1);
}
'''}, "call build f64:100000\nbudget 500000\ncall sortIt\ndump\n",
 B(["tally"], {"build": {"params": [["n","f64"]]}, "sortIt": {"params": []}}),
 expect=stop("sortIt") + "entities 0\ncomponents \ntally ?\n")

row("p4-budget-json", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: JSON.parse of a big text is charged as it goes: with a
// small budget it stops inside the parse.
import * as pw from "pw";

let text = "";
export function build(n: number): void {
  const rows: { id: number; name: string; tags: string[] }[] = [];
  for (let i = 0; i < n; i++) rows.push({ id: i, name: "row " + i, tags: ["a", "b" + (i % 10)] });
  text = JSON.stringify(rows);
  pw.note_f64(text.length);
}
export function parse(): void {
  const v = JSON.parse(text) as unknown[];
  pw.note_f64(v.length);
}
'''}, "call build f64:20000\ncall parse\nbudget 20000\ncall parse\n",
 B(["note_f64"], {"build": {"params": [["n","f64"]]}, "parse": {"params": []}}),
 expect="note_f64 977781\nnote_f64 20000\n" + stop("parse"))

row("p4-budget-regex", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: catastrophic backtracking stops: the regex engine's
// steps are charged.
import * as pw from "pw";

export function test(n: number): void {
  pw.note_f64(/^(a+)+$/.test("a".repeat(n) + "b") ? 1 : 0);
}
'''}, "call test f64:8\nbudget 1000000\ncall test f64:40\n",
 B(["note_f64"], {"test": {"params": [["n","f64"]]}}),
 expect="note_f64 0\n" + stop("test"))

row("p4-budget-ample", {"pw.d.ts": dts(["log","report"]), "main.ts": '''// SEMANTICS.md S153: with budget to spare the module prints exactly what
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
  pw.log(`regex ${"a1b22c333".replace(/\\d+/g, (d) => `[${d.length}]`)}`);
  void later(n).then((v) => pw.log(`later ${v}`));
}
'''}, "budget 1000000000\ncall run f64:500\nleft\ncall run f64:2000\nbudget -1\ncall run f64:10\nleft\n",
 B(["log"], {"run": {"params": [["n","f64"]]}}))

# A class's generator method (GH #170) is charged as it runs: each resume of
# its state machine and each pass of the for-of that drives it. The stop
# row's generator yields forever; the control iterates a finite one under an
# ample budget and prints what Node prints (and what the unbudgeted build
# prints).
row("p4-budget-genmethod-stop", {"pw.d.ts": dts(["tally","report"]), "main.ts": '''// SEMANTICS.md S153: for-of over a class whose *[Symbol.iterator]() yields
// forever stops when the budget runs out, at the same point on V8 and
// wasmtime.
import * as pw from "pw";

class Naturals {
  *[Symbol.iterator](): Generator<number> {
    let i = 0;
    while (true) yield i++;
  }
}

export function walk(): void {
  for (const x of new Naturals()) {
    if (x % 3 === 0) pw.tally(x);
  }
}
'''}, "budget 250000\ncall walk\ndump\nleft\n",
 B(["tally"], {"walk": {"params": []}}),
 expect=stop("walk", "Naturals.[Symbol.iterator]") + "entities 0\ncomponents \ntally ?\nleft 0\n")
row("p4-budget-genmethod-ample", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": '''// SEMANTICS.md S153: a finite class generator method under an ample budget
// prints what Node prints, and what the module built without the budget
// prints.
import * as pw from "pw";

class Range {
  constructor(private readonly lo: number, private readonly hi: number) {}
  *[Symbol.iterator](): Generator<number> {
    for (let i = this.lo; i < this.hi; i++) yield i;
  }
}

export function walk(n: number): void {
  let sum = 0;
  let count = 0;
  for (const x of new Range(3, n)) {
    if (x % 7 === 0) continue;
    sum += x * x;
    count++;
  }
  pw.note_f64(count);
  pw.note_f64(sum);
}
'''}, "budget 100000000\ncall walk f64:20\ncall walk f64:5000\nleft\n",
 B(["note_f64"], {"walk": {"params": [["n","f64"]]}}))

# The sample game with a profile, under a budget with plenty to spare:
# Node's output, and the harness's unbudgeted build's. Copied from game-coin
# (hand-written) so the two cannot drift.
GAME = os.path.join(root, "game-coin")
GAME_PROFILE = json.load(open(os.path.join(GAME, "profile.json")))
GAME_PROFILE["budget"] = True
row("p4-budget-coin", {f: open(os.path.join(GAME, f)).read() for f in sorted(os.listdir(GAME)) if f.endswith(".ts")},
 "budget 100000000000\n" + "".join(l + "\n" for l in open(os.path.join(GAME, "drive.txt")).read().splitlines() if not l.startswith("#")) + "left\n",
 GAME_PROFILE, comment="game-coin with the budget on (SEMANTICS.md S153)")

# A sort whose comparator is a leaf, `(a, b) => a - b`: it makes no call, so
# it has no entry charge of its own. The sort is metered all the same: the
# runtime's sort is charged, and so is the compiler's comparison wrapper
# (the function the runtime calls, which calls the comparator) once per
# call, as a function that makes a call. So this pair proves the sort is
# metered as a whole, not that the runtime sort's own loop headers are.
# 100,000 elements cost about 4.87M units: at 4M the stop lands inside the
# runtime's sort (no " in <fn>": it is not a named IR function); at 6M the
# sort finishes and prints what Node prints.
LEAF_SORT = '''// SEMANTICS.md S153: a sort with a leaf comparator is metered: 100,000
// elements cost about 4.87M units (the comment in rows_p4.py says how).
import * as pw from "pw";

const xs: number[] = [];
export function build(n: number): void {
  for (let i = 0; i < n; i++) xs.push((i * 7919) % 100003);
}
export function sortIt(): void {
  xs.sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < xs.length; i++) sum = (sum * 31 + xs[i]! * (i + 1)) % 1000000007;
  pw.note_f64(xs[0]!);
  pw.note_f64(xs[xs.length - 1]!);
  pw.note_f64(sum);
}
'''
LEAF_PROFILE = B(["note_f64"], {"build": {"params": [["n","f64"]]}, "sortIt": {"params": []}})
row("p4-budget-leafsort-stop", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": LEAF_SORT},
 "call build f64:100000\nbudget 4000000\ncall sortIt\nleft\n", LEAF_PROFILE,
 expect=stop("sortIt") + "left 0\n",
 comment="a leaf-comparator sort of 100,000 stops at 4M units, inside the runtime's sort")
row("p4-budget-leafsort-ample", {"pw.d.ts": dts(["note_f64","report"]), "main.ts": LEAF_SORT},
 "call build f64:100000\nbudget 6000000\ncall sortIt\nleft\n", LEAF_PROFILE,
 comment="the same sort finishes at 6M units and prints what Node prints")

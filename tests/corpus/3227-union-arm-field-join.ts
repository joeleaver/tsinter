// `u.f` on a record union whose arms type `f` differently, one arm's type
// being a union of its own (a member typed `null` alone, an optional
// member, `string | null`): the value keeps its identity, the receiver is
// evaluated once, and each test narrows as Node's values do.
export {};

type Mixed = { f: number[]; n: number } | { f: null; n: number } | { f: string; s: string };
const shared = [1, 2];
const make = (i: number): Mixed => (i === 0 ? { f: shared, n: 1 } : i === 1 ? { f: null, n: 2 } : { f: "text", s: "S" });
let calls = 0;
const counted = (i: number): Mixed => {
  calls++;
  return make(i);
};
for (let i = 0; i < 3; i++) {
  const u = make(i);
  console.log(counted(i).f, calls);
  console.log(u.f === null, u.f !== null, u.f == null, u.f === undefined, !u.f, u.f === shared);
  console.log(u.f ?? "default", u.f || "or", u["f"], [u.f], JSON.stringify({ f: u.f }));
  if (u.f === null) console.log("null", u.n);
  else if (typeof u.f === "string") console.log("string", u.f.length);
  else {
    u.f.push(i);
    console.log("array", u.f === shared, shared);
  }
  const held: number[] | string | null = u.f;
  console.log(held === u.f);
}

// Optional members, and members that are only ever undefined or null.
type Loose = { f?: string; t: 1 } | { f?: number; t: 2 } | { f: undefined; t: 3 } | { f: null; t: 4 };
const loose: Loose[] = [{ f: "a", t: 1 }, { t: 1 }, { f: 5, t: 2 }, { t: 2 }, { f: undefined, t: 3 }, { f: null, t: 4 }];
for (const r of loose) {
  console.log(r.f, r.f === undefined, r.f === null, r.t);
  if (r.f === null) console.log("null", r.t);
  else if (r.f === undefined) console.log("undefined", r.t);
  else console.log("value", r.f, r.t);
}

// Two unions sharing an arm.
type Pair = { a: string | number } | { a: string | null };
const pairs: Pair[] = [{ a: 1 }, { a: null }];
for (const p of pairs) {
  if (typeof p.a === "number") console.log("number", p.a + 1);
  else if (p.a === null) console.log("null");
  else console.log(p.a.toUpperCase());
}

// Functions and records on the other arm.
type Call = { run: () => number } | { run: null };
const runs: Call[] = [{ run: () => 3 }, { run: null }];
for (const c of runs) console.log(c.run ? c.run() : "none");

// A write through either name, and through the member read out.
type Rows = { rows: number[]; on: boolean } | { rows: null; on: boolean };
const all: Rows[] = [{ rows: [1, 2, 3], on: true }, { rows: null, on: false }];
const held = all[0]!.rows;
held?.push(4);
console.log(all[0], held === all[0]!.rows, all.map((r) => r.rows), all.map((r) => r.rows?.length ?? -1));
while (all[0]!.rows !== null && all[0]!.rows.length > 2) all[0]!.rows.pop();
console.log(held);
async function later(r: Rows) {
  await null;
  return r.rows;
}
void later(all[0]!).then((v) => console.log(v === held, v));
void later(all[1]!).then((v) => console.log(v));

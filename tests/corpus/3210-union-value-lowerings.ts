// Narrowing unit N4b (docs/design/narrowing-after-calls.md): the uses of a
// declared union that a read typed by it needs, once the narrowing overlay
// gives a stale narrowed read its declared type. `u && v` whose result
// leaves out u's always-truthy arms; `=`, `op=`, `++`/`--` on a member every
// arm of a record union shares; `const { n } = u` over a record union; and
// JSON.stringify of a union with an undefined arm.
export {};

type Ok = { kind: "ok"; count: number; label: string; value: number };
type Err = { kind: "err"; count: number; label: string; reason: string };
type Result = Ok | Err;

class Node1 {
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
}

const results: Result[] = [
  { kind: "ok", count: 1, label: "a", value: 10 },
  { kind: "err", count: 2, label: "b", reason: "boom" },
];
const order: string[] = [];
const at = (i: number): Result => {
  order.push(`at${i}`);
  return results[i]!;
};
const rhs = (v: number): number => {
  order.push(`rhs${v}`);
  return v;
};

// `&&` outside a condition.
const find = (id: number): Node1 | null => (id > 0 ? new Node1(id) : null);
const mixed = (i: number): Node1 | number | string | undefined =>
  i > 2 ? new Node1(i) : i > 1 ? i - 2 : i > 0 ? "" : undefined;
console.log(find(3) && find(3)!.id, find(0) && 1, at(0) && "rec");
for (let i = 0; i < 4; i++) console.log(i, JSON.stringify(mixed(i) && "t"));
const lazy = find(0) && rhs(99);
console.log(lazy, order.join());

// Writes to a shared member.
for (const r of results) {
  r.count++;
  ++r.count;
  r.count *= 10;
  r.label += "!";
}
at(1).count = rhs(7);
console.log(JSON.stringify(results), order.join());
const r0 = at(0);
r0.count--;
console.log(r0.count);

// Destructuring.
for (const { kind, count, label } of results) console.log(kind, count, label);
const { count: c1, label: l1 = "unused" } = at(1);
console.log(c1, l1);

// JSON of a union with an undefined arm.
const maybe = (i: number): number | undefined => (i > 0 ? i * 1.5 : undefined);
const json = [maybe(2), maybe(0)].map((v) => JSON.stringify(v));
console.log(json, typeof json[1]);
const label = (i: number): number | string | undefined => (i > 1 ? i : i > 0 ? "one" : undefined);
console.log(JSON.stringify(label(2)), JSON.stringify(label(1), null, 2), String(JSON.stringify(label(0))));

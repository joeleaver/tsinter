// GH #1176: a list of Sets built with push, kept in a record that is a Map's
// value, and read by index.
interface Row { id: number; seen: Set<number>[] }
const rows = new Map<string, Row>();
const build = (key: string, n: number): void => {
  const seen: Set<number>[] = [];
  for (let i = 0; i < n; i++) seen.push(new Set([i, i * 2]));
  rows.set(key, { id: n, seen });
};
build("a", 3);
build("b", 0);
const row = rows.get("a")!;
console.log(row.seen[2]!.has(4), row.seen[1]!.has(4), rows.get("b")!.seen.length);
for (let i = 0; i < row.seen.length; i++) if (row.seen[i]!.has(2)) console.log("in", i);
row.seen[0]!.add(7);
console.log(rows.get("a")!.seen[0]!.has(7), rows.get("b")!.seen[5]?.has(1), rows);

class Index {
  readonly byLevel: Map<string, number>[] = [];
  put(level: number, key: string, n: number): this {
    while (this.byLevel.length <= level) this.byLevel.push(new Map());
    this.byLevel[level]!.set(key, n);
    return this;
  }
}
const index = new Index().put(2, "x", 1).put(0, "y", 2).put(2, "z", 3);
console.log(index.byLevel.map((m) => m.size).join(), index.byLevel[2]!.get("z"), index);

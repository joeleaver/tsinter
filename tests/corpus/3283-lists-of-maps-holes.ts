// GH #1176: reads of a list of Sets or Maps where there is none.
const says = (what: string, f: () => void): void => {
  try { f(); console.log(what, "no throw"); }
  catch (e) { console.log(what, e instanceof TypeError, (e as Error).message); }
};
const f: Set<number>[] = new Array<Set<number>>(3);
f[1] = new Set([1]);
console.log(f.length, f[0], f[1]!.has(1));
says("size", () => { console.log(f[0]!.size); });
says("add", () => { f[0]!.add(1); });
says("for of", () => { for (const s of f) console.log(s.has(1)); });
const m: Map<string, number>[] = [];
says("get", () => { m[0]!.get("a"); });
says("set", () => { m[3]!.set("a", 1); });
says("chain", () => { console.log(m[3]?.size); });
m.push(new Map([["a", 1]]));
says("there", () => { console.log(m[0]!.get("a"), m[0]!.get("b")); });
m.length = 0;
says("gone", () => { console.log(m[0]!.size); });

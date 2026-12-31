// GH #1176: lists of Sets in code that never runs, beside code that does.
const o: { f?: boolean } = {};
const bad = (): void => {
  const a: Set<number>[] = [new Set([1])];
  a.push(new Set([2]));
  console.log("bad", a.length);
};
if (o.f) bad();
class Unused { sets(): Map<string, number>[] { return [new Map()]; } size = 1; }
interface Late { kept?: Set<string>[]; n: number }
const late: Late = { n: 2 };
console.log("fine", new Unused().size, late.kept?.length, late.kept?.[0]!.has("x"), late);

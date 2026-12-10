// Array-extending interfaces: Playweft's contact pairs (a tuple core with
// named members) inside contact lists (an array core), built with
// Object.assign, read statically, nested, frozen and mapped.
class Obj { readonly id: number; constructor(id: number) { this.id = id; } }
interface Pair extends ReadonlyArray<Obj> {
  readonly 0: Obj; readonly 1: Obj; readonly length: 2;
  readonly impulse: number;
  readonly surfaces: readonly [string | null, string | null];
}
interface Side { addOnce(n: number): void }
interface PairsBegan extends ReadonlyArray<Pair> { readonly first: Side }
interface Pairs extends ReadonlyArray<Pair> { readonly first: Side; readonly began: PairsBegan }

const side = (pairs: readonly Pair[], who: string): Side => ({
  addOnce(n) { for (const p of pairs) console.log(who, p[0].id, p[1].id, n); },
});
function build(n: number): Pairs {
  const list = new Array<Pair>(n);
  for (let i = 0; i < n; i++) {
    const pair: [Obj, Obj] = [new Obj(2 * i), new Obj(2 * i + 1)];
    const surfaces: readonly [string | null, string | null] = Object.freeze<[string | null, string | null]>(["grass", null]);
    list[i] = Object.freeze(Object.assign(pair, { impulse: i * 1.5, surfaces }));
  }
  const sides = Object.assign(list, { first: side(list, "first") });
  const began = sides.filter((_, k) => k % 2 === 0);
  const beganSides = Object.assign(began, { first: side(began, "began.first") });
  return Object.freeze(Object.assign(sides, { began: Object.freeze(beganSides) }));
}
const c = build(3);
console.log(c.length, c[1].impulse, c[2].surfaces[0]);
for (const [a, b] of c) console.log(a.id, b.id);
for (const p of c) console.log(p.impulse, p.length);
c.first.addOnce(1);
c.began.first.addOnce(2);
console.log(c.began.length, Array.isArray(c), Object.isFrozen(c), Object.isFrozen(c[0]));
const m = c.map((p) => p.impulse * 2);
console.log(m);

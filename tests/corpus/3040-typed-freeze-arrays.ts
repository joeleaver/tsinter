// Integrity levels of typed arrays (SEMANTICS.md S156, typed-freeze PR 2):
// an array is frozen, sealed or made non-extensible through any reference
// to it; every write path (element and `length` stores, each mutator)
// throws Node's TypeError at Node's step, after Node's partial effects;
// `readonly` and `as const` are types only, and copies are extensible.
export {};

const run = (label: string, f: () => string): void => {
  try {
    console.log(label, "ok", f());
  } catch (e) {
    console.log(label, (e as Error).name, (e as Error).message);
  }
};
const show = (a: readonly number[]): string => JSON.stringify(a);

/** A copy of `xs` at integrity level `lv` (0 extensible ... 3 frozen). */
const at = (lv: number, xs: number[]): number[] => {
  const a = xs.slice();
  if (lv === 1) Object.preventExtensions(a);
  if (lv === 2) Object.seal(a);
  if (lv === 3) Object.freeze(a);
  return a;
};

for (let lv = 0; lv <= 3; lv++) {
  console.log("== level", lv);
  let a = at(lv, [1, 2, 3]);
  run("set in range", () => { a[0] = 9; return show(a); });
  a = at(lv, [1, 2, 3]);
  run("set past end", () => { a[3] = 9; return show(a); });
  a = at(lv, [1, 2, 3]);
  run("length shrink", () => { a.length = 1; return show(a); });
  a = at(lv, [1, 2, 3]);
  run("length same", () => { a.length = 3; return show(a); });
  a = at(lv, [1, 2, 3]);
  run("push", () => `${a.push(4)} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  run("push nothing", () => `${a.push()} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  const more = [7, 8];
  run("push spread", () => `${a.push(...more)} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  run("pop", () => `${a.pop()} ${show(a)}`);
  a = at(lv, []);
  run("pop empty", () => `${a.pop()} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  run("shift", () => `${a.shift()} ${show(a)}`);
  a = at(lv, [5]);
  run("shift one", () => `${a.shift()} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  run("unshift", () => `${a.unshift(0)} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  run("unshift nothing", () => `${a.unshift()} ${show(a)}`);
  a = at(lv, [1, 2, 3]);
  run("splice to end", () => `${show(a.splice(1))} ${show(a)}`);
  a = at(lv, [1, 2, 3, 4]);
  run("splice head", () => `${show(a.splice(0, 2))} ${show(a)}`);
  a = at(lv, [1, 2, 3, 4]);
  run("splice insert", () => `${show(a.splice(1, 0, 8, 9))} ${show(a)}`);
  a = at(lv, [1, 2, 3, 4]);
  run("splice at end", () => `${show(a.splice(3, 1, 8, 9))} ${show(a)}`);
  a = at(lv, [1, 2, 3, 4]);
  run("splice fewer", () => `${show(a.splice(0, 3, 8))} ${show(a)}`);
  a = at(lv, [1, 2, 3, 4]);
  run("splice as many", () => `${show(a.splice(1, 2, 8, 9))} ${show(a)}`);
  a = at(lv, [1, 2, 3, 4]);
  run("splice negative", () => `${show(a.splice(-2, 1, 5, 6, 7))} ${show(a)}`);
  a = at(lv, [3, 1, 2]);
  run("sort", () => show(a.sort()));
  a = at(lv, [3, 1, 2]);
  let calls = 0;
  run("sort by", () => show(a.sort((x, y) => { calls++; return x - y; })));
  console.log("comparator called", calls > 0);
  a = at(lv, [7]);
  run("sort one", () => show(a.sort()));
  a = at(lv, [1, 2, 3]);
  run("reverse", () => show(a.reverse()));
  a = at(lv, [1, 2, 3]);
  run("fill", () => show(a.fill(0, 1)));
  a = at(lv, [1, 2, 3]);
  run("fill empty range", () => show(a.fill(0, 2, 1)));
  a = at(lv, [1, 2, 3, 4, 5]);
  run("copyWithin backward", () => show(a.copyWithin(2, 0)));
  a = at(lv, [1, 2, 3, 4, 5]);
  run("copyWithin forward", () => show(a.copyWithin(0, 2)));
  a = at(lv, [1, 2]);
  run("destructure", () => { [a[0], a[1]] = [5, 6]; return show(a); });
  a = at(lv, [1, 2]);
  run("assignment value", () => { const v = (a[1] = 4); return `${v} ${show(a)}`; });
  a = at(lv, [1, 2, 3]);
  console.log("queries", Object.isExtensible(a), Object.isSealed(a), Object.isFrozen(a));
  a = at(lv, []);
  console.log("queries empty", Object.isExtensible(a), Object.isSealed(a), Object.isFrozen(a));
}

// The level belongs to the one array: aliases see it, copies do not.
const base: number[] = [1, 2];
const alias = base;
console.log(Object.freeze(base) === base, Object.isFrozen(alias));
run("alias push", () => String(alias.push(3)));
const sliced = base.slice();
const spread = [...base];
const mapped = base.map((x) => x * 2);
console.log(Object.isFrozen(sliced), Object.isFrozen(spread), Object.isFrozen(mapped));
sliced.push(3);
console.log(show(sliced));

// Arrays from builtins and from push-built locals freeze too.
const split = "a,b".split(",");
Object.freeze(split);
run("split set", () => { split[0] = "z"; return JSON.stringify(split); });
const built: number[] = [];
for (let i = 0; i < 3; i++) built.push(i);
Object.seal(built);
built[1] = 10;
run("built pop", () => String(built.pop()));
console.log(show(built), Object.isSealed(built), Object.isFrozen(built));
const doubled = Object.freeze([1, 2, 3].map((x) => x * 2));
run("mapped fill", () => show(doubled.slice().fill(0)));

// GH #57: a cast of a frozen array to a mutable type meets its level.
const cast = Object.freeze([1, 2]) as number[];
run("cast push", () => String(cast.push(3)));
run("cast set", () => { cast[0] = 5; return show(cast); });

// `readonly` and `as const` are types only.
const ro: readonly number[] = [1, 2];
const konst = [1, 2] as const;
console.log(Object.isFrozen(ro), Object.isFrozen(konst), Object.isExtensible(ro));
(ro as number[]).push(3);
console.log(show(ro));

// Shallow: a frozen array's elements keep their own levels.
interface P { x: number }
const ps: P[] = [{ x: 1 }];
Object.freeze(ps);
ps[0]!.x = 2;
run("element write", () => { ps[0] = { x: 3 }; return JSON.stringify(ps); });
const grid: number[][] = [[1], [2]];
Object.seal(grid);
grid[0]!.push(5);
run("grid push", () => String(grid.push([3])));
console.log(JSON.stringify(grid), Object.isSealed(grid), Object.isFrozen(grid[0]!));

// A union arm carries its level.
const pick = (n: number): string[] | number => (n > 0 ? ["p"] : n);
const u = pick(1);
Object.preventExtensions(u);
console.log(Object.isExtensible(u), Object.isExtensible(pick(1)), Object.isFrozen(pick(0)));

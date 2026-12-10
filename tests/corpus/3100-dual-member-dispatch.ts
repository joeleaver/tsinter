// Dual members: an object literal whose get/set accessors satisfy members
// an interface declares as DATA keeps them live. Reads call the getter
// every time, writes call the setter, a getter-only write throws Node's
// TypeError, and a plain-data value of the same interface reads and
// writes its field. Freezing keeps a setter working.
interface Clock { readonly dt: number; readonly count: number; tick(): void }
interface Knob { scale: number; label: string }
let dt = 0.5;
let reads = 0;
const c: Clock = {
  get dt() { return dt; },
  get count() { reads++; return 3; },
  tick() { dt = dt * 2; },
};
console.log(c.dt, c.count, c.count, reads);
c.tick();
console.log(c.dt);
const plain: Clock = { dt: 4, count: 5, tick() {} };
console.log(plain.dt + plain.count);
// One function, both representations.
const total = (k: Clock): number => k.dt + k.count;
console.log(total(c), total(plain), reads);

let backing = 1;
const k: Knob = {
  get scale() { return backing; },
  set scale(v: number) { if (v > 10) throw new RangeError("bad " + v); backing = v; },
  label: "live",
};
k.scale = 0.2;
console.log(k.scale, backing);
try { k.scale = 11; } catch (e) { console.log(e instanceof RangeError, (e as Error).message); }
k.scale += 1;
console.log(k.scale, backing);
const { scale } = k;
console.log(scale);

const ro: Knob = { get scale() { return 2; }, label: "ro" };
try { ro.scale = 3; console.log("wrote"); } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }
console.log(ro.scale);

const pk: Knob = { scale: 1, label: "data" };
pk.scale += 5;
console.log(pk.scale);

// Freeze: the setter still runs; a frozen data member refuses the write.
const fz = Object.freeze(k);
(fz as Knob).scale = 3;
console.log(fz.scale, backing, Object.isFrozen(fz));
const fp = Object.freeze(pk);
try { (fp as Knob).scale = 3; } catch (e) { console.log(e instanceof TypeError, (e as Error).message); }

const knobs: Knob[] = [k, ro, pk];
console.log(knobs.map((x) => x.scale * 2).join(","));
const label = (x: Knob): string => `${x.label}=${x.scale}`;
console.log(knobs.map(label).join(" "));

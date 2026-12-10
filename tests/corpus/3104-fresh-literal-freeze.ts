// A fresh literal passed to Object.freeze (or any identity-typed call)
// builds as the slot the call's result flows into: the getters of
// `Object.freeze({ get length() {...} })` returned as an interface stay
// live, and `Object.freeze([])` nested in a frozen literal takes its
// element type from the slot.
interface Curve { readonly length: number; at(t: number): number }
interface Hit { readonly distance: number }
interface Slid { readonly onFloor: boolean; readonly floorNormal: readonly [number, number, number] | null; readonly hits: readonly Hit[] }
interface Tick { readonly dt: number; readonly n: number }
let scale = 3;
const curveAt = (k: number): Curve => Object.freeze({
  get length() { return k * scale; },
  at(t: number) { return t * k; },
});
const cv = curveAt(2);
console.log(cv.length, cv.at(4), Object.isFrozen(cv));
scale = 5;
console.log(cv.length);
console.log(Object.keys(cv));
const slide = (): Slid => Object.freeze({ onFloor: false, floorNormal: null, hits: Object.freeze([]) });
const sl = slide();
console.log(sl.onFloor, sl.floorNormal, sl.hits.length, Object.isFrozen(sl.hits));
console.log(sl);
const hitOf = (d: number): Slid => Object.freeze({ onFloor: true, floorNormal: Object.freeze([0, 1, 0] as const), hits: Object.freeze([{ distance: d }]) });
console.log(hitOf(2.5));
let dt = 0.016;
let n = 0;
const tick: Tick = Object.freeze({ get dt() { return dt; }, get n() { return ++n; } });
console.log(tick.dt, tick.n, tick.n);
dt = 0.033;
console.log(tick.dt, tick);
const sealed: Tick = Object.seal({ get dt() { return dt * 2; }, n: 7 });
console.log(sealed.dt, sealed.n, sealed, Object.isSealed(sealed));
const ro: Readonly<Tick> = { get dt() { return 1; }, n: 2 };
console.log(ro.dt + ro.n, ro);

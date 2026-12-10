// Object.keys, for-in and JSON.stringify over values with accessor
// members: the keys list every member (an accessor is an own key whatever
// it holds); JSON calls each getter in key order, leaves out functions and
// a setter-only accessor, and a throwing getter's error propagates.
interface Knob { scale: number; label: string }
interface Box { readonly w: number; readonly h: number; nested: Knob }
interface Clock { readonly dt: number; readonly count: number; tick(): void }
let backing = 1;
const log: string[] = [];
const k: Knob = { get scale() { log.push("k.scale"); return backing; }, set scale(v: number) { backing = v; }, label: "a" };
const s: Knob = { set scale(v: number) { backing = v; }, label: "s" };
const p: Knob = { scale: 1, label: "p" };
console.log(Object.keys(k), Object.keys(s), Object.keys(p));
for (const key in k) console.log("key", key);
console.log(JSON.stringify(k));
console.log(JSON.stringify(s), JSON.stringify(p));
const b: Box = { get w() { log.push("b.w"); return 3; }, h: 4, nested: k };
console.log(JSON.stringify(b), Object.keys(b));
console.log(JSON.stringify({ wrap: k, n: 1 }));
console.log(JSON.stringify(b, null, 2));
const c: Clock = { get dt() { log.push("c.dt"); return 0.5; }, count: 2, tick() {} };
console.log(Object.keys(c), JSON.stringify(c));
const own = { side: 3, get area() { log.push("own.area"); return 12; } };
console.log(Object.keys(own), JSON.stringify(own));
console.log(log.join(" "));
const bad: Knob = { get scale(): number { throw new Error("boom"); }, label: "x" };
try { console.log(JSON.stringify(bad)); } catch (e) { console.log("threw", (e as Error).message); }
try { console.log(JSON.stringify({ outer: bad })); } catch (e) { console.log("threw nested", (e as Error).message); }

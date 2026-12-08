// Census item 11: Float64Array crossing into and out of dynamic code
// (Playweft bridge.ts:123,139). The array crosses BY REFERENCE, so a write
// on either side is seen on the other and `===` holds across the crossing;
// dynamic reads see the same doubles, and BYTES_PER_ELEMENT, byteLength,
// constructor and instanceof read as in Node.
const G = globalThis as any;

function writeBodies(pos: Float64Array, vel: Float64Array | null, dt: number): number {
  for (let i = 0; i < pos.length; i++) pos[i] = pos[i]! + (vel === null ? 0 : vel[i]!) * dt;
  return pos.length;
}
G.pw_step = writeBodies;

const pos = new Float64Array([0.1, 0.2, 1e300]);
const vel = new Float64Array([1, -1, 1e300]);
const holder: any = { pos, vel, n: 3 };

console.log(G.pw_step(holder.pos, holder.vel, 0.5), pos[0], pos[1], pos[2]);
console.log(G.pw_step(pos, null, 2), holder.pos[0] === pos[0], holder.pos[2]);
console.log(G.pw_step(new Float64Array(2), vel, 1));

// Identity and aliasing through the dynamic side.
let seen: Float64Array | null = null;
G.keep = (x: Float64Array, y: Float64Array | null): boolean => {
  seen = x;
  return x === y;
};
console.log(G.keep(pos, pos), G.keep(holder.pos, holder.vel), G.keep(pos, null), seen === pos);
G.ident = (x: Float64Array): Float64Array => x;
const back: Float64Array = G.ident(vel);
const back2: Float64Array = G.ident(holder.vel);
console.log(back === vel, back2 === vel, back2.length);

// Dynamic index writes and reads, including values f32 would round.
const d: any = new Float64Array(4);
d[0] = 0.1;
d[1] = 16777217;
d[2] = "2.5";
d[3] = -0;
d[7] = 99;
console.log(d[0], d[1], d[2], 1 / d[3], d[7], d.length);
const s: Float64Array = d;
console.log(s[0] === 0.1, s[1], s[2]);
s[1] = Number.MAX_VALUE;
console.log(d[1] === Number.MAX_VALUE, holder.pos === pos);

// NaN and Infinity round-trip through dynamic code.
d[0] = NaN;
d[1] = Infinity;
d[2] = -Infinity;
console.log(Number.isNaN(s[0]), s[1], s[2], String(d[0]));

// Properties read through `any`.
console.log(d.BYTES_PER_ELEMENT, d.byteLength, s.byteOffset, d.constructor === Float64Array, d.constructor.name);
console.log(d instanceof Float64Array, d instanceof Float32Array, holder.pos instanceof Float64Array);
const sub: any = s.subarray(1, 3);
console.log(sub.length, s.subarray(1, 3).byteOffset, sub.byteLength, sub[0] === s[1], s.subarray(1).buffer === s.buffer);

// Record fields and union arms holding a Float64Array.
type Frame = { name: string; data: Float64Array };
const frames: Frame[] = [{ name: "a", data: new Float64Array([1.5, 2.5]) }];
const viaAny: any = frames[0];
viaAny.data[0] = 3.25;
console.log(frames[0]!.data[0], viaAny.data.length, viaAny.data === frames[0]!.data);
const pick = (u: Float64Array | string): string => (typeof u === "string" ? u : "f64:" + u.length + ":" + u[0]);
console.log(pick(frames[0]!.data), pick("text"), G.keep(viaAny.data, frames[0]!.data));

// Returned from dynamic code into a typed slot.
G.make = (n: number): any => {
  const a = new Float64Array(n);
  for (let i = 0; i < n; i++) a[i] = i / 3;
  return a;
};
const made: Float64Array = G.make(3);
console.log(made.length, made[1], made[2], made instanceof Float64Array);

// Integrity levels (GH #382's rules, as Node v24 answers them for every
// typed array): freeze and seal of one with elements throw after making it
// non-extensible; without elements they succeed; the level is the array's.
const q = (label: string, x: any): void => {
  console.log(label, Object.isFrozen(x), Object.isSealed(x), Object.isExtensible(x));
};
const tryOp = (op: string, x: any): void => {
  try {
    const r: any = op === "freeze" ? Object.freeze(x) : op === "seal" ? Object.seal(x) : Object.preventExtensions(x);
    console.log(op, "returned the same array:", r === x);
  } catch (e) {
    console.log(op, "threw", (e as Error).name + ": " + (e as Error).message);
  }
};
const lock: any = new Float64Array([0.5, 1.5]);
q("f64 before", lock);
tryOp("freeze", lock);
q("f64 after freeze", lock);
tryOp("seal", lock);
lock[0] = 2.25;
console.log("f64 still writable:", lock[0]);
const lockEmpty: any = new Float64Array(0);
tryOp("freeze", lockEmpty);
q("f64 empty after freeze", lockEmpty);
const lockTyped = new Float64Array(3);
const lockDyn: any = lockTyped;
tryOp("preventExtensions", lockDyn);
q("f64 seen again", G.ident(lockTyped));

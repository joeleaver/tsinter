// Integrity levels of typed arrays held in dynamic values (GH #382), as
// Node v24 answers them: a typed array starts extensible; freeze and seal
// of one with elements throw a TypeError after making it non-extensible;
// a non-extensible one counts as sealed but is frozen only without
// elements; preventExtensions always works; a seal of one already sealed
// is returned unchanged. The level belongs to the array itself, so it is
// seen through every reference to it.
const G = globalThis as any;

const q = (label: string, x: any): void => {
  console.log(label, Object.isFrozen(x), Object.isSealed(x), Object.isExtensible(x));
};

G.apply = (op: string, x: any): void => {
  try {
    let r: any;
    if (op === "freeze") r = Object.freeze(x);
    else if (op === "seal") r = Object.seal(x);
    else r = Object.preventExtensions(x);
    console.log(op, "returned the same array:", r === x);
  } catch (e) {
    console.log(op, "threw", e instanceof TypeError, (e as Error).name + ": " + (e as Error).message);
  }
};

// Freeze and seal of a non-empty array throw, and leave it non-extensible.
const u8: any = new Uint8Array([1, 2, 3]);
q("u8 before", u8);
G.apply("freeze", u8);
q("u8 after freeze", u8);
G.apply("seal", u8);
q("u8 after seal", u8);
G.apply("freeze", u8);
u8[0] = 9;
console.log("u8 still writable:", u8[0]);

const f32: any = new Float32Array(2);
G.apply("seal", f32);
q("f32 after seal", f32);
G.apply("seal", f32);

const i32 = new Int32Array(4);
const di: any = i32;
G.apply("preventExtensions", di);
q("i32 after preventExtensions", di);
G.apply("seal", di);
G.apply("freeze", di);
q("i32 at the end", di);

// Zero length: nothing to make non-configurable, so every op works.
const empty: any = new Uint32Array(0);
q("empty before", empty);
G.apply("freeze", empty);
q("empty after freeze", empty);
const empty8: any = new Uint8Array(0);
G.apply("seal", empty8);
q("empty8 after seal", empty8);
const empty32: any = new Float32Array(0);
G.apply("preventExtensions", empty32);
q("empty32 after preventExtensions", empty32);

// A Buffer is a Uint8Array.
const buf: any = Buffer.from([7, 8]);
G.apply("freeze", buf);
q("buf after freeze", buf);

// Nested in a dynamic object, and the same array seen again from typed code.
const holder: any = { inner: { t: new Uint32Array([5, 6]) }, list: [new Uint8Array(1)] };
q("nested before", holder.inner.t);
G.apply("freeze", holder.inner.t);
q("nested after", holder.inner.t);
G.apply("preventExtensions", holder.list[0]);
q("in an array", holder.list[0]);
const back: Uint32Array = holder.inner.t;
const again: any = back;
q("crossed back and again", again);
q("a fresh one is extensible", new Uint32Array(2) as any);

// The holder itself is an ordinary object; freezing it is shallow.
q("holder", holder);
G.apply("freeze", holder);
q("holder after freeze", holder);
q("the array inside is unchanged", holder.list[0]);

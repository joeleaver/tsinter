// Integrity levels of typed Maps, Sets and typed arrays (SEMANTICS.md
// S156, typed-freeze PR 4), as Node v24 answers them. A Map or Set has no
// own property, so freeze, seal and preventExtensions all leave it
// non-extensible, sealed and frozen, and it still takes set/add/delete/
// clear. A typed array with elements cannot be frozen or sealed (Node
// throws, after making it non-extensible); without elements it can; after
// preventExtensions V8 answers it sealed but not frozen. A DataView has no
// elements. The level belongs to the value, so dynamic code sees the typed
// side's and the other way round.
export {};

const report = (label: string, ext: boolean, sealed: boolean, frozen: boolean): void => {
  console.log(label, "extensible:", ext, "sealed:", sealed, "frozen:", frozen);
};
const qm = (label: string, m: Map<string, number>): void => report(label, Object.isExtensible(m), Object.isSealed(m), Object.isFrozen(m));
const qs = (label: string, s: Set<number>): void => report(label, Object.isExtensible(s), Object.isSealed(s), Object.isFrozen(s));
const qu = (label: string, u: Uint8Array): void => report(label, Object.isExtensible(u), Object.isSealed(u), Object.isFrozen(u));
const qf = (label: string, f: Float64Array): void => report(label, Object.isExtensible(f), Object.isSealed(f), Object.isFrozen(f));
const qd = (label: string, d: DataView): void => report(label, Object.isExtensible(d), Object.isSealed(d), Object.isFrozen(d));
const qdyn = (label: string, x: unknown): void => report(label, Object.isExtensible(x), Object.isSealed(x), Object.isFrozen(x));

const attempt = (label: string, f: () => void): void => {
  try {
    f();
    console.log(label, "ok");
  } catch (e) {
    console.log(label, "threw", e instanceof TypeError, (e as Error).message);
  }
};

// Maps and Sets at each level; a frozen one still changes.
const plain = new Map<string, number>([["a", 1]]);
qm("map", plain);
const pe = new Map<string, number>();
console.log("preventExtensions returns the map:", Object.preventExtensions(pe) === pe);
qm("map after preventExtensions", pe);
const sealed = new Map<string, number>();
Object.seal(sealed);
qm("map after seal", sealed);
const frozen = new Map<string, number>([["a", 1]]);
console.log("freeze returns the map:", Object.freeze(frozen) === frozen);
qm("map after freeze", frozen);
frozen.set("b", 2);
frozen.set("a", 10);
console.log("frozen map:", frozen.size, frozen.get("a"), frozen.get("b"));
frozen.delete("a");
console.log("after delete:", [...frozen.keys()].join(","));
frozen.clear();
console.log("after clear:", frozen.size);
qm("map still frozen", frozen);

const set = new Set<number>([1]);
qs("set", set);
Object.freeze(set);
set.add(2);
set.add(3);
set.delete(1);
console.log("frozen set:", [...set].join(","));
qs("set after freeze", set);

// A non-empty typed array: freeze and seal throw, preventExtensions works.
const u8 = new Uint8Array([1, 2, 3]);
qu("u8", u8);
attempt("freeze u8", () => { Object.freeze(u8); });
qu("u8 after the throwing freeze", u8);
attempt("seal u8 (already non-extensible, so sealed)", () => { Object.seal(u8); });
attempt("freeze u8 again", () => { Object.freeze(u8); });
u8[0] = 9;
console.log("u8 still writable:", u8.join(","));

const fresh = new Uint8Array(2);
attempt("seal a fresh u8", () => { Object.seal(fresh); });
qu("fresh u8 after the throwing seal", fresh);

const f64 = new Float64Array([1.5, 2.5]);
console.log("preventExtensions returns the array:", Object.preventExtensions(f64) === f64);
qf("f64 after preventExtensions", f64);
f64[1] = 4.5;
const loose: any = f64;
loose[5] = 7;
console.log("f64 after an out-of-range write:", f64.length, f64[0], f64[1], loose[5]);
attempt("seal f64", () => { Object.seal(f64); });
attempt("freeze f64", () => { Object.freeze(f64); });

// Without elements: freeze and seal work.
const empty = new Uint8Array(0);
console.log("freeze returns the empty array:", Object.freeze(empty) === empty);
qu("empty u8 after freeze", empty);
const emptyF = new Float64Array(0);
Object.seal(emptyF);
qf("empty f64 after seal", emptyF);
const buf = Buffer.alloc(0);
Object.freeze(buf);
console.log("empty Buffer frozen:", Object.isFrozen(buf));
attempt("freeze a non-empty Buffer", () => { Object.freeze(Buffer.from("hi")); });

// A DataView has no elements.
const dv = new DataView(new Uint8Array(4).buffer);
qd("dataview", dv);
Object.freeze(dv);
qd("dataview after freeze", dv);
dv.setUint8(0, 5);
console.log("dataview still writes its bytes:", dv.getUint8(0));

// A subarray is its own view, with its own level.
const parent = new Uint8Array(4);
Object.preventExtensions(parent);
const sub = parent.subarray(1);
qu("subarray of a non-extensible array", sub);

// The level is the array's own, seen from dynamic code and back.
const shared = new Uint8Array(2);
Object.preventExtensions(shared);
qdyn("typed preventExtensions, seen dynamically", shared);
const emptyShared = new Uint8Array(0);
Object.freeze(emptyShared);
qdyn("typed freeze of an empty array, seen dynamically", emptyShared);
const other = new Float64Array(3);
const otherDyn: unknown = other;
Object.preventExtensions(otherDyn);
qf("dynamic preventExtensions, seen typed", other);
attempt("dynamic freeze", () => { Object.freeze(otherDyn); });

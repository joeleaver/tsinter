"use strict";
// SEMANTICS.md S160: Object.defineProperty's defaults and TypeErrors on
// index-signature records, in strict code.
function msg(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}
// Defaults: read-only, non-enumerable, non-configurable. A hidden key is
// left out of every walk but still read and tested by name.
const r: Record<string, number> = { a: 1 };
const same = Object.defineProperty(r, "hidden", { value: 7 });
console.log(same === r, r, Object.keys(r), JSON.stringify(r), r["hidden"], Object.hasOwn(r, "hidden"), Object.values(r), { ...r });
for (const k in r) console.log("in", k);
try {
  r["hidden"] = 8;
} catch (e) {
  console.log(msg(e));
}
try {
  delete r["hidden"];
} catch (e) {
  console.log(msg(e));
}
const attempt = (f: () => void): void => {
  try {
    f();
  } catch (e) {
    console.log(msg(e));
  }
};
attempt(() => Object.defineProperty(r, "hidden", { value: 9 }));
attempt(() => Object.defineProperty(r, "hidden", { enumerable: true }));
attempt(() => Object.defineProperty(r, "hidden", { configurable: true }));
attempt(() => Object.defineProperty(r, "hidden", { writable: true }));
Object.defineProperty(r, "hidden", { value: 7, writable: false });
console.log(r["hidden"]);
// An enumerable read-only key prints and throws on a write.
Object.defineProperty(r, "ro", { value: 2, enumerable: true });
try {
  r["ro"] = 3;
} catch (e) {
  console.log(msg(e));
}
console.log(r, Object.keys(r));
// Writable and configurable: later writes, redefinitions and deletes go
// through, and a key added again by assignment is a plain key.
const w: Record<string, number> = {};
Object.defineProperty(w, "x", { value: 1, writable: true, configurable: true });
w["x"] = 2;
console.log(w, Object.keys(w), w["x"]);
Object.defineProperty(w, "x", { enumerable: true });
console.log(w, Object.keys(w));
delete w["x"];
console.log(w, Object.hasOwn(w, "x"));
w["x"] = 5;
console.log(w, Object.keys(w));
// Redefining an assigned key keeps its place and changes its attributes.
const o: Record<string, string> = { p: "1", q: "2", s: "3" };
Object.defineProperty(o, "p", { value: "one", enumerable: false });
Object.defineProperty(o, "s", { value: "three" });
console.log(o, Object.keys(o), JSON.stringify(o), o["p"], o["s"]);
// Run-time keys, enumerable by the loop's own test.
const keys = ["k1", "k2", "k3"];
const rt: Record<string, number> = {};
for (let i = 0; i < keys.length; i++) Object.defineProperty(rt, keys[i]!, { value: i, enumerable: i !== 1 });
console.log(rt, Object.keys(rt), rt["k2"]);
// A value-less define of a new key holds undefined where the type admits it.
const opt: Record<string, number | undefined> = {};
Object.defineProperty(opt, "u", { enumerable: true });
console.log(opt, Object.keys(opt));
// Sealed and frozen records: no new keys; a sealed key's attributes are
// locked but its value stays writable; a frozen key takes only its own
// value again.
const sealed: Record<string, number> = { s: 1 };
Object.defineProperty(sealed, "t", { value: 2, writable: true, enumerable: false, configurable: true });
Object.seal(sealed);
sealed["t"] = 3;
sealed["s"] = 4;
attempt(() => {
  delete sealed["t"];
});
attempt(() => Object.defineProperty(sealed, "s", { enumerable: false }));
attempt(() => Object.defineProperty(sealed, "n", { value: 1 }));
Object.defineProperty(sealed, "s", { value: 5 });
console.log(sealed, Object.keys(sealed), sealed["t"], sealed["s"]);
const fz: Record<string, number> = { a: 1 };
Object.freeze(fz);
attempt(() => Object.defineProperty(fz, "a", { value: 2 }));
attempt(() => Object.defineProperty(fz, "a", { writable: true }));
attempt(() => Object.defineProperty(fz, "b", { value: 2 }));
const zero: Record<string, number> = {};
Object.defineProperty(zero, "z", { value: 0 });
attempt(() => Object.defineProperty(zero, "z", { value: -0 }));
Object.defineProperty(fz, "a", { value: 1, enumerable: true });
console.log(fz, Object.isFrozen(fz));
// NaN is SameValue to itself.
const nan: Record<string, number> = {};
Object.defineProperty(nan, "n", { value: NaN });
Object.defineProperty(nan, "n", { value: NaN });
try {
  Object.defineProperty(nan, "n", { value: 0 });
} catch (e) {
  console.log(msg(e));
}
console.log(nan["n"]);

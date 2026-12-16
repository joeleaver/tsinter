// GH #604 (review): an object key converts through ToPropertyKey —
// ToPrimitive with the string hint (toString, then valueOf), and a symbol
// answer is that symbol's own key — for `delete o[k]`,
// Object.defineProperty and Object.getOwnPropertyDescriptor alike.
export {};

const tag = Symbol("tag");
const log: string[] = [];

// toString answers a symbol: the symbol key.
const viaStr: any = { toString() { log.push("viaStr.toString"); return tag; } };
// toString answers an object, so valueOf runs and answers a symbol.
const viaVal: any = {
  toString() { log.push("viaVal.toString"); return {}; },
  valueOf() { log.push("viaVal.valueOf"); return tag; },
};
// toString answers a string, so valueOf never runs.
const strFirst: any = {
  toString() { log.push("strFirst.toString"); return "a"; },
  valueOf() { log.push("strFirst.valueOf"); return tag; },
};
// toString answers a number: ToString of it.
const num: any = { toString() { log.push("num.toString"); return 1; } };

const o: any = { a: 1, b: 2 };
o["1"] = "one";
o[tag] = 5;
console.log(delete o[viaStr], o, tag in o);
o[tag] = 6;
console.log(delete o[viaVal], o, tag in o);
console.log(delete o[strFirst], o);
console.log(delete o[num], o);
console.log(log.join(" "));
log.length = 0;

const p: any = {};
Object.defineProperty(p, viaStr, { value: 7, enumerable: true, configurable: true });
console.log(p[tag], Object.getOwnPropertySymbols(p).length, p);
console.log(Object.getOwnPropertyDescriptor(p, viaVal));
console.log(Object.getOwnPropertyDescriptor(p, strFirst));
Object.defineProperty(p, viaVal, { value: 8, writable: true, enumerable: true, configurable: true });
console.log(Object.getOwnPropertyDescriptor(p, viaStr));
console.log(delete p[viaVal], p, Object.getOwnPropertySymbols(p).length);
console.log(log.join(" "));
log.length = 0;

// A key whose toString and valueOf both answer objects is a TypeError,
// raised before anything is deleted.
const bad: any = { toString() { return {}; }, valueOf() { return {}; } };
const q: any = { a: 1 };
try {
  delete q[bad];
} catch (e) {
  console.log("threw", e instanceof TypeError, (e as Error).message, q);
}
// ToString of a symbol answer is still a TypeError where a string is
// wanted.
try {
  console.log(`${viaStr}`);
} catch (e) {
  console.log("threw", e instanceof TypeError, (e as Error).message);
}
try {
  console.log(String(viaVal));
} catch (e) {
  console.log("threw", e instanceof TypeError, (e as Error).message);
}
console.log(log.join(" "));

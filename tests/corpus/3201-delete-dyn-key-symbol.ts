// GH #604: a symbol held in an `any` key is its own property key (SEMANTICS.md
// S016's symbol-keys amendment) for `delete o[k]`, Object.defineProperty and
// Object.getOwnPropertyDescriptor; a string key in the same program still
// deletes by name.
export {};

const tag = Symbol("tag");
const other = Symbol("other");
const o: any = { a: 1 };
o[tag] = 2;
o[other] = 3;
const ks: any = tag;
const ka: any = "a";
console.log(o);
console.log(delete o[ks], o, tag in o, other in o);
console.log(delete o[ks], o);
console.log(delete o[ka], o);

const p: any = {};
const ko: any = other;
Object.defineProperty(p, ko, { value: 7, enumerable: true, configurable: true });
console.log(p[other], Object.getOwnPropertyDescriptor(p, ko));
console.log(delete p[ko], Object.getOwnPropertySymbols(p).length, p);

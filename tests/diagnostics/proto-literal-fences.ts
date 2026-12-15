// Prototype-literal methods (SEMANTICS.md S161): what version 1 refuses by
// name at build time. The literal's methods are only ever called on a
// record; reading one as a value, asking for the prototype, calling with
// another `this`, walking the record with for-in (it would list the
// literal's enumerable methods), an `in` test with a run-time key, an
// optional call, and setPrototypeOf's result used as a value.
interface Data { a: number }
interface Thing {
  readonly a: number;
  get(): number;
  add(n: number): number;
}

const THING = Object.freeze({
  get(this: Thing): number {
    return this.a;
  },
  add(this: Thing, n: number): number {
    return this.a + n;
  },
});

const d: Data = { a: 1 };
Object.setPrototypeOf(d, THING);
const t = d as Thing;
console.log(t.get(), t.add(2));

const f = t.get; // method extraction
console.log(t.add === t.add); // method identity
console.log(typeof t["get"]); // element read of a method
console.log(Object.getPrototypeOf(t) !== null); // the prototype itself
console.log(t.add.call({ a: 5 } as Thing, 1)); // another `this`
const bound = t.get.bind(t);
for (const k in t) console.log(k); // for-in
const key: string = process.argv.length > 99 ? "a" : "get";
console.log(key in t); // run-time key
const maybe: Thing | undefined = process.argv.length > 99 ? undefined : t;
console.log(maybe?.get()); // optional call
const r = Object.setPrototypeOf({ a: 2 } as Data, THING); // result as a value
console.log(f, bound, r);

// Element reads whose key may spell a method name: a const, a union of
// literals, and a second literal whose records share Thing's data shape.
const k = "add";
console.log(typeof t[k]); // a const key
const which: "a" | "get" = process.argv.length > 99 ? "a" : "get";
console.log(t[which]); // a union key with a method arm
interface Other {
  readonly a: number;
  peek(): number;
}
const OTHER = Object.freeze({
  peek(this: Other): number {
    return this.a;
  },
});
const e: Data = { a: 3 };
Object.setPrototypeOf(e, OTHER);
const o = e as Other;
console.log(o.peek(), typeof o["peek"]); // the second literal's method

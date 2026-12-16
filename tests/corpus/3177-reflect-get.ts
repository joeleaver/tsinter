// Reflect.get(target, key) reads as target[key] does: an element, length,
// a symbol-keyed member, through a typed array or a dynamic value. A
// target that is not an object throws Node's TypeError, after both
// arguments have been evaluated. A user symbol read off a value that does
// not own it (a plain array, a number, a string) is undefined, with or
// without optional chaining.
const HELD = Symbol("held layers");
const OTHER = Symbol("other");
const g: string[] = ["b", "c"];
Object.defineProperty(g, HELD, { value: 7 });
console.log(Reflect.get(g, 0), Reflect.get(g, "1"), Reflect.get(g, "length"), Reflect.get(g, HELD), Reflect.get(g, OTHER));
const t: [number, string] = [1, "one"];
console.log(Reflect.get(t, 1), Reflect.get(t, 5), Reflect.get(t, "length"));
const o: any = { x: 1 };
o[HELD] = 4;
console.log(Reflect.get(o, "x"), Reflect.get(o, HELD), Reflect.get(o, "y"), Reflect.get(o, OTHER));
const nested: number[][] = [[1], [2]];
console.log(Reflect.get(nested, 1), Reflect.get(nested, "2"));

let calls = 0;
const key = (): symbol => { calls++; return HELD; };
const primitives: any[] = [1, null, undefined, "s", true];
for (const v of primitives) {
  try {
    Reflect.get(v, key());
    console.log("read");
  } catch (e) {
    console.log((e as Error).name, (e as Error).message, calls);
  }
}

const plain: any = ["p"];
const num: any = 5;
const str: any = "abc";
console.log(plain[HELD], plain?.[HELD], num[HELD], num?.[HELD], str[HELD], Reflect.get(plain, HELD));
console.log(typeof plain[OTHER], Reflect.get(Object.freeze(["q"]), HELD));
const maybe: any = Math.random() < 2 ? undefined : plain;
console.log(maybe?.[HELD]);

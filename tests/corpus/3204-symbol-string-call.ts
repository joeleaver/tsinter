// GH #600: String(x) of a symbol held in a dynamic value is its descriptive
// text — called directly, as a callback (xs.map(String)), held as a value,
// and over a caught throw — while every other ToString of a symbol is
// Node's "Cannot convert a Symbol value to a string" TypeError: a template
// literal, `+` with a string, `+=`, join, an array's toString, sort's
// default comparator, and an object whose toString or valueOf answers one.
export {};

function show(label: string, f: () => unknown): void {
  try {
    console.log(label, f());
  } catch (e: any) {
    console.log(label, `${e.name}: ${e.message}`);
  }
}

const b: any = Symbol("b");
const anon: any = Symbol();
const xs: any[] = [b, anon];

show("String", () => String(b));
show("String anon", () => String(anon));
show("String elem", () => String(xs[0]));
show("map(String)", () => xs.map(String));
// String read as a dynamic value's constructor, called and called back.
const str: any = "s";
const Ctor: any = str.constructor;
const dynXs: any = [anon, b];
show("ctor call", () => Ctor(b));
show("ctor map", () => dynXs.map(Ctor));
try {
  throw b;
} catch (e) {
  console.log("String(caught)", String(e));
  try {
    console.log(`${e}`);
  } catch (e2: any) {
    console.log("template(caught)", e2.message);
  }
}

show("template", () => `<${b}>`);
show("str + sym", () => "p" + b);
show("sym + str", () => b + "q");
show("empty + sym", () => "" + xs[1]);
let acc = "acc";
try {
  acc += b;
} catch (e: any) {
  console.log("+=", e.message);
}
console.log("acc after", acc);
show("join", () => xs.join());
show("join nested", () => [1, [b]].join("-"));
show("toString", () => xs.toString());
show("sort one", () => [b].sort().length);
show("sort two", () => [b, anon].sort());
const viaStr: any = { toString() { return b; } };
const viaVal: any = { toString() { return {}; }, valueOf() { return anon; } };
show("String(viaStr)", () => String(viaStr));

// Symbol.prototype.toString is the descriptive string too, and
// description is never a ToString; other receivers keep their own.
show("sym.toString()", () => b.toString());
show("anon.toString()", () => anon.toString());
show("elem.toString()", () => xs[0].toString());
show("sym.toString().length", () => b.toString().length);
show("description", () => b.description);
show("anon description", () => anon.description);
const nAny: any = 255;
const uAny: any = { toString() { return "U"; } };
show("num.toString()", () => nAny.toString());
show("user.toString()", () => uAny.toString());
show("arr.toString()", () => dynXs.toString());
show("template viaVal", () => `${viaVal}`);

// A symbol index is a property key, never ToString's TypeError.
const o: any = { a: 1 };
o[b] = 5;
show("o[sym]", () => o[b]);
show("o", () => o);

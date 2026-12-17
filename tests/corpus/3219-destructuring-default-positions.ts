// GH #644 follow-up: object rest beside a computed key or a non-literal
// default (any source kind), the name a default gives an anonymous function,
// the error text for a null or undefined source, and suspending defaults.
export {};

const id = (x: any): any => x;
const none = (): any => undefined;
const sym = Symbol("s");
const src: any = { a: 1, b: 2, c: 3 };

// A rest beside a key known only at run time.
function omit(obj: any, key: any): any { const { [key]: _, ...rest } = obj; return rest; }
function omitUnion(obj: any, key: string | number): any { const { [key]: v, ...rest } = obj; return [v, rest]; }
function omitOr(obj: any, key: any): any { const { [key]: v = none(), ...rest } = obj; return [v, rest]; }
console.log(omit({ a: 1, b: 2 }, "a"), omit({ "1": 1, b: 2 }, 1), omit([1, 2, 3], 1), omit("abc", 0));
console.log(omitUnion({ a: 1, b: 2 }, "a"), omitUnion([7, 8], 1));
console.log(omitOr({ true: 1, b: 2 }, true), omitOr({ null: 1, b: 2 }, null), omitOr(src, "z"));
let conversions = 0;
const keyed: any = { toString() { conversions++; return "b"; } };
const { [keyed]: viaObject, ...withoutB } = src; console.log(viaObject, withoutB, conversions);
const plainKey: any = {};
const { [plainKey]: viaPlain, ...withoutPlain } = { "[object Object]": 1, b: 2 } as any; console.log(viaPlain, withoutPlain);
const badKey: any = { toString() { throw new Error("boom"); } };
try { const { [badKey]: never, ...r } = src; console.log(never, r); } catch (e) { console.log((e as Error).message); }

// Symbol-keyed members: copied by a rest, excluded by a symbol key.
const withSym: any = { a: 1, b: 3 }; withSym[sym] = 2;
const symKey: any = sym;
const { [symKey]: bySym, ...withoutSym } = withSym; console.log(bySym, withoutSym);
const { a: symA = none(), ...keepsSym } = withSym; console.log(symA, keepsSym, keepsSym[sym], Object.keys(keepsSym));

// A rest over every kind of source, beside a default that is not a literal.
function split(o: any, z: any): any { const { length = z, ...r } = o; return [length, r]; }
const fnSource: any = function (p: any, q: any) { return [p, q]; }; fnSource.x = 1;
console.log(split([1, 2], 3), split("hey", 3), split(5, 3), split(true, 3), split({ a: 1 }, 3), split(fnSource, 3));
const live: any = { a: 1, get b(): any { console.log("get b"); return 2; }, get c(): any { console.log("get c"); return 3; } };
const { b: liveB = none(), ...liveRest } = live; console.log(liveB, liveRest);
function params({ a = none(), ...r }: any): void { console.log(a, r); }
params([1]); params("xy"); params(src);
for (const { [id("a")]: q, ...r } of [src, [1]] as any[]) console.log(q, r);

// Names: the binding's, the assignment target's, or none.
const show = (f: any): void => console.log(JSON.stringify(f.name), f);
const empty: any = {};
const emptyList: any = [];
{ const { h = () => {} }: any = {}; show(h); }
{ const { h = () => {} }: { h?: unknown } = {}; show(h); }
{ const { h = () => {} }: { h?: any } = {}; show(h); }
{ const { a: x = function () {} }: any = {}; show(x); }
{ const { h = (() => {}) }: any = {}; show(h); }
{ const { h = async () => {} }: any = {}; show(h); }
{ const { h = function own() {} }: any = {}; show(h); }
{ const { h = empty.q ? () => {} : () => {} }: any = {}; show(h); }
{ const { a: { b = () => {} } = {} }: any = {}; show(b); }
{ const [c = () => {}]: any = []; show(c); }
{ const [c = () => {}]: unknown[] = []; show(c); }
function param(p: any = () => {}): void { show(p); } param();
function paramPattern({ p = () => {} }: any = {}, [q = () => {}]: any = []): void { show(p); show(q); } paramPattern();
for (const { h = () => {} } of [{}] as any[]) show(h);
let target: any; let shorthand: any;
({ shorthand = () => {} } = empty); show(shorthand);
({ s: target = () => {} } = empty); show(target);
[target = () => {}] = emptyList; show(target);
({ s: (target) = () => {} } = empty); show(target);

// Null and undefined sources: the first property decides the text.
const attempt = (label: string, f: () => void): void => {
  try { f(); console.log(label, "ok"); } catch (e) { console.log(label, (e as Error).message); }
};
const nil: any = null;
const undef: any = undefined;
const holder: any = { p: null };
const giveNull = (): any => null;
let a: any; let b: any; let x: any;
attempt("assign", () => { ({ a } = nil); });
attempt("assign default", () => { ({ a = 1 } = nil); });
attempt("assign renamed default", () => { ({ a: x = 1 } = undef); });
attempt("assign later default", () => { ({ b, a = 1 } = nil); });
attempt("assign first default", () => { ({ a = 1, b } = nil); });
attempt("assign empty", () => { ({} = nil); });
attempt("assign computed", () => { ({ [id("a")]: x = 1 } = nil); });
attempt("assign member", () => { ({ a } = holder.p); });
attempt("assign call", () => { ({ a } = giveNull()); });
attempt("assign call default", () => { ({ a = 1 } = giveNull()); });
attempt("assign call empty", () => { ({} = giveNull()); });
attempt("assign chain", () => { ({ a } = { b } = nil); });
attempt("declare", () => { const { a } = nil; console.log(a); });
attempt("declare default", () => { const { a = none() } = nil; console.log(a); });
attempt("declare call", () => { const { a } = giveNull(); console.log(a); });
attempt("declare rest", () => { const { [id("a")]: q, ...r } = undef; console.log(q, r); });
attempt("param", () => { (({ a }: any) => { console.log(a); })(nil); });
attempt("param default", () => { (({ a = none() }: any) => { console.log(a); })(undef); });

// A default that awaits or yields runs only when the value is missing.
const later = async (): Promise<any> => { console.log("later"); return 7; };
async function awaits(s: { a: unknown }, l: [unknown]): Promise<void> {
  const { a = await later() } = s;
  const [c = await later()] = l;
  let d: unknown;
  ({ a: d = await later() } = s);
  console.log(a, c, d);
}
function* yields(s: { a: unknown }): Generator<unknown, void, unknown> {
  const { a = yield 1 } = s;
  console.log("got", a);
}
for (const v of yields({ a: 4 })) console.log("yielded", v);
for (const v of yields({ a: undefined })) console.log("yielded", v);
awaits({ a: 1 }, [2]).then(() => awaits({ a: undefined }, [undefined]));

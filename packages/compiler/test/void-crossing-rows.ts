/* Containers of a `() => void` function's result (SEMANTICS.md S083,
 * types/void-slot.ts) in the places void-place-rows.ts's tables do not
 * reach: empty and sparse ones, whole containers seen by dynamic code,
 * JSON, casts from dynamic data, and `void | T` narrowed. Each runs against
 * Node on both lanes by wasm-void-place-matrix.test.ts; a row of STOP_ROWS
 * ends at a named stop after printing `before`. */
const PRE = `const g: () => void = () => 5; const n: () => void = () => {}; const obj = { n: 1 }; const go: () => void = () => obj;
const pr = (): Promise<number> => new Promise((res) => setTimeout(() => { console.log("p"); res(1); }, 5)); const gp: () => void = () => pr();
console.log(typeof g());
`;
const row = (name: string, body: string): readonly [string, string] => [name, `${PRE}${body}\nexport {};\n`];

export const CROSSING_ROWS: readonly (readonly [string, string])[] = [
  // Nothing in the place, or a place that is not there.
  row("an empty array", "const a: void[] = []; console.log(a, a.length, a[0], a.pop(), a.at(-1)); a.push(g()); console.log(a, a[1], a.at(-1), a.pop(), a.length);"),
  row("a sparse array", "const h: void[] = new Array(2); console.log(h, h[0], h.length); h[1] = g(); console.log(h, h[1]); const s = [, undefined]; console.log(s.length, s[0]);"),
  row("a missing Map key", 'const m = new Map<string, void>(); console.log(m.get("k"), m.size, m); m.set("k", g()); console.log(m.get("k"), m.get("z"), m.has("k")); m.delete("k"); console.log(m.get("k"));'),
  row("an empty Set, and values that are the same", "const s = new Set<void>(); console.log(s, s.size, s.has(undefined)); s.add(g()); s.add(g()); s.add(n()); s.add(go()); s.add(go()); console.log(s, s.size, s.has(undefined), s.has(g()));"),
  row("a missing optional field", 'const o: { r?: void } = {}; console.log(o, o.r, "r" in o); o.r = g(); console.log(o, o.r, "r" in o);'),

  // The container's own operations.
  row("array methods", "const x = [g(), g(), n()]; console.log(x.length, x.map((v) => typeof v), x.includes(undefined), x.indexOf(undefined), x.filter((v) => v === undefined).length, x.slice(1), x.concat([undefined])); for (const v of x) console.log(v); x.forEach((v, i) => console.log(v, i));"),
  row("Map iteration", 'const m = new Map<string, void>([["a", g()], ["b", n()]]); for (const [k, v] of m) console.log(k, v); console.log([...m.values()], [...m]); m.forEach((v, k) => console.log(k, typeof v));'),
  row("Object.values and entries", "const o = { a: g(), b: n() }; console.log(Object.keys(o), Object.values(o), Object.entries(o));"),
  row("a default in a pattern", "const [p = 3, q] = [g(), 1]; console.log(p, q); const { z = 9 } = { z: g() }; console.log(z); const { y = 9 } = { y: n() }; console.log(y);"),
  row("the same object in and out", "const o = { r: go() }; const a = [go()]; console.log(o.r === go(), a[0] === o.r, o.r === g()); obj.n = 2; console.log(o, a);"),
  row("a frozen container", "const o = Object.freeze({ r: g(), u: undefined }); console.log(o, o.r, Object.isFrozen(o), JSON.stringify(o)); const a = Object.freeze([g()]); console.log(a, a[0], a.length);"),
  row("a callback parameter", "const f = (cb: (v: void) => void) => { cb(g()); }; f((v) => console.log(v, [v], { v }));"),
  row("a generic wrapper", 'const wrap = <T>(v: T): { v: T }[] => [{ v }]; console.log(wrap(g())[0]!.v, wrap("s")[0]!.v, wrap(gp).length); class S<T> { items: T[] = []; add(t: T): this { this.items.push(t); return this; } } console.log(new S<void>().add(g()).items, new S<number>().add(1).items);'),
  row("a throwing void function", 'const bad: () => void = () => { throw new Error("x"); }; try { const o = { r: bad() }; console.log(o); } catch (e) { console.log((e as Error).message); } const late: () => void = async () => { throw new Error("y"); }; const o = { r: late() }; try { await o.r; } catch (e) { console.log((e as Error).message); }'),
  row("each element awaited", 'const a = [gp(), g(), n(), gp()]; for (const v of a) await v; console.log("a"); for await (const v of [1]) console.log(v);'),

  // Seen by dynamic code.
  row("passed to any", 'const o = { r: g(), z: 1 }; const u: any = o; console.log(u.r, u.r + 1, JSON.stringify(u), Object.keys(u)); const w: unknown = o; console.log(w, w === o); u.r = "s"; console.log(typeof o.r, o.r); u.r = undefined; console.log(o.r === undefined, o);'),
  row("an array passed to any", "const a = [g(), n()]; const u: any = a; console.log(u, u[0], u[1], u.length); const t: unknown = a; console.log(t, t === a);"),
  row("a class instance passed to any", "class K { r: void = g(); u: undefined = undefined; s = 1; } const k = new K(); const u: any = k; console.log(u.r, u.u, k); u.r = 6; console.log(k.r);"),
  row("undefined fields beside it", 'const o = { p: undefined, q: 1 }; const u: unknown = o; console.log(o, u, JSON.stringify(o), "p" in o); const c = [{ a: 1 }, { a: 1, b: 2 }]; console.log(c, JSON.stringify(c)); const e: { a?: string; b: undefined } = { b: undefined }; console.log(e, { ...e, a: "x" });'),
  row("JSON.stringify", "console.log(JSON.stringify({ r: g() }), JSON.stringify([g(), n()]), JSON.stringify({ r: n(), q: 1 }), JSON.stringify({ a: { r: go() } }, null, 2)); console.log(\"%j\", { r: g(), s: undefined });"),

  // Dynamic data cast to a type with such a place.
  row("parsed data with a missing undefined field", `const v = JSON.parse('{"b":1}') as { a: undefined; b: number }; console.log(v.b, v.a, v);`),
  row("parsed data with another value there", `const v = JSON.parse('{"a":7,"b":1}') as { a: undefined; b: number }; console.log(v.b, v.a, typeof v.a, v.a === undefined);`),
  row("parsed data with a void field", `const v = JSON.parse('{"a":null,"b":[{"c":"s"}]}') as { a: void; b: { c: void }[] }; console.log(v.a, v.b[0]!.c, v.b.length); await v.a; console.log("a");`),
  row("an any value cast back", "const o = { a: undefined, b: 1 }; const u: any = o; const back = u as { a: undefined; b: number }; back.b = 2; console.log(o.b, back.a, back === o);"),
  row("a promise in an unknown value cast", 'const u: unknown = { r: pr() }; const o = u as { r: undefined }; await o.r; console.log("a");'),

  // `void | T`.
  row("a union read and narrowed", 'const f = (k: number): void | number => (k > 1 ? g() : 3); console.log(f(2), f(1)); const x = f(1); if (x !== undefined) console.log(x + 1); if (typeof x === "number") console.log(x * 2); let s: void | string = g(); s = "abc"; if (typeof s === "string") console.log(s.length); s = undefined; console.log(s);'),
  row("a union tested for truth", 'const f = (x: void | { n: number }) => { if (x) console.log(x.n); else console.log("none"); }; f({ n: 2 }); f(undefined);'),
  row("a union awaited", 'const x: void | number = 3; console.log(await x); const z: void | number = gp(); await z; const w: void | Promise<void> = gp(); await w; console.log("a");'),
  row("a union with a field of its own", "type R = { ok: true; v: number } | { ok: false; e?: undefined }; const mk = (b: boolean): R => (b ? { ok: true, v: 1 } : { ok: false }); console.log(mk(true), mk(false));"),
  row("a then callback", 'await Promise.resolve(1).then((): void | PromiseLike<void> => g()); console.log("b"); await Promise.resolve(1).then((x): void | PromiseLike<void> => { if (x > 0) return gp(); return g(); }); console.log("c");'),
  row("an optional place nothing reads", 'const o: { r: number | undefined } = { r: n() as undefined }; console.log(o.r); const q: { r: string | undefined } = { r: "s" }; console.log(q);'),

  // #806's programs.
  row("#806: a string key", "const o = { r: gp() }; if (o['r'] !== undefined) { console.log('in'); await o['r']; } console.log('a');"),
  row("#806: a constant key", "const k = 'r' as const; const o = { r: gp() }; if (o[k] !== undefined) { console.log('in'); await o[k]; } console.log('a');"),
  row("#806: through a wider type", "const box = { r: gp() }; const b: { r: void | number } = box; if (b['r'] !== undefined) { console.log('in'); await b['r']; } console.log('a');"),
  row("#806: a record cast", "const o = { r: gp() } as { r: undefined }; await o.r; console.log('a');"),
  row("#806: an array cast", "const a = [gp()] as undefined[]; await a[0]; console.log('a');"),
  row("#806: a tuple cast", "const t = [1, gp()] as [number, undefined]; await t[1]; console.log('a');"),
  row("#806: a variable cast", "const o = { r: gp() }; const b = o as { r: undefined }; await b.r; console.log('a');"),
  row("#806: a variable cast through unknown", "const o = { r: gp() }; const b = o as unknown as { r: undefined }; await b.r; console.log('a');"),
];

const NARROWED = /and read as another of its types is not supported yet \(SEMANTICS\.md S083\)/;
const NO_ROOM = /a '\(\) => void' function's result kept in a union, where the function returned a value that a '.*' does not hold, is not supported yet/;
export const STOP_ROWS: readonly { name: string; src: string; text: RegExp; before: string }[] = [
  { name: "narrowed to the other type", text: NARROWED, before: "number\nin\n", src: row("", 'const f = (): void | string => g(); const x = f(); if (x !== undefined) { console.log("in"); console.log(x.length); }')[1] },
  { name: "narrowed in a field", text: NARROWED, before: "number\nin\n", src: row("", 'const o: { r: void | string } = { r: g() }; if (o.r !== undefined) { console.log("in"); const s: string = o.r; console.log(s); }')[1] },
  { name: "into an optional string", text: NO_ROOM, before: "number\n", src: row("", "const o: { r: string | undefined } = { r: g() as undefined }; console.log(o.r);")[1] },
  { name: "a container cast to an optional number", text: NO_ROOM, before: "number\n", src: row("", 'const s: () => void = () => "s"; const o = { r: s() } as { r: undefined }; const p: { r: number | undefined } = { r: o.r }; console.log(p.r);')[1] },
];

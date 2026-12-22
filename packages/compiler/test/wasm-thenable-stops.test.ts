/* Objects whose `then` their static type hides, at every place a promise is
 * resolved with a value (SEMANTICS.md S083): Node calls the `then`; this
 * tier ends the program by name (thenables/settle-points.ts,
 * given-value.ts), and never settles with the object itself. Programs where
 * the same slots hold objects without a `then` are corpus 3231's. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { runWasm, runWasmToTrap } from "./wasm-host.js";

let scratch: string;
beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), "tsinter-thenable-stops-"));
  await writeFile(join(scratch, "package.json"), '{"type":"module"}\n');
});
afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const PRELUDE = `
class Base { n = 1; }
class Query extends Base { then(done: (v: Base) => void): void { console.log("then"); done(new Base()); } }
const pick = (query: boolean): Base => query ? new Query() : new Base();
const b = pick(true);
const after = () => { console.log("after"); };
console.log("start");
`;

async function stops(id: string, body: string): Promise<string> {
  const entry = join(scratch, `${id}.ts`);
  await writeFile(entry, `${PRELUDE}${body}\nexport {};\n`);
  const res = await compile(entry, { outPath: join(scratch, `${id}.wasm`), outDir: scratch, backend: "wasm" });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  const run = await runWasmToTrap(res.binaryPath);
  expect(run.stdout).toBe("start\n");
  return run.stderr;
}

const HIDDEN = "resolving a promise with a 'Query' held as 'Base', an object with a 'then' method not typed PromiseLike, is not supported yet";
const GIVEN = "resolving a promise with a 'Query' a callback returned, an object with a 'then' method not typed PromiseLike, is not supported yet";

test.each([
  ["await", "(async () => { await b; after(); })();", HIDDEN],
  ["async-return", "(async (): Promise<Base> => b)().then(after);", HIDDEN],
  ["promise-resolve", "Promise.resolve(b).then(after);", HIDDEN],
  ["executor", "new Promise<Base>((resolve) => { resolve(b); }).then(after);", HIDDEN],
  ["with-resolvers", "const w = Promise.withResolvers<Base>(); w.promise.then(after); w.resolve(b);", HIDDEN],
  ["then-callback", "Promise.resolve(1).then(() => b).then(after);", HIDDEN],
  ["promise-try", "Promise.try(() => b).then(after);", HIDDEN],
  ["finally-callback", "Promise.resolve(1).finally(() => b).then(after);", GIVEN],
  ["void-callback", "const f: () => void = () => b; (async () => { await f(); after(); })();", GIVEN],
])("an instance whose class hides its then from the slot: %s", async (id, body, message) => {
  expect(await stops(id, body)).toContain(message);
});

test("an instance of a class with a then, returned through a () => void", async () => {
  expect(await stops("void-instance", "const q = new Query(); const f: () => void = () => q; (async () => { await f(); after(); })();")).toContain(GIVEN);
});

test("a then found under an index signature", async () => {
  const body = 'const run = async (m: Record<string, () => void>) => { await m; after(); }; void run({ then: () => { console.log("then"); } });';
  expect(await stops("indexed", body)).toContain("resolving a promise with a '{ [key: string]: () => void }', an object with a 'then' method not typed PromiseLike, is not supported yet");
});

/* A copy that lost its `then` (thenables/copy-origins.ts): `p` is the
 * thenable itself in JavaScript. (It is a parameter: S125 refuses most
 * copies a variable keeps.) */
const COPY = `
interface P { n: number }
const o = { n: 1, m: 2, then(done: (x: number) => void): void { console.log("then"); done(5); } };
const wait = async (x: P) => { await x; after(); };
`;
const LOST = "resolving a promise with a copy of an object with a 'then' method, held as '{ n: number }', is not supported yet";
const LOST_GIVEN = "resolving a promise with a copy of an object with a 'then' method, a '{ n: number }' a callback returned, is not supported yet";

test.each([
  ["await", "void wait(p);", LOST],
  ["async-return", "(async (): Promise<P> => p)().then(after);", LOST],
  ["executor", "new Promise<P>((resolve) => { resolve(p); }).then(after);", LOST],
  ["with-resolvers", "const w = Promise.withResolvers<P>(); w.promise.then(after); w.resolve(p);", LOST],
  ["then-callback", "Promise.resolve(1).then(() => p).then(after);", LOST],
  ["catch-callback", "(async (): Promise<P> => { throw new Error('x'); })().catch(() => p).then(after);", LOST],
  ["promise-try", "Promise.try(() => p).then(after);", LOST],
  ["finally-callback", "Promise.resolve(1).finally(() => p).then(after);", LOST_GIVEN],
  ["void-callback", "const f: () => void = () => p; (async () => { await f(); after(); })();", LOST_GIVEN],
  ["union-slot", "const maybe = (b: boolean): P | undefined => b ? o : undefined; (async () => { await maybe(true); after(); })();", "held as '{ n: number } | undefined'"],
])("a copy that lost its then, resolved through: %s", async (id, body, message) => {
  expect(await stops(`lost-${id}`, `${COPY}const use = (p: P): void => { ${body} }; use(o);`)).toContain(message);
});

test.each([
  ["copy-of-copy", "const first = (x: { n: number; m: number }) => { void wait(x); }; first(o);"],
  ["nested-field", "const box: { p: P } = { p: o }; const boxed = { p: o }; const b2: { p: P } = boxed; void wait(b2.p);"],
  ["array-element", "const os = [o]; const ps: P[] = os; void wait(ps[0]);"],
  ["closure", "const hold = (x: P) => () => x; const get = hold(o); void wait(get());"],
  ["generic", "class Cell<T> { constructor(public value: T) {} } const use = (p: P) => { const cell = new Cell<P>(p); void wait(cell.value); }; use(o);"],
  ["container", "const use = (p: P) => { const m = new Map<string, P>(); m.set('a', p); const got = m.get('a'); if (got) void wait(got); }; use(o);"],
  ["class-instance", "class Task { n = 1; then(done: (x: number) => void): void { done(5); } } void wait(new Task());"],
  ["optional-held", "const held = (f: boolean): { n: number; then?: () => void } => f ? { n: 1, then: () => {} } : { n: 1 }; void wait(held(true));"],
  ["static-then", "class S { static n = 3; static then(done: (x: number) => void): void { done(5); } } const q: P = S; void wait(q);"],
  ["cast-literal", "void wait({ n: 1, then(done: (x: number) => void): void { done(5); } } as P);"],
])("a lost then is the object's, not its type's: %s", async (id, body) => {
  expect(await stops(`mark-${id}`, COPY + body)).toContain(LOST);
});

test("a class instance copied from a thenable literal", async () => {
  const body = "class Point { constructor(public n: number) {} } (async (x: Point) => { await x; after(); })(o);";
  expect(await stops("lost-class", COPY + body)).toContain("a copy of an object with a 'then' method, held as 'Point'");
});

/* What could show the missing key, or the mark, refuses the copy at compile
 * time; so does a `Promise.resolve`, whose argument S125 lets go. (A rest that takes
 * every declared field is GH #312.) */
test.each([
  ["promise-resolve", "Promise.resolve(p).then(after);"],
  ["spread", "void wait({ ...p });"],
  ["rest", "const at = (q: P & { m: number }) => { const { m, ...rest } = q; void wait(rest); }; at(o);"],
  ["assign", "void wait(Object.assign({ n: 0 }, p));"],
  ["print", "console.log(p); void wait(p);"],
  ["json", "console.log(JSON.stringify(p)); void wait(p);"],
  ["keys", "console.log(Object.keys(p).length); void wait(p);"],
  ["in", "console.log('then' in p); void wait(p);"],
  ["structured-clone", "void wait(structuredClone(p));"],
  ["identity", "const q: object = p; console.log(q === o); void wait(p);"],
  ["any", "const a: any = p; (async () => { await a; after(); })();"],
  ["unknown", "const a: unknown = p; (async () => { await a; after(); })();"],
])("a copy that lost its then is refused where it would show: %s", async (id, body) => {
  await expect(stops(`shown-${id}`, `${COPY}const use = (p: P): void => { ${body} }; use(o);`)).rejects.toThrow("(SEMANTICS.md S125)");
});

test("an object of a copy's class that lost nothing settles as itself", async () => {
  const entry = join(scratch, "point.ts");
  await writeFile(entry, `const after = (): void => {};${COPY}class Point { constructor(public n: number) {} }
const show = (x: Point) => { console.log("n" + x.n); }; show(o);
(async (x: Point) => { const r = await x; console.log("r" + r.n); })(new Point(7));
export {};
`);
  const res = await compile(entry, { outPath: join(scratch, "point.wasm"), outDir: scratch, backend: "wasm" });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
  expect((await runWasm(res.binaryPath)).stdout).toBe("n1\nr7\n");
});

/* The original is asked when the promise is resolved, not when the copy is
 * made. `arm` runs in between. `node` is what Node prints where no `then` is
 * called; null where Node calls it, and this tier stops by name. */
const LATE = `
const log = (s: string): void => { console.log(s); };
type Then = (done: (x: number) => void) => void;
interface A { n: number; m: number; then?: Then }
interface P { n: number }
const t: Then = (done) => { log("then"); done(5); };
const w = async (x: P, arm: () => void): Promise<void> => { arm(); const r = await x; log("got " + typeof r); };
`;
test.each<[string, string, string | null]>([
  ["assigned", "const o: A = { n: 1, m: 2 }; void w(o, () => { o.then = t; });", null],
  ["never assigned", "const o: A = { n: 1, m: 2 }; void w(o, () => {});", "got object\n"],
  ["deleted", "const o: A = { n: 1, m: 2, then: t }; void w(o, () => { delete o.then; });", "got object\n"],
  ["set to undefined", "const o: A = { n: 1, m: 2, then: t }; void w(o, () => { o.then = undefined; });", "got object\n"],
  ["replaced", "const o: A = { n: 1, m: 2, then: t }; void w(o, () => { o.then = (done) => { done(6); }; });", null],
  ["assigned, a copy of a copy", "const mid = (x: { n: number; m: number }, arm: () => void) => { void w(x, arm); }; const o: A = { n: 1, m: 2 }; mid(o, () => { o.then = t; });", null],
  ["undefined, a copy of a copy", "const mid = (x: { n: number; m: number }, arm: () => void) => { void w(x, arm); }; const o: A = { n: 1, m: 2, then: t }; mid(o, () => { o.then = undefined; });", "got object\n"],
  ["assigned to an instance", "class C { n = 1; m = 2; then?: Then; } const o = new C(); void w(o, () => { o.then = t; });", null],
  ["never assigned to an instance", "class C { n = 1; m = 2; then?: Then; } const o = new C(); void w(o, () => {});", "got object\n"],
  ["assigned, a copy in a class field", "class H { constructor(public p: P) {} } const o: A = { n: 1, m: 2 }; void (async (h: H) => { o.then = t; await h.p; log('got'); })(new H(o));", null],
  ["assigned, a copy in an array", "const o: A = { n: 1, m: 2 }; void (async (ps: P[]) => { o.then = t; await ps[0]; log('got'); })([o]);", null],
  ["a getter that gives a function", "class G { n = 1; m = 2; on = false; get then(): Then | undefined { return this.on ? t : undefined; } } const o = new G(); void w(o, () => { o.on = true; });", null],
  ["a getter that gives none", "class G { n = 1; m = 2; get then(): Then | undefined { log('get'); return undefined; } } void w(new G(), () => {});", "get\ngot object\n"],
  ["a getter of a number", "class G { n = 1; get then(): number { log('get'); return 3; } } void (async (g: G) => { const r = await g; log('got ' + r.n); })(new G());", "get\ngot 1\n"],
  ["a subclass's getter of a number", "class B { n = 1; } class G extends B { get then(): number { log('get'); return 3; } } void (async (b: B) => { const r = await b; log('got ' + r.n); })(new G());", "get\ngot 1\n"],
  ["assigned before a race takes the value", "class B { n = 1; } class D extends B { then?: Then; } const d = new D(); const up = (b: B): B => b; const p = (async (): Promise<B> => up(d))(); Promise.race([p]).then((r) => { log('got ' + r.n); }); d.then = t;", null],
  ["none when a race takes the value", "class B { n = 1; } class D extends B { then?: Then; } const d = new D(); const up = (b: B): B => b; const p = (async (): Promise<B> => up(d))(); Promise.race([p]).then((r) => { log('got ' + r.n); });", "got 1\n"],
])("a then read when the promise is resolved: %s", async (id, body, node) => {
  const entry = join(scratch, `late-${id.replaceAll(/\W+/g, "-")}.ts`);
  await writeFile(entry, `${LATE}${body}\nexport {};\n`);
  const res = await compile(entry, { outPath: entry.replace(".ts", ".wasm"), outDir: scratch, backend: "wasm" });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  if (node !== null) return expect((await runWasm(res.binaryPath)).stdout).toBe(node);
  const run = await runWasmToTrap(res.binaryPath);
  expect(run.stdout).toBe("");
  expect(run.stderr).toContain("an object with a 'then' method");
});

/* What a hand-written thenable settles its promise with is asked too. */
const HANDS = `
class B { constructor(public n: number) {} }
class D extends B { then(done: (x: number) => void): void { console.log("then"); done(5); } }
const hands = (b: B): PromiseLike<B> => ({ then(done, failed) { if (done) done(b); return new Promise<B>(() => {}).then(done, failed); } });
const d: B = new D(1);
`;
test.each([
  ["await", "void (async () => { await hands(d); after(); })();"],
  ["async-return", "void (async (): Promise<B> => hands(d))().then(after);"],
  ["then-callback", "void Promise.resolve(1).then(() => hands(d)).then(after);"],
  ["finally-callback", "void Promise.resolve(1).finally(() => hands(d)).then(after);"],
])("a thenable that settles with an object that has a then: %s", async (id, body) => {
  expect(await stops(`hands-${id}`, HANDS + body)).toContain("resolving a promise with a 'D' held as 'B', an object with a 'then' method");
});

test("an element past the end of an array of a class that can hide a then", async () => {
  const body = "const bs: Base[] = [new Base(), b]; void (async () => { await bs[9]; await bs[0]; await bs[1]; after(); })();";
  expect(await stops("past-the-end", body)).toContain(HIDDEN);
});

/* `resolve` of a `Promise<void>` has no parameter here, and takes the
 * argument a wider type lets through (thenables/dropped-arguments.ts). The
 * expected lines are Node's. */
const RESOLVE = `
import { EventEmitter } from "node:events";
const log = (s: string): void => { console.log(s); };
const bad: PromiseLike<void> = { then(done, failed) { log("then"); return Promise.reject<void>(new Error("bad")).then(done, failed); } };
const slow = async (n: number): Promise<any> => { await null; await null; await null; log("slow"); return n; };
const told = (p: Promise<void>): void => { p.then(() => { log("ok"); }, (e) => { log("rej " + String(e)); }); };
const plain = (): void => { log("plain"); };
type Go = (v: void | PromiseLike<void>) => void;
`;
test.each<[string, string, string]>([
  ["a variable of a wider type", "let go: Go = () => {}; told(new Promise<void>((r) => { go = r; })); go(bad);", "then\nrej Error: bad\n"],
  ["a parameter of a wider type", "const settle = (go: (v: PromiseLike<void>) => void): void => { go(bad); }; told(new Promise<void>((r) => { settle(r); }));", "then\nrej Error: bad\n"],
  ["withResolvers", "const w = Promise.withResolvers<void>(); told(w.promise); const go: Go = w.resolve; go(bad); log(String(go === w.resolve));", "true\nthen\nrej Error: bad\n"],
  ["a promise", "let go: (v: Promise<void>) => void = () => {}; told(new Promise<void>((r) => { go = r; })); go(slow(1));", "slow\nok\n"],
  ["Array.forEach", "told(new Promise<void>((r) => { [bad].forEach(r); }));", "then\nrej Error: bad\n"],
  ["Map.forEach", "told(new Promise<void>((r) => { new Map([[1, bad]]).forEach(r); }));", "then\nrej Error: bad\n"],
  ["Set.forEach", "told(new Promise<void>((r) => { new Set([bad]).forEach(r); }));", "then\nrej Error: bad\n"],
  ["a call in dynamic code", "told(new Promise<void>((r) => { const go: any = r; log(String(go === (r as any))); go(slow(1)); }));", "true\nslow\nok\n"],
  ["a field read in dynamic code", "told(new Promise<void>((r) => { const h: any = { r: r as () => void }; h.r(slow(1)); }));", "slow\nok\n"],
  ["an event's listener", "const e = new EventEmitter(); told(new Promise<void>((r) => { e.once('x', r); })); e.emit('x', slow(1));", "slow\nok\n"],
  ["a listener taken off", "const e = new EventEmitter(); told(new Promise<void>((r) => { e.on('x', r); e.off('x', r); })); e.on('x', plain); log(String(e.listeners('x')[0] === plain)); e.emit('x', slow(1));", "true\nplain\nslow\n"],
  ["a second call", "let go: Go = () => {}; told(new Promise<void>((r) => { go = r; })); go(); go(bad);", "ok\n"],
  ["a second call while the first is waited for", "let go: Go = () => {}; let late: (e: Error) => void = () => {}; told(new Promise<void>((r, no) => { go = r; late = no; })); go((async () => { await slow(1); })()); late(new Error('late')); go(bad);", "slow\nok\n"],
  ["the promise itself", "let go: (v: Promise<void>) => void = () => {}; const p = new Promise<void>((r) => { go = r; }); go(p); told(p);", "rej TypeError: Chaining cycle detected for promise #<Promise>\n"],
  ["an ordinary function", "const go: Go = plain; go(bad); [bad, bad].forEach(plain); const any: any = plain; any(slow(1)); log(String(go === plain)); told(new Promise<void>((r) => { r(); }));", "plain\nplain\nplain\nplain\ntrue\nok\nslow\n"],
])("a value passed to the resolve of a Promise<void>: %s", async (id, body, node) => {
  const entry = join(scratch, `resolve-${id.replaceAll(/\W+/g, "-")}.ts`);
  await writeFile(entry, `${RESOLVE}${body}\nexport {};\n`);
  const res = await compile(entry, { outPath: entry.replace(".ts", ".wasm"), outDir: scratch, backend: "wasm" });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  expect((await runWasm(res.binaryPath)).stdout).toBe(node);
});

test("a value passed to the resolve of a Promise<void> whose class hides its then", async () => {
  expect(await stops("resolve-hidden", "void new Promise<void>((r) => { [b].forEach(r as () => void); }).then(after);")).toContain("resolving a promise with a 'Query' passed to its 'resolve'");
});

/* What a `() => void` function returned is asked for a `then` when a
 * promise adopts it, not when it returned (thenables/late-given.ts). `node`
 * is what Node prints where no `then` is called; null where Node calls it,
 * and this tier stops by name. */
const GIVEN_LATE = `
const log = (s: string): void => { console.log(s); };
type Then = (done: (x: number) => void) => void;
interface P { n: number; then?: Then }
const t: Then = (done) => { log("then"); done(5); };
const ticks = (): void => { void Promise.resolve().then(() => log("1")).then(() => log("2")).then(() => log("3")); };
class B { n = 1; } class C extends B { then?: Then }
const up = (x: B): B => x;
`;
test.each<[string, string, string | null | { stop: string }]>([
  ["assigned before the await", "const o: P = { n: 1 }; const f: () => void = () => o; void (async () => { const r = f(); o.then = t; await r; log('a'); })();", null],
  ["never assigned", "const o: P = { n: 1 }; const f: () => void = () => o; void (async () => { const r = f(); await r; log('a'); })(); ticks();", "a\n1\n2\n3\n"],
  ["deleted before the await", "const o: P = { n: 1, then: t }; const f: () => void = () => o; void (async () => { const r = f(); delete o.then; await r; log('a'); })(); ticks();", "a\n1\n2\n3\n"],
  ["assigned on an instance", "class Q { n = 1; then?: Then } const o = new Q(); const f: () => void = () => o; void (async () => { const r = f(); o.then = t; await r; log('a'); })();", null],
  ["assigned, a copy of the variable", "const o: P = { n: 1 }; const f: () => void = () => o; void (async () => { const r = f(); const q = r; o.then = t; await q; log('a'); })();", null],
  ["assigned, returned from an async function", "const o: P = { n: 1 }; const f: () => void = () => o; void (async (): Promise<void> => { const r = f(); o.then = t; return r; })().then(() => log('a'));", null],
  ["never assigned, returned from an async function", "const o: P = { n: 1 }; const f: () => void = () => o; void (async (): Promise<void> => { const r = f(); return r; })().then(() => log('a')); ticks();", "a\n1\n2\n3\n"],
  ["assigned, a typed variable", "const o: P = { n: 1 }; const f: () => void = () => o; const r: void | PromiseLike<void> = f(); o.then = t; void (async () => { await r; log('a'); })();", null],
  ["assigned, a typed parameter", "const o: P = { n: 1 }; const f: () => void = () => o; const h = async (x: void | PromiseLike<void>): Promise<void> => { o.then = t; await x; log('a'); }; void h(f());", null],
  ["a getter, read at the await", "class G { n = 1; get then(): Then | undefined { log('get'); return undefined; } } const f: () => void = () => new G(); void (async () => { const r = f(); log('called'); await r; log('a'); })();", "called\nget\na\n"],
  ["assigned on a dynamic object", "const o: any = { n: 1 }; const g: any = () => o; const f: () => void = g; void (async () => { const r = f(); o.then = t; await r; log('a'); })();", { stop: "Cannot store object into a '() => void' function's result that a promise adopts" }],
  ["a dynamic object and promise", "const o: any = { n: 1 }; const g: any = () => o; const f: () => void = g; void (async () => { await f(); log('a'); const p: any = Promise.reject(new Error('x')); const h: () => void = (() => p) as any; try { await h(); } catch (e) { log(String(e)); } })(); ticks();", "a\n1\nError: x\n2\n3\n"],
  ["assigned while a promise of it is adopted", "const o = new C(); const p = (async (): Promise<B> => up(o))(); const f: () => void = () => p; void (async () => { await null; const q = Promise.resolve().then(f); q.then(() => log('a')); await null; o.then = t; })();", null],
  ["assigned, a promise of it an async function returns", "const o = new C(); const p = (async (): Promise<B> => up(o))(); const f: () => void = () => p; void (async () => { const r = (async (): Promise<void> => { return f(); })(); o.then = t; await r; log('a'); })();", null],
  ["a promise of an object without one", "const o = new C(); const p = (async (): Promise<B> => up(o))(); const f: () => void = () => p; const bad: () => void = () => Promise.reject<B>(new Error('x')); void (async () => { const r = f(); const s: void | Promise<void> = f(); const u: void | PromiseLike<void> = f(); await r; log('a'); await s; await u; log('b'); try { await bad(); } catch (e) { log(String(e)); } await Promise.resolve().then(f); log('c'); })();", "a\nb\nError: x\nc\n"],
])("a then read when a void function's result is adopted: %s", async (id, body, node) => {
  const entry = join(scratch, `given-${id.replaceAll(/\W+/g, "-")}.ts`);
  await writeFile(entry, `${GIVEN_LATE}${body}\nexport {};\n`);
  const res = await compile(entry, { outPath: entry.replace(".ts", ".wasm"), outDir: scratch, backend: "wasm" });
  if (!res.ok) throw new Error(`${id} refused: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  if (typeof node === "string") return expect((await runWasm(res.binaryPath)).stdout).toBe(node);
  const run = await runWasmToTrap(res.binaryPath);
  expect(run.stdout).toBe("");
  expect(run.stderr).toContain(node?.stop ?? "an object with a 'then' method");
});

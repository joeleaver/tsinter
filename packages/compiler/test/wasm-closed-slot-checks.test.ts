/* The checks a lowering with closed slots must pass (SEMANTICS.md S172, S173)
 * and what each of them lets through because nothing is lost there:
 *
 *   tuple     the array methods of TypeScript's library, which no tuple's
 *             record has (exprs/object-literal-generic.ts)
 *   job       the result of a thenable's `then`, which the job that calls
 *             it throws away (thenables/settle.ts, L2)
 *   helper    the compiler's own functions, whose place is that of a
 *             function of the program (IrFunction.synthesized, G5)
 *
 * A `Promise<void>`'s `resolve` is no part of the check: when the program
 * runs, it ends it by name unless the call says that JavaScript passes it
 * nothing (backend/wasm/assembler/promise/void-resolve.ts).
 *
 * Every program calls a generic interface member, so only closed slots
 * compile it. MATCH rows were refused before. In a GUARD row the group's
 * comment names the condition that alone refuses the program: without it
 * the program builds. STOPS rows build and end by name: without the stop in
 * `resolve` each prints undefined where Node prints a value, or goes on.
 * OTHER and MEMBER rows are ways out that other rules refuse too. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const API = `interface Field { readonly name: string; readonly names?: string }
interface Api { choice<N extends string>(name: string): Field & { readonly names?: N } }
const api: Api = { choice(name: string) { return { name }; } };
console.log(api.choice<"a" | "b">("team").name);
`;
const EVENTS = `import { EventEmitter } from "node:events";\nconst em = new EventEmitter();\n`;
/** A function of `resolve`'s type goes into dynamic code. */
const SHOWN = `interface Playing { stop(): void; readonly id: number }
const playing: Playing = { stop() { console.log("stopped"); }, id: 7 };
const shown: unknown = playing;
console.log(typeof (shown as { stop?: unknown }).stop);
`;
const CALL = `function call(f: unknown): void { if (typeof f === "function") f(5); }\n`;
const SLEEPER = "interface Sleeper { readonly at: number; resolve: () => void }\nconst heap: Sleeper[] = [];\n";
const SLEEP = "const done = new Promise<void>((resolve) => { heap.push({ at: 1, resolve }); });\n";
const ONE = "const all: [() => void][] = [];\nconst done = new Promise<void>((resolve) => { all.push([resolve]); });\n";
const LIST = "const fs: (() => void)[] = [];\nconst done = new Promise<void>((resolve) => { fs.push(resolve); });\n";
const SHOW_DONE = `async function main(): Promise<void> { const u: unknown = await done; console.log(u); }\nmain();\nexport {};`;

const program = (body: string): string => `${API}${body}\n${SHOW_DONE}`;
/** A thenable of nothing whose `then` runs `body` first. */
const later = (body: string, after = "new Promise<void>(() => {})"): string => `function later(): PromiseLike<void> {
  return {
    then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
      ${body}
      return ${after}.then(done, failed);
    },
  };
}
`;
/** `const done` waits for a thenable whose `then` runs `body` first. */
const thenable = (body: string, before = "", after?: string): string => program(`${before}${later(body, after)}const done = (async (): Promise<unknown> => { const v: unknown = await later(); return v; })();`);

const RESOLVED = "new Promise<void>((resolve) => { resolve(); })";
const TAKER = `const g: any = (v: unknown): void => { console.log("given", v); };\nconst f: (v: void) => void = g;\n`;
const TYPED_TAKER = `const g = (v?: unknown): void => { console.log("given", v); };\nconst f: (v: void) => void = g;\n`;
/** Calls of `f` that give it nothing. */
const GIVES_NOTHING = `f();
const one: { go?: () => void } = { go: f };
one.go?.();
for (const each of [f, f]) each();
const seen: any = f;
seen();
queueMicrotask(f);
process.nextTick(f);
setTimeout(f, 1);
const done = Promise.resolve().then(f).finally(f);`;
const MATCH: Row[] = [
  { id: "taker", src: program(`${TAKER}${GIVES_NOTHING}`) },
  { id: "taker-typed", src: program(`${TYPED_TAKER}${GIVES_NOTHING}`) },
  { id: "taker-result", src: program(`const g: any = (v: unknown): number => { console.log("given", v); return 3; };\nconst f: (v: void) => number = g;\nconst done = f() + 1;`) },
  { id: "taker-event", src: `${EVENTS}${program(`${TAKER}em.on("x", f);\nem.emit("x");\nem.off("x", f);\nem.emit("x");\nconst done = 1;`)}` },
  { id: "tuple", src: `${API}type Pair = readonly [string, string] & { readonly both?: readonly [string | null, string | null] };
const list: (readonly [string, string])[] = [["a", "b"], ["c", "d"]];
const sides = Object.assign(list, { first: list.map((p) => p[0]) });
console.log(sides.length, sides.first.join(), Object.keys(sides).join());
const pair: Pair = ["x", "y"];
console.log(pair.length);
export {};` },
  { id: "tuple-nested", src: `${API}const t: [number, [string, string]][] = [[1, ["a", "b"]]];\nconst out = Object.assign(t, { first: 1 });\nconsole.log(Object.keys(out).join(), out[0]![1][1]);\nexport {};` },
  { id: "job", src: thenable(`console.log("then");`, "", RESOLVED) },
  { id: "job-reaction", src: thenable("if (done) done();") },
  // The helpers of `wait` have its place, and fewer parameters.
  { id: "helper", src: program(`declare global { var wait: (n: number, more?: { slow?: boolean }, last?: number) => PromiseLike<void> }
globalThis.wait = (n: number, more?: { slow?: boolean }, last?: number): PromiseLike<void> => {
  return { then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    console.log("then", n, more === undefined, last === undefined);
    return ${RESOLVED}.then(done, failed);
  } };
};
const done = (async (): Promise<void> => { await wait(1); console.log("woke"); })();`) },
  { id: "resolve-called", src: program(`${SHOWN}const done = new Promise<void>((resolve) => { resolve(); });`) },
  { id: "resolve-closure", src: program(`${SHOWN}const done = new Promise<void>((resolve) => { setTimeout(() => { resolve(); }, 1); });`) },
  { id: "resolve-async", src: program(`${SHOWN}const done = new Promise<void>((resolve) => { const go = async (): Promise<void> => { await null; resolve(); }; void go(); });`) },
  { id: "resolve-unused", src: program(`${SHOWN}const never = new Promise<void>(() => {});\nnever.then(() => { console.log("never"); });\nconst done = new Promise<void>((r) => { r(); });`) },
  { id: "resolve-reject", src: program(`${SHOWN}const done = new Promise<void>((resolve, reject) => { if (playing.id === 7) resolve(); else reject(new Error("no")); });`) },
  { id: "resolve-stored", src: program(`${SHOWN}${SLEEPER}${SLEEP}for (const { resolve } of heap) resolve();`) },
  { id: "resolve-taken-out", src: program(`${SHOWN}${SLEEPER}${SLEEP}while (heap.length > 0) { const s = heap.shift()!; const { at, resolve } = s; console.log(at); resolve(); }`) },
  { id: "resolve-recursive", src: program(`${SHOWN}interface Link { next: Link | null; go: () => void }
const tops: Link[] = [];
const done = new Promise<void>((resolve) => { tops.push({ next: { next: null, go: () => { console.log("in"); } }, go: resolve }); });
for (let n: Link | null = tops[0]!; n !== null; n = n.next) n.go();`) },
  { id: "resolve-two", src: program(`${SHOWN}${SLEEPER}const first = new Promise<void>((resolve) => { heap.push({ at: 0, resolve }); });\n${SLEEP}first.then(() => { console.log("first"); });\nfor (const s of heap) s.resolve();`) },
  // A tuple opened as an array, each element only called.
  { id: "tuple-opened", src: program(`${SHOWN}${ONE}const xs: readonly (() => void)[] = all[0]!;\nfor (const f of xs) f();`) },
  // A reaction kept and called by typed code.
  { id: "reaction-dynamic", src: program(`${later("if (done) done();")}const a: any = later();\nconst done = new Promise<unknown>((ok) => { a.then((v: unknown) => { ok(v); }); });`) },
  { id: "reaction-list", src: thenable("if (done) { const fs = [done]; fs.forEach((f) => { f(); }); }") },
  { id: "reaction-instance", src: thenable("if (done) new Held(done).go();", "class Held { constructor(private readonly f: (v: void) => unknown) {} go(): void { this.f(); } }\n") },
  // These pass a `resolve` nothing that would be lost, or another function.
  { id: "given-nothing", src: program(`${LIST}setTimeout(fs[0]!, 1);`) },
  { id: "given-nothing-then", src: program(`${LIST}Promise.resolve().then(fs[0]!);`) },
  { id: "given-nothing-finally", src: program(`${LIST}Promise.resolve(5).finally(fs[0]!);`) },
  { id: "given-nothing-micro", src: program(`${LIST}queueMicrotask(fs[0]!);`) },
  { id: "given-nothing-tick", src: program(`${LIST}process.nextTick(fs[0]!);`) },
  { id: "given-nothing-interval", src: program(`${LIST}const iv = setInterval(fs[0]!, 1);\ndone.then(() => { clearInterval(iv); });`) },
  { id: "given-undefined-any", src: program("const done = new Promise<void>((resolve) => { const f: any = resolve; f(undefined, 5); });") },
  { id: "given-nothing-unknown", src: program("const fs: (() => unknown)[] = [];\nconst done = new Promise<void>((resolve) => { fs.push(resolve); });\nconsole.log(fs[0]!());") },
  { id: "given-nothing-any", src: program("const done = new Promise<void>((resolve) => { const f: any = resolve; console.log(f()); });") },
  { id: "given-nothing-event", src: `${EVENTS}${program(`const done = new Promise<void>((resolve) => { em.once("x", resolve); });\nem.emit("x");`)}` },
  { id: "given-nothing-optional", src: program("const o: { f?: () => void } = {};\nconst done = new Promise<void>((resolve) => { o.f = resolve; });\no.f?.();") },
  { id: "given-promise", src: program(`${LIST}[Promise.resolve()].forEach(fs[0]!);`) },
  // A promise that is resolved already ignores the call.
  { id: "given-late", src: program(`${LIST}fs[0]!();\n[5].forEach(fs[0]!);\n(fs[0] as any)(7);\nconsole.log("on");`) },
  { id: "given-other", src: program(`${LIST}const hs: (() => void)[] = [() => { console.log("other"); }];\n[5].forEach(hs[0]!);\nfs.forEach((f) => { f(); });`) },
];

const guard = (id: string, src: string, refusesHint?: RegExp): Row => ({ id, src, refuses: /SC1090|SC2009/, ...(refusesHint === undefined ? {} : { refusesHint }) });

const GUARDS: [string, Row[]][] = [
  // L2 lets only the job's own statement pass.
  ["job", [
    guard("retyped", `${API}const n: { readonly f: () => number } = { f: () => 5 };\nconst w: { readonly f: () => void } = n;\nconst v: any = w.f();\nconsole.log(v);\nexport {};`, /a function that returns something is used where '=> void' is expected/),
  ]],
  // The tuple rule: the member's record is a tuple's.
  ["tuple", [
    guard("no-tuple", `${API}interface Mapper extends Pick<number[], "map"> { n: number }\nconst a: any = JSON.parse('{"n":1,"map":2}');\nconst t: Mapper = a;\nconst out: object = Object.assign({}, t);\nconsole.log(Object.keys(out).join());\nexport {};`),
  ]],
  // The tuple rule: every declaration of the member is the library's.
  ["library", [
    guard("augmented", `${API}declare global { interface Array<T> { map<U>(f: (x: T) => U, extra: string): U[] } }\nconst t: [number, number] = [1, 2];\nconst out: object = Object.assign({}, t);\nconsole.log(Object.keys(out).join());\nexport {};`),
    guard("added", `${API}declare global { interface Array<T> { twice<U>(f: (x: T) => U): U[] } }\nconst t: [number, number] = [1, 2];\nconst out: object = Object.assign({}, t);\nconsole.log(Object.keys(out).join());\nexport {};`),
  ]],
];

const LOST_TAKER = /a function whose parameter is typed void was called where an argument may be lost/;
const LOST = /the 'resolve' of a promise of nothing was called where an argument may be lost/;
const stops = (id: string, body: string, stdout = "team\n"): Row => ({ id, src: program(body), fence: { text: LOST, stdout } });
const late = (id: string, src: string): Row => ({ id, src, fence: { text: LOST, stdout: "team\n" } });

/** A `resolve` behind a type that hides its parameter, by where it was kept. */
const STOPS: Row[] = [
  stops("field", `const box: { go: () => void } = { go: () => {} };\nconst done = new Promise<void>((resolve) => { box.go = resolve; });\nconst seen: unknown = box;\n(seen as { go: Function }).go(5);`),
  stops("variable", `let go: () => void = () => {};\nconst done = new Promise<void>((resolve) => { go = resolve; });\nconst seen: unknown = go;\nif (typeof seen === "function") seen(5);`),
  stops("alias", `${CALL}const done = new Promise<void>((resolve) => { const r = resolve; call(r); });`),
  stops("argument", `${CALL}const done = new Promise<void>((resolve) => { call(resolve); });`),
  stops("typed-argument", `${CALL}function keep(f: () => void): void { call(f); }\nconst done = new Promise<void>((resolve) => { keep(resolve); });`),
  stops("array", `${CALL}const all: (() => void)[] = [];\nconst done = new Promise<void>((resolve) => { all.push(resolve); });\ncall(all[0]);`),
  stops("array-literal", `${CALL}let all: (() => void)[] = [];\nconst done = new Promise<void>((resolve) => { all = [resolve]; });\ncall(all[0]);`),
  stops("class-field", `${CALL}class Box { go: () => void = () => {}; }\nconst box = new Box();\nconst done = new Promise<void>((resolve) => { box.go = resolve; });\ncall(box.go);`),
  stops("constructor", `${CALL}class Box { constructor(readonly go: () => void) {} }\nconst boxes: Box[] = [];\nconst done = new Promise<void>((resolve) => { boxes.push(new Box(resolve)); });\ncall(boxes[0]!.go);`),
  { id: "listener", src: `${EVENTS}${program(`const done = new Promise<void>((resolve) => { em.once("x", resolve); });\nem.emit("x", 5);`)}`, fence: { text: LOST, stdout: "team\n" } },
  { id: "listener-later", src: `${EVENTS}${program(`let go: () => void = () => {};\nconst done = new Promise<void>((resolve) => { go = resolve; });\nem.once("x", go);\nem.emit("x", 5);`)}`, fence: { text: LOST, stdout: "team\n" } },
  stops("returned", `${CALL}let get: () => () => void = () => () => {};\nconst done = new Promise<void>((resolve) => { get = () => resolve; });\ncall(get());`),
  stops("getter", `${CALL}interface Getter { readonly go: () => void }\nconst gs: Getter[] = [];\nconst done = new Promise<void>((resolve) => { gs.push({ get go() { return resolve; } }); });\ncall(gs[0]!.go);`),
  stops("named", `${CALL}const ex = (resolve: () => void): void => { call(resolve); };\nconst done = new Promise<void>(ex);`),
  stops("destructured", `${CALL}${SLEEPER}${SLEEP}const { resolve } = heap[0]!;\ncall(resolve);`),
  stops("alias-variable", `${CALL}${SLEEPER}${SLEEP}const s = heap[0]!;\nconst t = s;\nconst f = t.resolve;\ncall(f);`),
  stops("callback", `${CALL}${SLEEPER}${SLEEP}heap.forEach((s) => { call(s.resolve); });`),
  stops("rest", `${CALL}${SLEEPER}${SLEEP}const { at, ...rest } = heap[0]!;\nconsole.log(at);\ncall(rest.resolve);`, "team\n1\n"),
  stops("computed", `${CALL}interface Two { a: () => void; b: () => void }\nconst two: Two[] = [];\nconst done = new Promise<void>((resolve) => { two.push({ a: resolve, b: () => {} }); });\nconst k: "a" | "b" = two.length > 0 ? "a" : "b";\ncall(two[0]![k]);`),
  stops("values", `${CALL}interface One { go: () => void }\nconst ones: One[] = [];\nconst done = new Promise<void>((resolve) => { ones.push({ go: resolve }); });\ncall(Object.values(ones[0]!)[0]);`),
  stops("entries", `${CALL}interface One { go: () => void }\nconst ones: One[] = [];\nconst done = new Promise<void>((resolve) => { ones.push({ go: resolve }); });\ncall(Object.entries(ones[0]!)[0]![1]);`),
  stops("generic", `${CALL}interface Cell<T> { value: T }\nconst cs: Cell<() => void>[] = [];\nconst done = new Promise<void>((resolve) => { cs.push({ value: resolve }); });\nfunction open<T>(c: Cell<T>): T { return c.value; }\ncall(open(cs[0]!));`),
  stops("nested", `${CALL}interface Outer { inner: { go: () => void } }\nconst os: Outer[] = [];\nconst done = new Promise<void>((resolve) => { os.push({ inner: { go: resolve } }); });\nconst o = os[0]!.inner;\ncall(o.go);`),
  stops("interface-view", `${CALL}${SLEEPER}${SLEEP}interface Go { resolve: () => void }\nconst v: Go = heap[0]!;\ncall(v.resolve);`),
  stops("two-executors", `${CALL}${SLEEPER}const other = new Promise<void>((resolve) => { heap.push({ at: 0, resolve }); });\n${SLEEP}other.then(() => {});\nheap[0]!.resolve();\ncall(heap[1]!.resolve);`),
  stops("written-elsewhere", `${CALL}${SLEEPER}${SLEEP}heap.push({ at: 2, resolve: () => { console.log("other"); } });\nheap[1]!.resolve();\nfor (const s of heap) call(s.resolve);`, "team\nother\n"),
  stops("in-closure", `${CALL}${SLEEPER}${SLEEP}for (const { resolve } of heap) { const f = (): void => { call(resolve); }; f(); }`),
  stops("in-function", `${CALL}${SLEEPER}${SLEEP}function wake(): void { const f = heap[0]!.resolve; call(f); }\nwake();`),
  stops("array", `${CALL}const all: [() => void, () => void][] = [];\nconst done = new Promise<void>((resolve) => { all.push([() => {}, resolve]); });\nconst xs: (() => void)[] = all[0]!;\ncall(xs[1]);`),
  stops("parameter", `${CALL}${ONE}function open(xs: readonly (() => void)[]): void { for (const f of xs) call(f); }\nopen(all[0]!);`),
  stops("loop", `${CALL}${ONE}const xs: readonly (() => void)[] = all[0]!;\nfor (const f of xs) call(f);`),
  stops("union", `${CALL}const all: ([() => void] | null)[] = [];\nconst done = new Promise<void>((resolve) => { all.push([resolve]); });\nconst t = all[0]!;\nif (t) { const xs: readonly (() => void)[] = t; call(xs[0]); }`),
  stops("method", `${CALL}class Box { t: [() => void] = [() => {}]; list(): readonly (() => void)[] { return this.t; } }\nconst box = new Box();\nconst done = new Promise<void>((resolve) => { box.t = [resolve]; });\ncall(box.list()[0]);`),
  stops("callback", `const done = new Promise<void>((resolve) => { const f: () => void = resolve; [5].forEach(f); });`),
  stops("then", `const done = new Promise<void>((resolve) => { const f: () => void = resolve; Promise.resolve(5).then(f); });`),
  stops("field", `${SLEEPER}${SLEEP}const f = heap[0]!.resolve;\n[5].forEach(f);`),
  stops("cast-field", `${SLEEPER}${SLEEP}[5].forEach(heap[0]!.resolve as unknown as (n: number) => void);`),
  stops("key", `${CALL}interface Bag { go: () => void; [k: string]: () => void }\nconst bags: Bag[] = [];\nconst done = new Promise<void>((resolve) => { bags.push({ go: resolve }); });\nconst k: string = ["go"].join();\ncall(bags[0]![k]);`),
  stops("union-key", `${CALL}interface A { k: "a"; go: () => void }\ninterface B { k: "b"; go: () => void; n: number }\nconst us: (A | B)[] = [];\nconst done = new Promise<void>((resolve) => { us.push({ k: "a", go: resolve }); });\nfunction pick(u: A | B, k: "k" | "go"): unknown { return u[k]; }\ncall(pick(us[0]!, "go"));`),
  stops("with-resolvers", `${CALL}const w = Promise.withResolvers<void>();\nconst done = w.promise;\ncall(w.resolve);`),
  stops("array", `${LIST}[5].forEach(fs[0]!);`),
  stops("array-then", `${LIST}Promise.resolve(5).then(fs[0]!);`),
  stops("array-loop", `${LIST}for (const f of fs) [5].forEach(f);`),
  stops("map-pairs", `const pairs: [string, () => void][] = [];\nconst done = new Promise<void>((resolve) => { pairs.push(["a", resolve]); });\nconst m = new Map(pairs);\n[5].forEach(m.get("a")!);`),
  stops("set", `const s = new Set<() => void>();\nconst done = new Promise<void>((resolve) => { s.add(resolve); });\nfor (const f of s) [5].forEach(f);`),
  stops("class-field", `class Box { go: () => void = () => {}; }\nconst box = new Box();\nconst done = new Promise<void>((resolve) => { box.go = resolve; });\n[5].forEach(box.go);`),
  stops("adapter", `const fs: (() => unknown)[] = [];\nconst done = new Promise<void>((resolve) => { fs.push(resolve as () => unknown); });\n[5].map(fs[0]!);`),
  stops("with-resolvers", `const w = Promise.withResolvers<void>();\nconst done = w.promise;\nconst fs: (() => void)[] = [w.resolve];\n[5].forEach(fs[0]!);`),
  stops("any", `${CALL}${SLEEPER}${SLEEP}const a: any = heap;\ncall(a[0].resolve);`),
  stops("any-copy", `${CALL}${SLEEPER}${SLEEP}const copy: any = { ...heap[0]! };\ncall(copy.resolve);`),
  stops("any-subclass", `${CALL}${SLEEPER}${SLEEP}class A { n = 1; }\nclass B extends A { s: Sleeper = heap[0]!; }\nconst x: A = new B();\nconst y: any = x;\ncall(y.s.resolve);`),
  stops("shown-field", `const made: { go: () => void }[] = [];\nconst done = new Promise<void>((resolve) => { made.push({ go: resolve }); });\nconst seen: unknown = made[0];\nconst go = (seen as { go?: unknown }).go;\nif (typeof go === "function") go(5);`),
  stops("thrown", `${CALL}${SLEEPER}${SLEEP}try { throw heap[0]!; } catch (e: any) { call(e.resolve); }`),
  stops("thrown-error", `${CALL}${SLEEPER}${SLEEP}class E extends Error { s: Sleeper = heap[0]!; }\ntry { throw new E("x"); } catch (e: any) { call(e.s.resolve); }`),
];

/** Every caller stops, whoever it is: each leaves the argument out in code of
 * its own, and none of it knows of the rule. */
const caller = (id: string, call: string): Row => stops(id, `${LIST}${call}`);
const UNKNOWN = "const fs: (() => unknown)[] = [];\nconst done = new Promise<void>((resolve) => { fs.push(resolve); });\n";
const CALLERS: Row[] = [
  caller("executor", "new Promise<number>(fs[0]!);"),
  caller("sort", "[3, 1].sort(fs[0]! as never);"),
  caller("to-sorted", "[3, 1].toSorted(fs[0]! as never);"),
  caller("typed-array-sort", "new Uint8Array([3, 1]).sort(fs[0]! as never);"),
  caller("set-each", "new Set([5]).forEach(fs[0]!);"),
  caller("map-each", "new Map([[1, 5]]).forEach(fs[0]!);"),
  caller("iterator", "[5].values().forEach(fs[0]!);"),
  caller("rejection", `Promise.reject(new Error("x")).then(null, fs[0]!);`),
  caller("any", "(fs[0]! as any)(5);"),
  caller("any-spread", "const given: any[] = [5];\n(fs[0]! as any)(...given);"),
  caller("call", "(fs[0]! as Function).call(null, 5);"),
  caller("apply", "(fs[0]! as Function).apply(null, [5]);"),
  caller("bind", "(fs[0]! as Function).bind(null, 5)();"),
  caller("null", "[null].forEach(fs[0]!);"),
  caller("promise-any", "(fs[0]! as any)(Promise.resolve(5));"),
  caller("typed-field", "const o: { f: (n: number) => void } = { f: fs[0]! };\no.f(5);"),
  stops("unknown-any", `${UNKNOWN}const u: any = fs[0];\nu(5);`),
  stops("unknown-executor", `${UNKNOWN}new Promise<number>(fs[0]! as never);`),
  stops("async-executor", "const done = new Promise<void>(async (resolve) => { await null; const f: any = resolve; f(5); });"),
  stops("unknown-list", `${UNKNOWN}[5].forEach(fs[0]!);`),
  late("event", `${EVENTS}${program(`${LIST}em.on("x", fs[0]!);\nem.emit("x", 5);`)}`),
  // What an earlier call said of its `resolve` holds for that call only.
  caller("after-throw", `function bad(): void { throw new Error("no"); }\nconst g: () => void = bad;\ntry { g(); } catch {}\n[5].forEach(fs[0]!);`),
  caller("inside", "const g: () => void = () => { [5].forEach(fs[0]!); };\ng();"),
  caller("after-other", "new Promise<void>((resolve) => { fs.push(resolve); });\nfs[1]!();\n[5].forEach(fs[0]!);"),
];

/** The function a thenable's `then` gets is such a `resolve` too. */
const reaction = (id: string, src: string): Row => late(id, src);
const REACTION: Row[] = [
  reaction("any-field", thenable("const box: any = { done };\nbox.done(5);")),
  reaction("any-array", thenable("const l: any[] = [done];\nl[0](5);")),
  reaction("cast", thenable("if (done) [5].map(done as unknown as (n: number) => unknown);")),
  reaction("cast-then", thenable("if (done) Promise.resolve(5).then(done as unknown as (n: number) => void);")),
  reaction("cast-record", thenable("if (done) { const s = { m: done } as unknown as { m: (n: number) => unknown }; [5].forEach(s.m); }")),
  reaction("method", thenable("if (done) { const s: Sink = { m: done }; s.m(5); }", "interface Sink { m(x: unknown): unknown }\n")),
  reaction("never", thenable("if (done) [5].forEach(done as never);")),
  reaction("never-variable", thenable("if (done) { const f: (n: number) => unknown = done as never; f(5); }")),
  reaction("any-variable", thenable("if (done) { const f: (n: number) => unknown = done as any; f(5); }")),
  reaction("overload", thenable("if (done) relay(done);", "function relay(f: (v: void) => unknown): void;\nfunction relay(f: (v: any) => unknown): void { f(5); }\n")),
  reaction("loop-variable", thenable("if (done) { for (f of [done]) f(5); }", "let f: (v: any) => unknown = () => 0;\n")),
  reaction("map", thenable("if (done) { m.set(\"a\", done as unknown as () => unknown); [5].forEach(m.get(\"a\")!); }", "const m = new Map<string, () => unknown>();\n")),
  reaction("new", thenable("new B();\nif (done) new A(done);", "class A { constructor(f: (v: void) => unknown) { const g = f as unknown as () => unknown; [5].forEach(g); } }\nclass B extends A { constructor() { super(() => 1); } }\n")),
  // Dynamic code waits for the thenable: its callback has no parameter here.
  { id: "dynamic", src: program(`${later("if (done) [5].map(done as unknown as (n: number) => unknown);")}const a: any = later();
const done = new Promise<unknown>((ok) => { a.then((v: unknown) => { ok(v); }); });`), fence: { text: LOST_TAKER, stdout: "team\n" } },
];

/** What stands for a function with a parameter in a `(v: void) => T` of the
 * program has none, and asks its caller as `resolve` does. */
const taker = (id: string, call: string, made = TAKER): Row => ({ id, src: program(`${made}${call}\nconst done = 1;`), fence: { text: LOST_TAKER, stdout: "team\n" } });
const TAKERS: Row[] = [
  taker("array", "[5].forEach(f as unknown as (n: number) => void);"),
  taker("array-plain", "[5].forEach(f as () => void);"),
  taker("record", "const r: { k: (n: number) => void } = { k: f as unknown as (n: number) => void };\nr.k(5);"),
  taker("sort", "[3, 1].sort(f as never);"),
  taker("executor", "new Promise<number>(f as never);"),
  taker("then", "Promise.resolve(5).then(f as unknown as (n: number) => void);"),
  { ...taker("after-call", "f();\n[5].forEach(f as () => void);"), fence: { text: LOST_TAKER, stdout: "team\ngiven undefined\n" } },
  taker("result", "[5].forEach(f as unknown as (n: number) => void);", "const g: any = (v: unknown): number => { console.log(\"given\", v); return 3; };\nconst f: (v: void) => number = g;\n"),
  taker("typed", "[5].forEach(f as () => void);", TYPED_TAKER),
  taker("typed-then", "Promise.resolve(5).then(f as unknown as (n: number) => void);", TYPED_TAKER),
];

const other = (id: string, body: string): Row => guard(id, program(body));
const OTHER: Row[] = [
  guard("wrapper", `${API}const give: () => void = () => 5;\nconst seen: unknown = give();\nconsole.log(seen);\nexport {};`, /its result would be lost|this function's result would be lost/),
  other("spread", `${CALL}${SLEEPER}${SLEEP}const copy = { ...heap[0]!, more: 1 };\ncall(copy.resolve);`),
  other("object-assign", `${CALL}${SLEEPER}${SLEEP}const target = Object.assign({ x: 1 }, heap[0]!);\ncall(target.resolve);`),
  other("any-callback", `${CALL}${SLEEPER}${SLEEP}const each: any = (s: any) => { call(s.resolve); };\nheap.forEach(each);`),
  other("any-map", `${CALL}${SLEEPER}const m = new Map<string, Sleeper>();\nconst done = new Promise<void>((resolve) => { m.set("a", { at: 1, resolve }); });\nconst a: any = m;\ncall(a.get("a").resolve);`),
  other("any-view", `${CALL}${SLEEPER}${SLEEP}interface At { readonly at: number }\nconst v: At = heap[0]!;\nconst a: any = v;\ncall(a.resolve);`),
  other("json", `interface J { toJSON: () => void }\nconst js: J[] = [];\nconst done = new Promise<void>((resolve) => { js.push({ toJSON: resolve }); });\nconsole.log(JSON.stringify({ k: js[0]! }));`),
  other("rest-parameter", `${CALL}const done = new Promise<void>((...rs) => { call(rs[0]); });`),
];

/* Generic members that are really left out: a tuple's own, a tuple's
 * element's, and those of types that are no tuples. */
const MEMBER: Row[] = [
  guard("own", `${API}const t: [number, number] = [1, 2];\nconst own = Object.assign(t, { map<T>(x: T): T { return x; } });\nconst out: object = Object.assign({}, own);\nconsole.log(Object.keys(out).join());\nexport {};`),
  guard("intersection", `${API}type Own = [number, number] & { map<T>(x: T): T };\nfunction show(t: Own): void { const out: object = Object.assign({}, t); console.log(Object.keys(out).join()); }\nshow(Object.assign([1, 2] as [number, number], { map<T>(x: T): T { return x; } }));\nexport {};`),
  guard("pick", `${API}const src: Pick<number[], "map"> = { map: ((f: any) => [f(1, 0, [])]) as any };\nconst out: object = Object.assign({}, src);\nconsole.log(Object.keys(out).join());\nexport {};`),
  guard("record", `${API}interface Src { readonly n: number; id<T>(x: T): T }\nfunction make(): Src { return { n: 1, id<T>(x: T): T { return x; } }; }\nconst out: object = Object.assign({}, make());\nconsole.log(Object.keys(out).join());\nexport {};`),
  guard("array", `${API}function pick<T>(x: T): T { return x; }\nconst xs: number[] = [1, 2];\nconst more = Object.assign(xs, { pick });\nconst again = Object.assign(more, { k: 1 });\nconsole.log(Object.keys(again).join(), again.pick(3));\nexport {};`),
  guard("element", `${API}interface Src { readonly n: number; id<T>(x: T): T }\nconst t: [number, Src] = [1, { n: 1, id<T>(x: T): T { return x; } }];\nconst out: object = Object.assign({}, t);\nconsole.log(out);\nexport {};`),
  guard("generic-element", `${API}const t: [<T>(x: T) => T, number] = [<T>(x: T): T => x, 1];\nconst out: object = Object.assign({}, t);\nconsole.log(out);\nexport {};`),
];

const SUITES: [string, Row[]][] = [["match", MATCH], ...GUARDS.map(([name, rows]): [string, Row[]] => [`guard-${name}`, rows]), ["stops", STOPS], ["callers", CALLERS], ["reaction", REACTION], ["takers", TAKERS], ["other", OTHER], ["member", MEMBER]];
describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of SUITES) test.each(rows.map((r) => ({ ...r, id: `checks-${kind}-${r.id}` })))("$id", (r) => check(r, backend));
});

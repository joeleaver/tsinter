/* The programs of wasm-void-twins.test.ts: ways for a value to reach a place
 * typed void, or a function typed to take nothing. The test puts a member in
 * front of each: one that needs a closed slot, or a plain one.
 *
 * `loses` names the issue of a value that the program loses silently either
 * way (SEMANTICS.md S172). The test fails for a marked program that loses
 * nothing, so a fixed issue takes its marks off. */
export interface Twin {
  readonly id: string;
  readonly body: string;
  readonly loses?: number;
}

const GIVEN = `const g = (v?: unknown): void => { console.log("given", v); };\n`;
const LIST = `const fs: (() => void)[] = [];\nconst done = new Promise<void>((resolve) => { fs.push(resolve); });\n`;
const SHOW = `async function main(): Promise<void> { const u: unknown = await done; console.log(u); }\nmain();`;
const EVENTS = `import { EventEmitter } from "node:events";\nconst em = new EventEmitter();\n`;
const FIVE = `const n: Promise<number> = Promise.resolve(5);\n`;
const V = `type V = (v: void) => void;\n`;
const THEN = `then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B>`;
const EACH = `{ const k: () => void = f; [5].forEach(k); }`;

export const TWINS: readonly Twin[] = [
  // A function held as a type with fewer parameters, called by the runtime.
  { id: "held-each", loses: 1088, body: `${GIVEN}const k: () => void = g;\n[5].forEach(k);` },
  { id: "held-map-any", loses: 1088, body: `const g: any = (v?: unknown): void => { console.log("given", v); };\nconst k: () => unknown = g as any;\n[5].map(k);` },
  { id: "held-number", loses: 1088, body: `const g = (v?: number): number => { console.log("given", v); return 1; };\nconst k: () => number = g;\n[5].map(k);` },
  { id: "held-then", loses: 1088, body: `${GIVEN}const k: () => void = g;\nPromise.resolve(5).then(k);` },
  { id: "held-count", loses: 1088, body: `const r: any = (...xs: unknown[]): void => { console.log(xs.length); };\nconst k: () => unknown = r;\nPromise.resolve().then(k);` },
  { id: "held-event", loses: 1088, body: `${EVENTS}${GIVEN}const k: () => void = g;\nem.on("x", k);\nem.emit("x", 5);` },
  { id: "held-rejection", loses: 1088, body: `const g = (v?: unknown): void => { console.log("given", typeof v); };\nconst k: () => void = g;\nPromise.reject(new Error("x")).then(() => {}, k);` },
  { id: "held-set-field", loses: 1088, body: `${GIVEN}const box: { go: () => void } = { go: g };\nnew Set([5]).forEach(box.go);` },
  { id: "held-timer-argument", body: `${GIVEN}const k: () => void = g;\nsetTimeout(k, 1, 5);` },
  { id: "held-satisfied", loses: 1088, body: `const g = (v?: unknown): void => { console.log("a", v); };\nconst k: () => void = g satisfies (v: void) => void;\n[5].forEach(k);` },
  { id: "held-resolvers-written", loses: 1088, body: `${GIVEN}const w = Promise.withResolvers<void>();\nw.resolve = g;\nconst k: () => void = w.resolve;\n[5].forEach(k);` },
  { id: "held-destructured", loses: 1088, body: `${GIVEN}const o = { k: g };\nlet k: () => void = () => {}; ({ k } = o); [5].forEach(k);` },
  // Destructuring writes such a function into a promise's `resolve`.
  { id: "written-object", loses: 767, body: `${GIVEN}const o = { resolve: g };\nconst done = new Promise<void>((resolve) => { ({ resolve } = o); const k: () => void = resolve; [5].forEach(k); });` },
  { id: "written-renamed", loses: 767, body: `${GIVEN}const o = { r: g };\nconst done = new Promise<void>((resolve) => { ({ r: resolve } = o); const k: () => void = resolve; [5].forEach(k); });` },
  { id: "written-tuple", loses: 767, body: `${GIVEN}const t: [typeof g] = [g];\nconst done = new Promise<void>((resolve) => { [resolve] = t; const k: () => void = resolve; [5].forEach(k); });` },
  { id: "written-loop-object", loses: 767, body: `${GIVEN}const done = new Promise<void>((resolve) => { for ({ resolve } of [{ resolve: g }]) { const k: () => void = resolve; [5].forEach(k); } });` },
  { id: "written-loop-tuple", loses: 767, body: `${GIVEN}const t: [typeof g][] = [[g]];\nconst done = new Promise<void>((resolve) => { for ([resolve] of t) { const k: () => void = resolve; [5].forEach(k); } });` },
  { id: "written-resolvers", loses: 767, body: `${GIVEN}const w = Promise.withResolvers<void>(); const o = { resolve: g }; ({ resolve: w.resolve } = o); const k: () => void = w.resolve; [5].forEach(k);` },
  { id: "written-called-any", loses: 767, body: `${GIVEN}const o = { resolve: g };\nnew Promise<void>((resolve) => { ({ resolve } = o); (resolve as any)(5); });` },
  { id: "written-required", loses: 767, body: `const g = (v: unknown): void => { console.log("given", v); };\nconst o = { resolve: g };\nnew Promise<void>((resolve) => { ({ resolve } = o); (resolve as any)(5); });` },
  { id: "written-unread", body: `${GIVEN}const o = { resolve: g };\nconst done = new Promise<void>((resolve) => { ({ resolve } = o); resolve(); });` },
  { id: "written-promise-given", body: `const g = (v?: unknown): void => { console.log("given", typeof v); };\nconst o = { resolve: g };\nnew Promise<void>((resolve) => { ({ resolve } = o); resolve(Promise.resolve()); });` },
  { id: "written-assigned", body: `const g = (v?: unknown): void => { console.log("given", typeof v); };\nnew Promise<void>((resolve) => { resolve = g; resolve(Promise.resolve()); });` },
  // `then` without a callback for success passes its promise's value on.
  { id: "passed-on-await", loses: 1091, body: `${FIVE}const q: Promise<void> = n.then(undefined, () => {});\nasync function main(): Promise<void> { const u: unknown = await q; console.log(u); } main();` },
  { id: "passed-on-catch", loses: 1091, body: `${FIVE}const q: Promise<void> = n.then<void>(null).catch(() => {});\nasync function main(): Promise<void> { const u: unknown = await q; console.log(u); } main();` },
  { id: "passed-on-async", loses: 1091, body: `${FIVE}async function quiet(): Promise<void> { await null; return n.then(null, () => {}); }\nasync function main(): Promise<void> { const u: unknown = await quiet(); console.log(u); } main();` },
  { id: "passed-on-like", loses: 1091, body: `const n: PromiseLike<number> = Promise.resolve(5);\nconst q: PromiseLike<void> = n.then<void>();\nasync function main(): Promise<void> { const u: unknown = await q; console.log(u); }\nmain();` },
  { id: "passed-on-callback", loses: 1091, body: `function g(v?: unknown): void { console.log("given", v); }\nconst k: () => void = g;\n${FIVE}const q: Promise<void> = n.then(null, () => {}); q.then(k);` },
  { id: "passed-on-resolved-with", body: `${FIVE}const q = new Promise<void>((resolve) => { const m: Promise<void> = n.then(undefined, () => {}); resolve(m); });\nasync function main(): Promise<void> { const u: unknown = await q; console.log(u); } main();` },
  { id: "passed-on-unseen", body: `${GIVEN}const fs: (() => void)[] = [g];\nconst p5: Promise<number> = Promise.resolve(5);\nconst q: Promise<void> = p5.then(undefined, () => {});\nq.then(() => { console.log("ok"); });` },
  { id: "passed-on-nothing", body: `const n: Promise<void> = Promise.resolve();\nconst q: Promise<void> = n.then(undefined, () => {});\nasync function main(): Promise<void> { const u: unknown = await q; console.log(u); } main();` },
  // A `Promise<void>`'s `resolve` where a value is passed.
  { id: "resolve-any", body: `const done = new Promise<void>((r) => { const go: any = r; go(42); });\nconst a: any = done;\na.then((v: any) => { console.log("v", String(v)); });` },
  { id: "resolve-event", body: `${EVENTS}const done = new Promise<void>((r) => { em.once("x", r); });\nem.emit("x", 5);\n${SHOW}` },
  { id: "resolve-cast", body: `const done = new Promise<void>((resolve) => { [5].forEach(resolve as unknown as (n: number) => void); });\n${SHOW}` },
  { id: "resolve-then-cast", body: `const done = new Promise<void>((resolve) => { Promise.resolve(5).then(resolve as unknown as (n: number) => void); });\n${SHOW}` },
  { id: "resolve-each", body: `const done = new Promise<void>((resolve) => { const f: () => void = resolve; [5].forEach(f); });\n${SHOW}` },
  { id: "resolve-any-adapter", body: `${LIST}const k: () => unknown = fs[0] as any; [5].map(k);\n${SHOW}` },
  { id: "resolve-bound", body: `${LIST}const k: () => unknown = (fs[0] as any).bind(null) as any; [5].map(k);\n${SHOW}` },
  { id: "resolve-bound-argument", body: `${LIST}const b: any = (fs[0] as any).bind(null); b(5);\n${SHOW}` },
  { id: "resolve-apply", body: `${LIST}const a: any = fs[0]!;\nconst k: () => unknown = a;\nconst b: any = k;\nb.apply(null, [5]);\n${SHOW}` },
  { id: "resolve-after-no-call", body: `${LIST}const r: any = fs[0]; const n: any = 3; try { n(); } catch { console.log("te"); } r(5);\n${SHOW}` },
  { id: "resolve-after-throw", body: `${LIST}const t: any = () => { throw new Error("x"); }; try { t(); } catch {} const r: any = fs[0]; r(5);\n${SHOW}` },
  { id: "resolve-re-entered", body: `${LIST}const r: any = fs[0]; const h: any = () => { const z: any = () => 0; z(); r(5); }; h();\n${SHOW}` },
  { id: "resolve-listeners", body: `${EVENTS}${LIST}em.on("x", fs[0]!); (em.listeners("x")[0] as any)(5);\n${SHOW}` },
  { id: "resolve-thenable-any", body: `${LIST}const o: any = { then: fs[0] }; Promise.resolve(o); void (async () => { await o; })();\n${SHOW}` },
  { id: "resolve-to-json", body: `${LIST}const o: any = { toJSON: fs[0] }; console.log(JSON.stringify({ k: o } as any));\n${SHOW}` },
  { id: "resolve-setter", body: `${LIST}const o: any = {}; Object.defineProperty(o, "x", { set: fs[0] as any }); o.x = 5;\n${SHOW}` },
  { id: "resolve-replacer", body: `${LIST}const s: any = "abc"; s.replace("b", fs[0]);\n${SHOW}` },
  { id: "resolve-tag", body: `${LIST}const k: any = fs[0]!;\nk\`x\`;\n${SHOW}` },
  { id: "resolve-spread", body: `${LIST}const mk = (): any[] => { const h: any = () => 1; h(); return [5]; }; (fs[0] as any)(...mk());\n${SHOW}` },
  { id: "resolve-async-call", body: `${LIST}const w: any = async (f: any) => { await null; f(5); }; w(fs[0]);\n${SHOW}` },
  { id: "resolve-construct", body: `${LIST}try { new (fs[0] as any)(5); } catch { console.log("te"); }\n${SHOW}` },
  { id: "resolve-generator", body: `${LIST}const a: any = fs[0]!;\nfunction* gen(): Generator<() => unknown> { yield a; }\nfor (const k of gen()) [5].map(k);\n${SHOW}` },
  { id: "resolve-class-field", body: `${LIST}class C { k: () => unknown; constructor(k: () => unknown) { this.k = k; } }\nconst c = new C(fs[0]! as any);\n[5].forEach(c.k);\n${SHOW}` },
  { id: "resolve-map-value", body: `${LIST}const m = new Map<string, () => unknown>();\nm.set("k", fs[0]! as any);\n[5].map(m.get("k")!);\n${SHOW}` },
  { id: "resolve-set-each", body: `${LIST}const k: () => unknown = fs[0]! as any;\nnew Set([5]).forEach(k);\n${SHOW}` },
  { id: "resolve-sort", body: `${LIST}const a: any = fs[0]!;\nconst k: () => number = a;\ntry { [5, 6].sort(k); } catch (e) { console.log("threw"); }\n${SHOW}` },
  { id: "resolve-rest", body: `${LIST}function run(...ks: (() => unknown)[]): void { [5].map(ks[0]!); }\nrun(fs[0]! as any);\n${SHOW}` },
  { id: "resolve-generic", body: `${LIST}function id<T>(x: T): T { return x; }\nconst k: () => unknown = id<any>(fs[0]!);\n[5].map(k);\n${SHOW}` },
  { id: "resolve-shown", body: `const made: { go: () => void }[] = [];\nconst done = new Promise<void>((resolve) => { made.push({ go: resolve }); });\nconst seen: unknown = made[0];\nconst go = (seen as { go?: unknown }).go;\nif (typeof go === "function") go(5);\n${SHOW}` },
  { id: "resolve-inner-event", body: `${EVENTS}${LIST}const k: () => unknown = fs[0]! as any;\nem.on("x", () => { [5].map(k); });\nem.emit("x");\n${SHOW}` },
  // The same, where nothing or undefined is passed.
  { id: "resolve-nothing-timer", body: `const done = new Promise<void>((resolve) => setTimeout(resolve, 1)); done.then(() => { console.log("done"); });` },
  { id: "resolve-nothing-queue", body: `const q: Array<() => void> = []; const done = new Promise<void>((r) => q.push(r)); done.then(() => { console.log("done"); }); const n = q.shift(); if (n) n();` },
  { id: "resolve-nothing-immediate", body: `${LIST}setImmediate(fs[0]!);\n${SHOW}` },
  { id: "resolve-nothing-event", body: `${EVENTS}${LIST}const k: () => unknown = fs[0]! as any;\nem.on("x", k);\nem.emit("x");\n${SHOW}` },
  { id: "resolve-nothing-bound", body: `${LIST}const a: any = fs[0]!;\nconst k: () => unknown = a.bind(null);\nk();\n${SHOW}` },
  { id: "resolve-nothing-apply", body: `${LIST}const a: any = fs[0]!;\na.apply(null, []);\n${SHOW}` },
  { id: "resolve-nothing-finally", body: `${LIST}const k: () => void = fs[0]! as any;\nPromise.resolve(5).finally(k);\n${SHOW}` },
  { id: "resolve-nothing-undefined", body: `${LIST}const a: any = fs[0]!;\na(undefined);\n${SHOW}` },
  { id: "resolve-nothing-async-executor", body: `const done = new Promise<void>(async (resolve) => { await null; resolve(); });\n${SHOW}` },
  { id: "resolve-nothing-race", body: `const done = Promise.race([new Promise<void>((r) => setTimeout(r, 1)), new Promise<void>((r) => setTimeout(r, 50))]);\n${SHOW}` },
  { id: "resolve-nothing-with-resolvers", body: `const w = Promise.withResolvers<void>(); w.promise.then(() => console.log("ok")); w.resolve();` },
  { id: "resolve-nothing-itself", body: `${LIST}const a: any = fs[0]; a(); a(5); [5].forEach(fs[0]!);\n${SHOW}` },
  // Thenables, awaits and values returned.
  { id: "settled-later", body: `function later(n: number): PromiseLike<void> {\n  return { ${THEN} {\n    console.log("then", n);\n    return new Promise<void>((resolve) => { resolve(); }).then(done, failed);\n  } };\n}\nasync function main(): Promise<void> { await later(1); console.log("woke"); await later(2); console.log("end"); }\nmain();` },
  { id: "settled-dynamic", body: `const task: PromiseLike<void> = {\n  ${THEN} {\n    if (done) done();\n    return new Promise<void>(() => {}).then(done, failed);\n  },\n};\nconst t: any = task;\nt.then(() => { console.log("dyn"); });` },
  { id: "settled-real-list", body: `const task = new Promise<void>((resolve) => { resolve(); });\nconst fs: (() => void)[] = [() => { console.log("slot"); }];\ntask.then(fs[0]!);` },
  { id: "settled-real-async", body: `const task = new Promise<void>((resolve) => { resolve(); });\ntask.then(async () => { await null; console.log("then"); });` },
  { id: "settled-real-twice", body: `${GIVEN}const fs: (() => void)[] = [g];\nconst p: Promise<void> = Promise.resolve(); p.then(fs[0]!); p.finally(fs[0]!);` },
  { id: "settled-result-kept", body: `const give: () => void = () => 5;\nconst seen: unknown = give();\nconsole.log(seen);` },
  { id: "settled-union", body: `const f: (v: void | number) => void = (v) => { console.log("a", v); };\nf();` },
  // A type with a void parameter, `V`, takes in a function that looks at it.
  { id: "void-parameter-any", body: `${V}const g: any = (v?: unknown): void => { console.log("given", v); };\nconst f: V = g;\n${EACH}` },
  { id: "void-parameter-field", body: `${V}${GIVEN}const o: { f: V } = { f: g };\n{ const k: () => void = o.f; [5].forEach(k); }` },
  { id: "void-parameter-list", body: `${V}${GIVEN}const gs = [g];\nconst fs: V[] = [...gs];\n{ const k: () => void = fs[0]!; [5].forEach(k); }` },
  { id: "void-parameter-map", body: `${V}${GIVEN}const m = new Map<string, V>([["a", g]]);\n{ const k: () => void = m.get("a")!; [5].forEach(k); }` },
  { id: "void-parameter-returned", body: `${V}${GIVEN}function make(): V { return g; }\n{ const k: () => void = make(); [5].forEach(k); }` },
  { id: "void-parameter-async", body: `${V}${GIVEN}async function make(): Promise<V> { return g; }\nmake().then((f) => { ${EACH} });` },
  { id: "void-parameter-yielded", body: `${V}${GIVEN}function* make(): Generator<V> { yield g; }\nfor (const f of make()) ${EACH}` },
  { id: "void-parameter-destructured", body: `${V}${GIVEN}let f: V = () => {};\n[f] = [g];\n${EACH}` },
  { id: "void-parameter-callback", body: `${V}${GIVEN}function take(cb: (f: V) => void): void { cb(g); }\ntake((f) => { ${EACH} });` },
  { id: "void-parameter-getter", body: `${V}${GIVEN}const o = { get f(): V { return g; } };\n{ const k: () => void = o.f; [5].forEach(k); }` },
];

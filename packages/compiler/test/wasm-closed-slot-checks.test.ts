/* The checks a lowering with closed slots must pass (SEMANTICS.md S172, S173)
 * and what each of them lets through because nothing is lost there:
 *
 *   tuple     the array methods of TypeScript's library, which no tuple's
 *             record has (exprs/object-literal-generic.ts)
 *   job       the result of a thenable's `then`, which the job that calls
 *             it throws away (thenables/settle.ts, L2)
 *   helper    the compiler's own functions, whose place is that of a
 *             function of the program (IrFunction.synthesized, G5)
 *   void      the two types that keep a void parameter, `resolve`'s and a
 *             `then` callback's, in their own place, and a callback of
 *             `then` that is seen to take nothing (void-parameters.ts, V1)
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
 * OTHER and MEMBER rows are ways out that other rules refuse too. The
 * programs without such a member are the HINT row, the first MAPPED rows and
 * some FAMILY_HINT rows. */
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

const PLAIN = "const plain = (go: () => void): void => { go(); };\n";
const RESOLVED = "new Promise<void>((resolve) => { resolve(); })";
const MATCH: Row[] = [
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
  { id: "reaction-list", src: thenable("if (done) { const d: () => unknown = done; const fs = [d]; fs.forEach((f) => { f(); }); }") },
  { id: "reaction-instance", src: thenable("if (done) new Held(done).go();", "class Held { constructor(private readonly f: () => unknown) {} go(): void { this.f(); } }\n") },
  // A callback of `then` that is seen to take nothing.
  ...[
    ["literal", "then(() => { console.log(\"woke\"); })"],
    ["function", "then(function () { console.log(\"woke\"); })"],
    ["declared", "then(woke)", "function woke(): void { console.log(\"woke\"); }\n"],
    ["bound", "then(woke)", "const woke = (): void => { console.log(\"woke\"); };\n"],
    ["none", "then(undefined, () => {})"],
    ["null", "then(null, () => {})"],
    ["choice", "then(api ? () => { console.log(\"woke\"); } : () => {})"],
  ].map(([id, call, before = ""]) => ({ id: `void-then-${id}`, src: program(`${before}${later("", RESOLVED)}const done = (async (): Promise<void> => { await later(); console.log("waited"); await later(); })();\nlater().${call};`) })),
  { id: "void-resolve-bound", src: program("const done = new Promise<void>((resolve) => { const r = resolve; r(); });") },
  { id: "void-resolvers", src: program("const w: PromiseWithResolvers<void> = Promise.withResolvers<void>();\nconst done = w.promise;\nw.resolve();") },
  // The library's own type of an executor holds `resolve`'s, in its place.
  { id: "void-executor-type", src: program(`${PLAIN}const ex: ConstructorParameters<typeof Promise<void>>[0] = plain;\nconst done = new Promise<void>(ex);`) },
  { id: "void-executor-choice", src: program(`${PLAIN}const slow = (go: () => void): void => { setTimeout(go, 1); };\nconst done = new Promise<void>(api ? plain : slow);`) },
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

/** A function that shows what it is given. */
const G = `(v?: unknown): void => { console.log("given", v); }`;
const BORROWED = /takes its type from a promise's 'resolve' or a callback of 'then'/;
const UNSEEN = /a value given to this function could be lost.*; use a function without parameters/;
const voids = (id: string, body: string, hint?: RegExp): Row => guard(id, `${API}${body}\nexport {};`, hint);
const callback = (id: string, before: string, given: string, hint?: RegExp): Row => voids(id, `${before}\n${later("if (done) { const k = done as unknown as () => unknown; [5].map(k); }")}later().then(${given});`, hint);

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
  // V1: no type may drop a void parameter.
  ["void", [
    voids("alias", `type V = (v: void) => void;\nconst f: V = ${G};`, /type 'V' would be lost, since 'v' is void; write '\(\) => void' instead/),
    voids("any", `const g: any = ${G};\nconst f: (v: void) => void = g;`, /write '\(\) => void' instead/),
    voids("literal", "const f = (v: void): void => {};\n[undefined].forEach(() => { f(); });", /this function has a parameter 'v' of type void.*; drop the parameter/),
    voids("member", `interface Sink { put(v: void): void }\nconst s: Sink = { put: ${G} };\ns.put();`, /write '\(\) => void' instead/),
    voids("generic", `type F<T> = (v: T) => void;\nconst f: F<void> = ${G};\nf();`, /would be lost, since 'v' is void/),
    // The parameter after it has a place to keep.
    voids("first", "const f: (v: void, n: number) => void = (v?: unknown, n?: number) => { console.log(v, n); };\nconsole.log(typeof f);", /write '\(v: unknown, n: number\) => void' instead/),
    voids("first-literal", "const f = (v: void, n: number): void => { console.log(n); };\nconst g = f;\ng(undefined, 1);", /; declare it as 'unknown'/),
    voids("library", `const us: undefined[] = [undefined];\nus.forEach(() => {});`, /the type comes from a library's declarations and can't be changed in the program/),
  ]],
  // The exceptions are the standard library's, not anything of that name.
  ["void-name", [
    voids("then", `class Task { then(done: (v: void) => void): void { done(); } }\nnew Task().then(${G});`, /since 'v' is void/),
    voids("promise-like", `namespace own { export interface PromiseLike { then(done: (v: void) => void): void } }\nconst t: own.PromiseLike = { then(done) { done(); } };\nt.then(${G});`, /since 'v' is void/),
  ]],
  // They hold for the parameter itself, not for its type elsewhere.
  ["void-borrowed", [
    voids("typeof", `const done0 = new Promise<void>((resolve) => { const f: typeof resolve = ${G}; f(); });`, BORROWED),
    voids("list", `const done0 = new Promise<void>((resolve) => { const fs = [resolve]; fs.push(${G}); });`, BORROWED),
    voids("spread", `const gs = [${G}];\nconst done0 = new Promise<void>((resolve) => { const fs = [resolve, ...gs]; const ks: (() => void)[] = fs; [5].forEach(ks[1]!); });`, BORROWED),
    voids("resolvers", `const w: PromiseWithResolvers<void> = Promise.withResolvers<void>();\nw.resolve = ${G};\nconst k: () => void = w.resolve;\n[5].forEach(k);`, /drop the parameter/),
    voids("written", `const done0 = new Promise<void>((resolve) => { resolve = ${G}; resolve(); });`, /drop the parameter/),
    voids("for-of", `const g = ${G};\nconst done0 = new Promise<void>((resolve) => { for (resolve of [g]) { const k: () => void = resolve; [5].forEach(k); } });`, BORROWED),
  ]],
  // A callback of a thenable's `then` that could look at what it is given.
  ["void-callback", [
    callback("list", `const fs: (() => void)[] = [${G}];`, "fs[0]!", UNSEEN),
    callback("any", `const g: any = ${G};`, "g as () => void", UNSEEN),
    callback("cast", `const g = ${G};`, "g as () => void", UNSEEN),
    callback("let", "let g = (): void => {};", "g", UNSEEN),
    callback("optional", `const g = ${G};`, "g", UNSEEN),
    callback("declared", `function g(v?: unknown): void { console.log("given", v); }`, "g", UNSEEN),
    // One declaration takes nothing, and another one shows that it does.
    callback("overloaded", `function g(): void;\nfunction g(v: unknown): void;\nfunction g(v?: unknown): void { console.log("given", v); }`, "g", UNSEEN),
    // No first parameter of `then`, nor of the library's `Promise`.
    voids("second", `const inner: PromiseLike<void> = { then(cb?: any): any { if (cb) cb(5); return inner; } };\nconst g = ${G};\nconst t: PromiseLike<void> = { then(done?: any, failed?: any, more: () => void = g): any { inner.then(more); return inner; } };\nt.then(() => {});`, UNSEEN),
    voids("own-class", `${later("if (done) { const k = done as unknown as () => unknown; [5].map(k); }")}class Mine { constructor(run: (go: () => void) => void) { const g = ${G}; run(g); } }\nnew Mine((go) => { later().then(go); });`, UNSEEN),
    // (No callback can read its arguments, whatever it is given to.)
    callback("arguments", "function g(): void { console.log(arguments.length); }", "g"),
    callback("rest", "", "(...rest) => { console.log(rest.length); }", /drop the parameter/),
    callback("parameter", "", "(v) => { console.log(v); }", /drop the parameter/),
  ]],
];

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
  stops("getter", `${CALL}interface Getter { readonly go: () => void }\nconst gs: Getter[] = [];\nconst done = new Promise<void>((resolve) => { gs.push({ get go(): () => void { return resolve; } }); });\ncall(gs[0]!.go);`),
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
  stops("union", `${CALL}const all: ([() => void] | null)[] = [];\nconst done = new Promise<void>((resolve) => { const go: () => void = resolve; all.push([go]); });\nconst t = all[0]!;\nif (t) { const xs: readonly (() => void)[] = t; call(xs[0]); }`),
  stops("method", `${CALL}class Box { t: [() => void] = [() => {}]; list(): readonly (() => void)[] { return this.t; } }\nconst box = new Box();\nconst done = new Promise<void>((resolve) => { box.t = [resolve]; });\ncall(box.list()[0]);`),
  stops("callback", `const done = new Promise<void>((resolve) => { const f: () => void = resolve; [5].forEach(f); });`),
  stops("then", `const done = new Promise<void>((resolve) => { const f: () => void = resolve; Promise.resolve(5).then(f); });`),
  stops("field", `${SLEEPER}${SLEEP}const f = heap[0]!.resolve;\n[5].forEach(f);`),
  stops("cast-field", `${SLEEPER}${SLEEP}[5].forEach(heap[0]!.resolve as unknown as (n: number) => void);`),
  stops("key", `${CALL}interface Bag { go: () => void; [k: string]: () => void }\nconst bags: Bag[] = [];\nconst done = new Promise<void>((resolve) => { bags.push({ go: resolve }); });\nconst k: string = ["go"].join();\ncall(bags[0]![k]);`),
  stops("union-key", `${CALL}interface A { k: "a"; go: () => void }\ninterface B { k: "b"; go: () => void; n: number }\nconst us: (A | B)[] = [];\nconst done = new Promise<void>((resolve) => { const go: () => void = resolve; us.push({ k: "a", go }); });\nfunction pick(u: A | B, k: "k" | "go"): unknown { return u[k]; }\ncall(pick(us[0]!, "go"));`),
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
  // The function between has no parameter, and calls it with an empty list.
  caller("any-adapter", "const k: () => unknown = fs[0] as any;\n[5].map(k);"),
  caller("bound-adapter", "const k: () => unknown = (fs[0] as any).bind(null) as any;\n[5].map(k);"),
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
  reaction("any-field", thenable("if (done) { const d: () => unknown = done; const box: any = { d }; box.d(5); }")),
  reaction("any-array", thenable("if (done) { const d: () => unknown = done; const l: any[] = [d]; l[0](5); }")),
  reaction("cast", thenable("if (done) [5].map(done as unknown as (n: number) => unknown);")),
  reaction("cast-then", thenable("if (done) Promise.resolve(5).then(done as unknown as (n: number) => void);")),
  reaction("cast-record", thenable("if (done) { const d: () => unknown = done; const r = { m: d }; const s = r as unknown as { m: (n: number) => unknown }; [5].forEach(s.m); }")),
  reaction("method", thenable("if (done) { const d: () => unknown = done; const s: Sink = { m: d }; s.m(5); }", "interface Sink { m(x: unknown): unknown }\n")),
  reaction("never", thenable("if (done) [5].forEach(done as never);")),
  reaction("never-variable", thenable("if (done) { const f: (n: number) => unknown = done as never; f(5); }")),
  reaction("any-variable", thenable("if (done) { const f: (n: number) => unknown = done as any; f(5); }")),
  reaction("overload", thenable("if (done) relay(done);", "function relay(f: () => unknown): void;\nfunction relay(f: (v: any) => unknown): void { f(5); }\n")),
  reaction("loop-variable", thenable("if (done) { const d: () => unknown = done; for (f of [d]) f(5); }", "let f: (v: any) => unknown = () => 0;\n")),
  reaction("map", thenable("if (done) { m.set(\"a\", done as unknown as () => unknown); [5].forEach(m.get(\"a\")!); }", "const m = new Map<string, () => unknown>();\n")),
  reaction("new", thenable("new B();\nif (done) new A(done);", "class A { constructor(f: () => unknown) { [5].forEach(f); } }\nclass B extends A { constructor() { super(() => 1); } }\n")),
  // Dynamic code waits for the thenable: its callback has no parameter here.
  { id: "dynamic", src: program(`${later("if (done) [5].map(done as unknown as (n: number) => unknown);")}const a: any = later();
const done = new Promise<unknown>((ok) => { a.then((v: unknown) => { ok(v); }); });`), fence: { text: /a callback for a promise of nothing was called where an argument may be lost/, stdout: "team\n" } },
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

/* The hint about a void parameter is for a program whose generic member could
 * compile without it. This one has no such member. */
const HINT: Row[] = [
  { id: "none", src: `const ready: Promise<void> = Promise.resolve();\nready.then((v) => { console.log("ready"); });\nconsole.log(new Intl.Segmenter("en"));\nexport {};`, refuses: /SC/, refusesHint: /^(?![\s\S]*the generic member could compile)/ },
];

/* A mapped type under a top-level name is an open type parameter only where
 * an argument of the name holds one (GH #1169). Without that, the first four
 * programs' `Fields` took the `any` of `list[i]` for a value that goes into a
 * type parameter, which `run<void>` makes void somewhere. These four are
 * compiled for their overloads, not a generic member; m4 and m5 with record
 * families. The GROWING rows use no generic with void, so nothing asks what is
 * behind the name: `List` refers to itself with ever larger arguments, and
 * the check would give up. The others are refused for a type parameter behind
 * a mapped type, which one thing alone shows: the arguments of its name, the
 * place of its name, or what the row is called after. What a constructor
 * gives, and a name inside a function's result, other rules refuse here too:
 * wasm-void-budget.test.ts has them ('behind a name'). */
const OVERLOADS = `interface One { readonly blueprint: string }
interface Row { readonly comp: string; readonly row: string }
function f(name: string): One;
function f(comp: string, row: string): Row;
function f(name: string, row?: string): One | Row { return row !== undefined ? { comp: name, row } : { blueprint: name }; }
interface Over { get(name: string): One; get(comp: string, row: string): Row }
const over: Over = { get get() { return f; } };
console.log(over.get("a").blueprint);
`;
const FAMILIES = `interface A { w: number; k: number }
interface B { w: number; k: number; s?: string }
const a: A = { w: 1, k: 2 };
const bs: B[] = [];
bs.push(a);
bs[0]!.s = "S";
console.log(a.w, bs[0]!.s);
`;
const names = (fields: string): string => `${OVERLOADS}type Fields = ${fields};
interface Ev { readonly event: string; readonly fields?: Fields }
type Hearable = Ev | "times";
const names = (list: readonly Hearable[] | undefined): string[] => {
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new TypeError("no list");
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const one: Hearable | null | undefined = list[i];
    out.push(typeof one === "string" ? one : one ? one.event : "gap");
  }
  return out;
};
const run = <T>(g: () => T): T => g();
run<void>(() => { console.log(names([{ event: "a" }, "times"]), names(undefined)); });
export {};`;
const MAPPED_FIELDS = "Readonly<Record<string, number>>";
const PLAIN_FIELDS = "{ readonly [k: string]: number }";
const LOST_BEHIND = /an 'any' goes into a type parameter that is void in some use/;
const lost = (id: string, body: string): Row => guard(id, `${API}${body}\nconsole.log(v);\nexport {};`, LOST_BEHIND);
const GROWING = `interface Same { same<N extends string>(name: string): { readonly name: string; readonly kind: N | string } }
const same: Same = { same(name: string) { return { name, kind: name }; } };
console.log(same.same<"a" | "b">("team").name);
interface List<T> { readonly size: number; chunk(n: number): List<T[]> }
interface State { rows: List<number>; n: number }
`;
/** Only `type` says that a function gives something with a `T` in it. */
const made = (id: string, type: string): Row => lost(id, `function make<T>(): ${type} { return null as never; }\nconst run = <U>(g: () => U): U => g();\nrun<void>(() => {});\nconst v = typeof make<number>;`);
const boxed = (id: string, type: string, of: string, value: string, read: string, bound = ""): Row => lost(id, `function box<T${bound}>(x: any): ${type} { return x; }\nconst v: any = box<${of}>(${value})${read};`);
const MAPPED: Row[] = [
  { id: "named", src: names(MAPPED_FIELDS) },
  { id: "plain", src: names(PLAIN_FIELDS) },
  { id: "families-named", src: `${FAMILIES}${names(MAPPED_FIELDS)}` },
  { id: "families-plain", src: `${FAMILIES}${names(PLAIN_FIELDS)}` },
  lost("argument", `type Box<T> = Partial<T>;\nfunction box<T extends object>(x: any): Box<T> { return x; }\nconst v: any = box<{ r: undefined; s: number }>({ r: 5, s: 1 }).r;`),
  // The name is inside the generic: `T` is no argument of it.
  lost("inner-name", `function box<T extends object>(x: any) { type Box = { [K in keyof T]?: T[K] }; const b: Box = x; return b; }\nconst v: any = box<{ r: undefined; s: number }>({ r: 5, s: 1 }).r;`),
  { id: "list-pick", src: `${GROWING}const raw: any = 3;\nconst s: Pick<State, "n"> = { n: raw };\nconsole.log(s.n);\nexport {};` },
  { id: "list-record", src: `${GROWING}function load(x: any): Readonly<Record<string, List<number>>> { return x; }\nconsole.log("ok");\nexport {};` },
  { id: "list-partial", src: `${GROWING}function load(x: any): Partial<State> { return x; }\nconsole.log("ok");\nexport {};` },
  made("function-result", "Readonly<{ f: () => T }>"),
  made("function-parameter", "Readonly<{ f: (x: T) => number }>"),
  boxed("keyof", "Record<string, keyof T>", "void", `{ v: "z" }`, `["v"]`),
  boxed("template", "Partial<{ v: `${T}`; n: number }>", "never", `{ v: "z", n: 1 }`, ".v", " extends string"),
  boxed("uppercase", "Partial<{ v: Uppercase<T>; n: number }>", "never", `{ v: "Z", n: 1 }`, ".v", " extends string"),
  { ...lost("declared", `import type { Cell } from "./types.js";\nfunction box<T>(x: any): Record<string, Cell<T>> { return x; }\nconst v: any = box<void>({ a: { v: 5 } })["a"]!.v;`), files: { "types.d.ts": "export type Cell<T> = { v: T };\n" } },
];

/* An `any` can't become a record that holds a function. The void check rests
 * on that: holdsOpen (void-types.ts) does not see the `T` of `get`. If
 * 'function-beside-name' fails because an `any` can now become one, holdsOpen
 * has to look into functions first: Node prints 5 here, and `void` loses it. */
const BESIDE = (get: string, value: string, read: string): string => `${API}const run = <U>(g: () => U): U => g();
run<void>(() => {});
function box<T>(x: any): { m: Readonly<Record<string, number>>; ${get}n: number } { return x; }
const v: any = box<void>({ m: { k: 1 }, ${value}n: 5 }).${read};
console.log(v);
export {};`;
MAPPED.push(
  { ...guard("function-beside-name", BESIDE("get: () => T; ", "get: () => 5, ", "get()")), refusesText: /using an 'any' value where '\{ get: [^']*' is expected/ },
  { id: "number-beside-name", src: BESIDE("", "", "n") },
);

/* The hint of a program that needs record families too: the loss that closed
 * slots beside them would have, with its line (`slots-alone`, for comparison,
 * needs no families). A program refused for something else besides has none,
 * whether it loses a value or not. */
const DROPS = `const g: () => void = () => 5;\nconst w: any = g();\nconsole.log(w);\n`;
const UNRELATED = `console.log(new Intl.Segmenter("en"));\n`;
const lineOf = (src: string, text: string): number => src.slice(0, src.indexOf(text)).split("\n").length;
const hinted = (id: string, src: string, member: string, at: string, reason: string): Row =>
  ({ id, src: `${src}export {};`, refuses: /SC/, refusesHint: new RegExp(`the ${member} member could compile, but at main\\.ts:${lineOf(src, at)} ${reason}`) });
const unhinted = (id: string, src: string): Row => ({ id, src: `${src}export {};`, refuses: /SC/, refusesHint: /^(?![\s\S]*member could compile)/ });
const FAMILY_HINT: Row[] = [
  hinted("generic", `${FAMILIES}${API}${DROPS}`, "generic", "() => 5", "this function's result would be lost"),
  hinted("overloads", `${FAMILIES}${OVERLOADS}${DROPS}`, "interface", "() => 5", "this function's result would be lost"),
  hinted("parameter", `${FAMILIES}${API}function box<T>(x: any): T {\n  return x;\n}\nconst v: any = box<void>(5);\nconsole.log(v);\n`, "generic", "x;\n}", "an 'any' goes into a type parameter that is void in some use"),
  hinted("slots-alone", `${API}${DROPS}`, "generic", "() => 5", "this function's result would be lost"),
  unhinted("unrelated", `${FAMILIES}${API}${UNRELATED}`),
  unhinted("unrelated-and-lost", `${FAMILIES}${API}${DROPS}${UNRELATED}`),
];

const SUITES: [string, Row[]][] = [["match", MATCH], ...GUARDS.map(([name, rows]): [string, Row[]] => [`guard-${name}`, rows]), ["stops", STOPS], ["callers", CALLERS], ["reaction", REACTION], ["other", OTHER], ["member", MEMBER], ["hint", HINT], ["mapped", MAPPED], ["family-hint", FAMILY_HINT]];
describe.each(["wasm", "wasm-native"] as const)("%s", (backend) => {
  for (const [kind, rows] of SUITES) test.each(rows.map((r) => ({ ...r, id: `checks-${kind}-${r.id}` })))("$id", (r) => check(r, backend));
});

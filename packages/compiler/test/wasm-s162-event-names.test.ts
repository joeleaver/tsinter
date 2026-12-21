/* An event name's TYPE is not its value (SEMANTICS.md S162 item 8, GH
 * #722, exprs/literal-arg.ts). A name typed 'a' may hold 'b' by the time
 * `e.on(n, f)` or `e.emit(n)` runs; before #722 every such site used 'a'.
 * Each row, on both WasmGC lanes with the narrowing overlay off and on:
 *
 *   right   equals Node: a name the text does not prove puts its emitter
 *           family in dynamic mode, whose table is keyed by the name the
 *           program holds (events/dynamic.ts), where dynamic mode lowers
 *           every use of the family, and keeps it static otherwise
 *           (events/dyn-family.ts);
 *   stop    a static family (a stream subclass, an emit override, a
 *           family dynamic mode cannot lower) stops by name unless the
 *           name holds its literal, after Node's prefix, having
 *           evaluated the receiver, the name and every later argument
 *           once in Node's order;
 *   refuse  what develop refuses too: a plain function's `this`, and a
 *           `this`-reading listener at a computed name;
 *   held    GH #839: a name, receiver, listener or argument a later operand
 *           reassigns is used as it was at its own place, both ways: a
 *           match overwritten runs, a mismatch overwritten stops; and an
 *           operand nothing can change takes no hidden local;
 *   bytes   names the text proves keep develop's code: the same binary as
 *           the literal, and an unproven one does not. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** `stale(v)` answers v while its type says 'a': a write through a looser
 * alias of the array the value comes from (the issue's program). */
const STALE = `const set = <T>(o: T[], v: T): void => { o[0] = v; }; const sl: 'a'[] = ['a'];
const stale = (v: string): 'a' => { set<string>(sl, v); return sl[0]!; };`;

/** `as<'c'>(v)` answers v while its type says 'c': a cast the type checker takes on trust. */
const AS = "const as = <K extends string>(v: string): K => v as K;";

const EE = `import { EventEmitter } from "node:events";`;

const RIGHT: { id: string; src: string; files?: Record<string, string> }[] = [
  // the issue's program, as filed
  { id: "722", src: `${EE}\n${STALE}\nconst e = new EventEmitter(); const n = stale('b');
e.on('b', () => console.log('got b')); e.on('a', () => console.log('got a'));
e.emit(n);` },
  // on / once / prependListener register under the name held
  { id: "on", src: `${EE}\n${STALE}\nconst e = new EventEmitter();
e.on(stale('b'), (x: number) => console.log('on b', x));
e.once(stale('b'), (x: number) => console.log('once b', x));
e.prependListener(stale('b'), (x: number) => console.log('pre b', x));
e.on('a', (x: number) => console.log('a', x));
console.log(e.emit('b', 1), e.emit('b', 2), e.emit('a', 3), e.listenerCount('b'), e.listenerCount('a'));` },
  // off / removeListener remove under the name held
  { id: "off", src: `${EE}\n${STALE}\nconst e = new EventEmitter();
const f = (): void => console.log('f'); const g = (): void => console.log('g');
e.on('a', f); e.on('b', f); e.on('b', g);
e.off(stale('b'), f); e.emit('a'); e.emit('b');
e.removeListener(stale('b'), g); console.log(e.emit('b'), e.listenerCount('a'));` },
  // emit with arguments, and listenerCount, by the name held
  { id: "emit-count", src: `${EE}\n${STALE}\nconst e = new EventEmitter();
e.on('b', (x: number, s: string) => console.log('b', x, s)); e.on('a', () => console.log('a'));
console.log(e.listenerCount(stale('b')), e.listenerCount(stale('a')), e.listenerCount(stale('c')));
console.log(e.emit(stale('b'), 7, 'seven'), e.emit(stale('c'), 1, 'x'));` },
  // a subclass family flips to dynamic mode; a family whose names are proven stays static beside it
  { id: "family", src: `${EE}\n${AS}\nclass Bus extends EventEmitter {} class Quiet extends EventEmitter {}
const b = new Bus(); const q = new Quiet();
b.on('go', (n: number) => console.log('bus go', n)); b.on('stop', (n: number) => console.log('bus stop', n));
q.on('go', (n: number) => console.log('quiet go', n));
b.emit(as<'go'>('stop'), 1); q.emit('go', 2); console.log(b.listenerCount('go'), b.eventNames());` },
  // a name read from a property (proven by nothing) and a `let` holding its literal both run
  { id: "property-let", src: `${EE}\nconst e = new EventEmitter();
const o: { ev: 'a' } = { ev: 'a' }; const alias: { ev: string } = o; alias.ev = 'b';
let l: 'a' = 'a'; l = 'a';
e.on('a', () => console.log('got a')); e.on('b', () => console.log('got b'));
e.emit(o.ev); e.emit(l);` },
  // a function listener that does not read `this` registers on a plain EventEmitter in dynamic mode
  { id: "function-listener", src: `${EE}\n${STALE}\nconst e = new EventEmitter();
function hear(x: number): void { console.log('heard', x); }
e.on(stale('b'), hear); e.on('b', function (x: number) { console.log('fn', x); });
e.emit('b', 4);` },
  // listeners the text does not show: a parameter, a `let`, a class arrow field (no function of the program reads its own `this`)
  { id: "param-listener", src: `${EE}\nconst e = new EventEmitter();
function hook(cb: (v: number) => void): void { e.on("ready", cb); }
hook((v) => console.log("ready", v));
let n: "z" = "z"; e.emit(n);
e.emit("ready", 5);` },
  { id: "let-listener", src: `${EE}\nconst e = new EventEmitter();
let cb = (v: number): void => console.log("let", v); cb = (v: number): void => console.log("let2", v);
e.on("ready", cb);
let n: "z" = "z"; e.emit(n);
e.emit("ready", 5);` },
  { id: "field-listener", src: `${EE}\nconst e = new EventEmitter();
class Box { onGo = (v: number): void => console.log("go", v); hook(): void { e.on("go", this.onGo); } }
new Box().hook();
let n: "z" = "z"; e.emit(n);
e.emit("go", 5);` },
  // the same with a name held that is not its literal: only dynamic mode answers it
  { id: "param-listener-held", src: `${EE}\n${STALE}\nconst e = new EventEmitter();
function hook(cb: (v: number) => void): void { e.on("b", cb); }
hook((v) => console.log("b", v)); e.on("a", (v: number) => console.log("a", v));
e.emit(stale("b"), 6);` },
  // a plain family beside an emit override: dynamic mode through the root type would reach the override, so both stay static
  { id: "beside-override", src: `${EE}\n${STALE}\nclass Logged extends EventEmitter { emit(event: string, ...args: unknown[]): boolean { console.log('emit', event); return super.emit(event, ...args); } }
const e = new EventEmitter(); e.on('a', () => console.log('got a')); e.emit(stale('a'));
const l = new Logged(); l.on('x', () => console.log('got x')); l.emit('x');` },
  // the same beside a subclass family's listeners(), which dynamic mode through the root type would reach
  { id: "beside-listeners", src: `${EE}\n${STALE}\nclass Bus extends EventEmitter {}
const e = new EventEmitter(); e.on('a', () => console.log('got a')); e.emit(stale('a'));
const b = new Bus(); b.on('x', () => console.log('got x')); console.log(b.listeners('x').length);` },
  // with noImplicitThis off a plain function reads its own `this`: the parameter's listener may be one, so the family stays static
  { id: "param-listener-this-beside", files: { "tsconfig.json": '{ "compilerOptions": { "strict": true, "noImplicitThis": false } }' },
    src: `${EE}\nconst e = new EventEmitter();
function kind(): string { return typeof this; } console.log(kind());
function hook(cb: (v: number) => void): void { e.on("ready", cb); }
hook((v) => console.log("ready", v));
let n: "z" = "z"; e.emit(n);
e.emit("ready", 5);` },
  // listeners() and rawListeners() have no dynamic-mode lowering: the family stays static
  { id: "listeners", src: `${EE}\nconst e = new EventEmitter();
e.on("a", () => {});
let n: "z" = "z"; e.emit(n);
console.log(e.listeners("a").length, e.rawListeners("a").length);` },
  // a JavaScript source's listener may read `this`, and listeners() in a JavaScript source has no dynamic-mode lowering:
  // the family stays static, decided before lowering (a JavaScript statement's refusal would be a run-time stop)
  { id: "js-listener", files: { "h.js": `${EE}\nexport const e = new EventEmitter();\nconst cbs = [(v) => console.log("js", v)];\ne.on("a", cbs[0]);\n` },
    src: `import { e } from "./h.js";\n${STALE}\ne.on("a", (v: number) => console.log("ts", v));\ne.emit(stale("a"), 1);` },
  { id: "js-listeners", files: { "h.js": `${EE}\nexport const e = new EventEmitter();\nexport const count = () => e.listeners("a").length;\n` },
    src: `import { e, count } from "./h.js";\n${STALE}\ne.on("a", (v: number) => console.log("ts", v));\nconsole.log(count());\ne.emit(stale("a"), 1);` },
  // a JavaScript source's arrow listener never reads `this`: the family takes dynamic mode and answers the name held
  { id: "js-arrow-held", files: { "h.js": `${EE}\nexport const e = new EventEmitter();\ne.on("b", (v) => console.log("js b", v));\n` },
    src: `import { e } from "./h.js";\n${STALE}\ne.on("a", (v: number) => console.log("ts a", v));\ne.emit(stale("b"), 1);` },
  // receivers the family rule types as the program text does (events/receiver-family.ts): each is a root-typed
  // site, so the 'error' listener it registers is in the table the dynamic family's emit reads
  // `?.` on `EventEmitter | undefined`
  { id: "root-optional", src: `${EE}\n${STALE}\nclass Bus extends EventEmitter { tag = 1; }
const bus = new Bus(); const r: EventEmitter | undefined = Math.random() < 2 ? bus : undefined;
bus.on('a', () => console.log('direct')); console.log(bus.emit(stale('a')));
r?.on('error', (x: Error) => console.log('root handled', x.message)); bus.emit('error', new Error('E1'));` },
  // `?.` through parentheses on `EventEmitter | null`
  { id: "root-optional-null", src: `${EE}\n${STALE}\nclass Bus extends EventEmitter { tag = 1; }
const bus = new Bus(); const r: EventEmitter | null = Math.random() < 2 ? bus : null;
bus.on('a', () => console.log('direct')); console.log(bus.emit(stale('a')));
(r)?.on('error', (x: Error) => console.log('root handled', x.message)); bus.emit('error', new Error('E1'));` },
  // a type parameter bounded by EventEmitter, instantiated at the root type
  { id: "root-generic", src: `${EE}\n${STALE}\nclass Bus extends EventEmitter { tag = 1; }
const bus = new Bus(); bus.on('a', () => console.log('direct')); console.log(bus.emit(stale('a')));
function attach<T extends EventEmitter>(r: T): void { r.on('error', (x: Error) => console.log('root handled', x.message)); }
const rr: EventEmitter = bus; attach(rr); bus.emit('error', new Error('E1'));` },
  // the same type parameter, and the same `?.` site, beside a family a computed name makes dynamic (develop answered
  // Uncaught Error for both: these the next pass cannot keep static)
  { id: "root-generic-computed", src: `${EE}\nclass Bus extends EventEmitter { tag = 1; }
const bus = new Bus(); const n: string = ['a'][0]!; bus.on('a', () => console.log('direct')); console.log(bus.emit(n));
function attach<T extends EventEmitter>(r: T): void { r.on('error', (x: Error) => console.log('root handled', x.message)); }
const rr: EventEmitter = bus; attach(rr); bus.emit('error', new Error('E1'));` },
  { id: "root-optional-computed", src: `${EE}\nclass Bus extends EventEmitter { tag = 1; }
const bus = new Bus(); const r: EventEmitter | undefined = Math.random() < 2 ? bus : undefined; const n: string = ['a'][0]!;
bus.on('a', () => console.log('direct')); console.log(bus.emit(n));
r?.on('error', (x: Error) => console.log('root handled', x.message)); bus.emit('error', new Error('E1'));` },
  // `this` in a method: the class's `this` type is its class, and only dynamic mode answers the name held
  { id: "this-receiver", src: `${EE}\n${STALE}\nclass Bus extends EventEmitter { fire(n: 'a'): boolean { return this.emit(n, 1); } }
const b = new Bus(); b.on('a', (x: number) => console.log('a', x)); b.on('b', (x: number) => console.log('b', x));
console.log(b.fire(stale('a')), b.fire(stale('b')));` },
  // listeners() through `?.` keeps the plain family static (decided before lowering; 17187a9d reached it by a second pass)
  { id: "root-optional-listeners", src: `${EE}\n${STALE}\nconst e = new EventEmitter();
const maybe: EventEmitter | undefined = Math.random() < 2 ? e : undefined;
e.on('a', () => console.log('A')); e.emit(stale('a')); console.log(maybe?.listeners('a').length);` },
  // calls the family walk does not place, beside a candidate: a specialized generic body's (the lowering's own receiver
  // check keeps the candidate static in the next pass). A generic class's `this.listeners`, and a shape-constrained
  // parameter bound to the root type: that call, taken at the root while Bus alone were dynamic, would register where
  // Bus's emit does not look
  { id: "generic-this-listeners", src: `${EE}\n${STALE}\nclass Box<T> extends EventEmitter { v: T; constructor(v: T) { super(); this.v = v; } names(): number { return this.listeners('a').length; } }
const b = new Box<number>(1); b.on('a', (x: number) => console.log('box a', x));
console.log(b.emit(stale('a'), 1)); console.log(b.names());` },
  { id: "generic-shape-root", src: `${EE}\n${STALE}\nclass Bus extends EventEmitter { tag = 1; }
function hook<T extends { on(n: 'error', f: (x: Error) => void): unknown }>(r: T): void { r.on('error', (x: Error) => console.log('hooked', x.message)); }
const bus = new Bus(); bus.on('a', () => console.log('bus a')); console.log(bus.emit(stale('a')));
hook<EventEmitter>(bus); bus.emit('error', new Error('E1'));` },
];

/** A family kept static by listeners(), so that each unproven name is
 * guarded; `as` as above. Lines 1 to 4 of its rows. */
const HELD = `${EE}\n${AS}\nclass K extends EventEmitter {} const k = new K(); console.log(k.listeners('a').length);
k.on('a', (x: number) => console.log('a', x)); k.on('b', (x: number) => console.log('b', x));`;

/** GH #839: the name holds 'a' at its place, and a later operand writes 'b'. */
const HELD_RIGHT: { id: string; src: string }[] = [
  // the issue's second program
  { id: "issue-false-stop", src: `${HELD}\nlet n: 'a' = 'a'; k.emit(n, ((n = as<'a'>('zz')), 1));` },
  { id: "called-function", src: `${HELD}\nlet n: 'a' = 'a'; function g(): number { n = as<'a'>('b'); return 1; } k.emit(n, g());` },
  { id: "called-closure", src: `${HELD}\nfunction go(): void { let n: 'a' = 'a'; const g = (): number => { n = as<'a'>('b'); return 1; }; k.emit(n, g()); } go();` },
  { id: "param", src: `${HELD}\nfunction go(n: 'a'): void { k.emit(n, ((n = as<'a'>('b')), 1)); } go('a');` },
  // read and written through captures of the parameter
  { id: "param-captured", src: `${HELD}\nfunction go(n: 'a'): void { const g = (): number => { n = as<'a'>('b'); return 1; }; (() => { k.emit(n, g()); })(); } go('a');` },
  { id: "var", src: `${HELD}\nvar n: 'a' = 'a'; k.emit(n, ((n = as<'a'>('b')), 1));` },
  { id: "destructuring-array", src: `${HELD}\nlet n: 'a' = 'a'; k.emit(n, (([n] = [as<'a'>('b')]), 1));` },
  { id: "destructuring-object", src: `${HELD}\nlet n: 'a' = 'a'; const o: { n: 'a' } = { n: as<'a'>('b') }; const g = (): number => { ({ n } = o); return 1; }; k.emit(n, g());` },
  { id: "for-of-target", src: `${HELD}\nlet n: 'a' = 'a'; const g = (): number => { for (n of [as<'a'>('b')]) { } return 1; }; k.emit(n, g());` },
  { id: "property", src: `${HELD}\nconst o: { n: 'a' } = { n: 'a' }; const g = (): number => { o.n = as<'a'>('b'); return 1; }; k.emit(o.n, g());` },
  { id: "this-property", src: `${HELD}\nclass C { n: 'a' = 'a'; go(): void { k.emit(this.n, ((this.n = as<'a'>('b')), 1)); } } new C().go();` },
  { id: "across-await", src: `${HELD}\nasync function go(): Promise<void> { let n: 'a' = 'a'; const p = (async (): Promise<number> => { await null; n = as<'a'>('b'); return 1; })(); k.emit(n, await p); } void go();` },
  // the receiver, written by the name's own evaluation and by an argument's
  { id: "receiver", src: `${HELD}\nconst k2 = new K(); k2.on('a', (x: number) => console.log('k2', x)); let r = k; r.emit(as<'a'>('a'), ((r = k2), 1));
r = k; const nm = (): 'a' => { r = k2; return 'a'; }; r.emit(nm(), 2);` },
  // an argument, incremented by the one after it
  { id: "argument-increment", src: `${EE}\n${AS}\nclass K extends EventEmitter {} const k = new K(); console.log(k.listeners('a').length);
k.on('a', (x: number, y: number) => console.log('a', x, y)); let v = 1; k.emit(as<'a'>('a'), v, v++); k.emit(as<'a'>('a'), v, ++v);` },
  // a listener passed as an event's argument, reassigned by the next one
  { id: "argument-listener", src: `${EE}\n${AS}\nclass K extends EventEmitter {} const k = new K(); console.log(k.listeners('a').length);
k.on('a', (g: () => void, y: number) => { g(); console.log(y); }); let f = (): void => console.log('first'); k.emit(as<'a'>('a'), f, ((f = (): void => console.log('second')), 1));` },
  // a name read before its initializer ran throws at its place, before the later argument's effect
  { id: "before-initializer", src: `${HELD}\nfunction go(): void { try { k.emit(q, (console.log('argument'), 1)); } catch (e) { console.log((e as Error).message); } }
go(); const q = as<'a'>('a'); go();` },
];

/** GH #839: the name holds 'b' at its place, and a later operand writes the literal 'a'. */
const HELD_STOPS: { id: string; src: string; stdout: string; line: number }[] = [
  // the issue's first program
  { id: "issue-wrong-answer", src: `${HELD}\nlet n = as<'a'>('b'); k.emit(n, ((n = 'a'), 1));`, stdout: "0\n", line: 5 },
  { id: "called-function", src: `${HELD}\nlet n = as<'a'>('b'); function g(): number { n = 'a'; return 1; }\nk.emit(n, g());`, stdout: "0\n", line: 6 },
  { id: "param", src: `${HELD}\nfunction go(n: 'a'): void { k.emit(n, ((n = 'a'), 1)); } go(as<'a'>('b'));`, stdout: "0\n", line: 5 },
  { id: "property", src: `${HELD}\nconst o: { n: 'a' } = { n: as<'a'>('b') }; const g = (): number => { o.n = 'a'; return 1; };\nk.emit(o.n, g());`, stdout: "0\n", line: 6 },
  { id: "destructuring", src: `${HELD}\nlet n = as<'a'>('b'); k.emit(n, (([n] = ['a']), 1));`, stdout: "0\n", line: 5 },
];

/** The stop's line: "tsinter: unsupported: <what> (S162's argument text) [SC1090 at …main.ts:<line>]". */
const stop = (line: number): RegExp => new RegExp(`^tsinter: unsupported: an EventEmitter event name whose value is not 'a' \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);

// Each stop follows a site of the same kind on an earlier line whose name holds its literal and runs.
const STOPS: { id: string; src: string; stdout: string; line: number }[] = [
  // a stream subclass's custom event (streams keep the static path)
  { id: "stream-emit", src: `import { PassThrough } from "node:stream";\n${STALE}\nclass S extends PassThrough {}
const s = new S(); s.on('a', () => console.log('got a')); s.on('b', () => console.log('got b'));
s.emit(stale('a'));
s.emit(stale('b'));`, stdout: "got a\n", line: 7 },
  { id: "stream-on", src: `import { PassThrough } from "node:stream";\n${STALE}\nconst s = new PassThrough();
s.on(stale('a'), () => console.log('got a')); s.emit('a');
s.once(stale('b'), () => console.log('got b')); s.emit('b');`, stdout: "got a\n", line: 6 },
  // an emit override pins its family per name
  { id: "override", src: `${EE}\n${STALE}\nclass Logged extends EventEmitter { emit(event: string, ...args: unknown[]): boolean { console.log('emit', event); return super.emit(event, ...args); } }
const l = new Logged(); l.on('a', (x: number) => console.log('got a', x)); l.on('b', (x: number) => console.log('got b', x));
l.emit(stale('a'), 1);
l.emit(stale('b'), 2);`, stdout: "emit a\ngot a 1\n", line: 7 },
  { id: "override-off", src: `${EE}\n${STALE}\nclass Logged extends EventEmitter { emit(event: string, ...args: unknown[]): boolean { return super.emit(event, ...args); } }
const l = new Logged(); const f = (): void => console.log('f'); l.on('a', f); l.on('b', f);
l.off(stale('a'), f); console.log(l.emit('a'));
l.off(stale('b'), f); console.log(l.emit('b'));`, stdout: "false\n", line: 7 },
  // the receiver, then the name, then the listener, each once, before the check
  { id: "order", src: `import { PassThrough } from "node:stream";\n${STALE}\nconst s = new PassThrough();
const r = (): PassThrough => { console.log('receiver'); return s; };
const f = (): (() => void) => { console.log('listener'); return () => console.log('got'); };
r().on((console.log('name'), stale('a')), f()); s.emit('a');
r().on((console.log('name'), stale('b')), f());`, stdout: "receiver\nname\nlistener\ngot\nreceiver\nname\nlistener\n", line: 8 },
  // the same for emit and its arguments
  // a plain family kept static by listeners() stops when its unproven name holds another
  { id: "listeners", src: `${EE}\n${STALE}\nconst e = new EventEmitter(); e.on('a', () => console.log('got a'));
console.log(e.listeners('a').length);
e.emit(stale('a'));
e.emit(stale('b'));`, stdout: "1\ngot a\n", line: 7 },
  // an emitter use the family walk cannot place (an `any` receiver's 'on') keeps every candidate static, as a
  // listeners() use does
  { id: "unplaced-any", src: `${EE}\n${STALE}\nconst e = new EventEmitter(); const o: any = JSON.parse('{"on":1}');
e.on('a', () => console.log('got a')); console.log(typeof o.on);
e.emit(stale('a'));
e.emit(stale('b'));`, stdout: "number\ngot a\n", line: 7 },
  { id: "order-emit", src: `${EE}\n${STALE}\nclass Logged extends EventEmitter { emit(event: string, ...args: unknown[]): boolean { return super.emit(event, ...args); } }
const l = new Logged(); l.on('a', (x: number) => console.log('got', x));
const r = (): Logged => { console.log('receiver'); return l; }; const v = (n: number): number => { console.log('arg', n); return n; };
r().emit((console.log('name'), stale('a')), v(1));
r().emit((console.log('name'), stale('b')), v(2));`, stdout: "receiver\nname\narg 1\ngot 1\nreceiver\nname\narg 2\n", line: 8 },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 event names (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT) test(`right: ${r.id}`, () => check(on({ id: `en-${r.id}`, src: r.src, files: r.files }), backend), 120_000);
      for (const r of STOPS) {
        test(`stop: ${r.id}`, () => check(on({ id: `en-stop-${r.id}`, src: r.src, fence: { text: stop(r.line), stdout: r.stdout } }), backend), 120_000);
      }
      for (const r of HELD_RIGHT) test(`held, runs: ${r.id}`, () => check(on({ id: `en-held-${r.id}`, src: r.src }), backend), 120_000);
      for (const r of HELD_STOPS) {
        test(`held, stops: ${r.id}`, () => check(on({ id: `en-held-stop-${r.id}`, src: r.src, fence: { text: stop(r.line), stdout: r.stdout } }), backend), 120_000);
      }
      test("refuse: a listener that reads `this` (a TypeScript plain function's this: SC1080, as on develop)", () => check(on({
        id: "en-this",
        src: `${EE}\n${STALE}\nconst e = new EventEmitter();\ne.on(stale('b'), function (this: EventEmitter) { console.log(this === e); });\ne.emit('b');`,
        refuses: /SC1080/,
      }), backend), 120_000);
      test("refuse: a listener that may read `this` on a plain EventEmitter with a computed name", () => check(on({
        id: "en-this-computed",
        src: `${EE}\nconst e = new EventEmitter(); const names: string[] = ['b'];\ne.on(names[0]!, function (this: EventEmitter) { console.log(this === e); });\ne.emit('b');`,
        refuses: /SC1090/,
        refusesText: /^listeners that may read 'this' registered by 'on' on a plain EventEmitter with dynamic event names are not supported yet/m,
      }), backend), 120_000);
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-events-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Each program in its own directory under one name: stop texts and a
 * wasm-native executable's symbol table name the file built. */
async function binary(id: string, src: string, backend: "wasm" | "wasm-native"): Promise<Buffer> {
  const dir = join(scratch, `${id}-${backend}`);
  mkdirSync(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${id}: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** Proven names beside the same program spelling each as a literal: a
 * plain emitter, a subclass, a stream (the static path's guard) and an
 * emit override family. */
const DECLS = `import { EventEmitter } from "node:events"; import { PassThrough } from "node:stream";
const T = 'tick'; const TT = T; enum E { Done = 'done' } const K = { Go: 'go' } as const;
class Bus extends EventEmitter {}
class Logged extends EventEmitter { emit(event: string, ...args: unknown[]): boolean { return super.emit(event, ...args); } }
const e = new EventEmitter(); const b = new Bus(); const l = new Logged(); const s = new PassThrough();
const f = (n: number): void => console.log('n', n); const h = (): void => console.log('h');`;
const USES = (tick: string, done: string, go: string): string => `e.on(${tick}, f); e.once(${tick}, f); e.emit(${tick}, 1); e.off(${tick}, f);
b.on(${done}, h); b.emit(${done}); console.log(b.listeners(${done}).length);
l.on(${go}, h); l.emit(${go});
s.on(${done}, h); s.emit(${done}); s.on('data', (c: Buffer) => console.log(c.toString())); s.write('x');`;

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven event names keep their bytes (${backend})`, () => {
    test("a const, a const of a const, an enum member, a member of a fixed literal, a cast", async () => {
      const a = await binary("p", `${DECLS}\n${USES("T", "E.Done", "K.Go")}\ne.emit(TT, 2); e.emit((T as 'tick'), 3);`, backend);
      const b = await binary("q", `${DECLS}\n${USES("'tick'", "'done'", "'go'")}\ne.emit('tick', 2); e.emit('tick', 3);`, backend);
      expect(a.equals(b)).toBe(true);
    }, 120_000);
    test("a `let` is not proven: its site is compared", async () => {
      const a = await binary("u", `${DECLS}\nlet w: 'tick' = 'tick'; w = 'tick';\n${USES("w", "E.Done", "K.Go")}`, backend);
      const b = await binary("v", `${DECLS}\nlet w: 'tick' = 'tick'; w = 'tick';\n${USES("'tick'", "'done'", "'go'")}`, backend);
      expect(a.equals(b)).toBe(false);
    }, 120_000);
  });
}

/** The hidden locals that hold guarded operands, in the lowered program. */
async function holds(id: string, src: string): Promise<string[]> {
  const dir = join(scratch, `ir-${id}`);
  mkdirSync(dir);
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.wasm"), outDir: dir, backend: "wasm", emitIr: true });
  if (!res.ok) throw new Error(`${id}: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  return [...new Set(readFileSync(res.irPath!, "utf8").match(/%(argv|eva)\.\d+/g) ?? [])].sort();
}

describe("GH #839: only an operand something may change takes a hidden local", () => {
  const g = "function g(): number { console.log('g'); return 1; }";
  const NONE: Record<string, string> = {
    const: `const n = as<'a'>('a'); k.emit(n, g());`,
    "const-captured": `function go(): void { const n = as<'a'>('a'); (() => { k.emit(n, g()); })(); } go();`,
    "const-destructured": `const { n } = { n: as<'a'>('a') }; k.emit(n, g());`,
    "let-never-written": `let n = as<'a'>('a'); k.emit(n, g());`,
    "param-never-written": `function go(n: 'a', r: K): void { r.emit(n, g()); } go('a', k);`,
  };
  // the last argument's own local (it has an effect) is the one %eva
  for (const [id, use] of Object.entries(NONE)) test(`none: ${id}`, async () => expect(await holds(id, `${HELD}\n${g}\n${use}`)).toEqual(["%eva.0"]), 120_000);
  test("held: a `let` written anywhere", async () =>
    expect(await holds("let-written", `${HELD}\n${g}\nlet n = as<'a'>('a'); k.emit(n, g()); n = 'a';`)).toEqual(["%argv.0", "%eva.0"]), 120_000);
});

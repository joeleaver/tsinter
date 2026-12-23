/* The options of a stream constructor (SEMANTICS.md S162 item 8, GH #833,
 * #840; stream/construct.ts, option-order.ts, option-capture.ts). Each row,
 * on both WasmGC lanes with the narrowing overlay off and on:
 *
 *   options the options are evaluated once each, in source order, a
 *           `const`'s where its literal is;
 *   changed a held literal keeps the value its options read when it ran,
 *           however the program changes one afterwards: through a namespace
 *           or by a `var`'s own initializer;
 *   skipped what no construction uses is not evaluated for it (Node does),
 *           nor is any option of one that throws for its encoding; a value
 *           typed `any` is evaluated again. A program that would stop if it
 *           were otherwise runs to its end;
 *   stop    the two kinds of program that stop because their options now
 *           run as in Node: by order and by count;
 *   unreached code that never runs, and that no lowering takes, builds as
 *           it did before the options were scanned for (option-capture.ts):
 *           beside live streams, in a dead construction, and where only a
 *           comment says "stream". */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

interface Case { id: string; src: string; entry?: string; files?: Record<string, string>; fence?: Row["fence"] }

/** `log` prints and answers; `show` prints a stream's chunks; `bad` stops the program (S162: 'a' is no number). */
const PRE = `import { Readable, Writable, Duplex, Transform } from "node:stream";
type Done = (x?: Error | null) => void;
const log = <T>(s: string, v: T): T => { console.log(s); return v; };
const show = (r: Readable): Readable => { r.on('data', (c: Buffer) => console.log('data', c.toString())); return r; };
`;
const BAD = `${PRE}const m: any = JSON.parse('{"x":"a"}'); const bad = (): number => { const k: number = m.x; return k ? 3 : 4; };
`;
const JS = `const { Readable, Writable } = require('node:stream');
/** @param {string} s @param {number} v */ const log = (s, v) => { console.log(s); return v; };
/** @param {string} s @param {boolean} v */ const flag = (s, v) => { console.log(s); return v; };\n`;

const OPTIONS: Case[] = [
  // GH #833: in source order, also beside a proven encoding
  { id: "order", src: `${PRE}new Readable({ highWaterMark: log('hwm', 8), emitClose: log('ec', true), encoding: 'hex', autoDestroy: log('ad', true) });
new Readable({ emitClose: log('ec', true), autoDestroy: log('ad', true), highWaterMark: log('hwm', 8) });
class R extends Readable { constructor() { super({ emitClose: log('ec', true), autoDestroy: log('ad', true), defaultEncoding: 'utf8', highWaterMark: log('hwm', 8), read() {} }); } } new R();` },
  // GH #840: a Duplex's one highWaterMark runs once
  { id: "once", src: `${PRE}const d = new Duplex({ highWaterMark: log('d', 5), read() {}, write(_c, _e, cb) { cb(); } }); console.log(d.readableHighWaterMark, d.writableHighWaterMark);
new Transform({ highWaterMark: log('t', 5), transform(c, _e, cb) { cb(null, c); } }); class D extends Duplex { constructor() { super({ highWaterMark: log('s', 5), read() {}, write(_c, _e, cb) { cb(); } }); } } new D();` },
  // GH #840: options a `const` holds are the ones its literal evaluated
  { id: "binding", src: `${PRE}const o = { highWaterMark: log('o', 5), autoDestroy: log('a', true), read() {} }; class R extends Readable { constructor() { super(o); } }
new Readable(o); console.log(new R().readableHighWaterMark); let hw = 3; const p = { highWaterMark: hw, read() {} }; hw = 9; console.log(new Readable(p).readableHighWaterMark);` },
  // at whatever type the literal gives them. A JavaScript object is dynamic
  { id: "binding-js", entry: "main.cjs", src: `${JS}const o = { highWaterMark: log('h', 5), emitClose: flag('c', false), read() {} }; const r = new Readable(o); console.log(r.readableHighWaterMark);
r.on('close', () => console.log('close')); r.destroy(); const p = { highWaterMark: log('p', 6), read: () => {} }; class R extends Readable { constructor() { super(p); } } console.log(new R().readableHighWaterMark);` },
  { id: "binding-optional", src: `${PRE}const f = <T>(v?: T): T | undefined => log('f', v); const base = new Readable().readableHighWaterMark; const o = { highWaterMark: f(5), emitClose: f(false), read() {} }; const r = new Readable(o);
console.log(r.readableHighWaterMark); r.on('close', () => console.log('no')); r.destroy(); const p = { highWaterMark: f<number>(), emitClose: f<boolean>(), read() {} }; const s = new Readable(p); console.log(s.readableHighWaterMark === base);
s.on('close', () => console.log('close')); s.destroy(); const q: { [k: string]: unknown } = { highWaterMark: log('i', 4), read() {} }; console.log(new Readable(q).readableHighWaterMark);` },
  { id: "binding-callback", src: `${PRE}let rd = (): void => { console.log('rd1'); }; const o = { read: rd }; rd = () => { console.log('rd2'); }; new Readable(o).on('data', () => {});
const mk = (s: string) => { console.log('mk', s); return (c: Buffer, _e: string, cb: () => void): void => { console.log(s, c.toString()); cb(); }; }; const p = { write: mk('w') }; new Writable(p).write('a');
class W extends Writable { constructor() { super(p); } } new W().write('b'); const go = (read: () => void): void => { const q: { read?: () => void } = { read: log('q', read) }; new Readable(q).on('data', () => {}); }; go(() => console.log('rd3'));` },
  // a JavaScript module object no function declaration or class can read off its binding
  { id: "binding-js-function", entry: "main.cjs", src: `${JS}const o = { highWaterMark: log('h', 5), read() {} }; const mk = () => new Readable(o); console.log(mk().readableHighWaterMark);
function un() { return new Readable(o); } console.log(un().readableHighWaterMark); const cfg = { hwm: 7 }; const p = { highWaterMark: cfg.hwm, read() { this.push(null); } }; cfg.hwm = 1; function mp() { return new Readable(p); } console.log(mp().readableHighWaterMark);` },
  { id: "binding-js-class", entry: "main.cjs", src: `${JS}const o = { highWaterMark: Number(process.env.TSINTER_NO_HWM) || 5, emitClose: flag('c', false), read() { this.push(null); } };
class R extends Readable { constructor() { super(o); } } const r = new R(); console.log(r.readableHighWaterMark); r.on('close', () => console.log('close')); r.destroy(); console.log(new R().readableHighWaterMark);` },
  { id: "binding-jsdoc", entry: "main.cjs", src: `${JS}const cfg = { hwm: 6 }; /** @type {import('stream').ReadableOptions} */ const o = { highWaterMark: cfg.hwm, read() { this.push(null); } };
function mk() { return new Readable(o); } class R extends Readable { constructor() { super(o); } } console.log(mk().readableHighWaterMark, new R().readableHighWaterMark);` },
  // its object also in a slot of another shape, and the name written on another object: not an alias's write to refuse (S125)
  { id: "binding-slot", src: `${PRE}interface Settings { emitClose?: boolean; name?: string } const o = { emitClose: false, read() {} }; const seen: Settings[] = [o]; const s: Settings = {}; s.emitClose = true; console.log(seen.length, s.emitClose);
const r = new Readable(o); r.on('close', () => console.log('close')); r.destroy();` },
  { id: "binding-slot-value", src: `${PRE}interface Size { highWaterMark?: number; tag?: string } class Other { highWaterMark = 1; up(): void { this.highWaterMark = 2; } } new Other().up(); const cfg = { n: 5 };
const o = { highWaterMark: cfg.n, read() {} }; const seen: Size[] = [o]; const s: Size = {}; s.tag = 'q'; console.log(seen.length, s.tag, new Readable(o).readableHighWaterMark);` },
  { id: "binding-increment", src: `${PRE}const o = { highWaterMark: 5, read() {} }; const r = new Readable(o); console.log(r.readableHighWaterMark); o.highWaterMark++; console.log(o.highWaterMark);` },
  // each evaluation of the literal keeps its own, for every function that constructs from it
  { id: "binding-scopes", src: `${PRE}const all: Readable[] = []; for (let i = 1; i < 3; i++) { let n = i; const o = { highWaterMark: log('l' + i, n * 2), read() {} }; n = 50; const f = () => new Readable(o); all.push(f(), new Readable(o)); }
function make(k: number): () => Readable { const mk = () => new Readable(o); try { mk(); } catch (e) { console.log((e as Error).message); } let c = k; const o = { highWaterMark: c * 3, read() {} }; c = 100; return mk; }
const a = make(1); const b = make(2); all.push(a(), b(), a()); console.log(all.map((r) => r.readableHighWaterMark).join());` },
  { id: "binding-async", src: `${PRE}async function f(): Promise<void> { for (let i = 1; i < 3; i++) { let c = i; const o = { highWaterMark: await Promise.resolve(log('a', c * 2)), read() {} }; c = 70; await null; const mk = () => new Readable(o); console.log(mk().readableHighWaterMark, new Readable(o).readableHighWaterMark); } } f();` },
  // an object an alias writes: evaluated again, as before GH #840, and never refused
  { id: "binding-escaped", src: `${PRE}let hw = 5; const o = { highWaterMark: hw, read() {} }; const grow = (q: { highWaterMark: number }): void => { hw *= 2; q.highWaterMark = hw; }; console.log(new Readable(o).readableHighWaterMark); grow(o); console.log(new Readable(o).readableHighWaterMark);` },
  // a Duplex and a Transform, whose callbacks and marks the literal kept
  { id: "duplex-order", src: `${PRE}const d = new Duplex({ allowHalfOpen: log('half', false), emitClose: log('close', true), highWaterMark: log('hwm', 5), autoDestroy: log('auto', true), read() {}, write(_c, _e, cb) { cb(); } });
console.log(d.readableHighWaterMark, d.writableHighWaterMark, d.allowHalfOpen); class D extends Duplex { constructor() { super({ writableHighWaterMark: log('w', 3), readableHighWaterMark: log('r', 7), read() {}, write(_c, _e, cb) { cb(); } }); } } console.log(new D().readableHighWaterMark);` },
  { id: "transform-order", src: `${PRE}const t = new Transform({ emitClose: log('close', true), highWaterMark: log('hwm', 5), transform(c, _e, cb) { cb(null, c.toString() + '!'); } }); show(t); t.end('ab'); console.log(t.readableHighWaterMark, t.writableHighWaterMark);` },
  { id: "duplex-binding", src: `${PRE}let n = 1; const next = (): number => ++n; let w = (c: any, _e: string, cb: any): void => { console.log('one', String(c)); cb(); }; const o = { highWaterMark: next(), read: (): void => {}, write: w };
n = 50; w = (c, _e, cb) => { console.log('two', String(c)); cb(); }; class D extends Duplex { constructor() { super(o); } } for (const d of [new Duplex(o), new D()]) { console.log(d.readableHighWaterMark, d.writableHighWaterMark, n); d.write('x'); }` },
  { id: "transform-binding", src: `${PRE}let n = 1; const next = (): number => ++n; let f = (c: any, _e: string, cb: any): void => { cb(null, 'one ' + String(c)); };
const o = { writableHighWaterMark: next(), readableHighWaterMark: next(), allowHalfOpen: log('half', false), transform: f }; n = 9; f = (c, _e, cb) => { cb(null, 'two ' + String(c)); };
const t = new Transform(o); console.log(t.readableHighWaterMark, t.writableHighWaterMark, t.allowHalfOpen, n); show(t); t.end('x');` },
  // a kept callback has its own type: one the program never constructs with changes no record's rules (S125)
  { id: "callback-type", src: `${PRE}type Rec = { length: number }; const w = (c: Rec, _e: string, cb: any): void => { c.length = 2; cb(); }; const pick = () => w; const o = { write: pick() };
export function dead(): Writable { return new Writable(o); } const keep: Rec = { length: 1 }; console.log(typeof o.write, keep.length);` },
  { id: "callback-ahead", src: `${PRE}function go(): void { const build = (): Writable => new Writable(o); let w = (c: any, _e: string, cb: any): void => { console.log('one', String(c)); cb(); }; const o = { highWaterMark: log('hwm', 2), write: w };
w = (_c, _e, cb) => { console.log('two'); cb(); }; const s = build(); s.write('x'); console.log(s.writableHighWaterMark); } go(); go();
function mk(): Writable { return new Writable(p); } let v = (c: any, _e: string, cb: any): void => { console.log('three', String(c)); cb(); }; const p = { write: v }; v = (_c, _e, cb) => { console.log('four'); cb(); }; mk().write('y');` },
];

/** Prints a Readable's highWaterMark and its chunk 'hi'. */
const SEE = `${PRE}const see = (r: Readable): void => { console.log(r.readableHighWaterMark); r.on('data', (d: any) => { console.log('data', String(d)); }); r.push('hi'); };
`;
const NUM = `export let v = 3; const o = { highWaterMark: v, read() {} };`;
const MAKE = `export const make = (): Readable => new Readable(o);`;
const LIB = `import { Readable } from 'node:stream'; export namespace`;
/** Constructions that run after the loop that evaluated their literals. */
const LATE = `const all: (() => Readable)[] = []; const late = (): void => { for (const f of all.splice(0)) see(f()); };`;
const CHANGED: Case[] = [
  // a namespace's `export let`, written through the namespace
  { id: "ns", src: `${SEE}namespace C { ${NUM} ${MAKE} }\nC.v = 9; see(C.make());` },
  { id: "ns-function", src: `${SEE}namespace C { ${NUM} export function make(): Readable { return new Readable(o); } }\nC.v = 9; see(C.make());` },
  { id: "ns-subclass", src: `${SEE}namespace C { ${NUM} class S extends Readable { constructor() { super(o); } } export const make = (): Readable => new S(); }\nC.v = 9; see(C.make());` },
  { id: "ns-module", src: `${SEE}import { C } from './lib.ts'; import { D } from './mid.ts'; import * as M from './lib.ts'; C.v = 9; see(C.make()); D.E.v = 9; see(D.E.make()); M.F.v++; see(M.F.make());`,
    files: { "lib.ts": `${LIB} C { ${NUM} ${MAKE} }\nexport namespace D { export namespace E { ${NUM} ${MAKE} } }\nexport namespace F { ${NUM} ${MAKE} }`, "mid.ts": `export { D } from './lib.ts';` } },
  { id: "ns-number", src: `${SEE}namespace C { ${NUM} ${MAKE} }\nsee(C.make()); C.v = 9; see(C.make()); C.v++; see(C.make());
namespace E { export let v = 3; const o = { highWaterMark: v > 2 ? v * 2 : 1, read() {} }; ${MAKE} }\nE.v = 1; see(E.make());` },
  { id: "ns-names", src: `${SEE}namespace A { export namespace B { ${NUM} ${MAKE} } }\nimport Q = A.B; Q.v = 9; see(A.B.make());
namespace C { ${NUM} ${MAKE} }\nnamespace C { export const poke = (): void => { C.v = 9; }; }\nC.poke(); see(C.make());` },
  { id: "ns-merged", src: `${SEE}function F(): number { return 1; } namespace F { ${NUM} ${MAKE} }\nF.v = 9; console.log(F()); see(F.make());
class K { x = 2; } namespace K { ${NUM} ${MAKE} }\nK.v = 9; console.log(new K().x); see(K.make());\nenum E { A = 4 } namespace E { ${NUM} ${MAKE} }\nE.v = 9; console.log(E.A); see(E.make());` },
  { id: "ns-options", src: `${SEE}namespace C { export let close = false; export let cb = (): void => { console.log('one'); }; const o = { emitClose: close, read: cb, highWaterMark: 2 }; ${MAKE} }
C.close = true; C.cb = () => { console.log('two'); }; const r = C.make(); r.on('close', () => console.log('close')); r.read(); r.destroy();` },
  { id: "ns-loop", src: `${SEE}namespace C { export let v = 3; export const all: Readable[] = []; for (let i = 0; i < 2; i++) { const o = { highWaterMark: v, read() {} }; C.v = 9; all.push(new Readable(o)); } }\nC.all.forEach(see);` },
  // TypeScript objects to the write; suppressed, it runs
  { id: "ns-const", src: `${SEE}const f = (): boolean => false; const g = (): number => 3; namespace C { export const e = f(); export const n = g(); const o = { emitClose: e, highWaterMark: n, read() {} }; ${MAKE} }
// @ts-ignore\nC.e = true;\n// @ts-ignore\nC.n = 9;\nconst r = C.make(); r.on('close', () => console.log('close')); see(r); r.destroy();` },
  // a `var`'s own initializer writes it: in the next iteration, or below the literal
  { id: "var-loop", src: `${SEE}${LATE} for (let i = 1; i < 3; i++) { var a = i; const o = { highWaterMark: a, read() {} }; all.push(() => new Readable(o)); } late();
for (var b of [3, 4]) { const o = { highWaterMark: b, read() {} }; all.push(() => new Readable(o)); } late(); for (const q of [{ c: 5 }, { c: 6 }]) { var { c } = q; const o = { highWaterMark: c, read() {} }; all.push(() => new Readable(o)); } late();` },
  { id: "var-below", src: `${SEE}function go(): void { const o = { highWaterMark: v as number, read() {} }; var v: number | undefined = 5; see(new Readable(o)); } go();` },
  // an escape in the module's name
  { id: "escaped-import", src: `import { Readable } from "str\\eam"; let n = 3; const o = { highWaterMark: n * 2, read() {} }; n = 9; console.log(new Readable(o).readableHighWaterMark);` },
];

const REST = "read() {}, write(_c: any, _e: string, cb: Done) { cb(); }";
const SKIPPED: Case[] = [
  // a mark another one overwrites
  { id: "overwritten", src: `${BAD}const d = new Duplex({ readableHighWaterMark: bad(), highWaterMark: 1, ${REST} }); console.log(d.readableHighWaterMark, d.writableHighWaterMark);
new Duplex({ highWaterMark: bad(), readableHighWaterMark: 1, writableHighWaterMark: 2, ${REST} }); class D extends Duplex { constructor() { super({ readableHighWaterMark: bad(), highWaterMark: 1, ${REST} }); } } console.log(new D().readableHighWaterMark);
const t = new Transform({ writableHighWaterMark: bad(), highWaterMark: 1, transform(c, _e, cb) { cb(null, c); } }); console.log(t.readableHighWaterMark, t.writableHighWaterMark);` },
  { id: "overwritten-held", src: `${PRE}const o = { readableHighWaterMark: JSON.parse('"a"'), highWaterMark: 1, ${REST} }; const d = new Duplex(o); console.log(d.readableHighWaterMark, d.writableHighWaterMark);` },
  // the other side's
  { id: "wrong-side", src: `${PRE}const o = { highWaterMark: 5, writableHighWaterMark: JSON.parse('"a"'), read() {} }; console.log(new Readable(o).readableHighWaterMark); const j: any = JSON.parse('1');
// @ts-ignore\nconst r = new Readable({ highWaterMark: 5, allowHalfOpen: j, read() {} });\nconsole.log(r.readableHighWaterMark);` },
  // where no slot serves, an unused option is not evaluated a second time
  { id: "slotless", src: `${PRE}function go(k: number): void { switch (k) { case 1: const o = { readableHighWaterMark: log('g', 5), highWaterMark: 1, ${REST} }; console.log(new Duplex(o).readableHighWaterMark); } } go(1);
for (const o = { highWaterMark: 1, writableHighWaterMark: log('h', 5), read() {} }; ; ) { console.log(new Readable(o).readableHighWaterMark); break; }` },
  // an unknown encoding: only the error
  { id: "throws", entry: "main.cjs", src: `${JS}/** @type {any} */ const j = JSON.parse('"a"'); try { new Readable({ highWaterMark: j, read() {}, encoding: 'nope' }); } catch { console.log('caught'); }
/** @type {any} */ const cb = JSON.parse('5'); try { new Readable({ read: cb, encoding: 'nope' }); } catch { console.log('caught'); }
class W extends Writable { constructor() { super({ highWaterMark: j, write(c, e, cb) { cb(); }, defaultEncoding: 'nope' }); } } try { new W(); } catch { console.log('caught'); }` },
  // no check of a kept `any`, which the program replaced
  { id: "any", src: `${PRE}let r: any = JSON.parse('5'); const o = { highWaterMark: 4, read: r }; r = () => {}; console.log(new Readable(o).readableHighWaterMark);
let n: any = JSON.parse('"x"'); const p = { highWaterMark: n, read() {} }; n = 5; try { new Readable(p); } catch {} console.log('done');` },
  // an encoding is not one of these options: develop's reading of it stands
  { id: "default-encoding", src: `${BAD}const e = (): 'utf8' => (bad() ? 'utf8' : 'utf8'); console.log(new Readable({ defaultEncoding: e(), read() {} }).readableHighWaterMark);` },
  // an unproven encoding: what is written ahead of it is evaluated, once
  { id: "guard", src: `${PRE}const enc = (): 'utf8' => log('enc', 'utf8'); 
// @ts-ignore\nconst d = new Readable({ writableHighWaterMark: log('unused', 3), highWaterMark: log('hwm', 6), encoding: enc(), read() {} });\nconsole.log(d.readableHighWaterMark);` },
];

/** The kinds the owner accepted (SEMANTICS.md S162 item 8). */
const STOPS: Case[] = [
  { id: "order", src: `${PRE}let ready = false; const m: any = JSON.parse('{"x":"a"}'); const pick = (): number => { if (ready) { const k: number = m.x; return k ? 3 : 4; } return 4; };
console.log('start'); new Readable({ emitClose: (ready = true), highWaterMark: pick(), read() {} }); console.log('built');`, fence: { text: /expected number, got string/, stdout: "start\n" } },
  { id: "count", src: `${PRE}let n = 0; const m: any = JSON.parse('{"x":"a"}'); const next = (): number => ++n; const o = { highWaterMark: next(), read() {} }; new Readable(o);
console.log('start'); if (n === 1) { const k: number = m.x; if (k) console.log('built'); } else console.log('built');`, fence: { text: /expected number, got string/, stdout: "start\n" } },
];

/** A class whose computed accessor nothing lowers, made only by code that never runs. */
const LATER = `class Later { get ["a" + 1]() { return 1; } constructor(public n: number) {} }`;
const WEIRD = `class Weird { x: any; constructor(readonly p: any) { this.x = p; } *[Symbol.iterator](): Generator<symbol> { yield Symbol('a'); } get [Symbol.toStringTag]() { return 'w'; } }`;
const RUNS = "const a = 1; console.log(a);";
const LIVE = "const o = { highWaterMark: 3, read() {} }; console.log(new Readable(o).readableHighWaterMark);";
const UNREACHED: Case[] = [
  { id: "class", src: `import { Readable } from "node:stream"; ${RUNS}\n${WEIRD}\nfunction dead(q: number): unknown { return new Weird(q); }\n${LIVE}` },
  { id: "class-method", src: `import { Readable } from "node:stream";\n${LATER}
class Box { constructor(public n: number) {} make(): unknown { return new Later(this.n); } other(q: number): unknown { return new Later(q); } }\n${LIVE}` },
  { id: "callback", src: `import { Writable } from "node:stream";\nfunction odd(p: PropertyKey, w: Intl.Locale): void { console.log(typeof p, w); }
export function dead(): Writable { const o = { highWaterMark: 3, write: odd as never }; return new Writable(o); }\n${RUNS}` },
  { id: "namespace-callback", src: `import { Readable } from "node:stream";\nnamespace N { export const k = 5; export const cb = (): void => {}; }
namespace N { export function late(): Readable { const o = { highWaterMark: 3, read: cb }; return new Readable(o); } }\n${RUNS}` },
  { id: "namespace-options", src: `import { Readable } from "node:stream";\nnamespace N { export const o = { highWaterMark: 5, read() {} }; }
namespace N { export function late(): Readable { return new Readable(o); } }\n${RUNS}` },
  // no streams at all: a comment is the only place that says the word
  { id: "comment-class", src: `// A log stream helper.\n${LATER}\nexport function unused(q: number): unknown { return new Later(q); }\n${RUNS}` },
  { id: "comment-namespace", src: `// stream\nnamespace N { export class K { constructor(public a: number) {} } }
namespace N { export function late(q: number): number { return new K(q).a; } }\n${RUNS}` },
  { id: "comment-upstream", src: `/* Sends it upstream. */ class W { r: ProxyHandler<object>; constructor(q: number) { this.r = { get: () => q }; } }
export function dead(q: number): unknown { return new Proxy({}, new W(q).r); }\n${RUNS}` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`S162 stream options (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      const row = (kind: string, r: Case): void =>
        test(`${kind}: ${r.id}`, () => check({ ...r, id: `sopt-${kind}-${r.id}`, ...(overlay && { narrowingOverlay: true }) }, backend), 120_000);
      for (const r of OPTIONS) row("options", r);
      for (const r of CHANGED) row("changed", r);
      for (const r of SKIPPED) row("skipped", r);
      for (const r of STOPS) row("stop", r);
      for (const r of UNREACHED) row("unreached", r);
    });
  }
}

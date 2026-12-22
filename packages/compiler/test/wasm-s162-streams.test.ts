/* A stream encoding's TYPE is not its value (SEMANTICS.md S162 item 8, GH
 * #722, stream/encoding-args.ts, stream/construct.ts). An encoding typed
 * 'utf8' may hold 'hex' by the time `w.write(s, e)` runs; before #722 every
 * such site lowered the type's name and never evaluated the argument. Each
 * row, on both WasmGC lanes (a net socket: native only) with the narrowing
 * overlay off and on:
 *
 *   right   equals Node: another spelling of the same encoding, '' and
 *           undefined where Node reads them as the stream's default, any
 *           encoding beside a Buffer (Node decodes nothing), and a name
 *           Node rejects, thrown after the call's operands ran;
 *   options the options of a stream constructor are evaluated once each,
 *           in source order, a `const`'s where its literal is (GH #833,
 *           #840);
 *   changed a held literal keeps the value its options read when it ran,
 *           however the program changes one afterwards: through a namespace,
 *           by a `var`'s own initializer, and where no slot serves;
 *   stop    any other value stops by name after Node's prefix, having
 *           evaluated the receiver and every argument once in order;
 *   held    GH #839: a receiver, an operand or the encoding itself that a
 *           later operand reassigns keeps the value it had at its place
 *           (the encodings print too: develop never evaluated them);
 *   unreached code that never runs, and that no lowering takes, builds as
 *           it did before the options were scanned for (option-capture.ts):
 *           beside live streams, in a dead construction, and where only a
 *           comment says "stream";
 *   bytes   encodings the text proves carry no check. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

type Lane = "wasm" | "wasm-native";
interface Case { id: string; src: string; entry?: string; lanes?: readonly Lane[]; files?: Record<string, string>; fence?: Row["fence"] }
interface Stop extends Case { what: string; lit: string; line: number; stdout: string }

const NATIVE: readonly Lane[] = ["wasm-native"];

/** Lines 1 to 6 of a TypeScript row. `as<'utf8'>('hex')` holds 'hex' where its type says 'utf8', and prints what it
 * holds; `log` prints and answers; `x` runs f, then answers v; `sink` and `show` print the chunks of a stream. */
const PRE = `import { Readable, Writable, Duplex, Transform } from "node:stream";
const as = <K extends string>(v: string): K => { console.log('enc', v); return v as K; };
const log = <T>(s: string, v: T): T => { console.log(s); return v; };
const x = <T>(f: () => void, v: T): T => { f(); return v; };
const sink = (n = 'w'): Writable => new Writable({ write(c: Buffer, _e, cb) { console.log(n, c.toString()); cb(); } });
const show = (r: Readable, n = 'r'): Readable => { r.on('data', (c: Buffer) => console.log(n, c.toString('latin1'))); return r; };
`;

/** A JavaScript row's value `v` under the literal type 'lit'. */
const typed = (lit: string, v: string): string => `/** @type {'${lit}'} */ (/** @type {string} */ (${v}))`;
const JS = `const { Readable, Writable } = require('node:stream'); const log = (s, v) => { console.log(s); return v; };\n`;
/** A server that prints what it reads once and closes; `body` runs on a connected client `c` (line 4). */
const net = (body: string): string => `const net = require('node:net'); /** @param {string} s @param {string} v */ function log(s, v) { console.log(s); return v; }
const srv = net.createServer((k) => { k.on('data', (d) => { console.log('got', d.toString()); k.end(); srv.close(); }); });
srv.listen(0, () => { const c = net.connect(srv.address().port, '127.0.0.1', () => {
${body} }); c.on('data', () => {}); });`;

const RIGHT: Case[] = [
  { id: "write-end", src: `${PRE}const w = sink(); w.write('a', as<'utf8'>('UTF-8')); w.write('b', as<'utf8'>(''), () => console.log('cb'));
w.setDefaultEncoding(as<'utf8'>('Utf8')); w.end('c', as<'utf-8'>('utf8')); sink('v').end('d', as<'utf8'>(''), () => console.log('done'));` },
  // a Buffer chunk: Node checks that it knows the name, and decodes nothing
  { id: "write-bytes", src: `${PRE}const b = Buffer.from('b'); const w = sink(); w.write(b, as<'utf8'>('hex')); w.write(b, as<'utf8'>(''), () => console.log('cb'));
w.end(b, as<'utf8'>('Latin1'));` },
  // push and unshift never look at the encoding beside a Buffer or null
  { id: "push-bytes", src: `${PRE}const r = new Readable({ read() {} }); r.push(Buffer.from('b'), as<'utf8'>('nope')); r.unshift(Buffer.from('a'), as<'utf8'>('hex'));
show(r); r.push(null, as<'utf8'>('hex'));` },
  { id: "push-alias", src: `${PRE}const r = show(new Readable({ read() {}, defaultEncoding: 'hex' })); console.log(r.push('\\u00e9', as<'latin1'>('BINARY')), r.push('6869', as<'hex'>('Hex')));
r.unshift('6869', as<'utf8'>('')); if (r.push('6a', as<'hex'>('hex'))) r.push(null);` },
  // '' and undefined are the stream's defaultEncoding, whatever the type names
  { id: "push-default", src: `${PRE}function go(e?: 'utf8', f?: 'latin1'): void { const r = show(new Readable({ read() {}, defaultEncoding: 'hex' })); r.push('6869', e!); r.push('6a', f!); r.push('6b', as<'utf8'>('')); r.push(null); }
go();` },
  { id: "undefined", src: `${PRE}function go(e?: 'utf8'): void { const w = sink(); w.write('a', e!); w.write(Buffer.from('b'), log('u', e!)); w.end('c', e!);
show(new Readable({ read() {}, defaultEncoding: log('u', e!) })).push('d'); new Writable({ defaultEncoding: log('u', e!), write(c: Buffer, _e, cb) { console.log(c.toString()); cb(); } }).write('e'); } go();` },
  { id: "defaultEncoding", src: `${PRE}show(new Readable({ read() {}, defaultEncoding: as<'hex'>('HEX') })).push('6869');
new Writable({ defaultEncoding: as<'utf8'>('UTF8'), write(c: Buffer, _e, cb) { console.log(c.toString()); cb(); } }).write('w');
class R extends Readable { constructor() { super({ read() {}, defaultEncoding: as<'latin1'>('binary') }); } } show(new R()).push('\\u00e9');
class D extends Duplex { constructor() { super({ defaultEncoding: as<'utf-8'>('utf8'), read() {}, write(c: Buffer, _e, cb) { console.log(c.toString()); cb(); } }); } } new D().write('d');` },
  // literal spellings: '' is the default at push, unshift, write and end, and no name for defaultEncoding
  { id: "literals", entry: "main.cjs", src: `${JS}const r = new Readable({ read() {}, defaultEncoding: 'hex' }); r.push('6869', ''); r.unshift('6a', ''); r.on('data', (c) => console.log(c.toString()));
const w = new Writable({ defaultEncoding: 'UTF8', write(c, _e, cb) { console.log(c.toString()); cb(); } }); w.setDefaultEncoding('UTF-8'); w.write('a', 'UTF8'); w.write('b', ''); w.end('c', 'Utf-8');
try { new Readable({ read() {}, defaultEncoding: '' }); } catch (e) { console.log(e.message); }
try { new Writable({ highWaterMark: log('h', 3), defaultEncoding: '' }); } catch (e) { console.log(e.message); }` },
  // a name Node rejects: every operand first, defaultEncoding before encoding
  { id: "rejected", entry: "main.cjs", src: `${JS}const r = new Readable({ read() {} }); const f = () => { console.log('f'); return 'c'; };
try { r.push(f(), 'nope'); } catch (e) { console.log(e.message); }
try { r.push(f(), ${typed("nope", "log('e', 'nope')")}); } catch (e) { console.log(e.message); }
try { new Readable({ encoding: 'e1', highWaterMark: log('h', 4), read() {}, defaultEncoding: ${typed("d1", "log('d', 'd1')")}, emitClose: log('c', true) }); } catch (e) { console.log(e.message); }
const o = { highWaterMark: log('once', 4), defaultEncoding: 'nope', read() {} }; for (const _ of [1, 2]) try { new Readable(o); } catch (e) { console.log(e.message); }` },
  { id: "toWeb", entry: "main.cjs", src: `${JS}const r = new Readable({ read() {} });
try { Readable.toWeb(r, { highWaterMark: log('h', 3), type: ${typed("nope", "log('t', 'nope')")} }); } catch (e) { console.log(e.message); }
try { Readable.toWeb(r, { type: 'zip', highWaterMark: log('h', 3) }); } catch (e) { console.log(e.message); }` },
  // GH #851's review: the call throws whatever its other operands are, so one with no lowering stops nothing
  { id: "toWeb-unlowerable", entry: "main.cjs", src: `${JS}const r = new Readable({ read() {} });
try { Readable.toWeb(r, { strategy: new globalThis.ByteLengthQueuingStrategy({ highWaterMark: 1 }), highWaterMark: log('h', 3), type: 'nope' }); } catch (e) { console.log(e.message); }
try { Readable.toWeb(r, { type: 'zip', strategy: new Proxy({}, {}) }); } catch (e) { console.log(e.message); }` },
  { id: "push-unlowerable", entry: "main.cjs", src: `${JS}const r = new Readable({ read() {} }); r.on('data', (c) => console.log(c.toString()));
try { r.push(String(new Proxy({}, {})), 'nope'); } catch (e) { console.log(e.message); }
r.push(Buffer.from('a'), /** @type {'utf8'} */ (new Proxy({ e: 'utf8' }, {}).e));` },
  // a chunk of either kind: the encoding counts only where the run finds a string
  { id: "push-union", src: `${PRE}const put = (r: Readable, c: string | Buffer | null, e: 'utf8'): boolean => r.push(c, e); const r = show(new Readable({ read() {} }));
put(r, Buffer.from('b'), as<'utf8'>('hex')); put(r, 'x', as<'utf8'>('UTF-8')); put(r, null, as<'utf8'>('nope'));` },
  // an operand of type void beside a rejected one: evaluated, not held (GH #851's second review)
  { id: "rejected-void", entry: "main.cjs", src: `${JS}function check() { console.log('check'); } const fail = () => { throw new Error('x'); }; const r = new Readable({ read() {} });
try { Readable.toWeb(r, { strategy: check(), type: 'nope' }); } catch (e) { console.log(e.message); } if (process.argv.length > 50) Readable.toWeb(r, { strategy: fail(), type: 'nope' }); console.log('end');` },
  // toWeb's stream is needed: with no lowering it stops, though the call throws in Node
  { id: "rejected-needed", entry: "main.cjs", fence: { text: /'Readable'.*\[SC\d+ at .*main\.cjs:2\]/, stdout: "" }, src: `${JS}try { Readable.toWeb(log('r', new Readable({ read() {} })), { type: 'nope', strategy: 1 }); } catch { console.log('threw'); }` },
  // a rejected defaultEncoding throws before the stale encoding beside it is looked at
  { id: "rejected-first", entry: "main.cjs", src: `${JS}
try { new Readable({ read() {}, defaultEncoding: 'bad', encoding: ${typed("utf8", "log('e', 'hex')")} }); } catch (e) { console.log(e.message); }` },
  { id: "net-bytes", entry: "main.cjs", lanes: NATIVE, src: net(`c.write(Buffer.from('hi'), ${typed("utf8", "log('e', 'hex')")});`) },
  { id: "net-empty", entry: "main.cjs", lanes: NATIVE, src: net("c.write('hi', '');") },
  { id: "net-rejected", entry: "main.cjs", lanes: NATIVE, src: net(`const f = () => { console.log('f'); return 'q'; };
try { c.write(f(), 'buffer'); } catch (e) { console.log(e.message); } try { c.write(Buffer.from('b'), 'nope'); } catch (e) { console.log(e.message); } c.destroy(); srv.close();`) },
];

const OPTIONS: Case[] = [
  // GH #833: the options behind and around an encoding, in source order; with none too
  { id: "order", src: `${PRE}new Readable({ highWaterMark: log('hwm', 8), encoding: as<'hex'>('HEX'), emitClose: log('ec', true), autoDestroy: log('ad', true) });
new Readable({ emitClose: log('ec', true), autoDestroy: log('ad', true), highWaterMark: log('hwm', 8) });
class R extends Readable { constructor() { super({ emitClose: log('ec', true), defaultEncoding: as<'hex'>('Hex'), autoDestroy: log('ad', true), encoding: as<'utf8'>('UTF8'), highWaterMark: log('hwm', 8), read() {} }); } } new R();` },
  // GH #840: a Duplex's one highWaterMark runs once
  { id: "once", src: `${PRE}const d = new Duplex({ highWaterMark: log('d', 5), read() {}, write(_c, _e, cb) { cb(); } }); console.log(d.readableHighWaterMark, d.writableHighWaterMark);
new Transform({ highWaterMark: log('t', 5), transform(c, _e, cb) { cb(null, c); } }); class D extends Duplex { constructor() { super({ highWaterMark: log('s', 5), read() {}, write(_c, _e, cb) { cb(); } }); } } new D();` },
  // GH #840: options a `const` holds are the ones its literal evaluated
  { id: "binding", src: `${PRE}const o = { highWaterMark: log('o', 5), autoDestroy: log('a', true), read() {} }; class R extends Readable { constructor() { super(o); } }
new Readable(o); console.log(new R().readableHighWaterMark); let hw = 3; const p = { highWaterMark: hw, defaultEncoding: as<'hex'>('HEX'), read() {} }; hw = 9;
const r = new Readable(p); console.log(r.readableHighWaterMark); show(r).push('6869');` },
  // GH #851's review: at whatever type the literal gives them. A JavaScript object is dynamic
  { id: "binding-js-encoding", entry: "main.cjs", src: `${JS}const p = { defaultEncoding: ${typed("utf8", "log('e', 'utf8')")}, highWaterMark: 3 }; console.log(new Readable(p).readableHighWaterMark);
const q = { defaultEncoding: ${typed("utf8", "log('u', undefined)")}, read() {} }; const r = new Readable(q); r.on('data', (c) => console.log(c.toString())); r.push('q');` },
  { id: "binding-js", entry: "main.cjs", src: `${JS}const o = { highWaterMark: log('h', 5), emitClose: log('c', false), read() {} }; const r = new Readable(o); console.log(r.readableHighWaterMark);
r.on('close', () => console.log('close')); r.destroy(); const p = { highWaterMark: log('p', 6), read: () => {} }; class R extends Readable { constructor() { super(p); } } console.log(new R().readableHighWaterMark);` },
  { id: "binding-any", src: `${PRE}const f = (v: any): any => log('f', v); const base = new Readable().readableHighWaterMark; const o = { highWaterMark: f(5), read() {} }; console.log(new Readable(o).readableHighWaterMark);
const cfg = JSON.parse('{"h":5}'); const p = { highWaterMark: cfg.h, read() {} }; cfg.h = 9; console.log(new Readable(p).readableHighWaterMark); const n = { highWaterMark: f(null), read() {} }; console.log(new Readable(n).readableHighWaterMark === base);
for (const v of [false, 0, undefined]) { const q = { emitClose: f(v), read() {} }; const r = new Readable(q); r.on('close', () => console.log('close', v)); r.destroy(); }` },
  { id: "binding-optional", src: `${PRE}const f = <T>(v?: T): T | undefined => log('f', v); const base = new Readable().readableHighWaterMark; const o = { highWaterMark: f(5), emitClose: f(false), read() {} }; const r = new Readable(o);
console.log(r.readableHighWaterMark); r.on('close', () => console.log('no')); r.destroy(); const p = { highWaterMark: f<number>(), emitClose: f<boolean>(), read() {} }; const s = new Readable(p); console.log(s.readableHighWaterMark === base);
s.on('close', () => console.log('close')); s.destroy(); const q: { [k: string]: unknown } = { highWaterMark: log('i', 4), read() {} }; console.log(new Readable(q).readableHighWaterMark);` },
  { id: "binding-callback", src: `${PRE}let rd = (): void => { console.log('rd1'); }; const o = { read: rd }; rd = () => { console.log('rd2'); }; new Readable(o).on('data', () => {});
const mk = (s: string) => { console.log('mk', s); return (c: Buffer, _e: string, cb: () => void): void => { console.log(s, c.toString()); cb(); }; }; const p = { write: mk('w') }; new Writable(p).write('a');
class W extends Writable { constructor() { super(p); } } new W().write('b'); const go = (read: () => void): void => { const q: { read?: () => void } = { read: log('q', read) }; new Readable(q).on('data', () => {}); }; go(() => console.log('rd3'));` },
  // GH #851's second review: a JavaScript module object no function declaration or class can read off its binding
  { id: "binding-js-function", entry: "main.cjs", src: `${JS}const o = { highWaterMark: log('h', 5), read() {} }; const mk = () => new Readable(o); console.log(mk().readableHighWaterMark);
function un() { return new Readable(o); } console.log(un().readableHighWaterMark); const cfg = { hwm: 7 }; const p = { highWaterMark: cfg.hwm, read() { this.push(null); } }; cfg.hwm = 1; function mp() { return new Readable(p); } console.log(mp().readableHighWaterMark);` },
  { id: "binding-js-class", entry: "main.cjs", src: `${JS}const o = { highWaterMark: Number(process.env.TSINTER_NO_HWM) || 5, emitClose: log('c', false), read() { this.push(null); } };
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
];

/** Prints a Readable's highWaterMark and its decoded chunk 'hi' (line 7). */
const SEE = `${PRE}const see = (r: Readable): void => { console.log(r.readableHighWaterMark); r.on('data', (d: any) => { console.log('data', String(d)); }); r.push('hi'); };
`;
const ENC = `export let v: BufferEncoding = 'utf8'; const o = { encoding: v, read() {} };`;
const NUM = `export let v = 3; const o = { highWaterMark: v, read() {} };`;
const MAKE = `export const make = (): Readable => new Readable(o);`;
const LIB = `import { Readable } from 'node:stream'; export namespace`;
/** Constructions that run after the loop that evaluated their literals. */
const LATE = `const all: (() => Readable)[] = []; const late = (): void => { for (const f of all.splice(0)) see(f()); };`;
const CHANGED: Case[] = [
  // a namespace's `export let`, written through the namespace
  { id: "ns", src: `${SEE}namespace C { ${ENC} ${MAKE} }\nC.v = 'hex'; see(C.make());` },
  { id: "ns-function", src: `${SEE}namespace C { ${ENC} export function make(): Readable { return new Readable(o); } }\nC.v = 'hex'; see(C.make());` },
  { id: "ns-subclass", src: `${SEE}namespace C { ${ENC} class S extends Readable { constructor() { super(o); } } export const make = (): Readable => new S(); }\nC.v = 'hex'; see(C.make());` },
  { id: "ns-module", src: `${SEE}import { C } from './lib.ts'; import { D } from './mid.ts'; import * as M from './lib.ts'; C.v = 'hex'; see(C.make()); D.E.v = 9; see(D.E.make()); M.F.v++; see(M.F.make());`,
    files: { "lib.ts": `${LIB} C { ${ENC} ${MAKE} }\nexport namespace D { export namespace E { ${NUM} ${MAKE} } }\nexport namespace F { ${NUM} ${MAKE} }`, "mid.ts": `export { D } from './lib.ts';` } },
  { id: "ns-number", src: `${SEE}namespace C { ${NUM} ${MAKE} }\nsee(C.make()); C.v = 9; see(C.make()); C.v++; see(C.make());
namespace E { export let v = 3; const o = { highWaterMark: v > 2 ? v * 2 : 1, read() {} }; ${MAKE} }\nE.v = 1; see(E.make());` },
  { id: "ns-names", src: `${SEE}namespace A { export namespace B { ${ENC} ${MAKE} } }\nimport Q = A.B; Q.v = 'hex'; see(A.B.make());
namespace C { ${NUM} ${MAKE} }\nnamespace C { export const poke = (): void => { C.v = 9; }; }\nC.poke(); see(C.make());` },
  { id: "ns-merged", src: `${SEE}function F(): number { return 1; } namespace F { ${ENC} ${MAKE} }\nF.v = 'hex'; console.log(F()); see(F.make());
class K { x = 2; } namespace K { ${ENC} ${MAKE} }\nK.v = 'hex'; console.log(new K().x); see(K.make());\nenum E { A = 4 } namespace E { ${ENC} ${MAKE} }\nE.v = 'hex'; console.log(E.A); see(E.make());` },
  { id: "ns-options", src: `${SEE}namespace C { export let close = false; export let cb = (): void => { console.log('one'); }; const o = { emitClose: close, read: cb, highWaterMark: 2 }; ${MAKE} }
C.close = true; C.cb = () => { console.log('two'); }; const r = C.make(); r.on('close', () => console.log('close')); r.read(); r.destroy();` },
  { id: "ns-default-encoding", src: `${SEE}namespace C { export let v: BufferEncoding = 'utf8'; const o = { defaultEncoding: v, read() {} }; ${MAKE} }\nC.v = 'hex'; see(C.make());` },
  { id: "ns-loop", src: `${SEE}namespace C { export let v = 3; export const all: Readable[] = []; for (let i = 0; i < 2; i++) { const o = { highWaterMark: v, read() {} }; C.v = 9; all.push(new Readable(o)); } }\nC.all.forEach(see);` },
  // TypeScript objects to the write; suppressed, it runs
  { id: "ns-const", src: `${SEE}const f = (): 'utf8' => 'utf8'; const g = (): number => 3; namespace C { export const e = f(); export const n = g(); const o = { encoding: e, highWaterMark: n, read() {} }; ${MAKE} }
// @ts-ignore\nC.e = 'hex';\n// @ts-ignore\nC.n = 9;\nsee(C.make());` },
  // a `var`'s own initializer writes it: in the next iteration, or below the literal
  { id: "var-loop", src: `${SEE}${LATE} for (let i = 1; i < 3; i++) { var a = i; const o = { highWaterMark: a, read() {} }; all.push(() => new Readable(o)); } late();
for (var b of [3, 4]) { const o = { highWaterMark: b, read() {} }; all.push(() => new Readable(o)); } late(); for (const q of [{ c: 5 }, { c: 6 }]) { var { c } = q; const o = { highWaterMark: c, read() {} }; all.push(() => new Readable(o)); } late();` },
  { id: "var-below", src: `${SEE}function go(): void { const o = { highWaterMark: v as number, read() {} }; var v: number | undefined = 5; see(new Readable(o)); } go();` },
  // no slot serves: the option is read off the object
  { id: "default-encoding-slotless", src: `${SEE}function sw(k: number): void { let e: BufferEncoding = 'utf8'; switch (k) { case 1: const o = { defaultEncoding: e, read() {} }; e = 'hex'; see(new Readable(o)); } } sw(1);
function head(): void { let e: BufferEncoding = 'utf8'; for (const o = { defaultEncoding: e, read() {} }; ; ) { e = 'hex'; see(new Readable(o)); break; } } head();
function* gen(): Generator<number> { let e: BufferEncoding = 'utf8'; const o = { defaultEncoding: e, read() {} }; e = 'hex'; const f = (): void => { see(new Readable(o)); }; yield 1; f(); } for (const _ of gen());` },
  // an escape in the module's name
  { id: "escaped-import", src: `import { Readable } from "str\\eam"; let n = 3; const o = { highWaterMark: n * 2, read() {} }; n = 9; console.log(new Readable(o).readableHighWaterMark);` },
];

const enc = (site: string): string => `the encoding of ${site}`;
const STOPS: Stop[] = [
  { id: "write", what: enc("writable.write"), lit: "utf8", line: 9, stdout: "enc utf8\nw a\nmid\nr\ns\nenc hex\ncb\n",
    src: `${PRE}const w = sink(); w.write('a', as<'utf8'>('utf8'));\nconsole.log('mid');\nlog('r', w).write(log('s', '6869'), as<'utf8'>('hex'), log('cb', () => {}));` },
  { id: "write-bytes", what: enc("writable.write"), lit: "utf8", line: 7, stdout: "enc nope\n",
    src: `${PRE}try { sink().write(Buffer.from('a'), as<'utf8'>('nope')); } catch (e) { console.log((e as Error).message); }` },
  { id: "end", what: enc("writable.end"), lit: "utf8", line: 7, stdout: "r\ns\nenc hex\ncb\n",
    src: `${PRE}log('r', sink()).end(log('s', '6869'), as<'utf8'>('hex'), log('cb', () => {}));` },
  { id: "setDefaultEncoding", what: enc("writable.setDefaultEncoding"), lit: "utf8", line: 7, stdout: "r\nenc hex\n",
    src: `${PRE}log('r', sink()).setDefaultEncoding(as<'utf8'>('hex')).write('6869');` },
  { id: "setDefaultEncoding-empty", what: enc("writable.setDefaultEncoding"), lit: "utf8", line: 7, stdout: "enc \n",
    src: `${PRE}try { sink().setDefaultEncoding(as<'utf8'>('')); } catch (e) { console.log((e as Error).message); }` },
  { id: "push", what: enc("readable.push"), lit: "hex", line: 7, stdout: "r\ns\nenc latin1\n",
    src: `${PRE}log('r', show(new Readable({ read() {} }))).push(log('s', '6869'), as<'hex'>('latin1'));` },
  { id: "push-union", what: enc("readable.push"), lit: "utf8", line: 8, stdout: "enc hex\nenc hex\n",
    src: `${PRE}const put = (r: Readable, c: string | Buffer, e: 'utf8'): boolean =>\n  r.push(c, e); const r = show(new Readable({ read() {} })); put(r, Buffer.from('b'), as<'utf8'>('hex')); put(r, '6869', as<'utf8'>('hex'));` },
  { id: "unshift", what: enc("readable.unshift"), lit: "utf8", line: 7, stdout: "r\ns\nenc hex\n",
    src: `${PRE}log('r', show(new Readable({ read() {} }))).unshift(log('s', '6869'), as<'utf8'>('hex'));` },
  { id: "push-rejected", entry: "main.cjs", what: enc("readable.push"), lit: "nope", line: 2, stdout: "e\n",
    src: `${JS}const r = new Readable({ read() {} }); r.push('6869', ${typed("nope", "log('e', 'hex')")}); console.log('ran');` },
  { id: "defaultEncoding", what: enc("the Readable option 'defaultEncoding'"), lit: "hex", line: 7, stdout: "h\nenc utf8\na\n",
    src: `${PRE}show(new Readable({ highWaterMark: log('h', 9), defaultEncoding: as<'hex'>('utf8'), autoDestroy: log('a', true), read() {} })).push('6869');` },
  { id: "defaultEncoding-writable", what: enc("the Writable option 'defaultEncoding'"), lit: "utf8", line: 7, stdout: "enc hex\n",
    src: `${PRE}new Writable({ defaultEncoding: as<'utf8'>('hex'), write(c: Buffer, _e, cb) { console.log(c.toString()); cb(); } }).write('6869');` },
  // both stale: defaultEncoding's check is the first
  { id: "defaultEncoding-first", what: enc("the Duplex option 'defaultEncoding'"), lit: "utf8", line: 7, stdout: "enc hex\nenc latin1\n",
    src: `${PRE}class D extends Duplex { constructor() { super({ encoding: as<'utf8'>('hex'), defaultEncoding: as<'utf8'>('latin1'), read() {}, write(_c, _e, cb) { cb(); } }); } }\nnew D(); console.log('made');` },
  { id: "defaultEncoding-binding", what: enc("the Readable option 'defaultEncoding'"), lit: "hex", line: 7, stdout: "enc utf8\nmade\n",
    src: `${PRE}const o = { read() {}, defaultEncoding: as<'hex'>('utf8') }; console.log('made'); show(new Readable(o)).push('6869');` },
  { id: "defaultEncoding-rejected", entry: "main.cjs", what: enc("the Readable option 'defaultEncoding'"), lit: "nope", line: 2, stdout: "e\n",
    src: `${JS}new Readable({ read() {}, defaultEncoding: ${typed("nope", "log('e', 'hex')")} }); console.log('ran');` },
  { id: "encoding-rejected", entry: "main.cjs", what: enc("the Readable option 'encoding'"), lit: "nope", line: 2, stdout: "e\n",
    src: `${JS}new Readable({ read() {}, encoding: ${typed("nope", "log('e', 'hex')")} }); console.log('ran');` },
  { id: "toWeb", entry: "main.cjs", what: "the Readable.toWeb option 'type'", lit: "nope", line: 2, stdout: "t\nh\n",
    src: `${JS}Readable.toWeb(new Readable({ read() {} }), { type: ${typed("nope", "log('t', 'bytes')")}, highWaterMark: log('h', 3) }); console.log('ran');` },
  { id: "net-buffer", entry: "main.cjs", lanes: NATIVE, what: enc("socket.write"), lit: "buffer", line: 4, stdout: "e\n",
    src: net(`c.write('hi', ${typed("buffer", "log('e', 'utf8')")});`) },
  { id: "net-text", entry: "main.cjs", lanes: NATIVE, what: enc("socket.write"), lit: "utf8", line: 4, stdout: "e\n",
    src: net(`c.write('6869', ${typed("utf8", "log('e', 'hex')")});`) },
];

/** GH #839: `g` (utf8) and `h` (hex) are unproven; line 7. */
const HELD = `${PRE}let g: 'utf8' = 'utf8'; let h: 'hex' = 'hex'; const bad = (): void => { g = 'hex' as string as 'utf8'; h = 'latin1' as string as 'hex'; }; const good = (): void => { g = 'utf8'; h = 'hex'; };
`;
const HELD_RIGHT: Case[] = [
  { id: "receiver", src: `${HELD}const a = sink('a'); const b = sink('b'); let w = a; w.write('1', ((w = b), log('e', g))); w = a; w.setDefaultEncoding(((w = b), g)).write('2'); w = a; w.end('3', ((w = b), g), () => {});
const p = show(new Readable({ read() {} }), 'p'); const q = show(new Readable({ read() {} }), 'q'); let r = p; r.push('6869', ((r = q), h)); r = p; r.unshift('u', ((r = q), g));` },
  { id: "receiver-called", src: `${HELD}const a = sink('a'); const b = sink('b'); let w = a; const e = (): 'utf8' => { w = b; return log('e', g); }; w.write('1', e()); w = a; w.setDefaultEncoding(e()).write('2'); w = a; w.end('3', e());
const p = show(new Readable({ read() {} }), 'p'); const q = show(new Readable({ read() {} }), 'q'); let r = p; const f = (): 'hex' => { r = q; return log('f', h); }; r.push('6869', f());` },
  { id: "operand", src: `${HELD}let s = '61'; sink().write(s, ((s = '62'), g)); s = '61'; sink().end(s, ((s = '62'), g)); s = '61'; const r = show(new Readable({ read() {} })); r.push(s, ((s = '62'), h)); s = '61'; r.unshift(s, ((s = '62'), g));
let b = Buffer.from('b'); r.push(b, ((b = Buffer.from('c')), as<'utf8'>('hex')));` },
  { id: "operand-called", src: `${HELD}let s = '61'; const e = (): 'utf8' => { s = '62'; return log('e', g); }; const f = (): 'hex' => { s = '62'; return log('f', h); };
sink().write(s, e()); s = '61'; sink().end(s, e()); s = '61'; show(new Readable({ read() {} })).push(s, f());` },
  { id: "option", src: `${HELD}let hw = 5; console.log(new Readable({ highWaterMark: hw, defaultEncoding: ((hw = 9), log('e', h)), read() {} }).readableHighWaterMark); hw = 5;
const e = (): 'utf8' => { hw = 9; return log('f', g); }; console.log(new Duplex({ highWaterMark: hw, defaultEncoding: e(), read() {}, write(_c, _e, cb) { cb(); } }).writableHighWaterMark); hw = 5;
class R extends Readable { constructor() { super({ highWaterMark: hw, defaultEncoding: x(() => { hw = 9; }, h), read() {} }); } } console.log(new R().readableHighWaterMark);` },
  // the encoding held its literal when it was read, whether read through a call or not
  { id: "encoding", src: `${HELD}sink().write('6869', log('e', g), ((g = 'hex' as string as 'utf8'), () => {})); good(); sink().end('6869', g, x(bad, () => {})); good();
show(new Readable({ defaultEncoding: h, emitClose: ((h = 'latin1' as string as 'hex'), true), read() {} })).push('6869'); good(); show(new Readable({ defaultEncoding: h, emitClose: x(bad, true), read() {} })).push('6869');` },
];
/** A held operand is the object, not a copy: a later operand's write into it shows. */
HELD_RIGHT.push(
  { id: "bytes-written", src: `${HELD}const b = Buffer.from('abcd'); sink().write(b, x(() => { b[0] = 90; }, g), x(() => { b[1] = 90; }, () => {})); sink().write(b.subarray(2), x(() => { b[2] = 90; }, g)); sink().end(b, x(() => { b[3] = 90; }, g));
const c = Buffer.from('abc'); const r = show(new Readable({ read() {} })); r.push(c, x(() => { c[0] = 90; }, g)); r.unshift(c, x(() => { c[1] = 90; }, g)); const put = (d: string | Buffer | null, f: () => void): boolean => r.push(d, x(f, g)); put(c, () => { c[2] = 90; });` },
  { id: "bytes-written-net", entry: "main.cjs", lanes: NATIVE, src: net(`const b = Buffer.from('hi'); c.write(b, ${typed("utf8", "(b[0] = 72, log('e', 'utf8'))")});`) },
  { id: "option-source", src: `${HELD}const c = { hw: 5 }; const r = new Readable({ highWaterMark: c.hw, defaultEncoding: x(() => { c.hw = 9; }, h), read() {} }); console.log(r.readableHighWaterMark, new Readable({ highWaterMark: c.hw, read() {} }).readableHighWaterMark);` },
);
const HELD_STOPS: Stop[] = [
  { id: "write", what: enc("writable.write"), lit: "utf8", line: 9, stdout: "a\n",
    src: `${HELD}bad(); console.log('a');\nsink().write('6869', g, ((g = 'utf8'), () => {}));` },
  { id: "end-called", what: enc("writable.end"), lit: "utf8", line: 9, stdout: "a\n", src: `${HELD}bad(); console.log('a');\nsink().end('6869', g, x(good, () => {}));` },
  { id: "option", what: enc("the Readable option 'defaultEncoding'"), lit: "hex", line: 9, stdout: "a\n",
    src: `${HELD}bad(); console.log('a');\nshow(new Readable({ defaultEncoding: h, emitClose: ((h = 'hex'), true), read() {} })).push('6869');` },
  { id: "option-called", what: enc("the Readable option 'defaultEncoding'"), lit: "hex", line: 9, stdout: "a\n",
    src: `${HELD}bad(); console.log('a');\nshow(new Readable({ defaultEncoding: h, emitClose: x(good, true), read() {} })).push('6869');` },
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

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const stop = (r: Stop): RegExp =>
  new RegExp(`${escaped(`${r.what} whose value is not '${r.lit}' (the argument's type names one value, but the program holds another — SEMANTICS.md S162)`)} \\[SC1090 at .*main\\.(ts|cjs):${r.line}\\]`);

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    describe(`S162 stream encodings (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      const row = (kind: string, r: Case | Stop): void => {
        if (r.lanes && !r.lanes.includes(backend)) return;
        const base: Row = { id: `str-${kind}-${r.id}`, src: r.src, ...(r.entry && { entry: r.entry }), ...(r.files && { files: r.files }), ...("fence" in r && { fence: r.fence }), ...(overlay && { narrowingOverlay: true }) };
        const full: Row = "what" in r ? { ...base, fence: { text: stop(r), stdout: r.stdout } } : base;
        test(`${kind}: ${r.id}`, () => check(full, backend), 120_000);
      };
      for (const r of RIGHT) row("right", r);
      for (const r of OPTIONS) row("options", r);
      for (const r of CHANGED) row("changed", r);
      for (const r of STOPS) row("stop", r);
      for (const r of HELD_RIGHT) row("held-runs", r);
      for (const r of HELD_STOPS) row("held-stops", r);
      for (const r of UNREACHED) row("unreached", r);
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-str-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The program's binary, built at one path per lane (stop texts and a native symbol table name the file built). */
async function binary(src: string, backend: Lane): Promise<Buffer> {
  const dir = join(scratch, backend);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend });
  if (!res.ok) throw new Error(res.diagnostics.map((d) => d.message).join(" | "));
  return readFileSync(res.binaryPath!);
}

/** Every site, its encoding spelled by `u` (utf8) and `h` (hex). */
const USES = (u: string, h: string): string => `import { Readable, Writable } from "node:stream";
const w = new Writable({ defaultEncoding: ${u}, write(c: Buffer, _e, cb) { console.log(c.toString()); cb(); } });
w.setDefaultEncoding(${u}); w.write('a', ${u}); w.write(Buffer.from('b'), ${u}, () => {}); w.end('c', ${u});
const r = new Readable({ read() {}, defaultEncoding: ${h} }); r.push('6869', ${h}); r.push(Buffer.from('b'), ${u}); r.unshift('x', ${u});`;

for (const backend of ["wasm", "wasm-native"] as const) {
  test(`S162 proven stream encodings carry no check (${backend})`, async () => {
    const suffix = Buffer.from("the argument's type names one value", "utf16le");
    const decls = "const U = 'utf8'; const V = U; const H = 'hex' as const; let g: 'utf8' = 'utf8'; g = 'utf8';";
    const named = await binary(`${decls}\n${USES("V", "(H as 'hex')")}`, backend);
    const literal = await binary(`${decls}\n${USES("'utf8'", "'hex'")}`, backend);
    const unproven = await binary(`${decls}\n${USES("g", "'hex'")}`, backend);
    expect(named.equals(literal)).toBe(true);
    expect(named.includes(suffix)).toBe(false);
    expect(unproven.includes(suffix)).toBe(true);
  }, 120_000);
}

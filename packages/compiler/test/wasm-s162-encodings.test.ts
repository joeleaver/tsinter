/* A Buffer encoding's TYPE is not its value (SEMANTICS.md S162 item 8, GH
 * #722, containers/buf-encoding.ts). An encoding typed 'hex' may hold
 * 'base64' by the time `b.toString(e)` runs; before #722 every such site
 * lowered 'hex' and never evaluated the argument. Each row, on both
 * WasmGC lanes with the narrowing overlay off and on:
 *
 *   right   equals Node: a spelling Node folds to the same encoding (an
 *           alias, another case, '' where the site reads it as utf8)
 *           runs, and so do literal spellings in any case; a number
 *           needle's encoding is evaluated, never checked (Node ignores
 *           it);
 *   stop    any other value stops by name after Node's prefix, having
 *           evaluated the receiver and every argument once in Node's
 *           order: another encoding Node knows, one it rejects, a
 *           TextDecoder label of another encoding, an ArrayBuffer length
 *           the type does not name;
 *   held    GH #839: a receiver, an operand or the encoding itself that a
 *           later operand reassigns, directly or in a function it calls,
 *           keeps the value it had at its place: Node's answer where the
 *           encoding held its literal there, a stop where it did not;
 *   bytes   encodings the text proves keep develop's code: the same
 *           binary as the literal, and an unproven one does not. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** `as<'hex'>(v)` answers v while its type says 'hex': a cast the type checker takes on trust. `calls` counts
 * them, which a right row prints last: develop never evaluated the argument. */
const AS = "let calls = 0; const as = <K extends string>(v: string): K => { calls++; return v as K; }; const asn = <N extends number>(v: number): N => { calls++; return v as N; };";
const CALLS = "\nconsole.log('calls', calls);";

/** The issue's kind: a write through a looser alias of the record the value is read from. */
const ALIAS = `const o: { e: 'latin1' } = { e: 'latin1' }; const al: { e: string } = o; al.e = 'binary';`;

const SD = `import { StringDecoder } from "node:string_decoder";`;
const RS = `import { Readable } from "node:stream";`;

const RIGHT: { id: string; src: string; files?: Record<string, string>; dynamic?: true }[] = [
  // the issue's kind: 'binary' held where the type says 'latin1', at every Buffer site
  { id: "alias", src: `let calls = 0; ${ALIAS} const e = (): 'latin1' => { calls++; return o.e; };\nconst b = Buffer.from([104, 233]);
console.log(b.toString(e()), [...Buffer.from('hé', e())], Buffer.byteLength('hé', e()));
console.log(b.indexOf('é', e()), b.includes('é', 0, e()), b.lastIndexOf('h', e()));
const w = Buffer.alloc(3); console.log(w.write('é', e()), w.write('h', 1, e()), w.write('é', 2, 1, e()), [...w]);
console.log([...Buffer.alloc(2).fill('é', e())], [...Buffer.alloc(2, 'é', e())], b.toString(e(), 1));${CALLS}` },
  // other spellings of the same encoding, in other cases, through casts
  { id: "spellings", src: `${AS}\nconst b = Buffer.from('hi');
console.log(b.toString(as<'hex'>('HEX')), b.toString(as<'utf8'>('UTF-8')), b.toString(as<'ucs2'>('UTF-16LE')), b.toString(as<'latin1'>('Binary')));
console.log([...Buffer.from('aGk', as<'base64'>('BASE64'))], Buffer.byteLength('hi', as<'utf16le'>('ucs-2')), b.toString(as<'base64url'>('Base64URL')));
console.log(b.indexOf('i', as<'ascii'>('ASCII')), Buffer.alloc(4).write('6869', as<'hex'>('Hex')));${CALLS}` },
  // '' is utf8 where Node reads it so: from, byteLength, write, fill, alloc, StringDecoder, setEncoding
  { id: "empty", src: `${AS}\n${SD}\n${RS}\nconst u = (): 'utf8' => as<'utf8'>('');
console.log([...Buffer.from('hé', u())], Buffer.byteLength('hé', u()), Buffer.alloc(3).write('é', u()), [...Buffer.alloc(2).fill('a', u())], [...Buffer.alloc(2, 'a', u())]);
console.log(new StringDecoder(u()).write(Buffer.from('é')));
const r = new Readable({ read() {} }); r.setEncoding(u()); r.on('data', (c: string) => console.log(typeof c, c)); r.push(Buffer.from('ok')); r.push(null);${CALLS}` },
  // StringDecoder, setEncoding, the Readable option and TextDecoder fold their names too
  { id: "decoders", src: `${AS}\n${SD}\n${RS}
const d = new StringDecoder(as<'ucs2'>('UCS-2')); console.log(d.encoding, d.write(Buffer.from([104, 0])));
const r = new Readable({ read() {}, encoding: as<'hex'>('HEX') }); r.on('data', (c: string) => console.log('r', c)); r.push(Buffer.from('hi')); r.push(null);
const s = new Readable({ read() {} }); s.setEncoding(as<'hex'>('hEx')); s.on('data', (c: string) => console.log('s', c)); s.push(Buffer.from('hi')); s.push(null);
const t = new TextDecoder(as<'utf8'>('Utf-8')); console.log(new TextDecoder(as<'utf-8'>('UNICODE-1-1-UTF-8')).decode(Buffer.from('é')), t.decode(Buffer.from('ok')));${CALLS}` },
  // literal spellings in any case, which only a JavaScript source can write, lower as Node folds them (develop
  // refused them, or threw Unknown encoding for the Readable option); '' there is no encoding at all
  { id: "literal-case", src: `import { run } from "./h.js";\nrun();`, files: { "h.js": `import { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
export function run() {
  const b = Buffer.from('hi');
  console.log(b.toString('HEX'), [...Buffer.from('aGk', 'Base64')], Buffer.byteLength('hi', 'UCS-2'), new StringDecoder('UTF-8').encoding);
  console.log(new TextDecoder('UNICODE11UTF8').decode(b), new TextDecoder(' utf-8\\n').decode(b));
  const r = new Readable({ read() {}, encoding: 'HEX' }); r.on('data', (c) => console.log(c)); r.push(Buffer.from([233])); r.push(null);
  const q = new Readable({ read() {}, encoding: '' }); q.on('data', (c) => console.log(typeof c)); q.push('x'); q.push(null);
}
` } },
  // a number needle's encoding is evaluated (once, in order) but Node never reads it
  { id: "number-needle", src: `${AS}\nconst b = Buffer.from([1, 2, 3]);
const e = (): 'utf8' => { console.log('enc'); return as<'utf8'>('bogus'); };
console.log(b.indexOf(2, e()), b.lastIndexOf(3, 0, e()), b.includes(9, e()));` },
  // each operand once, in Node's order, then the call
  { id: "order", src: `${AS}\nconst log = <T>(s: string, v: T): T => { console.log(s); return v; };
const b = Buffer.from('hi'); const r = (): Buffer => log('recv', b);
console.log(r().toString(log('enc', as<'hex'>('Hex')), log('start', 1)));
console.log(r().write(log('str', 'a'), log('off', 0), log('enc', as<'latin1'>('binary'))));
console.log([...Buffer.from(log('str', 'hi'), log('enc', as<'utf8'>('UTF-8')))]);
const hw = (): number => log('hwm', 4); const ad = (): boolean => log('auto', true);
import { Readable } from "node:stream";
const s = new Readable({ highWaterMark: hw(), read() {}, encoding: log('enc', as<'utf8'>('utf-8')), autoDestroy: ad() });
s.on('data', (c: string) => console.log(c)); s.push(Buffer.from('x')); s.push(null);` },
  // super(options) in a stream subclass: the options ahead of the encoding (a side-effecting highWaterMark) and the
  // encoding evaluated in order, the rest after, then the state initializes with them
  { id: "subclass", src: `${AS}\n${RS}\nimport { Duplex, Transform } from "node:stream";
const log = <T>(s: string, v: T): T => { console.log(s); return v; };
class R extends Readable { constructor(e: 'hex') { super({ highWaterMark: log('hwm', 4), encoding: e, autoDestroy: log('auto', true), read() {} }); } }
const r = new R(as<'hex'>('HEX')); r.on('data', (c: string) => console.log('r', c)); r.push(Buffer.from('hi')); r.push(null);
console.log('r hwm', r.readableHighWaterMark);
class D extends Duplex { constructor() { super({ readableHighWaterMark: log('rhwm', 3), encoding: log('enc', as<'hex'>('Hex')), read() {}, write(_c, _e, cb) { cb(); } }); } }
const d = new D(); d.on('data', (c: string) => console.log('d', c)); d.push(Buffer.from('ok')); d.push(null);
console.log('d hwm', d.readableHighWaterMark);
class T extends Transform { constructor() { super({ highWaterMark: log('thwm', 8), encoding: log('enc', as<'hex'>('hEX')), transform(c, _e, cb) { cb(null, c); } }); } }
const t = new T(); t.on('data', (c: string) => console.log('t', c)); t.end(Buffer.from('ab'));
console.log('t hwm', t.readableHighWaterMark);${CALLS}` },
  // undefined held behind a non-null assertion: every site that reads undefined as utf8 (or the Readable option as no encoding) runs
  { id: "undefined", src: `${SD}\n${RS}
function f(e?: 'utf8') { return Buffer.from('é', e!); }
function g(b: Buffer, e?: 'utf8') { return [b.toString(e!), b.toString(e!, 0, 2)]; }
function h(e?: 'utf8') { const w = Buffer.alloc(3); return [Buffer.byteLength('é', e!), w.write('é', e!), w.indexOf('é', e!), w.includes('é', 0, e!), [...Buffer.alloc(2, 'é', e!)], [...Buffer.alloc(2).fill('é', e!)], new StringDecoder(e!).encoding]; }
function td(l?: 'utf-8') { return new TextDecoder(l!).decode(Buffer.from('é')); }
function se(e?: 'utf8') { const r = new Readable({ read() {} }); r.setEncoding(e!); r.on('data', (c: string) => console.log(typeof c, c)); r.push(Buffer.from('ok')); r.push(null); }
function ro(e?: '') { const r = new Readable({ read() {}, encoding: e! }); r.on('data', (c: unknown) => console.log(typeof c)); r.push(Buffer.from('ok')); r.push(null); }
console.log([...f()], g(Buffer.from('é')), h(), td());
se(); ro();` },
  // a TextDecoder label inside ASCII whitespace (TAB, LF, FF, CR, SPACE), as the Encoding Standard trims one
  { id: "label-whitespace", src: `${AS}
console.log(new TextDecoder(as<'utf-8'>(' utf-8 ')).decode(Buffer.from('hi')), new TextDecoder(as<'utf8'>('\\t\\n\\f\\rUTF8 \\n')).decode(Buffer.from('ok')));${CALLS}` },
  // an ArrayBuffer length that holds what its type says
  { id: "length", src: `${AS}\nlet n: 8 = 8; n = 8;
console.log(new Int32Array(new SharedArrayBuffer(n)).length, new Uint8Array(new SharedArrayBuffer(asn<4>(4))).length);${CALLS}` },
  // the same where the buffer is no value (--dynamic, a program with a JavaScript source)
  { id: "length-js", dynamic: true, src: `import { k } from "./h.js";\n${AS}\nlet n: 8 = 8; n = 8;
console.log(k, new Uint8Array(new ArrayBuffer(n)).length, new DataView(new ArrayBuffer(asn<4>(4))).byteLength);${CALLS}`, files: { "h.js": "export const k = 1;\n" } },
];

/** The stop's line: "tsinter: unsupported: <what> whose value is not '<lit>' (S162's argument text) [SC1090 at …main.ts:<line>]". */
const stop = (what: string, lit: string, line: number): RegExp => new RegExp(
  `^tsinter: unsupported: ${what.replace(/[.()]/g, "\\$&")} whose value is not '${lit}' \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`,
);

// Each stop follows a site of the same kind on an earlier line whose value Node folds the same and runs.
const STOPS: { id: string; src: string; stdout: string; what: string; lit: string; line: number; files?: Record<string, string>; dynamic?: true }[] = [
  // another encoding Node knows
  { id: "toString", what: "the encoding of Buffer.toString", lit: "hex", line: 4, stdout: "6869\n",
    src: `${AS}\nconst b = Buffer.from('hi');\nconsole.log(b.toString(as<'hex'>('HEX')));\nconsole.log(b.toString(as<'hex'>('base64')));` },
  // one Node rejects (its ERR_UNKNOWN_ENCODING)
  { id: "from", what: "the encoding of Buffer.from", lit: "utf8", line: 3, stdout: "2\n",
    src: `${AS}\nconsole.log(Buffer.from('hi', as<'utf8'>('UTF-8')).length);\ntry { console.log(Buffer.from('hi', as<'utf8'>('bogus')).length); } catch (e) { console.log((e as Error).message); }` },
  { id: "write", what: "the encoding of Buffer.write", lit: "hex", line: 4, stdout: "1\nmid\n",
    src: `${AS}\nconst w = Buffer.alloc(2); console.log(w.write('ff', 0, as<'hex'>('hex')));\nconsole.log('mid');\nconsole.log(w.write('ff', 0, as<'hex'>('utf8')));` },
  { id: "fill", what: "the encoding of .fill", lit: "latin1", line: 4, stdout: "233\nmid\n",
    src: `${AS}\nconst w = Buffer.alloc(1); console.log(w.fill('é', as<'latin1'>('binary'))[0]);\nconsole.log('mid');\nconsole.log(w.fill('é', as<'latin1'>('utf8'))[0]);` },
  { id: "indexOf", what: "the encoding of .indexOf", lit: "utf16le", line: 4, stdout: "2\nmid\n",
    src: `${AS}\nconst b = Buffer.from('hi', 'ucs2'); console.log(b.indexOf('i', as<'utf16le'>('UCS2')));\nconsole.log('mid');\nconsole.log(b.indexOf('i', as<'utf16le'>('utf8')));` },
  { id: "byteLength", what: "the encoding of Buffer.byteLength", lit: "base64", line: 4, stdout: "2\nmid\n",
    src: `${AS}\nconsole.log(Buffer.byteLength('aGk=', as<'base64'>('Base64')));\nconsole.log('mid');\nconsole.log(Buffer.byteLength('aGk=', as<'base64'>('hex')));` },
  { id: "alloc", what: "the encoding of Buffer.alloc", lit: "hex", line: 4, stdout: "255\nmid\n",
    src: `${AS}\nconsole.log(Buffer.alloc(1, 'ff', as<'hex'>('HEX'))[0]);\nconsole.log('mid');\nconsole.log(Buffer.alloc(1, 'ff', as<'hex'>('latin1'))[0]);` },
  { id: "StringDecoder", what: "the encoding of new StringDecoder", lit: "utf8", line: 5, stdout: "utf8\nmid\n",
    src: `${AS}\n${SD}\nconsole.log(new StringDecoder(as<'utf8'>('UTF8')).encoding);\nconsole.log('mid');\nconsole.log(new StringDecoder(as<'utf8'>('hex')).encoding);` },
  { id: "setEncoding", what: "the encoding of setEncoding", lit: "utf8", line: 5, stdout: "ok\nmid\n",
    src: `${AS}\n${RS}\nconst r = new Readable({ read() {} }); r.setEncoding(as<'utf8'>('UTF-8')); console.log('ok');\nconsole.log('mid');\nr.setEncoding(as<'utf8'>('base64'));` },
  { id: "readable-option", what: "the encoding of the Readable option 'encoding'", lit: "utf8", line: 5, stdout: "a\nmid\n",
    src: `${AS}\n${RS}\nconst a = new Readable({ read() {}, encoding: as<'utf8'>('Utf8') }); console.log('a');\nconsole.log('mid');\nconst b = new Readable({ read() {}, encoding: as<'utf8'>('hex') }); console.log(b === a);` },
  // '' is no encoding for the Readable option: one held where the type says '' stops
  { id: "TextDecoder", what: "the label of new TextDecoder", lit: "utf-8", line: 4, stdout: "hi\nmid\n",
    src: `${AS}\nconsole.log(new TextDecoder(as<'utf-8'>('UTF8')).decode(Buffer.from('hi')));\nconsole.log('mid');\nconsole.log(new TextDecoder(as<'utf-8'>('utf-16le')).decode(Buffer.from('hi')));` },
  { id: "TextDecoder-value", what: "the label of new TextDecoder", lit: "utf8", line: 4, stdout: "hi\nmid\n",
    src: `${AS}\nconst a = new TextDecoder(as<'utf8'>('x-unicode20utf8')); console.log(a.decode(Buffer.from('hi')));\nconsole.log('mid');\nconst d = new TextDecoder(as<'utf8'>('latin1')); console.log(d.decode(Buffer.from('hi')));` },
  { id: "SharedArrayBuffer", what: "the byte length of new SharedArrayBuffer", lit: "8", line: 4, stdout: "2\nmid\n",
    src: `${AS}\nconsole.log(new Int32Array(new SharedArrayBuffer(asn<8>(8))).length);\nconsole.log('mid');\nconsole.log(new Int32Array(new SharedArrayBuffer(asn<8>(12))).length);` },
  // where the buffer is no value (--dynamic, a program with a JavaScript source)
  { id: "ArrayBuffer", dynamic: true, what: "the byte length of new ArrayBuffer", lit: "8", stdout: "8\nmid\n", files: { "h.js": "export const k = 1;\n" },
    src: `import { k } from "./h.js";\n${AS}\nconsole.log(new Uint8Array(new ArrayBuffer(asn<8>(8 * k))).length);\nconsole.log('mid');\nconsole.log(new Uint8Array(new ArrayBuffer(asn<8>(12))).length);`, line: 5 },
  { id: "DataView", dynamic: true, what: "the byte length of new ArrayBuffer", lit: "4", stdout: "4\nmid\n", files: { "h.js": "export const k = 1;\n" },
    src: `import { k } from "./h.js";\n${AS}\nconsole.log(new DataView(new ArrayBuffer(asn<4>(4 * k))).byteLength);\nconsole.log('mid');\nconsole.log(new DataView(new ArrayBuffer(asn<4>(2)), 1).byteLength);`, line: 5 },
  // an options literal followed through a const: its encoding is read off the binding, never evaluated again
  { id: "options-const", what: "the encoding of the Readable option 'encoding'", lit: "utf8", line: 4, stdout: "enc\nmade\n",
    src: `${AS}\n${RS}\nconst e = (): 'utf8' => { console.log('enc'); return as<'utf8'>('hex'); };
const opts = { read() {}, encoding: e() }; console.log('made');
const r = new Readable(opts); r.on('data', (c: string) => console.log(c)); r.push(Buffer.from('ok')); r.push(null);` },
  // super(options) in a subclass: the option ahead of the encoding evaluated first, then the stop, before the state
  // initializes
  { id: "subclass", what: "the encoding of the Readable option 'encoding'", lit: "hex", line: 4, stdout: "hwm\na 4\nmid\nhwm\n",
    src: `${AS}\n${RS}\nconst log = <T>(s: string, v: T): T => { console.log(s); return v; };
class R extends Readable { constructor(e: 'hex') { super({ highWaterMark: log('hwm', 4), encoding: e, read() {} }); } }
const a = new R(as<'hex'>('HEX')); console.log('a', a.readableHighWaterMark);\nconsole.log('mid');
const b = new R(as<'hex'>('base64')); console.log('b', b.readableHighWaterMark);` },
  { id: "duplex-subclass", what: "the encoding of the Duplex option 'encoding'", lit: "hex", line: 4, stdout: "rhwm\na 3\nmid\nrhwm\n",
    src: `${AS}\nimport { Duplex } from "node:stream";\nconst log = <T>(s: string, v: T): T => { console.log(s); return v; };
class D extends Duplex { constructor(e: 'hex') { super({ readableHighWaterMark: log('rhwm', 3), encoding: e, read() {}, write(_c, _e, cb) { cb(); } }); } }
const a = new D(as<'hex'>('hex')); console.log('a', a.readableHighWaterMark);\nconsole.log('mid');
const b = new D(as<'hex'>('latin1')); console.log('b', b.readableHighWaterMark);` },
  // white space the Encoding Standard does not trim (String.prototype.trim does): Node's RangeError
  { id: "label-nbsp", what: "the label of new TextDecoder", lit: "utf-8", line: 4, stdout: "hi\nmid\n",
    src: `${AS}\nconsole.log(new TextDecoder(as<'utf-8'>('\\r utf-8')).decode(Buffer.from('hi')));\nconsole.log('mid');\ntry { console.log(new TextDecoder(as<'utf-8'>('\\u00a0utf-8')).decode(Buffer.from('hi'))); } catch (e) { console.log((e as Error).message); }` },
  // every operand once, in Node's order, before the check
  { id: "order", what: "the encoding of Buffer.write", lit: "hex", line: 5,
    stdout: "recv\nstr\noff\nenc\n1\nrecv\nstr\noff\nenc\n",
    src: `${AS}\nconst log = <T>(s: string, v: T): T => { console.log(s); return v; };
const w = Buffer.alloc(2); const r = (): Buffer => log('recv', w);
console.log(r().write(log('str', 'ff'), log('off', 0), log('enc', as<'hex'>('HEX'))));
console.log(r().write(log('str', 'ff'), log('off', 0), log('enc', as<'hex'>('base64'))));` },
  // the operands after the encoding too: toString's start and end
  { id: "order-after", what: "the encoding of Buffer.toString", lit: "hex", line: 5,
    stdout: "recv\nenc\nstart\nend\n69\nrecv\nenc\nstart\nend\n",
    src: `${AS}\nconst log = <T>(s: string, v: T): T => { console.log(s); return v; };
const b = Buffer.from('hi'); const r = (): Buffer => log('recv', b);
console.log(r().toString(log('enc', as<'hex'>('Hex')), log('start', 1), log('end', 2)));
console.log(r().toString(log('enc', as<'hex'>('base64')), log('start', 1), log('end', 2)));` },
];

/** GH #839: `g` is typed 'hex' and unproven; `zz` and `hi` are two contents; `x` runs f, then answers v.
 * Lines 1 to 6 of its rows. */
const HELD = `${AS}\n${RS}\nimport { Duplex, Transform } from "node:stream";
const hi = (): Buffer => Buffer.from('hi'); const zz = (): Buffer => Buffer.from('zz');
let g: 'hex' = 'hex'; const x = <T>(f: () => void, v: T): T => { f(); return v; };
const show = (r: Readable): void => { r.on('data', (c: string) => console.log(c)); r.push(hi()); r.push(null); };`;

/** Each value is read at its place and written by a later operand (develop, and this file's sites before #839's rule
 * reached them, read the later one, or stopped for an encoding that held its literal). */
const HELD_RIGHT: { id: string; src: string }[] = [
  // a Buffer method's receiver
  { id: "receiver", src: `${HELD}\nlet b = hi(); console.log(b.toString(((b = zz()), g)));
b = hi(); console.log(b.toString(g, ((b = zz()), 0))); b = hi(); console.log(b.write('ff', ((b = zz()), g)), [...b]);` },
  { id: "receiver-called", src: `${HELD}\nlet b = hi(); const e = (): 'hex' => { b = zz(); return g; }; console.log(b.toString(e()));
b = hi(); console.log(b.indexOf('69', e())); b = hi(); console.log([...b.fill('ff', e())], b.toString());` },
  // an ordinary operand: a string, an offset, an end, a size
  { id: "operand", src: `${HELD}\nlet s = 'ff'; console.log([...Buffer.from(s, ((s = '6869'), g))]);
s = 'ff'; console.log(Buffer.byteLength(s, ((s = '6869'), g))); let o = 0; console.log(hi().toString(g, o, ((o = 1), 2)));` },
  { id: "operand-called", src: `${HELD}\nlet b = hi(); let s = 'ff'; let o = 0; let z = 2; let n = 2;
const e = (): 'hex' => { s = '6869'; o = 1; z = 1; n = 4; return g; };
const reset = (): void => { b = hi(); s = 'ff'; o = 0; z = 2; n = 2; };
console.log([...Buffer.from(s, e())]); reset(); console.log(Buffer.byteLength(s, e())); reset(); console.log(b.write(s, e()), [...b]);
reset(); console.log(b.write(s, o, e()), [...b]); reset(); console.log(Buffer.alloc(3).write('ffffff', 0, z, e()));
reset(); console.log([...b.fill(s, e())]); reset(); console.log([...b.fill('ff', o, e())]); reset(); console.log([...b.fill('ff', 0, z, e())]);
reset(); console.log([...Buffer.alloc(n, 'ff', e())]); reset(); console.log([...Buffer.alloc(2, s, e())]); reset();
const f = Buffer.from([1, 0xff, 0xff]); console.log(f.indexOf(s, e())); reset(); console.log(f.lastIndexOf(s, e())); reset(); console.log(f.includes(s, e()));
reset(); console.log(Buffer.from([0xff, 0xff]).indexOf('ff', o, e())); reset(); console.log(b.indexOf(z, e()), z);` },
  // the encoding held 'hex' when it was read
  { id: "encoding", src: `${HELD}\nconst b = hi(); console.log(b.toString(g, ((g = as<'hex'>('utf8')), 0)));
g = 'hex'; console.log(b.toString(g, 0, ((g = as<'hex'>('utf8')), 1)));` },
  { id: "encoding-called", src: `${HELD}\nconst late = (): number => { g = as<'hex'>('utf8'); return 0; }; console.log(hi().toString(g, late()));
function go(p: 'hex'): void { const w = (): number => { p = as<'hex'>('utf8'); return 0; }; console.log(hi().toString(p, w())); } go('hex');` },
  // setEncoding's receiver
  { id: "setEncoding-receiver", src: `${HELD}\nconst r1 = new Readable({ read() {} }); const r2 = new Readable({ read() {} });
let r = r1; r.setEncoding(((r = r2), g)); r1.on('data', (c: unknown) => console.log('r1', typeof c)); r2.on('data', (c: unknown) => console.log('r2', typeof c)); r1.push(hi()); r2.push(hi());` },
  { id: "setEncoding-receiver-called", src: `${HELD}\nconst r1 = new Readable({ read() {} }); const r2 = new Readable({ read() {} });
let r = r1; const e = (): 'hex' => { r = r2; return g; }; r.setEncoding(e()); r1.on('data', (c: unknown) => console.log('r1', typeof c)); r2.on('data', (c: unknown) => console.log('r2', typeof c)); r1.push(hi()); r2.push(hi());` },
  // `new`: an option ahead of the encoding, and one behind it
  { id: "new-option", src: `${HELD}\nlet hw = 5; console.log(new Readable({ highWaterMark: hw, encoding: ((hw = 9), g), read() {} }).readableHighWaterMark);
hw = 5; console.log(new Readable({ encoding: g, highWaterMark: hw, autoDestroy: ((hw = 9), true), read() {} }).readableHighWaterMark);` },
  { id: "new-option-called", src: `${HELD}\nlet hw = 5; let fl = true; const e = (): 'hex' => { hw = 9; fl = false; return g; };
console.log(new Readable({ highWaterMark: hw, encoding: e(), read() {} }).readableHighWaterMark); hw = 5;
console.log(new Duplex({ writableHighWaterMark: hw, encoding: e(), read() {}, write(_c, _e, cb) { cb(); } }).writableHighWaterMark); fl = true;
console.log(new Duplex({ allowHalfOpen: fl, encoding: e(), read() {}, write(_c, _e, cb) { cb(); } }).allowHalfOpen); hw = 5;
console.log(new Transform({ highWaterMark: hw, encoding: e(), transform(c, _e, cb) { cb(null, c); } }).readableHighWaterMark);` },
  { id: "new-encoding", src: `${HELD}\nshow(new Readable({ encoding: g, emitClose: ((g = as<'hex'>('utf8')), true), read() {} }));` },
  { id: "new-encoding-called", src: `${HELD}\nshow(new Readable({ encoding: g, emitClose: x(() => { g = as<'hex'>('utf8'); }, true), read() {} }));` },
  // super(options) in a subclass
  { id: "subclass-option", src: `${HELD}\nlet hw = 5; class R extends Readable { constructor() { super({ highWaterMark: hw, encoding: ((hw = 9), g), read() {} }); } }
console.log(new R().readableHighWaterMark);` },
  { id: "subclass-option-called", src: `${HELD}\nlet hw = 5; let fl = true; const e = (): 'hex' => { hw = 9; fl = false; return g; };
class R extends Readable { constructor() { super({ highWaterMark: hw, encoding: e(), read() {} }); } }
class D extends Duplex { constructor() { super({ readableHighWaterMark: hw, allowHalfOpen: fl, encoding: e(), read() {}, write(_c, _e, cb) { cb(); } }); } }
class T extends Transform { constructor() { super({ highWaterMark: hw, encoding: e(), transform(c, _e, cb) { cb(null, c); } }); } }
console.log(new R().readableHighWaterMark); hw = 5; fl = true; const d = new D(); console.log(d.readableHighWaterMark, d.allowHalfOpen); hw = 5; console.log(new T().readableHighWaterMark);` },
  { id: "subclass-encoding", src: `${HELD}\nclass R extends Readable { constructor(p: 'hex') { super({ encoding: p, emitClose: ((p = as<'hex'>('utf8')), true), read() {} }); } }
show(new R(g));` },
  { id: "subclass-encoding-called", src: `${HELD}\nconst w = (): boolean => { g = as<'hex'>('utf8'); return true; };
class R extends Readable { constructor() { super({ encoding: g, emitClose: w(), read() {} }); } }
class D extends Duplex { constructor() { super({ encoding: g, allowHalfOpen: w(), read() {}, write(_c, _e, cb) { cb(); } }); } }
class T extends Transform { constructor() { super({ encoding: g, autoDestroy: w(), transform(c, _e, cb) { cb(null, c); } }); } }
show(new R()); g = 'hex'; show(new D()); g = 'hex'; const t = new T(); t.on('data', (c: string) => console.log(c)); t.end('ab');` },
];

/** GH #839: the encoding holds 'utf8' at its place, and a later operand writes the literal 'hex'. */
const HELD_STOPS: { id: string; src: string; stdout: string; what: string; line: number }[] = [
  { id: "encoding", what: "the encoding of Buffer.toString", line: 8, stdout: "6869\n",
    src: `${HELD}\nconsole.log(hi().toString(g, 0)); g = as<'hex'>('utf8');\nconsole.log(hi().toString(g, ((g = 'hex'), 0)));` },
  { id: "encoding-called", what: "the encoding of Buffer.toString", line: 8, stdout: "6869\n",
    src: `${HELD}\nconsole.log(hi().toString(g, 0)); g = as<'hex'>('utf8'); const w = (): number => { g = 'hex'; return 0; };\nconsole.log(hi().toString(g, w()));` },
  { id: "new-encoding", what: "the encoding of the Readable option 'encoding'", line: 8, stdout: "a\n",
    src: `${HELD}\nnew Readable({ encoding: g, read() {} }); console.log('a'); g = as<'hex'>('utf8');\nshow(new Readable({ encoding: g, emitClose: ((g = 'hex'), true), read() {} }));` },
  { id: "new-encoding-called", what: "the encoding of the Readable option 'encoding'", line: 8, stdout: "a\n",
    src: `${HELD}\nnew Readable({ encoding: g, read() {} }); console.log('a'); g = as<'hex'>('utf8');\nshow(new Readable({ encoding: g, emitClose: x(() => { g = 'hex'; }, true), read() {} }));` },
  { id: "subclass-encoding", what: "the encoding of the Readable option 'encoding'", line: 7, stdout: "a\n",
    src: `${HELD}\nclass R extends Readable { constructor(p: 'hex') { super({ encoding: p, emitClose: ((p = 'hex'), true), read() {} }); } }
new R(g); console.log('a'); show(new R(as<'hex'>('utf8')));` },
  { id: "subclass-encoding-called", what: "the encoding of the Transform option 'encoding'", line: 7, stdout: "a\n",
    src: `${HELD}\nclass T extends Transform { constructor() { super({ encoding: g, autoDestroy: x(() => { g = 'hex'; }, true), transform(c, _e, cb) { cb(null, c); } }); } }
new T(); console.log('a'); g = as<'hex'>('utf8'); const t = new T(); t.on('data', (c: string) => console.log(c)); t.end('ab');` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 Buffer encodings (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT) test(`right: ${r.id}`, () => check(on({ id: `enc-${r.id}`, src: r.src, files: r.files, dynamic: r.dynamic }), backend), 120_000);
      for (const r of STOPS) {
        test(`stop: ${r.id}`, () => check(on({ id: `enc-stop-${r.id}`, src: r.src, files: r.files, dynamic: r.dynamic, fence: { text: stop(r.what, r.lit, r.line), stdout: r.stdout } }), backend), 120_000);
      }
      for (const r of HELD_RIGHT) test(`held, runs: ${r.id}`, () => check(on({ id: `enc-held-${r.id}`, src: r.src }), backend), 120_000);
      for (const r of HELD_STOPS) {
        test(`held, stops: ${r.id}`, () => check(on({ id: `enc-held-stop-${r.id}`, src: r.src, fence: { text: stop(r.what, "hex", r.line), stdout: r.stdout } }), backend), 120_000);
      }
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-enc-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The program's binary, built at one path per test and lane (`at`): stop
 * texts, error locations and a wasm-native executable's symbol table name
 * the file built, so the programs compared are built one after the other
 * from the same file. */
async function binary(at: string, src: string, backend: "wasm" | "wasm-native"): Promise<Buffer> {
  const dir = join(scratch, `${at}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${at}: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** Every guarded site, its encoding spelled by `h` (hex), `u` (utf8), `l` (utf-8 label), `n` (a length) and `o` (the
 * Readable option: a member of a fixed literal is not proven there, as it is no key inside an object literal). */
const USES = (h: string, u: string, l: string, n: string, o = u): string => `import { StringDecoder } from "node:string_decoder";
import { Readable } from "node:stream";
const b = Buffer.from('hi');
console.log(b.toString(${h}), b.toString(${h}, 1), [...Buffer.from('6869', ${h})], Buffer.byteLength('6869', ${h}));
console.log(b.indexOf('69', ${h}), b.includes(105, ${h}), Buffer.alloc(2).write('ff', ${h}), [...Buffer.alloc(1).fill('ff', ${h})], [...Buffer.alloc(1, 'ff', ${h})]);
const td = new TextDecoder(${l});
console.log(new StringDecoder(${u}).encoding, new TextDecoder(${l}).decode(b), td.decode(b), new Int32Array(new SharedArrayBuffer(${n})).length);
const r = new Readable({ read() {}, encoding: ${o} }); r.setEncoding(${h}); r.on('data', (c: string) => console.log(c)); r.push(b); r.push(null);`;

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven encodings keep their bytes (${backend})`, () => {
    test("a const, a const of a const, a member of a fixed literal, a cast", async () => {
      const decls = "const H = 'hex'; const HH = H; const K = { U: 'utf8', L: 'utf-8' } as const; const N = 8; const U = 'utf8';";
      const a = await binary("proven", `${decls}\n${USES("HH", "K.U", "(K.L as 'utf-8')", "N", "U")}`, backend);
      const b = await binary("proven", `${decls}\n${USES("'hex'", "'utf8'", "'utf-8'", "8")}`, backend);
      expect(a.equals(b)).toBe(true);
    }, 120_000);
    test("a `let` is not proven: its site is compared", async () => {
      const decls = "let w: 'hex' = 'hex'; w = 'hex';";
      const a = await binary("let", `${decls}\n${USES("w", "'utf8'", "'utf-8'", "8")}`, backend);
      const b = await binary("let", `${decls}\n${USES("'hex'", "'utf8'", "'utf-8'", "8")}`, backend);
      expect(a.equals(b)).toBe(false);
    }, 120_000);
  });
}

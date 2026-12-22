/* The last sites that took a literal TYPE for a value (SEMANTICS.md S162,
 * GH #722 part 7): createHash's algorithm, Hash.digest's and
 * randomBytes().toString's encoding, dgram's socket type, a header's
 * computed name, `k in x` over a prototype literal, and the name an
 * anonymous function takes from a computed key.
 *
 *   right   equals Node: the literal held behind an unproven spelling, a
 *           name the runtime treats the same, a function named by the key
 *           the run holds;
 *   stop    any other value stops by name after Node's prefix;
 *   held    GH #839: an operand a later one reassigns, directly or in a
 *           function it calls, keeps the value it had at its place;
 *   bytes   arguments the text proves carry no stop text, and a cast or
 *           parenthesized literal compiles to the literal's bytes.
 *
 * The WebAssembly lane has no http server and no dgram socket, so those
 * rows run on wasm-native. dns.lookup's `family` is guarded too, but the
 * backend refuses the call. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

type Lane = "wasm" | "wasm-native";
const LANES: readonly Lane[] = ["wasm", "wasm-native"];
const NATIVE: readonly Lane[] = ["wasm-native"];

/** `as<'hex'>(v)` answers v while its type says 'hex'. */
const AS = "const as = <K extends string>(v: string): K => v as K;";
const CH = `import { createHash, randomBytes } from "node:crypto";`;
const DG = `import * as dgram from "node:dgram";`;
const SAY = "const say = <T>(s: string, v: T): T => { console.log(s); return v; };";

/** A server that prints the x-* headers it gets and sends `res`; a client
 * that sends `opts` (over `port`) and prints the x-* headers it gets. */
const http = (pre: string, res: string, opts: string): string => `import * as http from "node:http";
${AS} let k: 'x-a' = 'x-a'; ${pre}
const server = http.createServer((req, res) => { console.log('req', req.url, String(req.headers['x-a']), String(req.headers['x-b']));
  res.writeHead(200, ${res}); res.end('ok'); });
server.listen(0, () => { const port = server.address().port;
  const r = http.request({ hostname: '127.0.0.1', port, ${opts} }, (res) => {
    console.log('res', String(res.headers['x-a']), String(res.headers['x-b'])); res.on('data', () => {}); res.on('end', () => { server.close(); }); });
  r.end(); });`;
const REQ_LINE = 6;
const RES_LINE = 4;

/** SEMANTICS.md S161's shape: a record whose prototype is a literal of methods. */
const PROTO = `${AS} let k: 'get' = 'get';
interface Data { a: number; b?: string }
interface Thing { readonly a: number; readonly b?: string; get(): number; twice(): number }
const THING = Object.freeze({ get(this: Thing): number { return this.a; }, twice(this: Thing): number { return this.a * 2; } });
const d: Data = { a: 21, b: 'x' }; Object.setPrototypeOf(d, THING); const t = d as Thing; const bare = { a: 1 } as unknown as Thing;`;

const NAMES = "const names = (o: Record<string, unknown>): void => { for (const n of Object.keys(o)) console.log(n, JSON.stringify((o[n] as Function).name)); console.log(o); };";

interface Right { id: string; src: string; lanes?: readonly Lane[]; files?: Record<string, string> }
const RIGHT: Right[] = [
  { id: "digest", src: `${CH}\n${AS}
console.log(createHash('sha256').update('x').digest(as<'hex'>('hex')), createHash('sha256').update('x').digest(as<'hex'>('base64')), createHash('sha1').update('x').digest(as<'base64'>('HEX')));
console.log(createHash(as<'sha256'>('SHA1')).update('x').digest('hex'), createHash(as<'sha1'>('RSA-SHA256')).update(Buffer.from('x')).digest(as<'hex'>('Base64')), createHash(as<'sha256'>('Sha-256')).update('x').digest('hex'));` },
  { id: "digest-param", src: `${CH}\nconst h = (d: string, e: 'hex' = 'hex', ...r: 'sha1'[]) => createHash(r[0]!).update(d).digest(e);\nconsole.log(h('x', 'hex', 'sha1'), h('y', undefined, 'sha1'));` },
  { id: "random", src: `${CH}\n${AS}\nconsole.log(randomBytes(4).toString(as<'hex'>('hex')).length, randomBytes(4).toString(as<'hex'>('HEX')).length, randomBytes(4).toString(as<'base64'>('base64')).length);` },
  { id: "dgram", lanes: NATIVE, src: `${DG}\n${AS}\nconst a = dgram.createSocket(as<'udp4'>('udp4')); const b = dgram.createSocket({ reuseAddr: true, type: as<'udp4'>('udp4') }); a.close(); b.close(); console.log('ok');` },
  { id: "headers", lanes: NATIVE, src: http("k = as<'x-a'>('x-a');", "{ [k]: '1', b: '2' }", "path: '/p', method: 'GET', headers: { [k]: '3', c: 4 }") },
  { id: "proto-in", src: `${PROTO}\nk = as<'get'>('get'); console.log(k in t, k in bare, k in (Math.random() < 2 ? t : bare)); k = as<'get'>('b'); console.log(k in t, k in bare);` },
  // the function's name is the key the run holds
  { id: "fn-name", src: `${AS} ${NAMES} let k: 'a' = 'a'; k = as<'a'>('b');
names({ [k]: () => 1, c: () => 1, [k + '2']: function () {}, [k + '3']: function own() {}, [\`\${k}4\`]: async () => {}, [k + '5']: (() => {}) as () => void, ['x' as 'y']: () => 1 });` },
  { id: "fn-name-string", src: `${NAMES} const ks: string[] = ['p', 'q', '']; for (const s of ks) names({ [s]: () => s, [s + '!']: function () {} });
const n: number = ks.length; names({ [n]: () => 1, [n / 2]: () => 2 }); const u = ([] as string[])[0]!; names({ [u]: () => 1 });` },
  { id: "fn-name-await", src: `${NAMES} const f = async (s: string): Promise<void> => { names({ [s + '!']: () => {}, w: (await Promise.resolve(1), () => {}), [await Promise.resolve(s)]: () => {} }); }; void f('x');` },
  { id: "fn-name-js", src: `import { f } from "./h.js"; f("b");`, files: { "h.js": `export function f(k) { const o = { [k]: () => 1, [k + "2"]: function () {}, c: () => 2 }; console.log(o); const p = { ...o, [k]: async () => {} }; console.log(p); }\n` } },
];

/** A function under a cast is still written directly at its key, so Node
 * names it by the key held: one row per cast, under a stale literal key
 * and under a `string` key. */
const CASTS: Record<string, string> = {
  "as-unknown": "(() => 1) as unknown",
  "as-any": "(() => 1) as any",
  "angle-any": "<any>(() => 1)",
  "as-Function": "(() => 1) as Function",
  "as-unknown-as-Function": "(() => 1) as unknown as Function",
  "function-as-unknown": "(function () {}) as unknown",
  "async-as-any": "((async () => 1) as any)",
};
for (const [id, fn] of Object.entries(CASTS)) {
  RIGHT.push(
    { id: `fn-name-cast ${id}`, src: `${AS} ${NAMES} let k: 'a' = 'a'; k = as<'a'>('b'); names({ [k]: ${fn}, c: ${fn} });` },
    { id: `fn-name-cast ${id}, string key`, src: `${NAMES} const f = (s: string): void => names({ [s]: ${fn}, [s + '2']: ${fn} }); f('p');` },
  );
}
RIGHT.push(
  { id: "fn-name-cast const key", src: `${AS} const k = as<'a'>('b'); const o: Record<string, unknown> = { [k]: (() => 1) as unknown }; console.log((o['b'] as Function).name);` },
  { id: "fn-name-cast console.log", src: `${AS} const k = as<'a'>('b'); const o: Record<string, unknown> = { [k]: (() => 1) as unknown, c: 1 }; console.log(o);` },
  { id: "fn-name-cast spread", src: `${AS} let k: 'a' = 'a'; k = as<'a'>('b'); const m: Record<string, unknown> = { z: 1 }; const o: Record<string, unknown> = { ...m, [k]: (() => 1) as unknown }; console.log(o);` },
  // a function not written there keeps the name it has, cast or not
  { id: "fn-name, not the key's: a variable's function", src: `${AS} ${NAMES} let k: 'a' = 'a'; k = as<'a'>('b'); const vf = () => 1; function decl() {} names({ [k]: vf as unknown, [k + '2']: vf, [k + '3']: decl as any, [k + '4']: <any>decl });` },
  { id: "fn-name, not the key's: a call's result", src: `${AS} ${NAMES} let k: 'a' = 'a'; k = as<'a'>('b'); const mk = () => () => 1; names({ [k]: mk() as unknown, [k + '2']: mk(), [k + '3']: (k.length > 0 ? () => 1 : () => 2) as unknown });` },
  { id: "fn-name, not the key's: a named function", src: `${AS} ${NAMES} let k: 'a' = 'a'; k = as<'a'>('b'); names({ [k]: (function own() {}) as unknown, [k + '2']: <any>(function own2() {}), [k + '3']: (async function own3() {}) as unknown as Function });` },
  // a field's key that is compared with its literal first names by it
  { id: "fn-name checked key", src: `${AS} let k: 'a' = 'a'; k = as<'a'>('a'); interface R { a: unknown } const show = (r: R): void => { console.log(JSON.stringify((r.a as Function).name), r); };
show({ [k]: () => 1 }); show({ [k]: (() => 1) as unknown }); show({ [k]() { return 1; } }); show({ [k]: function own() {} });` },
  // a proven key names as before
  { id: "fn-name proven key", src: `enum E { A = 'ea' } const K = 'kk'; const T = { X: 'tx' } as const; const o: Record<string, unknown> = { [E.A]: () => 1, [K]: (() => 1) as unknown, [T.X]: () => 1, [\`\${K}-1\`]: () => 1, ['q']: <any>(() => 1) }; console.log(o);` },
);

const ARG = "(the argument's type names one value, but the program holds another — SEMANTICS.md S162)";
const KEY = "(the key's type names one value, but the program holds another — SEMANTICS.md S162)";
const stop = (text: string, line: number): RegExp => new RegExp(
  `^tsinter: unsupported: ${text.replace(/[.()|[\]]/g, "\\$&")} \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`,
);
const ALG = (lit: string): string => `the algorithm of createHash whose value is not '${lit}' ${ARG}`;
const ENC = `the encoding of Hash.digest whose value is not 'hex' ${ARG}`;
const TYPE = `the type of dgram.createSocket whose value is not 'udp4' ${ARG}`;
const HEADER = `a header name whose value is not 'x-a' ${KEY}`;

interface Stop extends Right { text: string; line: number; stdout: string }
const STOPS: Stop[] = [
  // Node answers a string in that encoding; develop printed base64
  { id: "digest-utf8", text: ENC, line: 4, stdout: "1\n", src: `${CH}\n${AS}\nconsole.log(1);\nconsole.log(createHash('sha256').update('x').digest(as<'hex'>('utf8')).length);` },
  // ... and a Buffer for a name it does not know, after the data and the encoding evaluate
  { id: "digest-unknown", text: ENC, line: 3, stdout: "data\nenc\n", src: `${CH}\n${AS} ${SAY}\nconsole.log(createHash('sha1').update(say('data', 'x')).digest(say('enc', as<'hex'>('buffer'))));` },
  { id: "digest-base64url", text: ENC, line: 3, stdout: "", src: `${CH}\n${AS}\nconsole.log(createHash('sha1').update(Buffer.from('x')).digest(as<'hex'>('base64url')));` },
  // createHash looks its name up before the data evaluates
  { id: "alg-md5", text: ALG("sha256"), line: 3, stdout: "alg\n", src: `${CH}\n${AS} ${SAY}\nconsole.log(createHash(say('alg', as<'sha256'>('md5'))).update(say('data', 'x')).digest('hex'));` },
  { id: "alg-sha1-alias", text: ALG("sha256"), line: 3, stdout: "", src: `${CH}\n${AS}\nconsole.log(createHash(as<'sha256'>('rsa-sha1')).update('x').digest('hex'));` },
  { id: "random-utf8", text: `the encoding of Buffer.toString whose value is not 'hex' ${ARG}`, line: 3, stdout: "", src: `${CH}\n${AS}\nconsole.log(randomBytes(4).toString(as<'hex'>('latin1')).length);` },
  { id: "dgram-bare", lanes: NATIVE, text: TYPE, line: 3, stdout: "a\n", src: `${DG}\n${AS} ${SAY}\nconst s = dgram.createSocket(say('a', as<'udp4'>('udp6'))); s.close(); console.log('ok');` },
  { id: "dgram-options", lanes: NATIVE, text: TYPE, line: 3, stdout: "type\nreuse\n", src: `${DG}\n${AS} ${SAY}\nconst s = dgram.createSocket({ type: say('type', as<'udp4'>('udp6')), reuseAddr: say('reuse', true) }); s.close(); console.log('ok');` },
  { id: "header-res", lanes: NATIVE, text: HEADER, line: RES_LINE, stdout: "req / undefined undefined\n", src: http("k = as<'x-a'>('x-b');", "{ [k]: '1' }", "headers: {}") },
  { id: "header-req", lanes: NATIVE, text: HEADER, line: REQ_LINE, stdout: "", src: http("k = as<'x-a'>('x-b');", "{ c: '1' }", "headers: { [k]: '1' }") },
  { id: "proto-in", text: `'in' with a key this record may have lost in a copy (S125) ${KEY}`, line: 7, stdout: "true\n", src: `${PROTO}\nconsole.log(k in t);\nk = as<'get'>('nope'); console.log(k in t);` },
];

/** GH #839: `flip()` writes what an earlier operand read. */
const HELD_RIGHT: Right[] = [
  { id: "digest-direct", src: `${CH}\n${AS} let s = 'abc'; let a: 'sha1' = 'sha1'; let e: 'hex' = 'hex';
console.log(createHash(a).update((a = as<'sha1'>('md5'), e = as<'hex'>('nope'), s)).digest((s = 'q', e = 'hex', e)));` },
  { id: "digest-called", src: `${CH}\n${AS} let s = 'abc'; let e: 'hex' = 'hex'; const flip = (): 'hex' => { s = 'zz'; return e; };\nconsole.log(createHash('sha1').update(s).digest(flip()));` },
  // update hashes the bytes before the encoding evaluates
  { id: "digest-bytes", src: `${CH}\n${AS} const b = Buffer.from('abc'); const wipe = (): 'hex' => { b[1] = 0; return as<'hex'>('hex'); };
console.log(createHash('sha256').update(b).digest((b[0] = 0, as<'hex'>('hex')))); console.log(createHash('sha256').update(b).digest(wipe()), b[0], b[1]);` },
  { id: "dgram", lanes: NATIVE, src: `${DG}\n${AS} let t: 'udp4' = 'udp4'; const flip = (): boolean => { t = as<'udp4'>('udp6'); return true; };
const a = dgram.createSocket({ type: t, reuseAddr: flip() }); a.close(); t = 'udp4'; const b = dgram.createSocket({ type: t, reuseAddr: (t = as<'udp4'>('udp6'), true) }); b.close(); console.log('ok');` },
  { id: "header-res", lanes: NATIVE, src: http("const flip = (): string => { k = as<'x-a'>('x-b'); return 'v'; };", "{ [k]: flip(), z: '2' }", "headers: {}") },
  // the request's options evaluate in the literal's order, not the library call's
  { id: "header-req", lanes: NATIVE, src: http("let p = '/p'; const flip = (): string => { k = as<'x-a'>('x-b'); return 'GET'; };", "{ c: '1' }", "path: p, headers: { [k]: (p = '/q', '1') }, method: flip()") },
  { id: "proto-in", src: `${PROTO}\nconst flip = (): Thing => { k = as<'get'>('nope'); return t; }; console.log(k in flip()); k = 'get'; console.log(k in (k = as<'get'>('nope'), t)); ` },
  // the key of any `in` is read before its receiver evaluates
  { id: "in", src: `${AS} let k: 'a' = 'a'; const m: { a?: number; b?: number } = { b: 2 }; const w: Record<string, number> = { b: 1 }; const an: any = { b: 1 };
const f = () => { k = as<'a'>('b'); return m; }; console.log(k in f(), k in f()); const g = () => { k = 'a'; return m; }; console.log(k in g());
console.log(k in (k = as<'a'>('b'), w)); k = 'a'; console.log(k in (k = as<'a'>('b'), m)); k = 'a'; const h = (): any => { k = as<'a'>('b'); return an; }; console.log(k in h(), k in h());` },
  { id: "fn-name", src: `${AS} let k: 'a' = 'a'; const o: Record<string, unknown> = { [k]: () => {}, z: (k = as<'a'>('q'), 1) }; const p: Record<string, unknown> = { w: 0, [(k = as<'a'>('r'), k)]: () => {} }; console.log(o, p);` },
];
const HELD_STOPS: Stop[] = [
  { id: "digest-alg", text: ALG("sha1"), line: 3, stdout: "", src: `${CH}\n${AS} let a: 'sha1' = 'sha1'; a = as<'sha1'>('md5'); const flip = (): string => { a = 'sha1'; return 'x'; };\nconsole.log(createHash(a).update(flip()).digest('hex'));` },
  { id: "dgram", lanes: NATIVE, text: TYPE, line: 3, stdout: "", src: `${DG}\n${AS} let t: 'udp4' = 'udp4'; const flip = (): boolean => { t = 'udp4'; return true; }; t = as<'udp4'>('udp6');\nconst a = dgram.createSocket({ type: t, reuseAddr: flip() }); a.close();` },
  { id: "dgram-before", lanes: NATIVE, text: TYPE, line: 3, stdout: "", src: `${DG}\n${AS} let t: 'udp4' = 'udp4';\nconst a = dgram.createSocket({ reuseAddr: (t = as<'udp4'>('udp6'), true), type: t }); a.close();` },
  { id: "header-res", lanes: NATIVE, text: HEADER, line: RES_LINE, stdout: "req / undefined undefined\n", src: http("k = as<'x-a'>('x-b'); const flip = (): string => { k = 'x-a'; return 'v'; };", "{ [k]: flip() }", "headers: {}") },
  { id: "header-req", lanes: NATIVE, text: HEADER, line: REQ_LINE, stdout: "", src: http("k = as<'x-a'>('x-b'); const flip = (): string => { k = 'x-a'; return '/p'; };", "{ c: '1' }", "headers: { [k]: '1' }, path: flip()") },
];

for (const backend of LANES) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    const here = <T extends Right>(rows: T[]): T[] => rows.filter((r) => r.lanes === undefined || r.lanes.includes(backend));
    describe(`S162 crypto, dgram, headers and names (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of here(RIGHT)) test(`right: ${r.id}`, () => check(on({ id: `misc-${r.id}`, src: r.src, files: r.files }), backend), 120_000);
      for (const r of here(STOPS)) {
        test(`stop: ${r.id}`, () => check(on({ id: `misc-stop-${r.id}`, src: r.src, fence: { text: stop(r.text, r.line), stdout: r.stdout } }), backend), 120_000);
      }
      for (const r of here(HELD_RIGHT)) test(`held, runs: ${r.id}`, () => check(on({ id: `misc-held-${r.id}`, src: r.src }), backend), 120_000);
      for (const r of here(HELD_STOPS)) {
        test(`held, stops: ${r.id}`, () => check(on({ id: `misc-held-stop-${r.id}`, src: r.src, fence: { text: stop(r.text, r.line), stdout: r.stdout } }), backend), 120_000);
      }
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-misc-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** The program's binary, each one built from the same file (a binary names it). */
async function binary(at: string, src: string, backend: Lane): Promise<Buffer> {
  const dir = join(scratch, `${at}-${backend}`);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${at}: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** Every guarded site the lane has, spelled by its arguments (`header`: the property name). */
const USES = (lane: Lane, enc: string, alg: string, get: string, udp: string, header: string): string => `${CH}
console.log(createHash(${alg}).update('x').digest(${enc}), createHash(${alg}).update(Buffer.from('x')).digest(${enc}), randomBytes(4).toString(${enc}).length);
console.log(${get} in t, ${get} in bare);
${lane === "wasm" ? "" : `const a = dgram.createSocket(${udp}); const b = dgram.createSocket({ type: ${udp}, reuseAddr: true }); a.close(); b.close();
const server = http.createServer((_q, res) => { res.writeHead(200, { ${header}: '1' }); res.end('ok'); });
server.listen(0, () => { const r = http.request({ port: server.address().port, headers: { ${header}: '1' } }, () => { server.close(); }); r.end(); });`}`;

/** The stop texts a program holds, as the binary stores them (UTF-16LE, or
 * one byte a letter). */
const stopsIn = (b: Buffer): string[] => ["the algorithm of", "the encoding of", "the type of dgram", "a header name", "whose value is not"]
  .filter((t) => b.includes(Buffer.from(t, "utf16le")) || b.includes(Buffer.from(t, "latin1")));

for (const backend of LANES) {
  describe(`S162 proven crypto, dgram and header arguments keep their bytes (${backend})`, () => {
    const NET = backend === "wasm" ? "" : `${DG}\nimport * as http from "node:http";`;
    test("a const, a const of a const, a cast literal", async () => {
      const decls = `${NET}\n${PROTO}\nconst H = 'hex'; const HH = H; const S = 'sha1'; const G = 'get'; const U = 'udp4'; const X = 'x-a';`;
      const a = await binary("proven", `${decls}\n${USES(backend, "HH", "S", "G", "(U as 'udp4')", "[X]")}`, backend);
      expect(stopsIn(a)).toEqual([]);
      const b = await binary("proven", `${decls}\n${USES(backend, "('hex' as 'hex')", "('sha1')", "('get')", "('udp4' as 'udp4')", "[X]")}`, backend);
      const c = await binary("proven", `${decls}\n${USES(backend, "'hex'", "'sha1'", "'get'", "'udp4'", "'x-a'")}`, backend);
      expect(b.equals(c)).toBe(true);
    }, 240_000);
    test("a `let` is not proven: its site is compared", async () => {
      const decls = `${NET}\n${PROTO}\nlet e: 'hex' = 'hex'; e = 'hex'; let s: 'sha1' = 'sha1'; s = 'sha1'; let u: 'udp4' = 'udp4'; u = 'udp4'; let x: 'x-a' = 'x-a'; x = 'x-a';`;
      const a = await binary("let", `${decls}\n${USES(backend, "e", "s", "k", "u", "[x]")}`, backend);
      expect(stopsIn(a)).toEqual(["the algorithm of", "the encoding of", ...(backend === "wasm" ? [] : ["the type of dgram", "a header name"]), "whose value is not"]);
    }, 240_000);
  });
}

/* A builtin emitter's event name: its TYPE is not its value (SEMANTICS.md
 * S162 item 8, GH #722 part 2, events/builtin-names.ts). A name typed
 * 'exit' may hold 'close' by the time `child.on(n, f)` runs; before #722
 * every such site registered the literal's listener. Each row, on both
 * WasmGC lanes with the narrowing overlay off and on:
 *
 *   right   equals Node: a name holding its literal registers as before;
 *           one holding a name no builtin emitter emits registers nothing,
 *           as Node's listener under that name never runs;
 *   stop    a name holding another event's name (or a listener
 *           meta-event, or a signal) stops by name, after Node's prefix,
 *           having evaluated the receiver, the name and the listener once
 *           in Node's order;
 *   limit   a name no builtin emits, registered on one kind of emitter
 *           past Node's listener limit (10, or a lowered
 *           defaultMaxListeners), stops by name where Node warns
 *           MaxListenersExceededWarning; ten registrations run (`right`);
 *   held    GH #839: a name, receiver or listener a later operand
 *           reassigns is used as it was at its own place (`right` and
 *           `stop` rows named held-…);
 *   bytes   names the text proves keep develop's code: the same binary as
 *           the literal, and an unproven one does not.
 * An http2 session's or stream's `on` and a net server's `emit` are
 * guarded the same way, but the backend refuses http2 and
 * net.serverEmitConnection on both lanes, so no row can run them. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

/** `stale(k, v)` answers v while its type says k: a write through a looser
 * alias of the array the value comes from (the issue's kind). */
const STALE = `const set = <T>(o: T[], v: T): void => { o[0] = v; };
const stale = <K extends string>(k: K, v: string): K => { const sl: K[] = [k]; set<string>(sl, v); return sl[0]!; };`;

const CP = `import { spawn } from "node:child_process";`;
const NET = `import * as net from "node:net";`;
const HTTP = `import * as http from "node:http";`;
const RL = `import * as readline from "node:readline";`;
const DGRAM = `import * as dgram from "node:dgram";`;

/** Rows that do I/O the wasm lane's test host does not provide (net,
 * stdin, child processes) run on wasm-native only. */
type Lane = "wasm" | "wasm-native";
const NATIVE: Lane[] = ["wasm-native"];

const RIGHT: { id: string; src: string; lanes?: Lane[] }[] = [
  // process: the literal held runs; a name nothing emits registers nothing (on, once and off)
  { id: "process", src: `${STALE}\nconst f = (): void => console.log('never');
process.on(stale('exit', 'exit'), (c: number) => console.log('exit', c));
process.on(stale('exit', 'bogus'), (c: number) => console.log('bogus', c));
process.once(stale('SIGINT', 'nosuch'), f); process.off(stale('SIGINT', 'nosuch'), f);
process.on(stale('warning', 'warnings'), (w: Error) => console.log('w', w.message));
process.on(stale('unhandledRejection', 'unhandled'), () => console.log('never'));
console.log('main');` },
  // stdin: data and end under the names held (Node's stdin is empty here)
  { id: "stdin", lanes: NATIVE, src: `${STALE}\nprocess.stdin.on(stale('data', 'data'), (c: Uint8Array) => console.log('data', c.length));
process.stdin.on(stale('end', 'end'), () => console.log('end'));
process.stdin.on(stale('end', 'ended'), () => console.log('never'));
process.stdin.on(stale('error', 'oops'), (e: Error) => console.log('never', e.message));` },
  // child process and its streams
  { id: "child", lanes: NATIVE, src: `${CP}\n${STALE}\nconst c = spawn('echo', ['hi'], { stdio: ['ignore', 'pipe', 'ignore'] });
c.stdout!.on(stale('data', 'data'), (d: Buffer) => console.log('out', JSON.stringify(d.toString())));
c.stdout!.on(stale('end', 'ended'), () => console.log('never'));
c.on(stale('exit', 'exited'), () => console.log('never'));
c.on(stale('exit', 'exit'), (code: number | null) => console.log('exit', code));` },
  // readline
  { id: "readline", lanes: NATIVE, src: `${RL}\n${STALE}\nconst rl = readline.createInterface({ input: process.stdin });
rl.on(stale('close', 'closing'), () => console.log('never'));
rl.on(stale('close', 'close'), () => console.log('closed'));
rl.close();` },
  // dgram
  { id: "dgram", lanes: NATIVE, src: `${DGRAM}\n${STALE}\nconst s = dgram.createSocket('udp4');
s.on(stale('close', 'closed'), () => console.log('never'));
s.on(stale('close', 'close'), () => console.log('close'));
s.on(stale('listening', 'listening'), () => { console.log('listening'); s.close(); });
s.bind(0);` },
  // a net server and its sockets
  { id: "net", lanes: NATIVE, src: `${NET}\n${STALE}\nconst s = net.createServer((sock) => {
  sock.on(stale('data', 'data'), (d: Buffer) => console.log('data', d.toString()));
  sock.on(stale('end', 'ending'), () => console.log('never'));
  sock.on(stale('close', 'close'), () => { console.log('sock close'); s.close(); });
});
s.on(stale('listening', 'listen'), () => console.log('never'));
s.on(stale('close', 'close'), () => console.log('server close'));
s.listen(0, () => { const c = net.connect(s.address().port, '127.0.0.1', () => c.end('x')); });` },
  // http: the server's request and response, the client's request
  { id: "http", lanes: NATIVE, src: `${HTTP}\n${STALE}\nconst s = http.createServer((req, res) => {
  req.on(stale('data', 'data'), (d: Buffer) => console.log('body', d.toString()));
  req.on(stale('end', 'ended'), () => console.log('never'));
  req.on(stale('end', 'end'), () => res.end('ok'));
  res.on(stale('close', 'closed'), () => console.log('never'));
  res.on(stale('close', 'close'), () => console.log('res close'));
});
s.on(stale('request', 'requests'), () => console.log('never'));
s.listen(0, () => {
  const r = http.request({ port: s.address().port, method: 'POST' }, (res) => {
    res.on('data', (d: Buffer) => console.log('got', d.toString()));
    res.on('end', () => s.close());
  });
  r.on(stale('error', 'error'), (e: Error) => console.log('error', e.message));
  r.on(stale('error', 'err'), (e: Error) => console.log('never', e.message));
  r.end('hello');
});` },
  // ten registrations under names nothing emits, within Node's limit: no warning, nothing stops
  { id: "limit-ten", src: `${DGRAM}\n${STALE}\nprocess.on('warning', (w: Error) => console.log('warning:', w.name));
const f = (): void => console.log('never');
for (let i = 0; i < 10; i++) process.on(stale('exit', 'foo'), f);
const s = dgram.createSocket('udp4');
for (let i = 0; i < 10; i++) s.on(stale('close', 'zz'), f);
s.close();
console.log('main');` },
  // GH #839: the name holds its literal at its place, and the listener's evaluation writes another event's name
  { id: "held-let", src: `${STALE}\nlet n: 'exit' = 'exit'; process.on(n, ((n = stale('exit', 'message')), (c: number) => console.log('exit', c))); console.log('main');` },
  { id: "held-param", src: `${STALE}\nfunction go(n: 'exit'): void { process.on(n, ((n = stale('exit', 'message')), (c: number) => console.log('exit', c))); } go('exit'); console.log('main');` },
  { id: "held-called", src: `${STALE}\nlet n: 'exit' = 'exit'; const mk = (): ((c: number) => void) => { n = stale('exit', 'message'); return (c) => console.log('exit', c); };
process.on(n, mk()); console.log('main');` },
  { id: "held-property", src: `${STALE}\nconst o: { n: 'exit' } = { n: 'exit' }; const mk = (): ((c: number) => void) => { o.n = stale('exit', 'message'); return (c) => console.log('exit', c); };
process.on(o.n, mk()); console.log('main');` },
  // a name nothing emits, overwritten by the literal: registers nothing
  { id: "held-unknown", src: `${STALE}\nlet n = stale('exit', 'nosuch'); process.on(n, ((n = 'exit'), (c: number) => console.log('exit', c))); console.log('main');` },
  // the receiver, written by the listener's evaluation: the listener is s1's, which never closes
  { id: "held-receiver", src: `${DGRAM}\n${STALE}\nconst s1 = dgram.createSocket('udp4'); const s2 = dgram.createSocket('udp4'); let s = s1;
const mk = (): (() => void) => { s = s2; return () => console.log('closed'); };
s.on(stale('close', 'close'), mk()); s2.close(); console.log('main');` },
];

/** The stop's text, for the line of `src` marked `/*stop*\/`. */
function stopOf(src: string, what: string, lit: string): RegExp {
  const line = src.split("\n").findIndex((l) => l.includes("/*stop*/")) + 1;
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^tsinter: unsupported: ${esc(what)} whose value is not '${esc(lit)}' \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);
}

// Each stop follows a site of the same kind whose name holds its literal, or one Node never emits, and runs.
const STOPS: { id: string; src: string; stdout: string; what: string; lit: string; lanes?: Lane[] }[] = [
  { id: "process", what: "a process event name", lit: "exit", stdout: "before\n", src: `${STALE}
process.on(stale('exit', 'exit'), () => console.log('exit'));
console.log('before');
process.on(stale('exit', 'beforeExit'), () => console.log('beforeExit')); /*stop*/` },
  { id: "process-signal", what: "a process event name", lit: "SIGINT", stdout: "before\n", src: `${STALE}
process.on(stale('SIGINT', 'nosuch'), () => console.log('never')); console.log('before');
process.on(stale('SIGINT', 'SIGTERM'), () => console.log('term')); /*stop*/` },
  { id: "process-meta", what: "a process event name", lit: "exit", stdout: "before\n", src: `${STALE}
console.log('before');
process.on(stale('exit', 'newListener'), () => console.log('meta')); /*stop*/
process.on('exit', () => console.log('exit'));` },
  { id: "stdin", what: "a stdin event name", lit: "end", stdout: "before\n", src: `${STALE}
process.stdin.on(stale('end', 'nope'), () => console.log('never')); console.log('before');
process.stdin.on(stale('end', 'close'), () => console.log('close')); /*stop*/` },
  { id: "child", lanes: NATIVE, what: "a child process event name", lit: "exit", stdout: "before\n", src: `${CP}\n${STALE}
const c = spawn('true', [], { stdio: 'ignore' }); c.on(stale('exit', 'exit'), () => console.log('exit')); console.log('before');
c.on(stale('exit', 'close'), () => console.log('close')); /*stop*/` },
  { id: "child-stream", lanes: NATIVE, what: "a child stream event name", lit: "end", stdout: "before\n", src: `${CP}\n${STALE}
const c = spawn('true', [], { stdio: ['ignore', 'pipe', 'ignore'] }); c.stdout!.on(stale('end', 'end'), () => console.log('end')); console.log('before');
c.stdout!.on(stale('end', 'close'), () => console.log('close')); /*stop*/` },
  { id: "readline", lanes: NATIVE, what: "a readline event name", lit: "close", stdout: "before\n", src: `${RL}\n${STALE}
const rl = readline.createInterface({ input: process.stdin }); console.log('before');
rl.on(stale('close', 'line'), () => console.log('line')); /*stop*/
rl.close();` },
  { id: "dgram", what: "a dgram socket event name", lit: "listening", stdout: "before\n", src: `${DGRAM}\n${STALE}
const s = dgram.createSocket('udp4'); console.log('before');
s.on(stale('listening', 'close'), () => console.log('close')); /*stop*/
s.close();` },
  { id: "net-server", what: "a server event name", lit: "listening", stdout: "before\n", src: `${NET}\n${STALE}
const s = net.createServer(); console.log('before');
s.on(stale('listening', 'close'), () => console.log('close')); /*stop*/
s.listen(0, () => s.close());` },
  { id: "net-socket", lanes: NATIVE, what: "a net socket event name", lit: "data", stdout: "conn\n", src: `${NET}\n${STALE}
const s = net.createServer((sock) => {
  console.log('conn'); sock.on('data', () => {});
  sock.on(stale('data', 'end'), () => console.log('end')); /*stop*/
  sock.on('close', () => s.close());
});
s.listen(0, () => { const c = net.connect(s.address().port, '127.0.0.1', () => c.end('x')); });` },
  { id: "http-req", lanes: NATIVE, what: "an http request event name", lit: "end", stdout: "req\n", src: `${HTTP}\n${STALE}
const s = http.createServer((req, res) => {
  console.log('req');
  req.on(stale('end', 'close'), () => console.log('close')); /*stop*/
  res.end();
});
s.listen(0, () => http.get({ port: s.address().port }, () => s.close()));` },
  { id: "http-res", lanes: NATIVE, what: "an http response event name", lit: "close", stdout: "req\n", src: `${HTTP}\n${STALE}
const s = http.createServer((req, res) => {
  console.log('req');
  res.on(stale('close', 'finish'), () => console.log('finish')); /*stop*/
  res.end();
});
s.listen(0, () => http.get({ port: s.address().port }, () => s.close()));` },
  { id: "http-client", lanes: NATIVE, what: "an http request event name", lit: "error", stdout: "listening\n", src: `${HTTP}\n${STALE}
const s = http.createServer((req, res) => res.end());
s.listen(0, () => {
  console.log('listening');
  const r = http.get({ port: s.address().port }, () => s.close());
  r.on(stale('error', 'socket'), () => console.log('socket')); /*stop*/
});` },
  // the receiver, then the name, then the listener, each once, before the check
  { id: "order", lanes: NATIVE, what: "a child process event name", lit: "exit", stdout: "receiver\nname\nlistener\nreceiver\nname\nlistener\n", src: `${CP}\n${STALE}
const c = spawn('true', [], { stdio: 'ignore' });
const r = (): typeof c => { console.log('receiver'); return c; };
const f = (): ((code: number | null) => void) => { console.log('listener'); return (code) => console.log('exit', code); };
r().on((console.log('name'), stale('exit', 'nosuch')), f());
r().on((console.log('name'), stale('exit', 'spawn')), f()); /*stop*/` },
  { id: "order-process", what: "a process event name", lit: "exit", stdout: "name\nlistener\nname\nlistener\n", src: `${STALE}
const f = (): ((code: number) => void) => { console.log('listener'); return (code) => console.log('exit', code); };
process.on((console.log('name'), stale('exit', 'nosuch')), f());
process.on((console.log('name'), stale('exit', 'message')), f()); /*stop*/` },
  // GH #839: another event's name at its place, overwritten by the literal
  { id: "held-let", what: "a process event name", lit: "exit", stdout: "before\n", src: `${STALE}
let n = stale('exit', 'message'); console.log('before');
process.on(n, ((n = 'exit'), (c: number) => console.log('exit', c))); /*stop*/` },
  { id: "held-called", what: "a process event name", lit: "exit", stdout: "before\n", src: `${STALE}
let n = stale('exit', 'message'); console.log('before');
const mk = (): ((c: number) => void) => { n = 'exit'; return (c) => console.log('exit', c); };
process.on(n, mk()); /*stop*/` },
];

/** The listener-limit stop's text, for the line marked `/*stop*\/`. */
function limitOf(src: string, what: string): RegExp {
  const line = src.split("\n").findIndex((l) => l.includes("/*stop*/")) + 1;
  return new RegExp(`^tsinter: unsupported: ${what} that no builtin emits, registered past Node's listener limit \\(10, or events' defaultMaxListeners\\) on one kind of emitter, where Node warns MaxListenersExceededWarning \\(the argument's type names one value, but the program holds another — SEMANTICS\\.md S162\\) \\[SC1090 at [^\\]]*main\\.ts:${line}\\]$`);
}

/** events' defaultMaxListeners, set from a JavaScript module (the
 * TypeScript surface types it read-only). */
const LIM = (n: number): Pick<Row, "files" | "tsconfig"> => ({
  tsconfig: `{ "compilerOptions": { "strict": true, "allowJs": true, "module": "nodenext", "target": "es2022" } }`,
  files: { "lim.js": `import { EventEmitter } from "node:events";\nEventEmitter.setMaxListeners(${n});\n` },
});
const WARN = `process.on('warning', (w: Error) => console.log('warning:', w.name));\nconst f = (): void => console.log('never');`;

const LIMITS: { id: string; src: string; stdout: string; what: string; lanes?: Lane[]; lim?: number }[] = [
  { id: "process", what: "a process event name", stdout: "before\n", src: `${STALE}\n${WARN}
console.log('before');
for (let i = 0; i < 11; i++) process.on(stale('exit', 'foo'), f); /*stop*/
console.log('main');` },
  // once counts too; off neither counts nor uncounts
  { id: "process-once", what: "a process event name", stdout: "before\n", src: `${STALE}\n${WARN}
for (let i = 0; i < 5; i++) { process.on(stale('SIGINT', 'foo'), f); process.off(stale('SIGINT', 'foo'), f); }
console.log('before');
for (let i = 0; i < 6; i++) process.once(stale('exit', 'foo'), f); /*stop*/` },
  { id: "child", lanes: NATIVE, what: "a child process event name", stdout: "before\n", src: `${CP}\n${STALE}\n${WARN}
const c = spawn('true', [], { stdio: 'ignore' }); console.log('before');
for (let i = 0; i < 11; i++) c.on(stale('exit', 'zzz'), f); /*stop*/
c.on('exit', (code: number | null) => console.log('exit', code));` },
  { id: "dgram", what: "a dgram socket event name", stdout: "before\n", src: `${DGRAM}\n${STALE}\n${WARN}
const s = dgram.createSocket('udp4'); console.log('before');
for (let i = 0; i < 11; i++) s.on(stale('close', 'zz'), f); /*stop*/
s.close();` },
  // a lowered default: Node warns at the third
  { id: "lowered", lim: 2, what: "a process event name", stdout: "before\n", src: `import './lim.js';\n${STALE}\n${WARN}
console.log('before');
for (let i = 0; i < 3; i++) process.on(stale('exit', 'foo'), f); /*stop*/
console.log('main');` },
  // a raised default: Node would not warn at the eleventh; the count stops at 10 regardless
  { id: "raised", lim: 20, what: "a process event name", stdout: "before\n", src: `import './lim.js';\n${STALE}\n${WARN}
console.log('before');
for (let i = 0; i < 11; i++) process.on(stale('exit', 'foo'), f); /*stop*/
console.log('main');` },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  for (const overlay of [false, true]) {
    const on = (r: Row): Row => (overlay ? { ...r, narrowingOverlay: true } : r);
    describe(`S162 builtin event names (${backend}, overlay ${overlay ? "on" : "off"})`, () => {
      for (const r of RIGHT.filter((x) => (x.lanes ?? [backend]).includes(backend))) test(`right: ${r.id}`, () => check(on({ id: `be-${r.id}`, src: r.src }), backend), 120_000);
      for (const r of STOPS.filter((x) => (x.lanes ?? [backend]).includes(backend))) {
        test(`stop: ${r.id}`, () => check(on({ id: `be-stop-${r.id}`, src: r.src, fence: { text: stopOf(r.src, r.what, r.lit), stdout: r.stdout } }), backend), 120_000);
      }
      for (const r of LIMITS.filter((x) => (x.lanes ?? [backend]).includes(backend))) {
        const lim = r.lim === undefined ? {} : LIM(r.lim);
        test(`limit: ${r.id}`, () => check(on({ id: `be-limit-${r.id}`, src: r.src, ...lim, fence: { text: limitOf(r.src, r.what), stdout: r.stdout } }), backend), 120_000);
      }
    });
  }
}

const scratch = mkdtempSync(join(tmpdir(), "tsinter-s162-builtin-events-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Every program built at one path, one after another (the binary is
 * read before the next build): stop texts, a `!`'s check and a
 * wasm-native executable's symbol table name the file built. */
async function binary(id: string, src: string, backend: "wasm" | "wasm-native"): Promise<Buffer> {
  const dir = join(scratch, backend);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "main.out"), outDir: dir, backend });
  if (!res.ok) throw new Error(`${id}: ${res.diagnostics.map((d) => d.message).join(" | ")}`);
  return readFileSync(res.binaryPath!);
}

/** Proven names (a const, an enum member, a member of a fixed literal, a
 * cast) beside the same program spelling each as a literal: a child
 * process on wasm-native (the wasm lane refuses a piped spawn, and the
 * backend a spawn beside a net server), stdin and a net server on wasm. */
const DECLS = (backend: Lane): string => `${CP}\n${NET}\nconst EXIT = 'exit'; enum E { Data = 'data' } const K = { Listening: 'listening' } as const;
${backend === "wasm-native" ? "const c = spawn('echo', ['hi'], { stdio: ['ignore', 'pipe', 'ignore'] });" : "const s = net.createServer();"}`;
const USES = (backend: Lane, exit: string, data: string, listening: string): string => `process.on(${exit}, (code: number) => console.log('exit', code));
${backend === "wasm-native"
    ? `c.on(${exit}, (code: number | null) => console.log('child', code)); c.stdout!.on(${data}, (d: Buffer) => console.log(d.length));`
    : `process.stdin.on(${data}, (d: Uint8Array) => console.log(d.length)); s.on(${listening}, () => s.close()); s.listen(0);`}`;

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`S162 proven builtin event names keep their bytes (${backend})`, () => {
    test("a const, an enum member, a member of a fixed literal, a cast", async () => {
      const a = await binary("p", `${DECLS(backend)}\n${USES(backend, "EXIT", "E.Data", "K.Listening")}\nprocess.on(('exit' as 'exit'), () => {});`, backend);
      const b = await binary("q", `${DECLS(backend)}\n${USES(backend, "'exit'", "'data'", "'listening'")}\nprocess.on('exit', () => {});`, backend);
      expect(a.equals(b)).toBe(true);
    }, 120_000);
    test("a `let` is not proven: its site is compared", async () => {
      const a = await binary("u", `${DECLS(backend)}\nlet w: 'exit' = 'exit'; w = 'exit';\n${USES(backend, "w", "E.Data", "K.Listening")}`, backend);
      const b = await binary("v", `${DECLS(backend)}\nlet w: 'exit' = 'exit'; w = 'exit';\n${USES(backend, "'exit'", "'data'", "'listening'")}`, backend);
      expect(a.equals(b)).toBe(false);
    }, 120_000);
  });
}

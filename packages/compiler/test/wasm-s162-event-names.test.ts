/* An event name's TYPE is not its value (SEMANTICS.md S162 item 8, GH
 * #722, exprs/literal-arg.ts). A name typed 'a' may hold 'b' by the time
 * `e.on(n, f)` or `e.emit(n)` runs; before #722 every such site used 'a'.
 * Each row, on both WasmGC lanes with the narrowing overlay off and on:
 *
 *   right   equals Node: a name the text does not prove puts its emitter
 *           family in dynamic mode, whose table is keyed by the name the
 *           program holds (events/dynamic.ts);
 *   stop    a family dynamic mode does not take (a stream subclass, an
 *           emit override) stops by name unless the name holds its
 *           literal, after Node's prefix, having evaluated the receiver,
 *           the name and every later argument once in Node's order;
 *   refuse  a plain EventEmitter in dynamic mode takes no listener that
 *           may read `this` (it has no dynamic value to be one);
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

const RIGHT: { id: string; src: string }[] = [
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
      for (const r of RIGHT) test(`right: ${r.id}`, () => check(on({ id: `en-${r.id}`, src: r.src }), backend), 120_000);
      for (const r of STOPS) {
        test(`stop: ${r.id}`, () => check(on({ id: `en-stop-${r.id}`, src: r.src, fence: { text: stop(r.line), stdout: r.stdout } }), backend), 120_000);
      }
      test("refuse: a listener that may read `this` on a plain EventEmitter in dynamic mode", () => check(on({
        id: "en-this",
        src: `${EE}\n${STALE}\nconst e = new EventEmitter();\ne.on(stale('b'), function (this: EventEmitter) { console.log(this === e); });\ne.emit('b');`,
        refuses: /SC/,
        refusesText: /'on' on a plain EventEmitter with dynamic event names and a listener that may read 'this'/,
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

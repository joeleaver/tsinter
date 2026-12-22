/* What a program does with read()'s answer on a stream made from strings
 * (SEMANTICS.md S166). READ_PROGRAMS print what Node prints, on both lanes.
 * BUFFER_SLOT_ROWS are the registered differences: what works on the bytes
 * of a string in a slot typed Buffer, with Node's output and tsinter's. */
export const READ_PROGRAMS: { name: string; ext: "ts" | "js"; src: string }[] = [
  {
    name: "read() used as the Buffer its type says",
    ext: "ts",
    src: `import { PassThrough, Readable, Writable } from "node:stream";
import { createHash } from "node:crypto";
const on = (f: (r: ReturnType<typeof mk>) => void) => { const r = mk(); r.once("readable", () => f(r)); };
function mk() { return Readable.from(["ab", "cd"]); }
on((r) => { process.stdout.write(r.read()!); process.stdout.write(r.read()!); console.log(); });
on((r) => { const b = r.read()!; console.log(b.length > 0, b.length + 1, b.length * 2, -b.length, b.length === 2); });
on((r) => { const c = r.read()!; let n = 0; for (let i = 0; i < c.length; i++) n++; console.log(n); });
on((r) => console.log(r.read()!.toString().split("").map((x) => x.trim())));
on((r) => console.log(Buffer.byteLength(r.read()!), Buffer.from(r.read()!).toString()));
on((r) => console.log(createHash("sha256").update(r.read()!).digest("hex")));
on((r) => {
  const w = new Writable({ write(c, e, cb) { console.log("w", c.toString()); cb(); } });
  w.write(r.read()!);
  w.end(r.read()!);
});
on((r) => { const p = new PassThrough(); p.on("data", (c) => console.log("p", c.toString())); p.push(r.read()!); });
on((r) => { const c = r.read()!; console.log(new Set([c]).size, c.toString().concat("x")); });
on((r) => { const c = r.read(); console.log(c?.toString().length, (c?.length ?? 0) > 1, c?.toString()?.trim()); if (c?.length) console.log("some"); });
on((r) => { const c = r.read(); if (c && c.length > 1) console.log("two"); const n = c && c.length; console.log(n); c && console.log(c.toString()); });
on((r) => { const c = r.read()!; console.log(c.includes("b", 1), c.indexOf("b", 1), c.includes(Buffer.from("b")), c.indexOf("z")); });
on((r) => { const l: string[] = []; let c; while ((c = r.read()) !== null) l.push(c.toString()); console.log(l.join("")); });
on((r) => { const o = { c: r.read()! }; const [d] = [r.read()!]; console.log(o.c.toString(), o.c.length, d!.toString()); });
on((r) => { let c = r.read(); if (!c) return; console.log(c.toString()); c = Buffer.from("zz"); console.log(c.toString(), c.length); });
`,
  },
  {
    name: "read() in JavaScript",
    ext: "js",
    src: `const { PassThrough, Readable, Writable } = require("node:stream");
const { createHash } = require("node:crypto");
const on = (f) => { const r = Readable.from(["ab", "cd"]); r.once("readable", () => f(r)); };
{
  const r = Readable.from(["ab", "cd"]);
  r.once("readable", () => {
    const c = r.read();
    if (c === null) return;
    console.log(new Set([c]).size, Buffer.byteLength(c), Buffer.from(c).toString(), createHash("sha256").update(c).digest("hex"));
    console.log(c.toString().concat("x"), [c.toString()].concat("y"));
    const w = new Writable({ write(x, e, cb) { console.log("w", x.toString()); cb(); } });
    w.write(c);
    const d = r.read();
    if (d) w.end(d);
  });
}
{
  const r = Readable.from(["ab", "cd"]);
  const all = [];
  let text = "";
  r.on("readable", () => { let c; while (null !== (c = r.read())) { all.push(c); text += c; } });
  r.on("end", () => console.log(all, all.join("-"), text));
}
`,
  },
  {
    name: "read() keeps the string wherever a string can go",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const on = (f: (r: ReturnType<typeof mk>) => void) => { const r = mk(); r.once("readable", () => f(r)); };
function mk() { return Readable.from(["aé€", "cd"]); }
const fa = (x: any) => typeof x, fu = (x: unknown) => typeof x, fb = (x: string | Buffer) => typeof x;
on((r) => { const c = r.read()!; console.log("unannotated", typeof c, c, c.length, c.indexOf("€"), c.lastIndexOf("€"), c.includes("é"), c.toString("hex")); console.log(c); });
on((r) => { const c = r.read(); if (typeof c === "object") console.log("object"); else console.log("not an object", typeof c); });
on((r) => { let c; c = r.read()!; console.log("later", typeof c, c.length); });
on((r) => { const c: any = r.read(); console.log("any", typeof c, c.length, c[0], fa(r.read())); });
on((r) => { const c: unknown = r.read(); console.log("unknown", typeof c, c, fu(r.read())); });
on((r) => { const c: string | Buffer = r.read()!; console.log("string | Buffer", typeof c, c.length, fb(r.read()!)); });
on((r) => { const o = { c: r.read()! }, l = [r.read()!]; console.log("held", typeof o.c, typeof l[0]); });
on((r) => { const next = () => r.read()!; const c = next(); console.log("a result", typeof c, c instanceof Uint8Array); });
on((r) => { const c = r.read(); console.log("no Buffer", Buffer.isBuffer(c)); });
on((r) => { const c = r.read() ?? Buffer.from(""); console.log("beside a Buffer", typeof c); });
on((r) => { const p: Readable = r; console.log("a plain Readable", typeof p.read()); });
let held: string | Buffer = "start";
function show() { if (typeof held === "string") console.log("held", held.toUpperCase()); else console.log("held bytes", held.readUInt8(0)); }
on((r) => { show(); held = r.read()!; show(); held = Buffer.from("ab"); show(); });
on((r) => { const l: (string | Buffer)[] = [], u: unknown[] = []; const c = r.read()!; l.push(c); u.push(c); console.log(typeof l[0], u); });
{
  const r = Readable.from([""]);
  r.once("readable", () => { const c = r.read(); console.log(c === null, c ? "t" : "f", !c); });
}
`,
  },
  {
    name: "listeners and for await keep the string wherever a string can go",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const mk = () => Readable.from(["aé€"]);
mk().on("data", (c) => console.log("unannotated", typeof c, c, c.length));
mk().on("data", (c: any) => console.log("any", typeof c, c[0], c.length));
mk().on("data", (c: unknown) => console.log("unknown", typeof c, c));
mk().on("data", (c: string) => console.log("string", typeof c, c.length, c.split("")));
const fb = (x: string | Buffer) => console.log("string | Buffer", typeof x, x.toString());
mk().on("data", (c) => fb(c));
async function f() {
  for await (const c of mk()) {
    const u: unknown = c, s: string = c, b: string | Buffer = c;
    console.log("for await", typeof c, typeof u, s.length, typeof b);
  }
}
f();
`,
  },
  {
    name: "one chunk through two Buffer slots is one Buffer, marked as one",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const mk = () => Readable.from(["aé€"]);
const id = (b: Buffer) => b;
mk().on("data", (c) => {
  const a: Buffer = c, b: Buffer = c;
  console.log(a === b, id(c) === a, new Set<Buffer>([a, b]).size);
});
mk().on("data", (c: Buffer) => { const u: unknown = c; console.log(String(u), c.toString()); });
const r = mk();
r.once("readable", () => {
  const c = r.read()!;
  const a: Buffer = c, b: Buffer = c;
  console.log(a === b, a === c, id(c) === a);
  const u: unknown = a;
  console.log(String(u));
});
`,
  },
  {
    name: "a slot typed Buffer answers as the string where a string can",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const mk = () => Readable.from(["aé€b", ""]);
const f = (c: Buffer) => {
  console.log(typeof c, c, c.length, c.toString(), c.toString("hex"), c ? "full" : "empty", !c);
  console.log(c.indexOf("€"), c.lastIndexOf("b"), c.includes("é"), c instanceof Uint8Array);
  const u: any = c;
  console.log(u, typeof u, u === "aé€b", u.constructor.name, u.length);
};
mk().on("data", f);
mk().on("data", (c) => f(c));
const r = mk();
r.once("readable", () => { const c: Buffer = r.read()!; f(c); });
const two = Readable.from(["ab", "ab"]);
two.once("readable", () => { const a: Buffer = two.read()!, b: Buffer = two.read()!; console.log(a === b, new Set([a, b]).size); });
`,
  },
  {
    name: "a byte stream turns the chunk into a Buffer, as Node does",
    ext: "ts",
    src: `import { PassThrough, Readable, Transform } from "node:stream";
const mk = () => Readable.from(["ab"]);
mk().on("data", (c: Buffer) => { const p = new PassThrough(); p.on("data", (d) => console.log("pushed", d, d === c)); p.push(c); });
mk().on("data", (c: Buffer) => { const p = new PassThrough(); p.on("data", (d) => console.log("written", d, d === c)); p.end(c); });
mk().on("data", (c: Buffer) => { const t = new Transform({ transform(x, _e, cb) { cb(null, c); } }); t.on("data", (d) => console.log("transformed", d)); t.end("q"); });
mk().on("data", (c: Buffer) => { const x = Readable.from(["zz"]); x.on("data", (d) => console.log(typeof d, d)); x.push(c); });
`,
  },
  {
    name: "optional chains on read()",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const on = (f: (r: ReturnType<typeof mk>) => void) => { const r = mk(); r.once("readable", () => f(r)); };
function mk() { return Readable.from(["ab"]); }
on((r) => { const c = r.read(); console.log(c?.indexOf("b"), c?.includes("a"), c?.lastIndexOf("a")); });
on((r) => console.log(r.read()?.indexOf("b")));
on((r) => { const c = r.read(); let t = 0; t += c?.length!; console.log(c?.length! > 1, t, c?.toString()! > "a"); });
`,
  },
  {
    name: "a switch on read()",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const r = Readable.from(["ab"]);
const f = () => { const c = r.read(); switch (c) { case null: console.log("null"); break; default: console.log(c.toString()); } };
r.once("readable", () => { f(); f(); });
`,
  },
  {
    name: "a switch on read(), and a missing property, in JavaScript",
    ext: "js",
    src: `const { Readable } = require("node:stream");
const r = Readable.from(["ab"]);
const f = () => { const c = r.read(); switch (c) { case null: console.log("null"); break; default: console.log(c.toString()); } };
r.once("readable", () => { f(); f(); });
const s = Readable.from(["ab", "cd"]);
s.on("readable", () => { let c; while ((c = s.read()) !== null) console.log(c.foo, c == null, c.length, typeof c, c); });
`,
  },
  {
    name: "one chunk as a string and as a Buffer is one value",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const on = (f: (r: ReturnType<typeof mk>) => void) => { const r = mk(); r.once("readable", () => f(r)); };
function mk() { return Readable.from(["aa"]); }
const same = (a: unknown, b: unknown) => a === b;
mk().on("data", (c) => { const b: Buffer = c; console.log(b === c, c === b); });
on((r) => { const c = r.read()!; const m: unknown[] = []; m.push(c); console.log(m.includes(c), m.indexOf(c)); });
on((r) => { const c = r.read()!; const d: Buffer = c; console.log(same(c, d), same(d, c)); });
on((r) => { const c = r.read()!; const s: any = c[0]; console.log(s === c[0]); });
on((r) => { const c = r.read()!; const u: unknown = c; const b: Buffer = c; console.log(u === b, b === u); });
mk().on("data", (c) => { const m = new Map<unknown, number>([[c, 1]]); const b: Buffer = c; console.log(m.get(b)); });
`,
  },
  {
    name: "an empty string is falsy, and && leaves it",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const on = (f: (r: ReturnType<typeof mk>) => void) => { const r = mk(); r.once("readable", () => f(r)); };
function mk() { return Readable.from([""]); }
on((r) => { const c = r.read(); c && console.log("called"); console.log(c ? 1 : 2, !c, c === null); });
on((r) => { const c = r.read(); if (c && c.length === 0) console.log("called"); const n = c && c.length; console.log(n ? "t" : "f", n === null); });
Readable.from(["", "x"]).on("data", (c: Buffer) => { console.log(c ? "t" : "f", !c, !!c); if (c) console.log("in"); });
`,
  },
  {
    name: "an empty string before && and ||, in a slot typed Buffer",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const on = (f: (c: Buffer) => void) => { Readable.from(["", "ab"]).on("data", f); };
on((c) => { const n = c && 5; console.log(n ? "t" : "f"); });
on((c) => { const n = c && c.toString(); console.log([n]); });
on((c) => { const d = c || Buffer.from("dflt"); console.log(d.toString()); });
const f = (b: Buffer) => (b || Buffer.alloc(2)).length;
console.log(f(Buffer.from("abc")), f(Buffer.alloc(0)));
`,
  },
  {
    name: "an unannotated chunk searched for a Buffer",
    ext: "ts",
    src: `import { Readable } from "node:stream";
Readable.from(["ab"]).on("data", (c) => {
  const n = Buffer.from("b");
  console.log(c.indexOf(n), c.includes(n), c.lastIndexOf(n), c.indexOf(n, 2));
});
`,
  },
  {
    name: "a stream goes on once its 'readable' listener has left",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const mk = (n: string) => { const r = Readable.from(["ab", "cd", "ef"]); r.on("end", () => console.log(n, "end")); return r; };
const data = (n: string, r: Readable) => r.on("data", (c: Buffer) => console.log(n, "data", c.toString()));
{ const r = mk("once"); data("once", r); r.once("readable", () => console.log("once", r.read()?.toString())); }
{ const r = mk("later"); r.once("readable", () => { r.read(); data("later", r); }); }
{ const r = mk("off"); const f = () => console.log("never"); r.on("readable", f); r.off("readable", f); data("off", r); }
{ const r = mk("all"); r.on("readable", () => console.log("never")); r.removeAllListeners("readable"); data("all", r); }
{ const r = mk("again"); const next = () => r.once("readable", () => { const c = r.read(); console.log("again", c?.toString()); if (c) next(); }); next(); }
{ const r = mk("state"); r.once("readable", () => { r.read(); console.log(r.isPaused()); setTimeout(() => console.log(r.isPaused()), 5); }); }
`,
  },
];

/** Each `use` of `c: Buffer`, the chunk of a stream over `el`. */
export const BUFFER_SLOT_ROWS: { name: string; el: string; use: string; node: string; tsinter: string }[] = [
  { name: "an index", el: "ab", use: "console.log(c[0]);", node: "a\n", tsinter: "97\n" },
  { name: "iteration", el: "ab", use: "for (const x of c) console.log(x);", node: "a\nb\n", tsinter: "97\n98\n" },
  { name: "spread", el: "ab", use: "console.log([...c]);", node: "[ 'a', 'b' ]\n", tsinter: "[ 97, 98 ]\n" },
  { name: "a slice", el: "ab", use: "console.log(c.slice(0, 1));", node: "a\n", tsinter: "<Buffer 61>\n" },
  { name: "a slice of non-ASCII text", el: "aé€", use: "console.log(c.slice(0, 3).toString());", node: "aé€\n", tsinter: "aé\n" },
  { name: "lastIndexOf from a position, in non-ASCII text", el: "aé€b", use: 'console.log(c.lastIndexOf("b", 3));', node: "3\n", tsinter: "-1\n" },
  { name: "a search for a number", el: "ab", use: "console.log(c.indexOf(97), c.includes(98));", node: "-1 false\n", tsinter: "0 true\n" },
  { name: "a search for a Buffer, in non-ASCII text", el: "aé€b", use: 'console.log(c.indexOf(Buffer.from("b")));', node: "3\n", tsinter: "6\n" },
  { name: "byteLength", el: "ab", use: "console.log(c.byteLength);", node: "undefined\n", tsinter: "2\n" },
  { name: "subarray", el: "ab", use: 'try { console.log(c.subarray(1).length); } catch { console.log("threw"); }', node: "threw\n", tsinter: "1\n" },
  { name: "readUInt8", el: "ab", use: 'try { console.log(c.readUInt8(0)); } catch { console.log("threw"); }', node: "threw\n", tsinter: "97\n" },
  { name: "equals", el: "ab", use: 'try { console.log(c.equals(Buffer.from("ab"))); } catch { console.log("threw"); }', node: "threw\n", tsinter: "true\n" },
  { name: "Buffer.concat", el: "ab", use: 'try { console.log(Buffer.concat([c]).toString()); } catch { console.log("threw"); }', node: "threw\n", tsinter: "ab\n" },
  { name: "a byte written", el: "ab", use: 'try { c[0] = 65; } catch { console.log("threw"); } console.log(c.toString(), c.slice(0, 1).toString());', node: "threw\nab a\n", tsinter: "ab A\n" },
];

/** The ways such a chunk comes to be typed Buffer. */
export const BUFFER_SLOTS: { name: string; program: (el: string, use: string) => string }[] = [
  { name: "a data listener's parameter", program: (el, use) => `Readable.from([${el}]).on("data", (c: Buffer) => { ${use} });` },
  { name: "a function's parameter", program: (el, use) => `const f = (c: Buffer) => { ${use} };\nReadable.from([${el}]).on("data", (c) => f(c));` },
  { name: "read()'s own type", program: (el, use) => `const r = Readable.from([${el}]);\nr.once("readable", () => { const c = r.read()!; ${use} });` },
];

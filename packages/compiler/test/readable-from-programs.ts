/* The programs wasm-readable-from-elements.test.ts runs. */
export const READABLE_FROM_PROGRAMS: { name: string; ext: "ts" | "js"; src: string }[] = [
  {
    name: "the issue, in JavaScript",
    ext: "js",
    src: `const { Readable } = require("node:stream");
Readable.from(["s"]).on("data", (c) => console.log(typeof c, c));
async function loop() {
  for await (const c of Readable.from(["s", "t"])) console.log(typeof c, c);
}
setTimeout(loop, 5);
`,
  },
  {
    name: "listeners by the type they declare",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const src = () => Readable.from(["s\\ud800", "é"]);
src().on("data", (c: string) => console.log("string", typeof c, c.length, JSON.stringify(c)));
src().on("data", (c: unknown) => console.log("unknown", typeof c, String(c).length));
src().on("data", (c: any) => console.log("any", typeof c, c.length));
src().on("data", (c) => console.log("untyped", typeof c, c.length));
Readable.from(["ab"]).on("data", (c: Uint8Array) => console.log("Uint8Array", c.length));
async function f() {
  for await (const c of src()) {
    const s: string = c;
    console.log("slot", s.length);
    const u: string | Buffer = c;
    if (typeof u === "string") console.log("union slot", u.length);
    else console.log("a Buffer");
    const v: Buffer | string | null = c;
    console.log("union slot 2", typeof v);
  }
  for await (const c of Readable.from([Buffer.from("b")])) {
    const u: string | Buffer = c;
    if (typeof u === "string") console.log("a string");
    else console.log("union slot Buffer", u);
  }
}
f();
`,
  },
  {
    name: "listeners, for await, setEncoding and the properties",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const show = (c: any) =>
  typeof c === "string" ? "s:" + JSON.stringify(c) + c.length : c === undefined ? "undefined" : "o:" + c.toString("hex");
const props = (r: Readable) => [r.readableObjectMode, r.readableHighWaterMark, r.readableLength, r.readableFlowing].join();
function data(name: string, r: Readable) {
  return new Promise<number>((res) => {
    console.log(name, props(r));
    r.on("data", (c) => console.log(name, "data", show(c), r.readableLength));
    r.on("end", () => {
      console.log(name, "end", props(r));
    });
    r.on("close", () => res(0));
  });
}
function enc(name: string, r: Readable, e: "utf8" | "hex") {
  return new Promise<number>((res) => {
    if (e === "utf8") r.setEncoding("utf8");
    else r.setEncoding("hex");
    console.log(name, props(r));
    r.on("data", (c) => console.log(name, e, show(c)));
    r.on("close", () => res(0));
  });
}
async function iter(name: string, r: Readable) {
  for await (const c of r) console.log(name, "iter", show(c));
  console.log(name, "done");
}
const S = () => ["a", "", "é€😀", "\\ud800", "\\udc00z"];
const B = () => [Buffer.from("ab"), Buffer.alloc(0), Buffer.from("é")];
async function main() {
  await data("S", Readable.from(S()));
  await data("B", Readable.from(B()));
  await data("s", Readable.from("one\\ud801"));
  await data("b", Readable.from(Buffer.from("two")));
  await data("es", Readable.from(""));
  await data("eb", Readable.from(Buffer.alloc(0)));
  await iter("S", Readable.from(S()));
  await iter("B", Readable.from(B()));
  await iter("s", Readable.from("one"));
  await iter("b", Readable.from(Buffer.from("two")));
  await iter("es", Readable.from(""));
  await enc("S", Readable.from(S()), "utf8");
  await enc("B", Readable.from(B()), "utf8");
  await enc("Bsplit", Readable.from([Buffer.from([0x61, 0xe2]), Buffer.from([0x82]), Buffer.from([0xac, 0xc3])]), "utf8");
  await enc("Bh", Readable.from(B()), "hex");
  await enc("Sh", Readable.from(S()), "hex");
  await enc("s", Readable.from("x\\ud800"), "utf8");
  await enc("b", Readable.from(Buffer.from("q")), "utf8");
  const arr = ["1"];
  const g = Readable.from(arr);
  arr.push("2");
  await iter("grow", g);
  const arr2 = ["1", "2"];
  const g2 = Readable.from(arr2);
  let n = 0;
  for await (const c of g2) {
    console.log("g2", show(c));
    if (n++ < 2) arr2.push("n" + n);
  }
}
main();
`,
  },
  {
    name: "read(), read(n), unshift and push",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const mkRS = () => Readable.from(["x"]);
type RS = ReturnType<typeof mkRS>;
const show = (c: any) =>
  c === null
    ? "null"
    : typeof c === "string"
      ? "s:" + JSON.stringify(c)
      : c === undefined
        ? "undefined"
        : "o:" + c.toString("hex");
function rd(name: string, r: RS, n: number) {
  return new Promise<number>((res) => {
    r.on("readable", () => {
      console.log(name, "readable", r.readableLength, r.readableHighWaterMark);
      let c;
      while ((c = n === -1 ? r.read() : r.read(n)) !== null) {
        console.log(name, show(c), r.readableLength);
        if (c === undefined) break;
      }
      console.log(name, "hwm", r.readableHighWaterMark);
    });
    r.on("end", () => console.log(name, "end"));
    r.on("close", () => res(0));
  });
}
async function main() {
  await rd("S", Readable.from(["ab", "", "cdé"]), -1);
  await rd("S1", Readable.from(["ab", "cd", "ef"]), 1);
  await rd("S5", Readable.from(["ab", "cd", "ef", "gh", "ij", "kl", "mn", "op", "qr"]), 5);
  await rd("s", Readable.from("whole"), -1);
  await rd("s2", Readable.from("whole"), 2);
  {
    const r = Readable.from(["ab"]);
    console.log("r0", show(r.read(0)), r.readableLength);
    console.log(show(r.read()));
    console.log(show(r.read()));
  }
  {
    const r = Readable.from(["ab", "cd"]);
    r.unshift("u");
    r.unshift("");
    r.unshift(Buffer.from("bu"));
    console.log("len", r.readableLength, r.push("tail"), r.push(Buffer.from("tb")), r.push(""), r.readableLength);
    for await (const c of r) console.log("U", show(c));
  }
  {
    const r = Readable.from(["ab", "cd"]);
    r.setEncoding("utf8");
    r.unshift(Buffer.from("zz"));
    r.push(Buffer.from("yy"));
    for await (const c of r) console.log("E", show(c));
  }
  {
    const r = Readable.from("abc");
    r.read(0);
    console.log("len", r.readableLength);
    r.setEncoding("utf8");
    console.log("len", r.readableLength);
    console.log(show(r.read()), show(r.read()), r.readableLength);
    r.destroy();
  }
}
main();
`,
  },
  {
    name: "pipe, pipeline and finished",
    ext: "ts",
    src: `import { Readable, Writable, PassThrough, Transform, pipeline, finished } from "node:stream";
const show = (c: any) => (typeof c === "string" ? "s:" + JSON.stringify(c) : "o:" + c.toString("hex"));
const W = (name: string): Writable =>
  new Writable({
    write(c, e, cb) {
      console.log(name, "w", show(c), e);
      cb();
    },
    final(cb) {
      console.log(name, "final");
      cb();
    },
  });
const src = {
  S: () => Readable.from(["a", "", "é\\ud800"]),
  B: () => Readable.from([Buffer.from("ab"), Buffer.alloc(0), Buffer.from("cd")]),
  s: () => Readable.from("one"),
  b: () => Readable.from(Buffer.from("two")),
  e: () => Readable.from(["x"].slice(1)),
};
const pipe = (name: string, r: Readable) =>
  new Promise<number>((res) => {
    const w = W(name);
    r.pipe(w);
    w.on("close", () => res(0));
  });
const pl = (name: string, r: Readable) =>
  new Promise<number>((res) => {
    const w: Writable = W(name);
    pipeline(r, new PassThrough(), w, () => {
      console.log(name, "cb");
      res(0);
    });
  });
const tr = (name: string, r: Readable) =>
  new Promise<number>((res) => {
    const w: Writable = W(name);
    pipeline(
      r,
      new Transform({
        transform(c, e, cb) {
          console.log(name, "t", show(c), e);
          cb(null, c.toString().toUpperCase());
        },
      }),
      w,
      () => {
        console.log(name, "cb");
        res(0);
      },
    );
  });
const ptd = (name: string, r: Readable) =>
  new Promise<number>((res) => {
    const p = new PassThrough();
    r.pipe(p);
    p.on("data", (c) => console.log(name, "pt", show(c)));
    p.on("end", () => res(0));
  });
async function main() {
  await pipe("S", src.S());
  await pipe("B", src.B());
  await pipe("s", src.s());
  await pipe("b", src.b());
  await pipe("e", src.e());
  await pl("S", src.S());
  await pl("B", src.B());
  await pl("s", src.s());
  await tr("S", src.S());
  await tr("B", src.B());
  await tr("s", src.s());
  await ptd("S", src.S());
  await ptd("s", src.s());
  await new Promise<number>((res) => {
    const r = src.S();
    finished(r, (e) => {
      console.log("fin", e ? e.message : "ok");
      res(0);
    });
    r.resume();
  });
}
main();
`,
  },
  {
    name: "the stream consumers",
    ext: "ts",
    src: `import { Readable } from "node:stream";
import { text, buffer, json } from "node:stream/consumers";
const j = (x: any) => JSON.stringify(x);
async function main() {
  console.log(j(await text(Readable.from(["a", "é", "😀"]))));
  console.log(j(await text(Readable.from(["\\ud83d", "\\ude00", ""]))));
  console.log(j(await text(Readable.from([Buffer.from([0xe2, 0x82]), Buffer.from([0xac])]))));
  console.log(j(await text(Readable.from("one"))));
  console.log(j(await text(Readable.from(Buffer.from("two")))));
  console.log(await buffer(Readable.from(["a", "é"])));
  console.log(await buffer(Readable.from([Buffer.from("a"), Buffer.from("b")])));
  console.log(await buffer(Readable.from("one")));
  console.log(j(await json(Readable.from(['{"a":', '"é"}']))));
  console.log(j(await json(Readable.from("[1,2]"))));
  const r = Readable.from(["\\ud800", "x"]);
  r.setEncoding("utf8");
  console.log(j(await text(r)));
  console.log(j(await text(Readable.from([""]))), (await buffer(Readable.from([""]))).length);
  try {
    await json(Readable.from([""]));
  } catch (e) {
    console.log((e as Error).name);
  }
}
main();
`,
  },
  {
    name: "leaving early, errors, pauses and string operations",
    ext: "ts",
    src: `import { Readable } from "node:stream";
async function main() {
  for await (const c of Readable.from(["a", "b", "c"])) {
    console.log(typeof c, c);
    break;
  }
  {
    const r = Readable.from(["a", "b"]);
    for await (const c of r) {
      console.log(c);
      break;
    }
    console.log(r.destroyed);
    try {
      for await (const c of r) console.log(c);
    } catch (e: any) {
      console.log(e.name, e.code);
    }
  }
  await new Promise<number>((res) => {
    const r = Readable.from(["a", "b", "c"]);
    r.on("data", (c) => {
      console.log("d", c);
      r.destroy();
    });
    r.on("close", () => res(0));
  });
  await new Promise<number>((res) => {
    const r = Readable.from(["a", "b", "c"]);
    r.on("data", (c) => {
      console.log("p", c);
      r.pause();
      setTimeout(() => r.resume(), 1);
    });
    r.on("close", () => res(0));
  });
  await new Promise<number>((res) => {
    const r = Readable.from(["a", "b"]);
    r.on("error", (e) => {
      console.log(e.message);
      res(0);
    });
    r.on("data", (c) => {
      console.log("x", c);
      r.destroy(new Error("boom"));
    });
  });
  await new Promise<number>((res) => {
    const r = Readable.from(["a"]);
    r.on("error", (e) => {
      console.log(e.message);
      res(0);
    });
    r.on("end", () => r.push("late"));
    r.resume();
  });
  await new Promise<number>((res) => {
    const r = Readable.from(["a", "b"]);
    r.on("data", (c) => console.log("one", c));
    r.on("data", (c) => console.log("two", c + "!", \`\${c}\`, String(c), c.length, c === "a"));
    r.on("end", () => res(0));
  });
  for await (const c of Readable.from(["a,b", "k=v"])) {
    console.log(c.split(","), c.toUpperCase(), c.charCodeAt(0), c[0], JSON.stringify(c), JSON.stringify([c]));
    switch (c) {
      case "k=v":
        console.log("sw");
    }
    const m: Record<string, number> = {};
    m[String(c)] = 1;
    console.log(m);
  }
  for await (const c of Readable.from([] as string[])) console.log(c);
  const r = Readable.from([] as string[]);
  r.on("data", () => console.log("no"));
  r.on("end", () => console.log("empty end"));
}
main();
`,
  },
  {
    name: "read() in the shapes a program writes it",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const src = () => Readable.from(["ab", "cd"]);
function on(r: ReturnType<typeof src>, f: () => void) {
  r.once("readable", f);
}
function take(b: Buffer | null): string {
  return b === null ? "null" : b.toString();
}
{
  const r = src();
  let s = "";
  r.on("readable", () => {
    let c;
    while ((c = r.read()) !== null) {
      s += c.toString();
    }
  });
  r.on("end", () => console.log("1", s));
}
{
  const r = src();
  const chunks: Buffer[] = [];
  r.on("readable", () => {
    let chunk: Buffer | null;
    while ((chunk = r.read()) !== null) chunks.push(chunk);
  });
  r.on("end", () => console.log("2", chunks.length, chunks[0]!.toString()));
}
{
  const r = src();
  let s = "";
  r.on("readable", () => {
    let c: Buffer | null;
    while (null !== (c = r.read())) {
      s += c.toString("utf8");
    }
  });
  r.on("end", () => console.log("3", s));
}
{
  const r = src();
  on(r, () => {
    console.log("4", r.read()!.toString());
  });
}
{
  const r = src();
  on(r, () => {
    console.log("5", r.read()?.toString());
  });
}
{
  const r = src();
  on(r, () => {
    console.log("6", (r.read() as Buffer).toString());
  });
}
{
  const r = src();
  on(r, () => {
    console.log("7", take(r.read()), take(r.read(0)), take(r.read()));
  });
}
{
  const r = src();
  on(r, () => {
    console.log("8", r.read() === null, r.read() !== null, r.read() === null);
  });
}
{
  const r = src();
  on(r, () => {
    const c = r.read();
    console.log("9", c ? c.toString() : "none", c ? c.length : 0);
  });
}
{
  const r = src();
  on(r, () => {
    const c = r.read();
    if (!c) return;
    console.log("10", c.length, c.toString().length, c.slice(0, 1).toString(), c.indexOf("b"), c.toString("utf8").toUpperCase());
  });
}
{
  const r = src();
  on(r, () => {
    const c = r.read(1);
    if (c == null) return;
    console.log("11", c.toString());
  });
}
{
  const r = src();
  r.on("readable", function () {
    r.read();
  });
  r.on("end", () => console.log("12"));
}
{
  const r = src();
  on(r, () => {
    const f = (): Buffer | null => r.read();
    const c = f();
    console.log("13", c !== null && c.toString());
  });
}
{
  const r = src();
  on(r, () => {
    const o = { c: r.read() };
    if (o.c !== null) console.log("14", o.c.toString());
  });
}
{
  const r = src();
  on(r, () => {
    const a: (Buffer | null)[] = [];
    a.push(r.read());
    a.push(r.read());
    console.log("15", a.length, a[0]!.toString());
  });
}
{
  const r = src();
  on(r, () => {
    const c = r.read();
    if (c) console.log("16", \`\${c.toString()}\`);
  });
}
{
  const r = src();
  const h: { v: Buffer | null } = { v: null };
  on(r, () => {
    h.v = r.read();
    console.log("17", h.v!.toString(), h.v!.length);
  });
}
{
  const r = src();
  on(r, () => {
    for (let c = r.read(); c !== null; c = r.read()) console.log("18", c.toString());
  });
}
{
  const r = src();
  on(r, () => {
    const c = r.read() ?? null;
    console.log("19", c === null ? "n" : c.toString());
  });
}
`,
  },
  {
    name: "a stream held in variables, fields, unions and generics",
    ext: "ts",
    src: `import { Readable, PassThrough, Writable, pipeline } from "node:stream";
import * as sp from "node:stream/promises";
import { text } from "node:stream/consumers";
const flag = process.argv.length > 0;
async function get(): Promise<Readable> {
  return Readable.from(["g"]);
}
async function get2() {
  return Readable.from(["g2"]);
}
async function rd(r: Readable | null): Promise<string> {
  if (r === null) return "null";
  let s = "";
  for await (const c of r) s += c;
  return s;
}
async function dflt(r = Readable.from(["d"])) {
  return rd(r);
}
function gen<T extends Readable>(r: T): T {
  return r;
}
class My extends Readable {
  n = 0;
  _read() {
    this.push(this.n++ === 0 ? "my" : null);
  }
}
class K {
  src: Readable;
  alt?: Readable;
  constructor(a: Readable, b?: Readable) {
    this.src = a;
    this.alt = b;
  }
  go() {
    return rd(this.src);
  }
  go2() {
    return rd(this.alt ?? null);
  }
}
async function main() {
  console.log(await rd(await get()), await rd(await get2()), await dflt(), await rd(gen(Readable.from(["gen"]))));
  const m: Readable | null = flag ? Readable.from(["m"]) : null;
  console.log(await rd(m));
  let u: Readable | undefined;
  if (flag) u = Readable.from(["u"]);
  console.log(await rd(u!));
  const rec: Record<string, Readable> = { a: Readable.from(["ra"]), b: new My() };
  console.log(await rd(rec["a"]!), await rd(rec["b"]!));
  const all = await Promise.all([get2(), get2()]);
  console.log(await rd(all[0]!));
  const k = new K(Readable.from(["k1"]), Readable.from(["k2"]));
  console.log(await k.go(), await k.go2());
  const c = flag ? Readable.from(["c"]) : new My();
  console.log(await rd(c));
  const pt = flag ? Readable.from(["pt"]) : new PassThrough();
  console.log(await rd(pt));
  const set = new Set<Readable>();
  set.add(Readable.from(["set"]));
  for (const r of set) console.log(await rd(r));
  const out: string[] = [];
  await sp.pipeline(
    Readable.from(["p", "q"]),
    new Writable({
      write(c, e, cb) {
        out.push(c.toString());
        cb();
      },
    }),
  );
  console.log(out);
  console.log(await text(Readable.from(["é"]).setEncoding("utf8")));
  const o = { r: Readable.from(["o"]), n: 1 };
  const { r } = o;
  console.log(await rd(r));
  const e = Readable.from(["e"])
    .on("end", () => console.log("e end"))
    .once("close", () => console.log("e close"));
  console.log(await rd(e));
  const n = Readable.from("x") as Readable;
  const nr: Buffer | null = n.read();
  console.log(nr === null);
}
main();
`,
  },
  {
    name: "the same in JavaScript",
    ext: "js",
    src: `const { Readable } = require("node:stream");
function mk(k) {
  return k ? Readable.from(["a", "b"]) : Readable.from([Buffer.from("z")]);
}
const r = mk(true);
r.on("data", (c) => console.log("r", String(c)));
const o = { s: Readable.from(["o"]) };
o.s.on("data", (c) => console.log("o", c + ""));
class A {
  constructor() {
    this.s = Readable.from(["as"]);
  }
  go() {
    this.s.on("data", (c) => console.log("A", c.toString()));
  }
}
new A().go();
const l = [Readable.from(["l1"]), Readable.from([Buffer.from("l2")])];
l.forEach((x) => x.on("data", (c) => console.log("l", c.toString())));
/** @param {Readable} s */ function p(s) {
  s.on("data", (c) => console.log("p", c.toString()));
}
p(Readable.from(["p"]));
const q = Readable.from(["q"]);
q.once("readable", () => {
  let c;
  while (null !== (c = q.read())) console.log("q", c.toString());
});
/** @type {Readable} */ const t = Readable.from(["t"]);
t.once("readable", () => {
  const c = t.read();
  if (c) console.log("t", c.toString());
});
`,
  },
  {
    name: "chunks typed Buffer that only take the text or its length",
    ext: "ts",
    src: `import { Readable } from "node:stream";
Readable.from(["ab"]).on("data", (c: Buffer) => console.log("typed Buffer", c.toString()));

Readable.from(["ab"]).on("data", (c: Buffer) => console.log("typed Buffer len", c.length));
async function f() {
  for await (const c of Readable.from(["x", "y"])) {
    const b: Buffer = c;
    console.log(b.toString());
  }
}
f();
`,
  },
  {
    name: "chunks collected into Buffer[]",
    ext: "ts",
    src: `import { Readable } from "node:stream";
const chunks: Buffer[] = [];
Readable.from(["ab", "cd"])
  .on("data", (c) => chunks.push(c))
  .on("end", () => console.log(chunks.length, chunks[0].toString()));
`,
  },
];

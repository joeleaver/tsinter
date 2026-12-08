/* SEMANTICS.md S156: integrity levels of typed records, tuples and class
 * instances. The corpus (3025-3028) pins what compiles against Node; these
 * rows pin the rest: each stop by name, both modes of the forms the corpus
 * leaves out, that a level costs nothing where nothing can see it (the
 * same module bytes), where a class hierarchy keeps its level, and that
 * only a frozen representation's writes are guarded. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { compile } from "../src/index.js";
import { check, type Row } from "./two-lane-rows.js";

const scratch = mkdtempSync(join(tmpdir(), "tsinter-typed-integrity-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Compiles `src` (as main.ts) for the wasm lane. */
async function build(id: string, src: string): Promise<{ ok: true; bytes: Buffer } | { ok: false; diags: string[] }> {
  const dir = join(scratch, id);
  mkdirSync(dir, { recursive: true });
  const entry = join(dir, "main.ts");
  writeFileSync(entry, src + "\n");
  const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm" });
  if (!res.ok) return { ok: false, diags: res.diagnostics.map((d) => `${d.code} ${d.message}`) };
  return { ok: true, bytes: readFileSync(res.binaryPath!) };
}

const REFUSALS: { id: string; src: string; message: RegExp }[] = [
  { id: "r01-function", src: "export {};\nfunction f(): number { return 1; }\nObject.freeze(f);\nconsole.log(f());", message: /^SC1090 Object\.freeze of a function, a class or a prototype \(GH #383\) is not supported yet$/ },
  { id: "r02-class", src: "export {};\nclass C { x = 1; }\nObject.seal(C);\nconsole.log(new C().x);", message: /^SC1090 Object\.seal of a function, a class or a prototype \(GH #383\)/ },
  { id: "r03-prototype", src: "export {};\nclass C { x = 1; }\nObject.freeze(C.prototype);\nconsole.log(new C().x);", message: /^SC1090 Object\.freeze of a function, a class or a prototype \(GH #383\)/ },
  { id: "r04-array", src: "export {};\nconst xs = [1, 2];\nObject.freeze(xs);\nconsole.log(xs);", message: /^SC2020 'Object\.freeze of an array'/ },
  { id: "r05-map", src: "export {};\nconst m = new Map<string, number>();\nObject.freeze(m);\nconsole.log(m.size);", message: /^SC2020 'Object\.freeze of a Map'/ },
  { id: "r06-set-query", src: "export {};\nconst s = new Set<number>();\nconsole.log(Object.isFrozen(s));", message: /^SC2020 'Object\.isFrozen of a Set'/ },
  { id: "r07-bytes", src: "export {};\nconst b = new Uint8Array(2);\nObject.seal(b);\nconsole.log(b.length);", message: /^SC2020 'Object\.seal of a typed byte array'/ },
  { id: "r08-runtime-root", src: "export {};\nclass E extends Error { code = 1; }\nconst e = new E(\"m\");\nObject.freeze(e);\nconsole.log(e.code);", message: /^SC2020 'Object\.freeze of an instance of 'E' \(its hierarchy is rooted in the runtime class '%Error'\)'/ },
  { id: "r09-crossing", src: "export {};\ninterface P { x: number }\nconst p: P = { x: 1 };\nObject.freeze(p);\nconst u: unknown = p;\nconsole.log(typeof u);", message: /^SC1090 a frozen '\{ x: number \}' value crossing into dynamic code .*S156\) is not supported yet$/ },
  { id: "r10-crossing-through-field", src: "export {};\ninterface P { x: number }\ninterface H { p: P }\nconst p: P = { x: 1 };\nObject.freeze(p);\nconst h: H = { p };\nconst u: unknown = h;\nconsole.log(typeof u);", message: /^SC1090 a frozen '.*' value crossing into dynamic code/ },
  { id: "r12-structured-clone-crossing", src: "export {};\ninterface P { x: number }\nconst p: P = { x: 1 };\nObject.freeze(p);\nconsole.log(structuredClone(p).x);", message: /^SC1090 a frozen '\{ x: number \}' value crossing into dynamic code/ },
  // The checker types `Object.freeze(new V())` as Readonly<V>, a record:
  // binding the result takes S125's named copy refusal, never a copy.
  { id: "r13-class-result-bound", src: "export {};\nclass V { a = 1; }\nconst v = Object.freeze(new V());\nconsole.log(v.a);", message: /^SC1090 a 'V' value where '.*' is expected: the slot would hold a COPY/ },
];

describe("S156 stops by name", () => {
  test.for(REFUSALS)("$id", async ({ id, src, message }) => {
    const r = await build(id, src);
    expect(r.ok, id).toBe(false);
    if (!r.ok) expect(r.diags[0]).toMatch(message);
  }, 600_000);
});

const ROWS: Row[] = [
  {
    // SEMANTICS.md S091 meets S156: a shape that cannot tell an absent
    // optional field from one holding undefined (an accessor makes it
    // unordered) stops by name where Node's answer depends on which.
    id: "s091-optional-undefined",
    src: `export {};
interface O { get g(): number; b?: string }
const o: O = { get g(): number { return 1; } };
Object.preventExtensions(o);
console.log("before");
try { o.b = "x"; } catch (e) { console.log((e as Error).message); }
console.log("after", o.b);`,
    fence: { text: /a write of an optional field holding undefined on a non-extensible object is not supported yet \(SEMANTICS\.md S091/, stdout: "before\n" },
  },
  {
    // A live three-level hierarchy: the root's level slot shifts every
    // field index, and each field still reads and writes its own slot.
    id: "live-hierarchy-fields",
    src: `export {};
class A { a = 1; tag = "t"; }
class B extends A { b = 2; }
class C extends B { c = 3; }
const c = new C();
c.a = 10; c.b = 20; c.c = 30;
console.log(c.a, c.b, c.c, c.tag);
Object.seal(c);
c.b = 21;
console.log(c.a, c.b, c.c, Object.isSealed(c), Object.isFrozen(c));
const b = new B();
Object.freeze(b);
try { b.a = 0; } catch (e) { console.log((e as Error).message); }
console.log(b.a, b.b, b.tag, Object.isFrozen(new C()));`,
  },
  {
    // A dynamic value bound to a typed slot keeps one object: freezing it
    // through the typed name is seen through the dynamic one.
    id: "dyn-bound-typed",
    src: `export {};
interface Row { a: number }
const d: any = { a: 1 };
const r: Row = d;
Object.freeze(r);
console.log(Object.isFrozen(d));`,
  },
  {
    // A sloppy script: the guarded writes and the class define (which
    // throws in sloppy code too) beside an unfrozen instance of the same
    // class.
    id: "sloppy-class",
    src: `class Base { n = 1; constructor(freeze: boolean) { if (freeze) Object.freeze(this); } }
class Sub extends Base { extra = 2; }
const a = new Base(true);
a.n = 5;
console.log(a.n, Object.isFrozen(a));
const b = new Base(false);
b.n = 6;
console.log(b.n, Object.isFrozen(b));
try { new Sub(true); } catch (e) { console.log((e as Error).message); }
console.log(new Sub(false).extra);`,
  },
  {
    // Whether an instance of a field-less base has properties depends on
    // its run-time class: the presence count answers it.
    id: "subclass-only-fields",
    src: `export {};
class A { m(): number { return 1; } }
class B extends A { y = 2; }
const a: A = new B();
const plain: A = new A();
console.log(Object.isFrozen(a), Object.isFrozen(plain));
Object.seal(a);
Object.seal(plain);
console.log(Object.isFrozen(a), Object.isSealed(a), Object.isFrozen(plain), Object.isSealed(plain));`,
  },
  {
    // A `declare`d field first written outside its constructor (the old
    // r11 stop): a property from that write, wherever it runs.
    id: "declare-assigned-later",
    src: `export {};
class D {
  declare q: string;
  set(): void { this.q = "x"; }
}
const d = new D();
d.set();
Object.freeze(d);
console.log(d.q, Object.isFrozen(d));
const e = new D();
Object.preventExtensions(e);
try { e.set(); } catch (err) { console.log((err as Error).message); }
console.log(e.q, Object.isFrozen(e));`,
  },
  {
    // A first write in a method the constructor calls, before the freeze:
    // the top-level write after it assigns a read-only property.
    id: "first-write-in-called-method",
    src: `export {};
class D {
  declare q: string;
  constructor() { this.setQ(); Object.freeze(this); this.q = "z"; }
  setQ(): void { this.q = "x"; }
}
try { new D(); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    // A first write in a branch: a property when the branch ran, an add
    // when it did not.
    id: "first-write-in-branch",
    src: `export {};
class D {
  declare q: string;
  constructor(c: boolean) { if (c) { this.q = "a"; } Object.preventExtensions(this); this.q = "b"; }
}
const d = new D(true); console.log(d.q, Object.isSealed(d));
try { new D(false); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    // Inside a loop and a try, after a base class's and its own defines.
    id: "first-write-in-loop-and-try",
    src: `export {};
class B { b = 1; }
class D extends B {
  declare q: string;
  p = 2;
  constructor(c: boolean) {
    super();
    for (let i = 0; i < 1; i++) { try { if (c) this.q = "a"; } finally { } }
    Object.seal(this);
    try { this.q = "b"; } catch (e) { console.log((e as Error).message); }
  }
}
const d = new D(true); console.log(d.q, Object.isSealed(d), Object.isFrozen(d));
const d2 = new D(false); console.log(d2.q, Object.isSealed(d2));`,
  },
  {
    // Through a function the constructor passes its instance to, and
    // through an increment in a method.
    id: "first-write-through-function-and-incdec",
    src: `export {};
function setQ(d: D): void { d.q = "f"; }
class D {
  declare q: string;
  n = 1;
  constructor() { setQ(this); Object.freeze(this); try { this.q = "z"; } catch (e) { console.log((e as Error).message); } }
}
console.log(new D().q);
class N {
  declare k: number;
  constructor() { this.bump(); Object.freeze(this); try { this.k = 5; } catch (e) { console.log((e as Error).message); } }
  bump(): void { this.k = 0; this.k++; }
}
console.log(new N().k);`,
  },
  {
    // Through an alias of the instance, and through a base constructor's
    // call of an overridden method (the base has no field, so nothing it
    // defines can follow that write).
    id: "first-write-through-alias-and-base-hook",
    src: `export {};
class D {
  declare q: string;
  constructor(c: boolean) {
    const self: D = this;
    if (c) self.q = "a";
    Object.preventExtensions(this);
    this.q = "b";
  }
}
const d = new D(true); console.log(d.q, Object.isSealed(d));
try { new D(false); } catch (e) { console.log((e as Error).message); }
class B { constructor() { this.hook(); } hook(): void {} }
class H extends B {
  declare q: string;
  constructor() { super(); Object.freeze(this); this.q = "z"; }
  hook(): void { this.q = "x"; }
}
try { new H(); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    // The construction window in a sloppy script: the write to a field not
    // yet defined is skipped silently; the define still throws.
    id: "sloppy-construction-window",
    src: `let leak: Base | null = null;
class Base {
  constructor() { Object.preventExtensions(this); leak = this; this.early(); }
  early(): void {}
}
class Sub extends Base {
  late = "l";
  early(): void { this.late = "e"; console.log("window", this.late); }
}
try { new Sub(); } catch (e) { console.log((e as Error).message); }
const l = leak!;
if (l instanceof Sub) { l.late = "x"; console.log("leak", l.late, Object.isFrozen(l)); }`,
  },
  {
    // A parameter property is a field defined before the declared ones
    // (Node's transform-types emit; the corpus oracle only strips types).
    id: "parameter-property-define",
    src: `export {};
class Base { constructor() { Object.preventExtensions(this); } }
class Sub extends Base {
  tail = "t";
  constructor(public p: string) { super(); }
}
try { new Sub("p"); } catch (e) { console.log((e as Error).message); }
class Own {
  constructor(public q: string) { Object.freeze(this); }
}
const o = new Own("q");
try { o.q = "r"; } catch (e) { console.log((e as Error).message); }
console.log(o.q, Object.isFrozen(o));`,
  },
  {
    // An initializer-less field is defined too.
    id: "define-without-initializer",
    src: `export {};
class Base { constructor() { Object.preventExtensions(this); } }
class Sub extends Base { late!: number; }
try { new Sub(); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    // A width parameter shares the record: the write through it meets
    // the level (strict).
    id: "width-parameter",
    src: `export {};
interface W { q: number; r: number }
function set(o: { q: number }): void { o.q = 2; }
const w: W = { q: 1, r: 2 };
Object.freeze(w);
try { set(w); } catch (e) { console.log((e as Error).message); }
console.log(w.q);`,
  },
  {
    // Evaluation order: the receiver and the value run before the check.
    id: "order",
    src: `export {};
interface P { x: number }
const p: P = { x: 1 };
Object.freeze(p);
const get = (): P => { console.log("receiver"); return p; };
const val = (): number => { console.log("value"); return 2; };
try { get().x = val(); } catch (e) { console.log((e as Error).message); }`,
  },
  {
    // `++`/`--` on a frozen class field as a call argument or an array
    // element: guarded like the statement and assignment forms (strict).
    id: "incdec-in-argument",
    src: `export {};
class C2 { a = 1; b = 5; }
const c2 = new C2();
Object.freeze(c2);
try { console.log(++c2.a); } catch (e) { console.log((e as Error).message); }
try { console.log([c2.b--][0]); } catch (e) { console.log((e as Error).message); }
console.log(c2.a, c2.b);`,
  },
  {
    // The same in a sloppy script: the write is skipped silently, and the
    // expression still yields the value it would have produced.
    id: "incdec-in-argument-sloppy",
    src: `class C3 { a = 1; b = 5; }
const c3 = new C3();
Object.freeze(c3);
console.log(++c3.a, c3.a);
console.log([c3.b--][0], c3.b);`,
  },
  // Construction-window reach (integrity-presence-reach.ts): a field whose
  // first write the constructor's earlier code cannot reach is counted;
  // one it may reach, or whose instance escapes, keeps a bit.
  {
    // Two top-level first assignments after code that never sees the
    // instance, and a method writing both after construction.
    id: "reach-unreached-two-fields",
    src: `export {};
class D { declare q: string; declare r: string;
  constructor() { console.log("init"); this.q = "a"; this.r = "b"; }
  set(): void { this.q = "x"; this.r = "y"; } }
const d = new D(); d.set(); Object.freeze(d); console.log(d.q, d.r, Object.isFrozen(d));
const e = new D(); Object.freeze(e);
try { e.set(); } catch (err) { console.log((err as Error).message); }`,
  },
  {
    // A base with fields whose constructor runs code that never sees the
    // instance.
    id: "reach-unreached-base-code",
    src: `export {};
class B { b = 1; constructor() { console.log("B"); } }
class D extends B { declare q: string; constructor() { super(); this.q = "a"; } set(): void { this.q = "x"; } }
const d = new D(); d.set(); Object.freeze(d); console.log(d.q, Object.isFrozen(d));`,
  },
  {
    // Two fields that may become properties in either order (the old r15
    // stop): each keeps a bit.
    id: "reach-either-order",
    src: `export {};
class D {
  declare q: string;
  declare r: string;
  constructor(c: boolean) {
    this.init(c);
    Object.preventExtensions(this);
    try { this.q = "b"; } catch (e) { console.log((e as Error).message); }
    try { this.r = "s"; } catch (e) { console.log((e as Error).message); }
  }
  init(c: boolean): void { if (c) this.r = "x"; }
}
const t = new D(true); console.log(t.q, t.r, Object.isFrozen(t), Object.isSealed(t));
const f = new D(false); console.log(f.q, f.r, Object.isFrozen(f));`,
  },
  {
    // A base with fields whose constructor calls a writer a subclass
    // overrides (the old r16 stop), through a chain of calls.
    id: "reach-base-hook-chain",
    src: `export {};
function relay(b: B): void { b.hook(); }
class B { b = 1; constructor() { relay(this); } hook(): void {} }
class D extends B {
  declare q: string;
  constructor() { super(); Object.freeze(this); try { this.q = "z"; } catch (e) { console.log((e as Error).message); } }
  hook(): void { this.q = "x"; }
}
const d = new D(); console.log(d.q, Object.isFrozen(d));`,
  },
  {
    // A field with no top-level write whose subclass defines fields (the
    // old r17 stop), and a constructor that can return before its first
    // assignment (the old r14 stop).
    id: "reach-late-and-early-return",
    src: `export {};
class D { declare q: string; set(): void { this.q = "x"; } }
class E extends D { e = 1; }
const d = new E(); console.log(Object.isFrozen(Object.preventExtensions(new E())));
d.set(); Object.freeze(d); console.log(d.q, Object.isFrozen(d));
const p = new E(); Object.preventExtensions(p);
try { p.set(); } catch (err) { console.log((err as Error).message); }
class R {
  declare q: string;
  constructor(skip: boolean) { if (skip) return; this.q = "x"; }
  set(): void { this.q = "y"; }
}
const r = new R(true); r.set(); Object.freeze(r); console.log(r.q, Object.isFrozen(r));
const s = new R(true); Object.seal(s);
try { s.set(); } catch (err) { console.log((err as Error).message); }
console.log(Object.isFrozen(s), Object.isFrozen(Object.freeze(new R(false))));`,
  },
  {
    // The instance escapes before the first assignment: into a global
    // (then the constructor throws, leaving it half-built), and into a
    // closure that writes the field.
    id: "reach-escape",
    src: `export {};
let leak: D | null = null;
class D {
  declare q: string;
  constructor(fail: boolean) { leak = this; if (fail) throw new Error("boom"); this.q = "a"; }
  set(): void { this.q = "x"; }
}
try { new D(true); } catch (e) { console.log((e as Error).message); }
const l = leak!;
console.log(Object.isFrozen(Object.preventExtensions(l)));
try { l.set(); } catch (e) { console.log((e as Error).message); }
try { new D(true); } catch (e) { console.log((e as Error).message); }
const m = leak!; m.set(); Object.freeze(m);
try { m.set(); } catch (e) { console.log((e as Error).message); }
console.log(m.q, Object.isFrozen(m));
class C {
  declare q: string;
  constructor(run: boolean) {
    const w = (): void => { this.q = "c"; };
    if (run) w();
    Object.preventExtensions(this);
    try { this.q = "a"; } catch (e) { console.log((e as Error).message); }
  }
}
console.log(new C(true).q, new C(false).q);`,
  },
  {
    // A subclass redefines a base's floating field with an initializer.
    id: "reach-redefined-floating-field",
    src: `export {};
class B { declare q: string; set(): void { this.q = "x"; } }
class D extends B { q = "d"; }
const d = new D(); Object.freeze(d); console.log(d.q, Object.isFrozen(d));
try { d.set(); } catch (e) { console.log((e as Error).message); }
const b = new B(); Object.preventExtensions(b);
try { b.set(); } catch (e) { console.log((e as Error).message); }
console.log(b.q, Object.isFrozen(b));`,
  },
];

describe("S156 rows against Node", () => {
  for (const backend of ["wasm", "wasm-native"] as const) {
    test.for(ROWS)(`$id (${backend})`, async (row) => {
      await check(row, backend);
    }, 600_000);
  }
});

describe("S156 costs nothing where nothing can see it", () => {
  test("a freeze nothing observes leaves the module as it was", async () => {
    const frozen = await build("bytes-frozen", "export {};\nconst p = { x: 1 };\nObject.freeze(p);\nconsole.log(p.x);");
    const plain = await build("bytes-plain", "export {};\nconst p = { x: 1 };\np;\nconsole.log(p.x);");
    expect(frozen.ok && plain.ok).toBe(true);
    if (frozen.ok && plain.ok) expect(frozen.bytes.equals(plain.bytes)).toBe(true);
  }, 600_000);

  test("a query of a representation nothing freezes answers without a level", async () => {
    const src = "export {};\nconst p = { x: 1 };\nconsole.log(Object.isFrozen(p), Object.isExtensible(p));\np.x = 2;";
    const r = await build("query-unfrozen", src);
    expect(r.ok).toBe(true);
  }, 600_000);
});

describe("S156 where the level lives", () => {
  test("a frozen hierarchy has one level slot at its root; the other classes' layouts are unchanged", async () => {
    const hierarchy = "class A { a = 1; }\nclass B extends A { b = 2; }\nclass C extends B { c = 3; }\nclass Other { o = 4; }\n";
    const uses = "const c = new C();\nconst o = new Other();\nconsole.log(c.a + c.b + c.c, o.o);\n";
    const live = await build("layout-live", `export {};\n${hierarchy}${uses}Object.freeze(c);\nconsole.log(Object.isFrozen(c));`);
    const none = await build("layout-none", `export {};\n${hierarchy}${uses}console.log(false);`);
    expect(live.ok && none.ok).toBe(true);
    if (!live.ok || !none.ok) return;
    // One more i32 field per class of the frozen hierarchy (three), none
    // for Other: the struct section grows by exactly three field entries.
    const structFields = (bytes: Buffer): number => {
      // Count `(field (mut i32))` declarations by decoding the type section.
      const types = readTypes(bytes);
      return types.filter((t) => t === "i32-mut").length;
    };
    expect(structFields(live.bytes) - structFields(none.bytes)).toBe(3);
  }, 600_000);
});

describe("S156 what the presence count costs", () => {
  // A constructor of a frozen hierarchy stores the count once after its
  // defines, once more before an initializer that runs code (when defines
  // precede it), and once after each fixed field's first assignment; a
  // floating field's bit is set at each write that may be its first; a
  // class without a public field, and a hierarchy nothing freezes, store
  // nothing.
  test("the count stores per constructor", async () => {
    const src = `export {};
const make = (): number => 7;
class A { a = 1; b = "x"; constructor() { Object.freeze(this); } }
class B extends A { c = 2; }
class C extends B { #hidden = 1; peek(): number { return this.#hidden; } }
class D extends C { d = 1; e = make(); f = 3; }
class E { declare q: string; constructor() { this.q = "q"; this.q = "r"; } set(): void { this.q = "s"; } }
class F {
  declare q: string;
  declare r: string;
  constructor() { this.init(); this.q = "a"; this.r = "b"; }
  init(): void { this.r = "x"; }
  later(): void { this.q = "y"; }
}
class Plain { p = 1; }
const e = new E();
e.set();
Object.freeze(e);
const f = new F();
f.later();
Object.freeze(f);
console.log(new D().peek(), new Plain().p, Object.isFrozen(new A()), e.q, f.q);`;
    const dir = join(scratch, "presence-stores");
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, "main.ts");
    writeFileSync(entry, src + "\n");
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
    expect(res.ok, res.ok ? "" : res.diagnostics.map((d) => d.message).join("\n")).toBe(true);
    const ir = JSON.parse(readFileSync(join(dir, "main.ir.json"), "utf8")) as { functions: { name: string; body: unknown }[] };
    type S = { set: number; keep: number; guarded: boolean };
    const stores = (n: unknown): S[] => {
      if (n === null || typeof n !== "object") return [];
      const r = n as Record<string, unknown>;
      const here = r["kind"] === "typedDefined" ? [{ set: r["set"] as number, keep: r["keep"] as number, guarded: r["guarded"] === true }] : [];
      return [...here, ...Object.values(r).flatMap(stores)];
    };
    const fnOf = (name: string): S[] => stores(ir.functions.find((f) => f.name === name)?.body);
    const of = (cls: string): S[] => fnOf(`%${cls}.constructor`);
    expect(of("A")).toEqual([{ set: 2, keep: 0, guarded: false }]);
    expect(of("B")).toEqual([{ set: 3, keep: 0, guarded: false }]);
    expect(of("C")).toEqual([]);
    expect(of("D")).toEqual([{ set: 4, keep: 0, guarded: false }, { set: 6, keep: 0, guarded: false }]);
    // Fixed fields: one store after the first top-level assignment, none
    // in a method that writes them after construction.
    expect(of("E")).toEqual([{ set: 1, keep: 0, guarded: true }]);
    expect(fnOf("%E.set")).toEqual([]);
    // 'r' floats (init() writes it first): its bit (2, above the one-bit
    // count of fixed 'q') is set at each write that may be first; q's
    // count store keeps it.
    expect(of("F")).toEqual([{ set: 1, keep: 2, guarded: true }, { set: 2, keep: 2 ** 30 - 1, guarded: true }]);
    expect(fnOf("%F.init")).toEqual([{ set: 2, keep: 2 ** 30 - 1, guarded: true }]);
    expect(fnOf("%F.later")).toEqual([]);
    expect(of("Plain")).toEqual([]);
  }, 600_000);
});

describe("S156 guards only what something freezes", () => {
  test("writes to an unfrozen shape stay unguarded", async () => {
    const base = "export {};\ninterface P { x: number }\ninterface Q { y: number }\nconst p: P = { x: 1 };\nconst q: Q = { y: 1 };\n";
    const one = await build("guard-one", `${base}Object.freeze(p);\nq.y = 2;\nconsole.log(q.y, p.x);`);
    const two = await build("guard-two", `${base}Object.freeze(p);\nq.y = 2;\nq.y = 3;\nconsole.log(q.y, p.x);`);
    const three = await build("guard-three", `${base}Object.freeze(p);\nq.y = 2;\nq.y = 3;\ntry { p.x = 2; } catch {}\nconsole.log(q.y, p.x);`);
    expect(one.ok && two.ok && three.ok).toBe(true);
    if (!one.ok || !two.ok || !three.ok) return;
    // A second write to q adds a few bytes; the write to p adds a guard and
    // its helper, much more.
    expect(two.bytes.length - one.bytes.length).toBeLessThan(40);
    expect(three.bytes.length - two.bytes.length).toBeGreaterThan(100);
  }, 600_000);
});

describe("S156 misses no write path", () => {
  // Every write form the lowering has, aimed at a frozen record, tuple,
  // index-signature record and class instance. In the lowered IR each
  // write to one of them must sit under an `if` whose condition reads the
  // level (a `typedLevel` node), or be a guard's own expression: a write
  // path the integrity pass does not know would show up unguarded here.
  test("each write to a frozen representation is guarded", async () => {
    const src = `export {};
interface P { x: number; y: number; t?: string }
type Bag = Record<string, number>;
type V3 = [number, number, number];
class K { n = 1; m = 2; }
class L extends K { z = 3; }
const p: P = { x: 1, y: 2, t: "a" };
const bag: Bag = { a: 1 };
const v: V3 = [1, 2, 3];
const k = new L();
Object.freeze(p); Object.freeze(bag); Object.freeze(v); Object.freeze(k);
const t = (f: () => void): void => { try { f(); } catch { /* */ } };
t(() => { p.x = 2; });
t(() => { p.x += 2; });
t(() => { p.y++; });
t(() => { --p.y; });
t(() => { [p.x, p.y] = [3, 4]; });
t(() => { ({ a: p.x, b: p.y = 5 } = { a: 1 } as { a: number; b?: number }); });
t(() => { const r = (p.x = 7); console.log(r); });
t(() => { delete p.t; });
t(() => { bag["b"] = 2; });
t(() => { bag.a = 3; });
t(() => { delete bag["a"]; });
t(() => { v[0] = 9; });
t(() => { [v[1]] = [8]; });
t(() => { k.n = 4; });
t(() => { k.m += 1; });
t(() => { k.z++; });
t(() => { [k.n] = [5]; });
t(() => { console.log(++k.n); });
t(() => { console.log([k.m++][0], k.z--); });
t(() => { Object.assign(p, { x: 6 }); });
console.log(p.x, bag["a"], v[0], k.n);`;
    const dir = join(scratch, "guard-ir");
    mkdirSync(dir, { recursive: true });
    const entry = join(dir, "main.ts");
    writeFileSync(entry, src + "\n");
    const res = await compile(entry, { outPath: join(dir, "p.wasm"), outDir: dir, backend: "wasm", emitIr: true });
    expect(res.ok, res.ok ? "" : res.diagnostics.map((d) => d.message).join("\n")).toBe(true);
    const ir = JSON.parse(readFileSync(join(dir, "main.ir.json"), "utf8")) as { functions: { name: string; body: unknown }[] };
    const WRITES = new Set(["recordSet", "recordKeySet", "recordKeyDelete", "fieldSet", "fieldIncDec"]);
    const reads = (n: unknown): boolean => {
      if (n === null || typeof n !== "object") return false;
      if ((n as { kind?: unknown }).kind === "typedLevel") return true;
      return Object.values(n as Record<string, unknown>).some(reads);
    };
    const frozenType = (t: { kind: string; shapeId?: string; className?: string }): boolean =>
      t.kind === "object" ? t.className === "K" || t.className === "L" : t.kind === "record" && frozenShapes.has(t.shapeId!);
    // The frozen shapes: the operands of the typedIntegrity nodes.
    const frozenShapes = new Set<string>();
    const collect = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      const r = n as Record<string, unknown>;
      if (r["kind"] === "typedIntegrity") {
        const t = (r["value"] as { type: { kind: string; shapeId?: string } }).type;
        if (t.kind === "record") frozenShapes.add(t.shapeId!);
      }
      for (const x of Object.values(r)) collect(x);
    };
    for (const f of ir.functions) collect(f.body);
    expect(frozenShapes.size).toBe(3);
    const unguarded: string[] = [];
    let writes = 0;
    const walk = (n: unknown, guardedBy: boolean, fn: string): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) {
        for (const x of n) walk(x, guardedBy, fn);
        return;
      }
      const r = n as Record<string, unknown>;
      if (typeof r["kind"] === "string" && WRITES.has(r["kind"]) && frozenType((r["obj"] as { type: { kind: string } }).type)) {
        writes++;
        if (!guardedBy) unguarded.push(`${fn}: ${String(r["kind"])} ${String(r["field"] ?? "[key]")}`);
      }
      const guardHere = (r["kind"] === "if" || r["kind"] === "ternary") && reads(r["cond"]);
      for (const [key, x] of Object.entries(r)) {
        if (key === "type" || key === "loc") continue;
        walk(x, guardedBy || (guardHere && (key === "then" || key === "body")), fn);
      }
    };
    for (const f of ir.functions) if (!f.name.startsWith("%ti.")) walk(f.body, false, f.name);
    expect(unguarded).toEqual([]);
    expect(writes).toBeGreaterThan(20);
  }, 600_000);
});

/** The mutable-i32 struct fields of a module's type section, one entry
 * per field ("i32-mut"; other fields "other"). */
function readTypes(bytes: Buffer): string[] {
  let pos = 8;
  const u32 = (): number => {
    let result = 0;
    let shift = 0;
    for (;;) {
      const b = bytes[pos++]!;
      result |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
  };
  const valType = (): void => {
    const t = bytes[pos++]!;
    if (t === 0x63 || t === 0x64) u32(); // (ref null? ht): a heap type index or code
  };
  const out: string[] = [];
  while (pos < bytes.length) {
    const id = bytes[pos++]!;
    const size = u32();
    const end = pos + size;
    if (id !== 1) {
      pos = end;
      continue;
    }
    const subType = (): void => {
      let form = bytes[pos++]!;
      if (form === 0x50 || form === 0x4f) {
        const n = u32();
        for (let i = 0; i < n; i++) u32();
        form = bytes[pos++]!;
      }
      if (form === 0x5f) {
        const n = u32();
        for (let i = 0; i < n; i++) {
          const storage = bytes[pos]!;
          valType();
          const mutable = bytes[pos++]!;
          out.push(storage === 0x7f && mutable === 1 ? "i32-mut" : "other");
        }
      } else if (form === 0x5e) {
        valType();
        pos++;
      } else if (form === 0x60) {
        const np = u32();
        for (let i = 0; i < np; i++) valType();
        const nr = u32();
        for (let i = 0; i < nr; i++) valType();
      } else {
        throw new Error(`readTypes: unknown composite type form 0x${form.toString(16)}`);
      }
    };
    const count = u32();
    for (let i = 0; i < count; i++) {
      if (bytes[pos] === 0x4e) {
        pos++;
        const n = u32();
        for (let j = 0; j < n; j++) subType();
      } else {
        subType();
      }
    }
    pos = end;
  }
  return out;
}

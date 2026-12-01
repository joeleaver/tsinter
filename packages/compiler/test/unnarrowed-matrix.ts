/* The programs of wasm-gh171-unnarrowed.test.ts: every use of a narrowed
 * value that does not need the narrowing, after every way the value can be
 * replaced behind the checker's back (GH #171, SEMANTICS.md S122). */

/** What is narrowed: a class to a subclass, a union of classes, or a union
 * of records. `T` narrows to `first`; the replacement is `second`. */
export interface Family {
  name: string;
  decls: string;
  T: string;
  first: string;
  second: string;
  /** The test that narrows `x` to the first. */
  narrow: (x: string) => string;
  classes: boolean;
}

export const FAMILIES: Family[] = [true, false].flatMap((same): Family[] => {
  // The second arm's fields: the first's layout, or another.
  const extra = same ? "b: number = 22;" : "b: string = 'bb'; c: number[] = [1];";
  const layout = same ? "same" : "other";
  return [
    {
      name: `subclass-${layout}`,
      decls: `class Base { n = 1; list: number[] = []; get g(): number { return this.n * 10; } set g(v: number) { this.n = v; } m(p: number, q = 5): string { return "base" + p + q + this.n; } own(): number { return this.n; } }
class D1 extends Base { a = 11; override m(p: number, q = 6): string { return "d1" + p + q + this.n; } }
class D2 extends Base { ${extra} override m(p: number, q = 7): string { return "d2" + p + q + this.n; } override get g(): number { return -this.n; } override set g(v: number) { this.n = -v; } }
const first = (): Base => new D1(); const second = (): Base => { const d = new D2(); d.n = 2; return d; };
type Narrow = D1;
`,
      T: "Base",
      first: "first()",
      second: "second()",
      narrow: (x) => `${x} instanceof D1`,
      classes: true,
    },
    {
      name: `classes-${layout}`,
      decls: `class A { readonly k = "a" as const; n = 1; list: number[] = []; a = 11; get g(): number { return this.n * 10; } set g(v: number) { this.n = v; } m(p: number, q = 6): string { return "A" + p + q + this.n; } own(): number { return this.n; } hush(): void { this.n++; } }
class B { readonly k = "b" as const; n = 2; list: number[] = []; ${extra} get g(): number { return -this.n; } set g(v: number) { this.n = -v; } m(p: number, q = 7): string { return "B" + p + q + this.n; } own(): number { return -this.n; } hush(): void { this.n--; } }
type Narrow = A;
`,
      T: "A | B",
      first: "new A()",
      second: "new B()",
      narrow: (x) => `${x} instanceof A`,
      classes: true,
    },
    {
      name: `records-${layout}`,
      decls: `type RA = { k: "a"; n: number; list: number[]; a: number; f: (p: number) => string };
type RB = { k: "b"; n: number; list: number[]; ${same ? "b: number;" : "b: string; c: number[];"} f: (p: number) => string };
const first = (): RA | RB => ({ k: "a", n: 1, list: [], a: 11, f: (p) => "ra" + p });
const second = (): RA | RB => ({ k: "b", n: 2, list: [], ${same ? "b: 22" : "b: 'bb', c: [1]"}, f: (p) => "rb" + p });
type Narrow = RA;
`,
      T: "RA | RB",
      first: "first()",
      second: "second()",
      narrow: (x) => `${x}.k === "a"`,
      classes: false,
    },
  ];
});

const named = (f: Family, ...names: string[]): boolean => names.some((n) => f.name.startsWith(n));

/** One use: statements over the narrowed reference `x`, the same object
 * un-narrowed in `same` (another reference in `else_`). */
export interface Use {
  name: string;
  code: (x: string, f: Family) => string;
  when?: (f: Family, x: string) => boolean;
}

const log = (e: string): string => `console.log(${e});`;

export const USES: Use[] = [
  { name: "retest", code: (x, f) => `if (${f.narrow(x)}) { console.log("still"); } else { console.log("gone"); }` },
  { name: "retest-not", code: (x, f) => `if (!(${f.narrow(x)})) { console.log("gone"); } else { console.log("still"); }` },
  { name: "retest-value", code: (x, f) => `const t = ${f.narrow(x)} ? "still" : "gone"; console.log(t);` },
  { name: "retest-other", code: (x) => log(`${x} instanceof D2`), when: (f) => named(f, "subclass") },
  { name: "retest-kind", code: (x) => `if (${x}.k === "a") { console.log("still"); } else { console.log("gone"); }`, when: (f) => !named(f, "subclass") },
  { name: "retest-kind-not", code: (x) => `if (${x}.k !== "a") { console.log("gone"); } else { console.log("still"); }`, when: (f) => !named(f, "subclass") },
  { name: "switch-kind", code: (x) => `switch (${x}.k) { case "a": console.log("case a"); break; default: console.log("default"); }`, when: (f) => !named(f, "subclass") },
  { name: "in", code: (x) => log(`"b" in ${x}`), when: (f) => named(f, "records") },
  { name: "equal", code: (x) => `${log(`${x} === same`)} ${log(`${x} !== same`)} ${log(`same === ${x}`)} ${log(`${x} === else_`)}` },
  { name: "equal-self", code: (x) => log(`${x} === ${x}`) },
  { name: "typeof", code: (x) => log(`typeof ${x}`) },
  { name: "truthy", code: (x) => `if (${x}) console.log("yes"); console.log(!${x}, ${x} ? 1 : 2); while (${x} && ${x}.n > 100) { }` },
  { name: "parens", code: (x) => `console.log((${x}) === same, typeof (${x}), (${x}).n);` },
  { name: "drop", code: (x) => `${x}; void ${x};` },
  { name: "field", code: (x) => log(`${x}.n`) },
  { name: "field-ref", code: (x) => `${x}.list.push(4); console.log(${x}.list.length);` },
  { name: "field-write", code: (x) => `${x}.n = 40; console.log(same.n);` },
  { name: "field-write-call", code: (x) => `${x}.n = [1, 2].map((v) => v + 40)[1]!; console.log(same.n);` },
  { name: "field-compound", code: (x) => `${x}.n += 3; ${x}.n++; console.log(same.n);`, when: (_f, x) => !x.includes(".") },
  { name: "field-incdec-value", code: (x) => log(`${x}.n++, same.n`), when: (f) => named(f, "subclass") },
  { name: "element", code: (x) => log(`${x}["n"]`), when: (f) => named(f, "records") },
  { name: "func-field", code: (x) => log(`${x}.f(3)`), when: (f) => named(f, "records") },
  { name: "getter", code: (x) => log(`${x}.g`), when: (f) => f.classes },
  { name: "setter", code: (x) => `${x}.g = 7; console.log(same.n);`, when: (f) => f.classes },
  { name: "method", code: (x) => `console.log(${x}.m(1), ${x}.m(1, 2)); console.log(${x}.own());`, when: (f) => f.classes },
  { name: "method-void", code: (x) => `${x}.hush(); console.log(same.n);`, when: (f) => named(f, "classes") },
  { name: "log", code: (x) => log(x), when: (f) => named(f, "classes") },
  { name: "json", code: (x) => log(`JSON.stringify(${x}.list), JSON.stringify(${x}.n)`) },
  { name: "pass-param", code: (x, f) => `const take = (v: ${f.T}): number => v.n; console.log(take(${x}));` },
  { name: "pass-annotated", code: (x, f) => `const y: ${f.T} = ${x}; console.log(y === same, y.n, ${f.narrow("y")});` },
  { name: "pass-wider", code: (x, f) => `const y: ${f.T} | undefined = ${x}; console.log(y === same, y?.n, typeof y);` , when: (f) => named(f, "subclass") },
  { name: "pass-unknown", code: (x) => `const y: unknown = ${x}; console.log(typeof y, y !== null);` },
  { name: "pass-unknown-alias", code: (x) => `const y: unknown = ${x}; ${x}.n = 44; console.log((y as { n: number }).n);`, when: (f) => named(f, "records") },
  { name: "pass-unknown-retest", code: (x, f) => `const y: unknown = ${x}; console.log(${named(f, "subclass") ? "y instanceof D1" : "y instanceof A"});`, when: (f) => f.classes },
  { name: "pass-return", code: (x, f) => `const get = (): ${f.T} => { const v = ${x}; return v; }; console.log(get() === same);` },
  { name: "pass-array", code: (x, f) => `const l: (${f.T})[] = [${x}]; console.log(l[0] === same, l[0]!.n); l.push(${x}); console.log(l.length);` },
  { name: "pass-set", code: (x, f) => `const s = new Set<${f.T}>(); s.add(${x}); console.log(s.has(${x}), s.has(same));`, when: (f) => f.classes },
  { name: "pass-field", code: (x, f) => `const o: { v: ${f.T} } = { v: ${x} }; console.log(o.v === same, o.v.n);` },
  { name: "destructure", code: (x) => `const { n, list: [l0] } = ${x}; console.log(n, l0);`, when: (f) => f.name.startsWith("records") },
  { name: "destructure-class", code: (x) => `const { n, list } = ${x}; console.log(n, list.length);` },
  { name: "chain", code: (x) => `console.log(${x}?.n, ${x}?.list.length);` },
  { name: "chain-method", code: (x) => `console.log(${x}?.m(1));`, when: (f) => !named(f, "records") },
  { name: "copy", code: (x, f) => `const c = ${x}; console.log(c === same, c.n, typeof c); if (${f.narrow("c")}) { console.log("still", c.a); } else { console.log("gone"); }` },
  { name: "copy-let", code: (x, f) => `let c = ${x}; console.log(c === same, c.n); c.n = 41; const d = c; console.log(d === same, same.n, d.n); if (!(${f.narrow("d")})) { console.log("gone"); }` },
  { name: "copy-method", code: (x) => `const c = ${x}; console.log(c.m(1), c.g);`, when: (f) => f.classes },
  { name: "copy-pass", code: (x, f) => `const c = ${x}; const take = (v: ${f.T}): number => v.n; console.log(take(c)); const in_ = () => c.n; console.log(in_());` },
];

/** A use that needs the narrowed arm, and stops by name when the value is
 * no longer it. */
export const NEEDS: Use[] = [
  { name: "own-field", code: (x) => log(`${x}.a`) },
  { name: "own-field-write", code: (x) => `${x}.a = 1; console.log("wrote");` },
  { name: "copy-own-field", code: (x) => `const c = ${x}; console.log(c.a);` },
  { name: "narrow-slot", code: (x) => `const y: Narrow = ${x}; console.log(y.n);` },
  { name: "narrow-param", code: (x) => `const take = (v: Narrow): number => v.n; console.log(take(${x}));` },
];

/** Where the narrowed value lives: `x` is the reference, `code` a body with
 * the narrowing, the replacement and the use. */
interface Place {
  name: string;
  ref: string;
  wrap: (f: Family, label: string, body: string, isAsync: boolean) => string;
}

export const PLACES: Place[] = [
  {
    name: "local",
    ref: "x",
    wrap: (f, label, body, a) => `${a ? "async " : ""}function ${label}()${a ? ": Promise<void>" : ": void"} { let x: ${f.T} = ${f.first}; const else_: ${f.T} = ${f.first}; let same: ${f.T} = x; const put = (): void => { x = ${f.second}; same = x; }; ${body} }`,
  },
  {
    name: "global",
    ref: "x",
    wrap: (f, label, body, a) => `${a ? "async " : ""}function ${label}()${a ? ": Promise<void>" : ": void"} { x = ${f.first}; same = x; const else_: ${f.T} = ${f.first}; const put = (): void => { x = ${f.second}; same = x; }; ${body} }`,
  },
  {
    name: "field",
    ref: "h.x",
    wrap: (f, label, body, a) => `${a ? "async " : ""}function ${label}()${a ? ": Promise<void>" : ": void"} { const h: { x: ${f.T} } = { x: ${f.first} }; const else_: ${f.T} = ${f.first}; let same: ${f.T} = h.x; const put = (): void => { h.x = ${f.second}; same = h.x; }; ${body} }`,
  },
  {
    name: "this",
    ref: "this.x",
    wrap: (f, label, body, a) => `class C_${label} { x: ${f.T} = ${f.first}; same: ${f.T} = this.x; put(): void { this.x = ${f.second}; this.same = this.x; } ${a ? "async go(): Promise<void>" : "go(): void"} { const else_: ${f.T} = ${f.first}; ${body.replace(/\bput\(\)/g, "this.put()").replace(/\bsame\b/g, "this.same")} } }
const ${label} = () => new C_${label}().go();`,
  },
];

/** How the value is replaced after the test narrowed it. */
export const WAYS: { name: string; code: string; isAsync: boolean }[] = [
  { name: "none", code: "", isAsync: false },
  { name: "call", code: "put();", isAsync: false },
  { name: "await", code: "const p = Promise.resolve().then(() => put()); await p;", isAsync: true },
];

/** A program of every use (or the one needing the narrowing) in `uses`. */
export function program(f: Family, place: Place, way: (typeof WAYS)[number], uses: readonly Use[]): string {
  const x = place.ref;
  const fns = uses.filter((u) => u.when?.(f, x) ?? true).map((u) => {
    const label = `f_${u.name.replace(/-/g, "_")}`;
    const body = `if (${f.narrow(x)}) { ${way.code} ${u.code(x, f)} } else { console.log("not narrowed"); }`;
    return { label, name: u.name, text: place.wrap(f, label, body, way.isAsync) };
  });
  const head = place.name === "global" ? `let x: ${f.T} = ${f.first}; let same: ${f.T} = x;\n` : "";
  const call = way.isAsync ? "await " : "";
  return `${f.decls}${head}${fns.map((fn) => fn.text).join("\n")}
async function main(): Promise<void> {
${fns.map((fn) => `  console.log("${fn.name}"); ${call}${fn.label}();`).join("\n")}
}
void main();
`;
}

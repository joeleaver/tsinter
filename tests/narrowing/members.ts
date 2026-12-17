/* A value replaced by another member of its union, under a check that could mistake the one for the other (GH #660).
 * TypeScript narrowed the value to `A` (`k: 'a'`), a call stores one whose `k` is something else, and the use goes by
 * what TypeScript derived from `A`: `TAB[t]` with `t: 'a'` is `TAB.a`. Each program prints the `k` it finds and what
 * the table has for it, so a check that looks at the layout of the value and not at its member prints the old
 * member's entry.
 *
 * A layout × a use × where the value lives. Every answer is Node's or a named stop: no row of the table is `wrong`. */
import type { Program } from "./cross.js";

interface Layout {
  /** `A`, `B` and whatever the second value needs */
  decl: string;
  first: string;
  second: string;
  /** the narrowing test, of `{x}` */
  test?: string;
  /** the discriminant and the key of the table the first value has */
  disc?: string;
  key?: string;
}

const SHARED = "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number };";

/** How the second value's layout relates to `A`'s. */
export const LAYOUTS: Readonly<Record<string, Layout>> = {
  // Both members have one layout.
  shared: { decl: SHARED, first: "{ k: 'a', n: 1 }", second: "{ k: 'b', n: 2 }" },
  three: {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number } | { k: 'c'; n: number; z: string };",
    first: "{ k: 'a', n: 1 }",
    second: "{ k: 'b', n: 2 }",
  },
  num: { decl: "type A = { k: 1; n: number }; type B = { k: 2; n: number };", first: "{ k: 1, n: 1 }", second: "{ k: 2, n: 2 }", test: "{x}.k === 1", key: "1" },
  bool: {
    decl: "type A = { k: true; n: number }; type B = { k: false; n: number };",
    first: "{ k: true, n: 1 }",
    second: "{ k: false, n: 2 }",
    test: "{x}.k",
    disc: "(`${{x}.k}` as const)",
    key: "true",
  },
  // The test is of another member than the use.
  second: {
    decl: "type A = { j: 1; k: 'a'; n: number }; type B = { j: 2; k: 'b'; n: number };",
    first: "{ j: 1, k: 'a', n: 1 }",
    second: "{ j: 2, k: 'b', n: 2 }",
    test: "{x}.j === 1",
  },
  nested: {
    decl: "type A = { j: 1; i: { k: 'a' }; n: number }; type B = { j: 2; i: { k: 'b' }; n: number };",
    first: "{ j: 1, i: { k: 'a' }, n: 1 }",
    second: "{ j: 2, i: { k: 'b' }, n: 2 }",
    test: "{x}.j === 1",
    disc: "{x}.i.k",
  },
  // The second value has more fields than its member: it is stored with A's layout.
  wider: {
    decl: "type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number }; const V = { k: 'b' as const, n: 2, q: 3 };",
    first: "{ k: 'a', n: 1, q: 1 }",
    second: "V",
  },
  // The fields have one layout under other names: `n` is A's second and B's third.
  names: { decl: "type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; m: number; n: number };", first: "{ k: 'a', n: 1, q: 1 }", second: "{ k: 'b', m: 3, n: 2 }" },
  // It lacks an optional field of its member.
  optional: {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; m?: string }; const V: { k: 'b'; n: number } = { k: 'b', n: 2 };",
    first: "{ k: 'a', n: 1 }",
    second: "V",
  },
  // A checked dynamic value takes the first member whose layout fits.
  json: {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; q: number };",
    first: "{ k: 'a', n: 1 }",
    second: `JSON.parse('{"k":"b","n":2,"q":3}') as TT`,
  },
  // No member has this discriminant.
  "json-none": {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number; q: number };",
    first: "{ k: 'a', n: 1 }",
    second: `JSON.parse('{"k":"z","n":2,"q":3}') as TT`,
  },
  "json-missing": { decl: SHARED, first: "{ k: 'a', n: 1 }", second: `JSON.parse('{"n":2}') as TT` },
  // Two layouts, so only a member both have can be read of the second value.
  member: {
    decl: "type A = { k: 'a'; n: number; q: number }; type B = { k: 'b'; n: number; z: string };",
    first: "{ k: 'a', n: 1, q: 1 }",
    second: "{ k: 'b', n: 2, z: '' }",
  },
  // A third member lacks the field the use reads: replaced by one that has it, …
  lacks: {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number } | { k: 'c'; z: string };",
    first: "{ k: 'a', n: 1 }",
    second: "{ k: 'b', n: 2 }",
  },
  // … by itself, whose `z` is where A's `n` is, …
  "lacks-slot": {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number } | { k: 'c'; z: number };",
    first: "{ k: 'a', n: 1 }",
    second: "{ k: 'c', z: 7 }",
  },
  // … and by itself with an `n` of its own, so stored with A's layout.
  "lacks-wider": {
    decl: "type A = { k: 'a'; n: number }; type B = { k: 'b'; n: number } | { k: 'c' }; const V = { k: 'c' as const, n: 9 };",
    first: "{ k: 'a', n: 1 }",
    second: "V",
  },
  // The field the use reads is optional, and the third member's `z` is where it would be.
  "lacks-optional": {
    decl: "type A = { k: 'a'; n?: number }; type B = { k: 'b'; n?: number } | { k: 'c'; z?: number };",
    first: "{ k: 'a', n: 1 }",
    second: "{ k: 'c', z: 7 }",
  },
  "optional-n": {
    decl: "type A = { k: 'a'; n?: number }; type B = { k: 'b'; n?: number };",
    first: "{ k: 'a', n: 1 }",
    second: "{ k: 'b' }",
  },
  class: {
    decl: "class A { readonly k = 'a' as const; n = 1; } class B { readonly k = 'b' as const; n = 2; }",
    first: "new A()",
    second: "new B()",
  },
  // Nothing at run time tells these members apart.
  list: {
    decl: "type A = { j: 1 | 3; l: 'a'[]; n: number }; type B = { j: 2 | 3; l: 'b'[]; n: number };",
    first: "{ j: 1, l: ['a'], n: 1 }",
    second: "{ j: 3, l: ['b'], n: 2 }",
    test: "{x}.j === 1",
    disc: "{x}.l[0]!",
  },
};

/** `x` is the value; `K(e)` the discriminant of the expression `e`; `TAKE` a function of an `A`. A use with `IF` or
 * `PUT` narrows the value and runs the writer itself, in a closure: TypeScript keeps no narrowing from outside it. */
export const MEMBER_USES: Readonly<Record<string, string>> = {
  arg: "TAKE(x);",
  "arg-gen": "TAKE(((v) => v)(x)); const g = <Q>(v: Q): Q => v; TAKE(g(x));",
  "arg-rest": "TAKEALL(x);",
  "arg-default": "const f = (v: A = IF(x, mk1() as A)): void => TAKE(v); f();",
  "arg-T": "const f = (v: TT): void => console.log(K(v), v.n); f(x);",
  method: "new R(mk1() as A).go(x);",
  new: "TAKE(new R(x).v);",
  ret: "const f = (): A => IF(x, mk1() as A); TAKE(f());",
  "ret-inf": "const f = () => IF(x, mk1() as A); TAKE(f());",
  "ret-stmt": "const f = (): A => { if (TEST) { PUT return x; } return mk1() as A; }; TAKE(f());",
  async: "const f = async (): Promise<A> => { if (TEST) { PUT return x; } return mk1() as A; }; void f().then((v) => TAKE(v));",
  await: "const f = async (): Promise<void> => { if (TEST) { await null; PUT TAKE(x); } }; void f();",
  yield: "const f = function* (): Generator<A> { if (TEST) { PUT yield x; } }; for (const v of f()) TAKE(v);",
  closure: "const c = x; const f = (): void => TAKE(c); f();",
  assign: "let c: A = mk1() as A; c = x; TAKE(c);",
  "assign-val": "let c: TT = mk1(); const z = (c = x); TAKE(z);",
  copy: "const c = x; TAKE(c);",
  "copy-T": "const c: TT = x; console.log(K(c), c.n);",
  "copy-T-arg": "const c: TT = x; TAKE(c);",
  "copy-key": "const c = x; const t = K(c); console.log(t, TAB[t]);",
  "copy-log": "const c = x; const t = K(c); console.log(t, c.n);",
  "let-copy": "let c = x; TAKE(c); c = x; TAKE(c);",
  key: "const t = K(x); console.log(t, TAB[t]);",
  "key-direct": "console.log(TAB[K(x)]);",
  // Every member's key has an entry, so nothing about the answer is false.
  "key-all": "console.log(ALL[K(x)]);",
  "key-all-copy": "const t = K(x); console.log(ALL[t]);",
  "key-fn": "const f = <Q extends keyof typeof TAB>(q: Q): (typeof TAB)[Q] => TAB[q]; console.log(f(K(x)));",
  "key-in": "const t = K(x); console.log({ [t]: 1 });",
  read: "console.log(K(x));",
  "read-n": "console.log(x.n);",
  "read-str": "const t: string | number = K(x); console.log(t);",
  concat: "console.log('k' + K(x));",
  tmpl: "console.log(`k${K(x)}`);",
  element: "const t = x['n']; console.log(t);",
  destr: "const { n, ...r } = x; console.log(n, r);",
  write: "x.n = 7; console.log(x.n);",
  "cond-eq": "if (K(x) === FIRST) console.log('same'); else console.log('other');",
  "cond-ne": "console.log(K(x) !== FIRST);",
  "cond-bool": "console.log(x ? 't' : 'f', K(x) ? 't' : 'f');",
  "tern-val": "const c = Date.now() > 1 ? x : (mk1() as A); TAKE(c);",
  or: "const c = x || (mk1() as A); TAKE(c);",
  and: "const c = Date.now() > 1 && x; if (c) TAKE(c);",
  switch: "switch (K(x)) { case FIRST: console.log('first'); break; default: console.log('other'); }",
  "switch-in": "switch (K(x)) { case FIRST: TAKE(x); break; default: console.log('other'); }",
  retest: "if (TEST) TAKE(x); else console.log('other');",
  cast: "TAKE(x as A);",
  nonnull: "TAKE(x!);",
  satisfies: "TAKE(x satisfies A);",
  comma: "TAKE((void 0, x));",
  array: "const l = [x]; TAKE(l[0]!);",
  "array-A": "const l: A[] = []; l.push(x); TAKE(l[0]!);",
  "array-T": "const l: TT[] = [x]; console.log(K(l[0]!));",
  "array-cb": "[x].forEach((v) => TAKE(v));",
  "map-cb": "TAKE([1].map(() => IF(x, mk1() as A))[0]!);",
  tuple: "const l: [A, number] = [x, 1]; TAKE(l[0]);",
  set: "for (const v of new Set([x])) TAKE(v);",
  map: "const l = new Map<string, A>(); l.set('q', x); TAKE(l.get('q')!);",
  obj: "const o2 = { v: x }; TAKE(o2.v);",
  "obj-A": "const o2: { v: A } = { v: x }; TAKE(o2.v);",
  "obj-set": "const o2: { v: A } = { v: mk1() as A }; o2.v = x; TAKE(o2.v);",
  "obj-T": "const o2: { v: TT } = { v: x }; console.log(K(o2.v));",
  spread: "const c = { ...x }; TAKE(c);",
  optional: "const t = x?.n; console.log(t);",
  "optional-arg": "const f: ((v: A) => void) | undefined = Date.now() > 1 ? TAKE : undefined; f?.(x);",
  log: "console.log(x);",
  json: "console.log(JSON.stringify(x));",
  "type-of": "console.log(typeof x, typeof K(x));",
  twice: "TAKE(x); put(); TAKE(x);",
};

/** Where the value lives: the declarations, the reference, and the program around the body `{ … }`. */
const PLACES: Readonly<Record<string, { path: string; wrap(body: string, first: string, second: string): string }>> = {
  top: { path: "s", wrap: (b, f, v) => `let s: TT = ${f} as TT; const put = (): void => { s = ${v}; };\n${b}` },
  fn: { path: "s", wrap: (b, f, v) => `let s: TT = ${f} as TT; const put = (): void => { s = ${v}; };\nfunction go(): void { ${b} }\ngo();` },
  local: { path: "s", wrap: (b, f, v) => `function go(): void { let s: TT = ${f} as TT; const put = (): void => { s = ${v}; };\n${b} }\ngo();` },
  param: { path: "s", wrap: (b, f, v) => `function go(s: TT): void { const put = (): void => { s = ${v}; };\n${b} }\ngo(${f} as TT);` },
  this: {
    path: "this.s",
    wrap: (b, f, v) => `class W { s: TT = ${f} as TT; go(): void { const put = (): void => { this.s = ${v}; };\n${b} } }\nnew W().go();`,
  },
  chain: {
    path: "o.i.s",
    wrap: (b, f, v) => `const o: { i: { s: TT } } = { i: { s: ${f} as TT } }; const put = (): void => { o.i.s = ${v}; };\n${b}`,
  },
};

/** The calls that may replace the value: one that does, and one that could and does not. */
const WRITERS = { call: "put();", natural: "if (Date.now() < 1) put();" } as const;

export function memberProgram(layout: string, use: string, place: string, writer: keyof typeof WRITERS): Program {
  const l = LAYOUTS[layout]!;
  const at = PLACES[place]!;
  const key = l.key ?? "a";
  const disc = l.disc ?? "{x}.k";
  const k = (e: string): string => disc.replaceAll("{x}", e);
  const first = /^[a-z]$/.test(key) || layout === "bool" ? `'${key}'` : key;
  const test = (l.test ?? "{x}.k === 'a'").replaceAll("{x}", "x");
  const code = MEMBER_USES[use]!
    .replace(/IF\(x, (.*? as A)\)/g, (_, e: string) => `(TEST && PUTV ? x : (${e}))`)
    .replaceAll("PUTV", () => (writer === "call" ? "(put(), true)" : "((Date.now() < 1 && put()), true)"))
    .replaceAll("PUT", () => WRITERS[writer])
    .replaceAll("TEST", () => test)
    .replaceAll("FIRST", () => first)
    .replace(/K\(([^()]*)\)/g, (_, e: string) => k(e));
  const path = (t: string): string => t.replace(/(?<![\w'.])x\b(?!:)/g, () => at.path).replaceAll("...x", `...${at.path}`);
  const own = /\bPUT\b|\bIF\(/.test(MEMBER_USES[use]!);
  const body = path(own ? code : `if (${test}) { ${WRITERS[writer]} ${code} }`);
  return {
    name: [layout, use, place, writer].join("|"),
    source:
      `${l.decl}\ntype TT = A | B; const TAB = { ${/^\w$/.test(key) ? key : `'${key}'`}: 1 }; const mk1 = (): TT => (${l.first});\n` +
      `const TAKE = (o: A): void => { const t = ${k("o")}; console.log(t, TAB[t]); };\n` +
      "function TAKEALL(...v: A[]): void { TAKE(v[0]!); } class R { constructor(readonly v: A) {} go(v: A): void { TAKE(v); } }\n" +
      "const ALL = { a: 'A', b: 'B', c: 'C', 1: 'one', 2: 'two', true: 'yes', false: 'no' };\n" +
      `${at.wrap(body, l.first, l.second)}\n`,
  };
}

/** Every layout and use on a module variable; every layout and place, and every use and place, on fewer of the rest;
 * and the same with a call that leaves the value alone, which a check must not stop. */
export function memberPrograms(): Program[] {
  const out = new Map<string, Program>();
  const add = (layout: string, use: string, place: string): void => {
    for (const writer of ["call", "natural"] as const) {
      const p = memberProgram(layout, use, place, writer);
      out.set(p.name, p);
    }
  };
  for (const layout of Object.keys(LAYOUTS)) {
    for (const use of Object.keys(MEMBER_USES)) add(layout, use, "top");
    for (const place of Object.keys(PLACES)) for (const use of ["arg", "key", "copy", "read"]) add(layout, use, place);
  }
  for (const use of Object.keys(MEMBER_USES)) {
    for (const place of Object.keys(PLACES)) for (const layout of ["shared", "wider", "member"]) add(layout, use, place);
  }
  return [...out.values()];
}

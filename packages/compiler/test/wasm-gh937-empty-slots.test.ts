/* GH #937: what a `let` holding nothing answers, for every kind of slot. A
 * declaration without a value writes its slot's undefined, so an operation
 * that met the last turn's value before now meets an empty slot. */
import { type Row, rowsAsNode } from "./gh937-rows.js";

/** Each kind: its type, the value of turn 0, another value to compare with,
 * and the uses the compiler refuses for the kind. */
const KINDS: readonly (readonly [string, string, string, string, string?])[] = [
  ["number", "number", "1", "2"],
  ["boolean", "boolean", "true", "false"],
  ["string", "string", '"a"', '"b"'],
  ["record", "{ a: number }", "{ a: 1 }", "{ a: 2 }"],
  ["class", "C", "new C()", "new C()", "text plus"],
  ["array", "number[]", "[1]", "[2]"],
  ["tuple", "[string, number]", '["a", 1]', '["b", 2]', "text plus"],
  ["function", "() => string", '() => "f"', '() => "g"', "truth text plus printNested"],
  ["union", "string | number", '"a"', "3"],
  ["bigint", "bigint", "5n", "6n"],
  ["symbol", "symbol", 'Symbol("q")', 'Symbol("r")', "text plus"],
  ["map", "Map<string, number>", 'new Map([["a", 1]])', 'new Map([["b", 1]])', "text plus printNested find unknown"],
  ["set", "Set<number>", "new Set([1])", "new Set([2])", "text plus printNested find unknown"],
  ["regexp", "RegExp", "/a/", "/b/", "typeof text plus objectIs"],
  ["error", "Error", 'new Error("m")', 'new Error("n")'],
  ["weakmap", "WeakMap<object, number>", "new WeakMap()", "new WeakMap()", "text plus printNested find unknown"],
  ["generator", "Generator<number>", "gen()", "gen()", "compare print text plus printNested setKey mapKey find widen coalesce objectIs pass unknown"],
  ["arraybuffer", "ArrayBuffer", "new ArrayBuffer(2)", "new ArrayBuffer(1)", "typeof objectIs unknown"],
  ["bytes", "Uint8Array", "new Uint8Array(2)", "new Uint8Array(1)", "print text plus printNested"],
  ["floats", "Float64Array", "new Float64Array(2)", "new Float64Array(1)", "print text plus printNested"],
  ["buffer", "Buffer", 'Buffer.from("ab")', 'Buffer.from("c")', "print text plus printNested"],
];

/** What each kind goes through: `x` is the declaration under test, `y` the
 * other value, `i` the turn. Prints of a value skip turn 0, whose text is
 * not this issue's. */
const USES: Readonly<Record<string, string>> = {
  compare: "console.log(i, x === y, x !== y, y === x, x === x);",
  truth: "console.log(i, x === undefined, x == null, x != null, !x, x ? 1 : 2);",
  typeof: "console.log(i, typeof x);",
  print: "if (i) console.log(i, x);",
  printNested: "if (i) console.log(i, [x], { f: x });",
  text: "if (i) console.log(i, `${x}`, String(x));",
  plus: 'if (i) console.log(i, "p" + x);',
  setKey: "console.log(i, new Set([y]).has(x), new Set([x]).has(x), new Set([x, y, x]).size);",
  mapKey: "const m = new Map([[y, 1]]); console.log(i, m.get(x), m.has(x)); m.set(x, 2); console.log(m.get(x), m.size, m.delete(x), m.size);",
  find: "console.log(i, [y].includes(x), [y].indexOf(x), [x].includes(x), [x].indexOf(x));",
  widen: "const w: T | undefined = x; const v: T | null = x; console.log(i, w === undefined, w === null, v === null, w === y);",
  coalesce: "const r = x ?? y; console.log(i, r === y); x ??= y; console.log(x === y);",
  objectIs: "console.log(i, Object.is(x, y), Object.is(x, undefined));",
  pass: "const g = (z: T): T => z; const r = g(x); console.log(i, r === undefined, r === y);",
  unknown: "const z: unknown = x; console.log(i, z === undefined, typeof z, z === y); if (i) console.log(z);",
  resolve: "Promise.resolve(x).then((q) => console.log(i, q === undefined));",
};

function kindRow([kind, type, first, other, refused = ""]: (typeof KINDS)[number], n: number): Row {
  const lacks = refused.split(" ");
  const uses = Object.entries(USES).filter(([use]) => !lacks.includes(use)).map(([use, body]) =>
    `function ${use}_(): void { const y = (${other}) as T; for (const i of two) { let x!: T; if (i === 0) x = ${first}; ${body} } }
console.log("${use}"); ${use}_();`);
  return {
    id: `GH937-K${String(n + 1).padStart(2, "0")} ${kind}`,
    src: `const two = [0, 1]; class C { v = 1; } function* gen(): Generator<number> { yield 1; }
type T = ${type};
${uses.join("\n")}
console.log(typeof C, typeof gen);`,
  };
}

const ROWS: Row[] = [
  ...KINDS.map(kindRow),
  {
    id: "GH937-20 bigint operators",
    src: `const two = [0, 1];
for (const i of two) { let b!: bigint; if (i === 0) b = 5n; console.log(i, b === 6n, b !== 6n, 6n === b, b == 6n, b > 1n, b < 9n, b >= 5n, 1n <= b); }
for (const i of two) { let b!: bigint; if (i === 0) b = 5n; console.log(i, b > 1, b < 9, 1 >= b); }
for (const i of two) { let b!: bigint | null; if (i === 0) b = 5n; console.log(i, b === 6n, b !== 6n, 6n === b, b === null); }
for (const i of two) { let o!: { a: bigint }; if (i === 0) o = { a: 5n }; console.log(i, o?.a === 6n, o?.a > 1n); }
for (const i of two) { let b!: bigint; if (i === 0) b = 5n; console.log(i, new Set([1n]).has(b), new Map([[1n, "v"]]).get(b), [b, 7n].join("-"), "p" + b, b + "s", \`\${b}\`); }`,
  },
  {
    id: "GH937-21 a symbol's method and a Set of an array holding nothing",
    src: `const two = [0, 1];
for (const i of two) { let y!: symbol; if (i === 0) y = Symbol("y"); try { console.log(y.toString()); } catch (e) { console.log((e as Error).name, (e as Error).message); } }
for (const i of two) { let y!: symbol; if (i === 0) y = Symbol("y"); const a = [y, y]; console.log(new Set(a), new Set(a).size, new Map([[y, 1]])); }
for (const i of two) { let y!: symbol; if (i === 0) y = Symbol("y"); console.log("%s", y, y?.description); }`,
  },
  {
    id: "GH937-22 across an await",
    src: `const two = [0, 1];
async function main(): Promise<void> {
  for (const i of two) {
    let s!: string, o!: { a: number }, b!: bigint, e!: Error, m!: Map<string, number>, f!: () => number;
    if (i === 0) { s = "a"; o = { a: 1 }; b = 1n; e = new Error("m"); m = new Map(); f = () => 1; }
    await null;
    console.log(i, s, o, b, b === 1n, e?.message, m, f?.());
  }
  for (const i of two) { let p: Promise<string> | undefined; if (i === 0) p = Promise.resolve("p"); console.log(await p); }
}
main();`,
  },
  {
    id: "GH937-23 a function assigned after its declaration keeps its name and length",
    src: `type F = (a: number, b?: number) => number;
function viaParam(q: F): void { const p: any = q; console.log(p.length); }
for (const i of [0, 1]) {
  let g!: F; g = (a, b = 2) => a + b;
  const v: any = g; console.log(i, v.length, v.name);
  let h!: F; h = (a, b = 3) => a * b; viaParam(h);
}`,
  },
];

rowsAsNode("GH #937: an empty slot answers as undefined", ROWS);

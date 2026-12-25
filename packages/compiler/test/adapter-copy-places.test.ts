/* GH #1055 (SEMANTICS.md S125 (Q)): every place the source can put a value
 * that an adapter would copy, against source-reads.ts. A place counts as a
 * stop unless its line here names the values it only reads; and every syntax
 * kind, binary operator and array method there is must have a line, so new
 * syntax or a new method fails here until someone answers for it. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Copied } from "../src/frontend/lowering/adapter-copies.js";
import { type FunctionNode, SourceNames, SourceReads } from "../src/frontend/lowering/source-reads.js";
import { withSourceWorld } from "../src/frontend/world/source-world.js";
import * as ts from "../src/frontend/ts7/adapter.js";
import { options7 } from "./ts7/harness.js";

const ARRAY: Copied = { kind: "array" };
const RECORD: Copied = { kind: "record", fields: new Map<string, Copied | null>([["n", null], ["inc", ARRAY]]) };

/** The values a place is tried with. */
const VALUES = {
  A: "an array argument, by its name and as a record's field",
  R: "a record argument",
  F: "a fresh record result, at once and held in a constant",
  N: "a record result something else may hold, at once",
  M: "an array result something else may hold, at once",
} as const;
type Value = keyof typeof VALUES;

/** Each place, `X` being the value → the values only read there. */
const PLACES: Record<string, string> = {
  // Nothing of the value is used, or whether there is one.
  "X;": "ARFNM",
  "if (X) g();": "ARFNM",
  "g(!X);": "ARFNM",
  "g(X ? 1 : 2);": "ARFNM",
  "g(X && 1);": "ARFNM",
  "g(X === undefined);": "ARFNM",
  "g(null != X);": "ARFNM",
  // A part that is not copied.
  "g(X.n);": "RFN",
  "g((X).n);": "RFN",
  "g(X!.n);": "RFN",
  "g(X?.n);": "RFN",
  "g((X ?? other).n);": "RFN",
  "g((X || other).n);": "RFN",
  "g((other ? X : null)?.n);": "RFN",
  "g((other && X).n);": "RFN",
  "g(X.inc.length);": "RFN",
  "g(X.length);": "AM",
  "g(X[0]);": "A",
  "const { n } = X; g(n);": "RF",
  "const { n: m = 1, inc: [a] } = X; g(m, a);": "RF",
  "const [a, ...b] = X; g(a, b);": "A",
  "for (const a of X) g(a);": "A",
  // A new array of the same elements, or the elements one by one.
  "g([...X]);": "A",
  "g(...X);": "A",
  "new G(...X);": "A",
  // A name, followed on.
  "let a = X;": "ARF",
  "const a = X; { const b = a; }": "ARF",
  // The static block runs where it stands; an argument's is a class's code.
  "class C { static { X; } }": "FNM",

  // Handed on, kept, compared, listed, printed, written: stops.
  "a = X;": "", "var a = X;": "", "using a = X;": "", "const a = X; g(a);": "", "let a = X; a = other;": "", "const a = X; g({ a });": "",
  "const { zzz } = X;": "", "const { n, ...rest } = X;": "", 'const { ["n"]: m } = X;': "", "const { inc } = X; g(inc);": "",
  "const { a = X } = other;": "", "({ a = X } = other);": "", "({ a: X.n } = other);": "", "({ ...X.n } = other);": "", "[X.n] = other;": "", "[X[0]] = other;": "", "({ n: a } = X);": "", "[a] = X;": "",
  "g(X);": "", "new G(X);": "", "X();": "", "new X();": "", "X.n();": "", "(X.n)();": "", "(X.n as any)();": "", "new X.n();": "", "X[0]();": "", "X[0]!();": "", "import(X);": "",
  "X`t`;": "", "X.n`t`;": "", "X[0]`t`;": "", "g`${X}`;": "", "`${X}`;": "",
  "[X];": "", "({ a: X });": "", "({ [X]: 1 });": "", "({ ...X });": "", "[[X]];": "", "({ get a() { return X; } });": "",
  "return X;": "", "throw X;": "", "switch (X) {}": "", "switch (1) { case X: }": "", "while (X) break;": "", "do {} while (X);": "", "for (X; ;) break;": "", "for (; X;) break;": "",
  "for (const a in X) g(a);": "", "for (X.n of other) g();": "", "for (X.n in other) g();": "", "for (X[0] of other) g();": "",
  "async function h() { for await (const a of X) g(a); }": "", "async function h() { await X; }": "", "function* h() { yield X; }": "", "function* h() { yield* X; }": "",
  "typeof X;": "", "void X;": "", "delete X;": "", "X++;": "", "++X;": "", "X[other];": "", "delete X.n;": "", "delete X[0];": "", "-X;": "", "~X;": "", "X.n++;": "", "--X.n;": "", "X[0]++;": "", "X.length = 0;": "", "X.n = 1;": "", "X.n ??= 1;": "", "X.inc[0] = 1;": "", "X.inc.length = 0;": "",
  "g(X as T);": "", "(X as T).n;": "", "(<T>X).n;": "", "(X satisfies T).n;": "", "g((X, 1));": "", "g((1, X));": "", "g(1 && X);": "", "g(X ?? 1);": "", "g(1 ? X : 2);": "", "g(X!);": "", "g((X));": "",
  'X["n"];': "", "other[X];": "", "X.zzz;": "", "X.inc;": "RFN", "g(X.inc);": "", "X.toString();": "", "X.hasOwnProperty;": "",
  "() => X;": "", "() => { return X; };": "", "function h(a = X) {}": "", "class C { a = X; }": "", "class C { [X] = 1; }": "", "class C extends X {}": "", "(class extends X {});": "", "class C { static a = X; }": "", "@X class C {}": "", "enum E { A = X }": "",
};

/** Kinds no value stands directly under, and why. */
const NEVER: Record<string, readonly string[]> = {
  "a name or a list of names": ["QualifiedName", "ObjectBindingPattern", "ArrayBindingPattern", "NamespaceImport", "NamedImports", "ImportSpecifier", "ImportClause", "NamedExports", "NamespaceExport", "ExportSpecifier"],
  "a type, or a member of one": ["TypeParameter", "PropertySignature", "MethodSignature", "CallSignature", "ConstructSignature", "IndexSignature", "InterfaceDeclaration", "TypeAliasDeclaration"],
  "holds its body or its parameters": ["MethodDeclaration", "Constructor", "GetAccessor", "SetAccessor", "FunctionExpression", "FunctionDeclaration", "ClassStaticBlockDeclaration", "ClassExpression", "ClassDeclaration", "EnumDeclaration", "CatchClause", "HeritageClause", "ObjectLiteralExpression", "TemplateExpression"],
  "holds statements": ["Block", "ModuleBlock", "ModuleDeclaration", "CaseBlock", "DefaultClause", "LabeledStatement", "TryStatement", "VariableStatement", "VariableDeclarationList"],
  "holds nothing": ["OmittedExpression", "SemicolonClassElement", "EmptyStatement", "ContinueStatement", "BreakStatement", "DebuggerStatement", "MetaProperty", "MissingDeclaration", "SyntheticExpression"],
  "only at a file's top level, where neither a parameter nor a constant that is followed is exported": ["ExportAssignment", "ExportDeclaration", "ImportEqualsDeclaration", "ImportDeclaration", "ExternalModuleReference", "NamespaceExportDeclaration", "ImportAttributes", "ImportAttribute"],
  "not in a module": ["WithStatement"],
  "JSX, which does not compile": ["JsxElement", "JsxSelfClosingElement", "JsxOpeningElement", "JsxClosingElement", "JsxFragment", "JsxOpeningFragment", "JsxClosingFragment", "JsxAttribute", "JsxAttributes", "JsxSpreadAttribute", "JsxExpression", "JsxNamespacedName"],
};

/** Binary operators → the same; `X` on either side of `other`. */
const OPERATORS: Record<string, string> = {
  LessThanToken: "<", LessThanEqualsToken: "<=", GreaterThanToken: ">", GreaterThanEqualsToken: ">=",
  EqualsEqualsToken: "==", ExclamationEqualsToken: "!=", EqualsEqualsEqualsToken: "===", ExclamationEqualsEqualsToken: "!==",
  PlusToken: "+", MinusToken: "-", AsteriskToken: "*", AsteriskAsteriskToken: "**", SlashToken: "/", PercentToken: "%",
  LessThanLessThanToken: "<<", GreaterThanGreaterThanToken: ">>", GreaterThanGreaterThanGreaterThanToken: ">>>",
  AmpersandToken: "&", BarToken: "|", CaretToken: "^", InKeyword: "in", InstanceOfKeyword: "instanceof", CommaToken: ",",
  AmpersandAmpersandToken: "&&", BarBarToken: "||", QuestionQuestionToken: "??",
  EqualsToken: "=", PlusEqualsToken: "+=", MinusEqualsToken: "-=", AsteriskEqualsToken: "*=", AsteriskAsteriskEqualsToken: "**=", SlashEqualsToken: "/=", PercentEqualsToken: "%=",
  LessThanLessThanEqualsToken: "<<=", GreaterThanGreaterThanEqualsToken: ">>=", GreaterThanGreaterThanGreaterThanEqualsToken: ">>>=",
  AmpersandEqualsToken: "&=", BarEqualsToken: "|=", CaretEqualsToken: "^=", BarBarEqualsToken: "||=", AmpersandAmpersandEqualsToken: "&&=", QuestionQuestionEqualsToken: "??=",
};
/** Tokens between the operators that join no two expressions. */
const NO_OPERATORS = ["EqualsGreaterThanToken", "PlusPlusToken", "MinusMinusToken", "ExclamationToken", "TildeToken", "QuestionToken", "ColonToken", "AtToken", "BacktickToken", "HashToken"];

/** The array methods that only read → how many arguments a callback gets
 * before the array itself; 0: no callback. */
const METHODS: Record<string, number> = {
  at: 0, includes: 0, indexOf: 0, lastIndexOf: 0, join: 0, slice: 0,
  map: 2, filter: 2, forEach: 2, some: 2, every: 2, find: 2, findIndex: 2, findLast: 2, findLastIndex: 2, flatMap: 2,
  reduce: 3, reduceRight: 3,
};

/** A name that may hold either of two parts, for the test of that. */
const EITHER = "const both = other ? p.a : p.b; ";
/** The same as RECORD, but for which field is copied. */
const FLIPPED: Copied = { kind: "record", fields: new Map<string, Copied | null>([["n", ARRAY], ["inc", null]]) };
const pairOf = (a: Copied, b: Copied): Copied => ({ kind: "record", fields: new Map([["a", a], ["b", b], ["c", a]]) });
/** Ways one name gets two or more of the parts `a`, `b` and `c` (as `a`) of
 * `p`; `both.n` is copied in `b` only. */
const CHOICES: readonly string[] = [
  "const both = other ? p.a : p.b;", "const both = other ? p.b : p.a;", "const both = p.a ?? p.b;", "const both = p.b ?? p.a;", "const both = p.a || p.b;", "const both = (other && p.a) || p.b;",
  "const both = other ? p.a : other ? p.c : p.b;", "const both = p.a ?? p.c ?? p.b;", "const one = other ? p.a : p.b; const both = one;", "const { a, b } = p; let both = other ? a : b;",
];
const USES: Record<string, boolean> = {
  "g(both.n.length, both.inc.length);": true, "const { n } = both; g(n.length);": true, "for (const x of both.n) g(x);": true,
  "g(both.n);": false, "return both.n;": false, "both.n.push(1);": false, "const { n } = both; g(n);": false, "const { n: [...x], inc } = both; g(x, inc);": false, "g(() => both.n.length);": false,
};
const choices = CHOICES.flatMap((choice) => Object.entries(USES).map(([use, read]) => ({ body: `${choice} ${use}`, read })));

interface Case { place: string; reads: string }
const cases: Case[] = Object.entries(PLACES).map(([place, reads]) => ({ place, reads }));
for (const op of Object.values(OPERATORS)) {
  cases.push({ place: `g(X ${op} other);`, reads: op === "&&" ? "ARFNM" : "" }, { place: `g(other ${op} X);`, reads: "" });
}
for (const m of Object.getOwnPropertyNames(Array.prototype)) {
  if (m === "length") continue;
  cases.push({ place: `g(X.${m});`, reads: "" }, { place: `g(X.${m}(two));`, reads: Object.hasOwn(METHODS, m) ? "A" : "" });
  const most = Object.hasOwn(METHODS, m) ? METHODS[m]! : 0;
  if (most === 0) continue;
  const params = ["a", "b", "c", "d"].slice(0, most + 1).join(", ");
  for (const callback of [`(${params}) => 0`, "(...a) => 0", "function () { g(arguments); }", "() => g(X)", "all", "rest", "unknown", "g()", "async () => { X.length; }", "() => () => X.length", "function f() { g(f, X.length); }"]) {
    cases.push({ place: `X.${m}(${callback});`, reads: "" });
  }
  cases.push({ place: `X.${m}((a) => X.length);`, reads: "A" });
}

const host = new ts.Ts7Host();
let program: ts.Ts7Program | undefined;
afterAll(() => {
  program?.dispose();
  host.close();
});

const functions = new Map<string, FunctionNode>();
let reads: SourceReads;
/** The value's text → the name of the function that tries it. */
const tried: Record<Value, readonly string[]> = { A: ["p", "p.inc"], R: ["p"], F: ["call()", "s"], N: ["call()"], M: ["call()"] };
const nameOf = (i: number, text: string): string => `f${i}_${text.replace(/\W/g, "_")}`;

beforeAll(() => withSourceWorld(() => {
  const lines = [
    "declare const other: any; declare let a: any; declare const g: any; declare const G: any; declare const call: any; declare const unknown: any; type T = any;",
    "function two(x: any, y: any) { return 0; }",
    "function all(x: any, y: any, z: any, rest: any) { return rest ?? z; }",
    "const rest = (...x: any[]) => 0;",
  ];
  cases.forEach(({ place }, i) => {
    for (const text of new Set(Object.values(tried).flat())) {
      const body = place.replace(/\bX\b/g, text);
      lines.push(`function ${nameOf(i, text)}(p: any) { ${text === "s" ? "const s = call(); " : ""}${body}\n}`);
    }
    lines.push(`function ${nameOf(i, "both")}(p: any) { ${EITHER}${place.replace(/\bX\b/g, "both")}\n}`);
  });
  choices.forEach(({ body }, i) => lines.push(`function choice${i}(p: any) { ${body}\n}`));
  const main = join(mkdtempSync(join(tmpdir(), "copy-places-")), "main.ts");
  writeFileSync(main, lines.join("\n") + "\nexport {};\n");
  program = host.createProgram([main], options7());
  for (const s of program.getSourceFile(main)!.statements) {
    if (ts.isFunctionDeclaration(s)) functions.set(s.name!.text, s);
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) if (d.initializer !== undefined && ts.isArrowFunction(d.initializer)) functions.set((d.name as ts.Identifier).text, d.initializer);
    }
  }
  reads = new SourceReads(new SourceNames(), (id) => functions.get(id.text) ?? null, (e) => ts.isNumericLiteral(e));
}));

const callsIn = (fn: ts.Node): ts.CallExpression[] => {
  const out: ts.CallExpression[] = [];
  ts.walkPreorder(fn, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "call") out.push(n);
  });
  return out;
};

function readsAt(i: number, value: Value, text: string): boolean {
  const fn = functions.get(nameOf(i, text));
  if (fn === undefined) throw new Error(`did not parse: ${cases[i]!.place} with ${text}`);
  if (value === "R" || value === "A") return reads.parameter(fn, 0, text === "p.inc" || value === "R" ? RECORD : ARRAY);
  const calls = callsIn(fn);
  return calls.length > 0 && calls.every((c) => reads.result(c, value === "M" ? ARRAY : RECORD, value === "F"));
}

test("a place reads the values its line names, and no others", () => withSourceWorld(() => {
  const wrong: string[] = [];
  cases.forEach(({ place, reads: named }, i) => {
    for (const value of Object.keys(VALUES) as Value[]) {
      for (const text of tried[value]) {
        if (readsAt(i, value, text) !== named.includes(value)) wrong.push(`${place} [${value}, ${text}]`);
      }
    }
  });
  expect(wrong).toEqual([]);
}));

test("a result something else may hold is not held in a constant", () => withSourceWorld(() => {
  const held = cases.filter((_, i) => callsIn(functions.get(nameOf(i, "s"))!).some((c) => reads.result(c, RECORD, false)));
  expect(held).toEqual([]);
}));

test("a name that may hold two parts is only read where both are", () => withSourceWorld(() => {
  const wrong: string[] = [];
  let apart = 0;
  cases.forEach(({ place }, i) => {
    const fn = functions.get(nameOf(i, "both"))!;
    const read = (a: Copied, b: Copied): boolean => reads.parameter(fn, 0, pairOf(a, b));
    for (const [a, b] of [[RECORD, FLIPPED], [RECORD, ARRAY], [FLIPPED, ARRAY]] as const) {
      const [one, other] = [read(a, a), read(b, b)];
      if (one !== other) apart++;
      if (read(a, b) !== (one && other) || read(b, a) !== (one && other)) wrong.push(place);
    }
  });
  expect(wrong).toEqual([]);
  expect(apart).toBeGreaterThan(20);
}));

test("every way to give one name two parts follows both", () => withSourceWorld(() => {
  const wrong = choices.filter(({ read }, i) => reads.parameter(functions.get(`choice${i}`)!, 0, pairOf(RECORD, FLIPPED)) !== read);
  expect(wrong.map((c) => c.body)).toEqual([]);
}));

const K = ts.SyntaxKind as unknown as Record<string, number>;
/** The enum's own name for `k`, not the alias of a range's end. */
const kindName = (k: number): string => Object.keys(K).find((n) => K[n] === k && !/^(First|Last)[A-Z]/.test(n))!;

test("every syntax kind and binary operator has an answer", () => {
  const under = new Set<string>();
  const joined = new Set<string>();
  cases.forEach((_, i) => {
    const fn = functions.get(nameOf(i, "p"))!;
    ts.walkPreorder(fn, (n) => {
      if (ts.isIdentifier(n) && n.text === "p") under.add(kindName(n.parent.kind));
      if (ts.isBinaryExpression(n)) joined.add(kindName(n.operatorToken.kind));
    });
  });
  const never = new Set(Object.values(NEVER).flat());
  const open: string[] = [];
  for (let k = K["FirstNode"]!; k < K["SourceFile"]!; k++) {
    if (k >= K["FirstTypeNode"]! && k <= K["LastTypeNode"]!) continue;
    const name = kindName(k);
    if (under.has(name) === never.has(name)) open.push(name);
  }
  expect(open).toEqual([]);
  const tokens: string[] = [];
  for (let k = K["LessThanToken"]!; k <= K["LastBinaryOperator"]!; k++) tokens.push(kindName(k));
  expect(tokens.filter((t) => t !== "LessThanSlashToken" && joined.has(t) === NO_OPERATORS.includes(t))).toEqual([]);
  expect(Object.keys(OPERATORS).filter((t) => !joined.has(t))).toEqual([]);
});

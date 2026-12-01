/* The cross product of kinds, uses, places and writers (docs/design/narrowing-after-calls.md §7.1, §7.5): one program
 * per combination. Each narrows a variable, lets a writer run, and uses the variable. */
import { KINDS, type Kind } from "./kinds.js";
import { USES } from "./uses.js";

export interface Program {
  name: string;
  source: string;
}

/** Where the variable lives. `asg` is a local narrowed by an assignment, `live` a local of the function
 * itself, `top` a module variable narrowed by an assignment and used by the module's own statements. */
export type Place = "local" | "mod" | "this" | "asg" | "live" | "obj" | "chain" | "top";

export interface Job {
  kind: string;
  use: string;
  place: Place;
  writer: string;
  /** the writer could replace the value, but does not */
  natural?: boolean;
  /** the use's code, when it is not one of USES (slots.ts, writers.ts) */
  code?: string;
  /** declarations the writer needs, when it is not one of WRITERS (writers.ts) */
  writerDecl?: string;
  /** the writer's statement, when it is not one of WRITERS */
  writerCode?: string;
}

/** The statement that runs the writer. `loop` and `yield` shape the whole function instead. */
const WRITERS: Readonly<Record<string, string>> = {
  call: "put(); ",
  await: "await aput();",
  getter: "void trig.p;",
  setter: "trig.p = 1;",
  cb: "[1].forEach(() => put());",
  arg: "idf(put2());",
  alias: "ALIAS",
  new: "new Put();",
  tag: "tagf`z`;",
  conv: "void `${new Tz()}`;",
  iter: "for (const _ of itg()) break;",
  default: "dflt();",
  loop: "",
  yield: "",
};

const WRITER_DECLS: Readonly<Record<string, string>> = {
  new: "class Put { constructor() { put(); } }\n",
  conv: "class Tz { toString(): string { put(); return 'q'; } }\n",
  tag: "const tagf = (s: TemplateStringsArray): string => { put(); return ''; };\n",
  iter: "function* itg(): Generator<number> { put(); yield 1; }\n",
  default: "const dflt = (v: number = put2()): number => v;\n",
};

const PLACE_PATH: Partial<Record<Place, string>> = { this: "this.x", obj: "o.x", chain: "this.g.x" };
const CATCH = "catch (e) { console.log('threw', (e as Error).message); }\n";
const hole = (s: string, x: string): string => s.replaceAll("{x}", x);

/** The use's code for this kind, or null when the kind has no such use. */
function useBody(kindName: string, kind: Kind, use: string, code: string, place: Place): string | null {
  let body = code;
  const needs: [string, string | undefined][] = [
    ["COMc", kind.common],
    ["CCOM", kind.common],
    ["COM", kind.common],
    ["OWN", kind.own],
    ["METH", kind.method],
    ["EQV", kind.equal],
  ];
  for (const [token, text] of needs) {
    const at = new RegExp(`\\b${token}\\b`, "g");
    if (!at.test(body)) continue;
    if (text === undefined) return null;
    if (token === "CCOM") body = body.replaceAll(token, () => hole(text, "(c as any)"));
    else body = body.replace(at, () => hole(text, token === "COMc" ? "c" : "x"));
  }
  for (const i of [0, 1, 2]) {
    if (!body.includes(`OP${i}`)) continue;
    const op = kind.ops?.[i];
    if (op === undefined) return null;
    body = body.replaceAll(`OP${i}`, () => hole(op, "x"));
  }
  body = body.replaceAll("NARx", () => hole(kind.test, "x"));
  if (kindName === "arr-arr" && place !== "asg") return null; // narrowed by the assignment alone
  if (["key", "key-lit"].includes(use) && kindName !== "lit") return null;
  if (use === "getter" && !/^(sub|cls-null|cls-undef|unk-cls|any-cls)/.test(kindName)) return null;
  if (["forof", "arr-spread"].includes(use) && !kindName.includes("arr") && kindName !== "str-null") return null;
  const needsN = ["com-set", "com-inc", "destr", "rest", "in", "in-raw", "opt-com", "keys", "assign"];
  if (needsN.includes(use) && kind.common !== "{x}.n" && kind.own !== "{x}.n") return null;
  return body;
}

function header(kind: Kind): string {
  return (
    `${kind.decl}type TT = ${kind.type};\n` +
    `const mk1 = (): TT => (${kind.first}); const mk2 = (): TT => (${kind.second}); ` +
    "const flag = (): boolean => Date.now() > 1; const keep: TT = mk1(); const list: TT[] = []; " +
    "const opt = (flag() ? undefined : mk1()) as TT | undefined;\n" +
    `const SH = (v: TT): string => ${kind.show};\n` +
    "function idf<Q>(v: Q): Q { return v; } function pushf<Q>(l: Q[], v: Q): void { l.push(v); } " +
    "class H { v: TT; constructor(v: TT) { this.v = v; } } class G<Q> { v: Q; constructor(v: Q) { this.v = v; } }\n"
  );
}

/** A variable named `x` in the text, as a use in this place spells it. */
function atPlace(text: string, path: string): string {
  return text.replace(/(?<![\w'{"])(?<!(?<!\.\.)\.)x\b(?!:)/g, () => path);
}

/** The program for one combination, or null when there is none. */
export function program(job: Job): Program | null {
  const { place, writer } = job;
  const kind = KINDS[job.kind]!;
  const body = useBody(job.kind, kind, job.use, job.code ?? USES[job.use]!, place);
  if (body === null) return null;
  if (["new", "conv"].includes(writer) && place === "local") return null;
  if (writer === "alias" && PLACE_PATH[place] === undefined) return null;
  if (place === "asg" && writer !== "call" && job.writerCode === undefined) return null;
  if (place === "live" && ["yield", "await"].includes(writer)) return null;

  const test = hole(kind.test, "x");
  const head = header(kind);
  const put = job.natural ? "if (!flag()) x = mk2();" : "x = mk2();";
  const helpers =
    "const trig = { get p(): number { put(); return 1; }, set p(v: number) { put(); } }; " +
    "const put2 = (): number => { put(); return 1; }; const aput = async (): Promise<void> => { await null; put(); };\n" +
    (job.writerDecl ?? WRITER_DECLS[writer] ?? "");
  const inferred = body.includes("inf()")
    ? `const inf = () => { if (${test}) { put();  return x; } return keep; };\n`
    : "";
  const write = job.writerCode ?? WRITERS[writer]!;
  const inner =
    writer === "loop"
      ? `for (let i = 0; i < 2; i++) { if (i === 1) { ${body} } put(); }`
      : writer === "yield"
        ? `yield 1; ${body}`
        : `${write} ${body}`;
  const fn =
    writer === "await"
      ? "async function go(): Promise<void>"
      : writer === "yield"
        ? "function* go(): Generator<number, void>"
        : "function go(): void";
  const run =
    writer === "await"
      ? "go().catch((e) => console.log('threw', (e as Error).message));\n"
      : writer === "yield"
        ? `try { const g = go(); g.next(); put(); g.next(); } ${CATCH}`
        : `try { go(); } ${CATCH}`;
  const branch = (t: string, code: string): string => `{ if (${t}) { ${code} } else console.log('no'); }`;
  const name = [job.kind, job.use, place, writer].join("|") + (job.natural ? "|natural" : "");
  const local = `let x: TT = mk1(); const put = (): void => { ${put} };\n${helpers}${inferred}`;

  switch (place) {
    case "mod":
      return { name, source: `${head}${local}${fn} ${branch(test, inner)}\n${run}` };
    case "local":
      return { name, source: `${head}function outer(): void { ${local}${fn} ${branch(test, inner)}\n${run}}\nouter();\n` };
    case "asg": {
      const narrowed = job.kind === "arr-arr" ? "flag()" : test;
      const decls = `let x: TT = ${kind.first}; const put = (): void => { ${put} };\n${helpers}${inferred}`;
      const tail = branch(narrowed, inner).slice(2);
      return { name, source: `${head}function go(): void { ${decls}x = ${kind.first}; ${tail}\n${run}` };
    }
    case "live":
      return { name, source: `${head}function go(): void { ${local}x = mk1(); ${branch(test, inner).slice(2)}\n${run}` };
    case "top":
      return { name, source: `${head}${local}x = ${kind.first};\n${write}\n${body}\n` };
    default:
      return memberProgram(place, { name, head, helpers, inferred, test, fn, run, inner, branch, natural: job.natural });
  }
}

interface MemberParts {
  name: string;
  head: string;
  helpers: string;
  inferred: string;
  test: string;
  fn: string;
  run: string;
  inner: string;
  branch(test: string, code: string): string;
  natural: boolean | undefined;
}

/** The variable is a property: `this.x`, a module object's `o.x`, or `this.g.x`. */
function memberProgram(place: "this" | "obj" | "chain", p: MemberParts): Program | null {
  const path = PLACE_PATH[place]!;
  const owner = { this: "this", obj: "o", chain: "this.g" }[place];
  const inner = atPlace(p.inner.replaceAll("ALIAS", `const al = ${owner}; al.X = mk2();`), path).replaceAll("al.X", "al.x");
  const test = atPlace(p.test, path);
  if (place === "obj") {
    const source =
      `${p.head}const o: { x: TT } = { x: mk1() }; const put = (): void => { ${p.natural ? "if (!flag()) " : ""}o.x = mk2(); };\n` +
      `${p.helpers}${atPlace(p.inferred, path)}${p.fn} ${p.branch(test, inner)}\n${p.run}`;
    return { name: p.name, source };
  }
  const code = inner.replaceAll("inf()", "this.inf()");
  if (code.includes("function*")) return null; // a generator function has no `this` of its own here
  const receiver = place === "this" ? "w" : "w.g";
  const field = place === "this" ? "x: TT = mk1();" : "g = new Gx();";
  const method = p.fn
    .replace("async function go", "async go")
    .replace("function* go", "*go")
    .replace("function go", "go");
  const inferred = atPlace(p.inferred, path).replace("const inf = () =>", "inf()").trimEnd().replace(/;+$/, "");
  const source =
    p.head +
    (place === "chain" ? "class Gx { x: TT = mk1(); }\n" : "") +
    `const put = (): void => { ${p.natural ? "if (!flag()) " : ""}${receiver}.x = mk2(); };\n${p.helpers}` +
    `class W { ${field}\n${inferred}\n${method} ${p.branch(test, code)} }\nconst w: W = new W();\n` +
    p.run.replaceAll("go()", "w.go()");
  return { name: p.name, source };
}

const some = (jobs: Job[]): Program[] => jobs.map(program).filter((p) => p !== null);

const product = (kinds: string[], uses: string[], at: [Place, string][], natural = false): Job[] =>
  kinds.flatMap((kind) => uses.flatMap((use) => at.map(([place, writer]): Job => ({ kind, use, place, writer, natural }))));

/** Every kind and use at the four places, a call replacing the value. */
export function replacedPrograms(): Program[] {
  return some(product(Object.keys(KINDS), Object.keys(USES), (["local", "mod", "this", "asg"] as const).map((p) => [p, "call"])));
}

/** The same at two places, with a writer that could replace the value and does not. */
export function naturalPrograms(): Program[] {
  return some(product(Object.keys(KINDS), Object.keys(USES), [["this", "call"], ["asg", "call"]], true));
}

export const WRITER_KINDS = [
  "sub-same", "sub-other", "subnull-null", "cls-null", "num-null", "num-str",
  "rec-same", "rec-other", "cls-num", "lit", "bool", "unk-num",
];
const WRITER_USES = ["com", "own", "meth", "eq-null", "retest", "if", "log", "copy", "arg-T", "or-T", "spread"];

/** Every way of running the writer, for some kinds and uses. */
export function writerPrograms(): Program[] {
  const ways = ["await", "getter", "setter", "cb", "arg", "yield", "loop", "new", "tag", "conv", "iter", "default"];
  const at: [Place, string][] = [["live", "call"], ["obj", "call"], ["chain", "call"]];
  for (const place of ["local", "mod", "this"] as const) at.push(...ways.map((w): [Place, string] => [place, w]));
  for (const place of ["this", "obj", "chain"] as const) at.push([place, "alias"]);
  return some(product(WRITER_KINDS, WRITER_USES, at));
}

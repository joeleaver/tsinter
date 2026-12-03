/* The narrowing overlay's parts (unit N3 of
 * docs/design/narrowing-after-calls.md, src/frontend/overlay), pinned on
 * small programs:
 *
 *   translation  every original node of a syntax-rich file (JSDoc and a
 *                JavaScript file included) has one overlay counterpart of
 *                its kind, and back, with every rewritable read widened;
 *   facade       every public CheckerFacade method is classified as
 *                translated or passed, and overridden;
 *   positions    the two position maps invert each other;
 *   rewritable   each read the rewrite leaves alone, with its reason;
 *   put-back     the reads the checker needs narrowed keep it;
 *   derived      a type computed from a stale read is computed again from
 *                the declared type: an aliased tag, a destructured alias, a
 *                generic instantiation, a callback parameter, a closure. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import { CheckerFacade } from "../src/frontend/ts7/checker.js";
import { analyzeNarrowing } from "../src/frontend/narrowing/index.js";
import { isReferenceRead } from "../src/frontend/narrowing/stale-reads.js";
import { isDeclarationName } from "../src/frontend/narrowing/syntax.js";
import { buildOverlay } from "../src/frontend/overlay/index.js";
import { OverlayChecker, PASSED_METHODS, TRANSLATED_METHODS } from "../src/frontend/overlay/checker.js";
import { rewritableWhy, rewriteFile, toOriginalPos, toOverlayPos, type FileOverlay } from "../src/frontend/overlay/rewrite.js";
import { NodeTranslation } from "../src/frontend/overlay/translate.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";

const programs: ad.Ts7Program[] = [];
afterAll(() => {
  for (const p of programs) p.dispose();
});

/** A program of `files` (name → text) in a fresh directory. */
function load(files: Record<string, string>): { p: ad.Ts7Program; path: (name: string) => string } {
  const dir = mkdtempSync(join(tmpdir(), "overlay-"));
  const paths: string[] = [];
  for (const [name, text] of Object.entries(files)) {
    const f = join(dir, name);
    writeFileSync(f, text);
    paths.push(f);
  }
  const p = ad.createProgram([...paths, ambientDtsPath(), fallbackDtsPath()], options7());
  programs.push(p);
  return { p, path: (name) => join(dir, name) };
}

/** Every node under `n`, JSDoc included, in tree order. */
function allNodes(n: ad.Node): ad.Node[] {
  const out: ad.Node[] = [];
  const stack = [n];
  while (stack.length > 0) {
    const m = stack.pop()!;
    out.push(m);
    const kids: ad.Node[] = [...((m as { jsDoc?: readonly ad.Node[] }).jsDoc ?? [])];
    m.forEachChild((c) => {
      kids.push(c);
    });
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

/** The outermost of `reads` (none inside another). */
function outermost(reads: readonly ad.Node[]): ad.Node[] {
  const set = new Set(reads);
  return reads.filter((r) => {
    for (let a = r.parent; a !== undefined; a = a.parent) if (set.has(a)) return false;
    return true;
  });
}

const RICH_TS = `/** A module doc. */
import { helper, type Shape } from "./lib.ts";
export enum Color { Red = 1, Green = Red + 1 }
export const enum Flag { A = 1 }
namespace NS { export const v = 1; }
declare const amb: number;
interface I<T> { a: T; m?(x: T): void; readonly [k: string]: unknown }
type U = { k: "a"; n: number } | { k: "b"; s: string };
type M<T> = { [K in keyof T]?: T[K] };
type C<T> = T extends string ? "s" : T extends number ? "n" : never;
type Tpl = \`p-\${string}\`;
abstract class Base<T> {
  #priv = 1;
  static count = 0;
  protected abstract get g(): T;
  constructor(public readonly id: number, private opt?: string) {}
  static { Base.count++; }
  method(this: Base<T>, ...rest: number[]): number { return this.#priv + rest.length + (this.opt?.length ?? 0); }
  set s(v: number) { this.#priv = v; }
}
class Derived extends Base<string> implements Partial<I<number>> {
  protected get g(): string { return "g"; }
  override method(): number { return super.method() * 2; }
}
/**
 * A function with JSDoc.
 * @param a the first
 * @returns a number
 */
export function f(a: number, b = 2, { c, d: [e, ...g] }: { c: number; d: number[] } = { c: 1, d: [2] }): number {
  let total = a + b + c + e + g.length;
  const obj = { a, b, ["c" + 1]: c, ...{ z: 1 }, get q() { return 1; }, m() { return 2; } };
  const arr = [1, 2, ...[3]];
  total += obj.a + arr[0]! + (obj as { z: number }).z + <number>total;
  for (let i = 0; i < 3; i++) { if (i === 1) continue; total ^= i; }
  for (const k in obj) total += k.length;
  for (const v of arr) { total += v; }
  outer: while (total > 1000) { do { total--; break outer; } while (true); }
  switch (total % 3) { case 0: total++; break; case 1: { total--; break; } default: total *= 1; }
  try { if (total < 0) throw new Error("neg"); } catch (err) { total = err instanceof Error ? 0 : 1; } finally { total |= 0; }
  const fn = (x: number): number => x * 2;
  const fe = function named(y: number): number { return y; };
  const t = \`v=\${total} \${fn(1)}\`;
  const tagged = String.raw\`a\${1}b\`;
  const re = /ab+c/gi;
  const big = 10n;
  const nn = obj.a!;
  const opt = obj?.a ?? 0;
  const sat = { n: 1 } satisfies { n: number };
  const u = typeof total === "number" ? void 0 : delete (obj as { z?: number }).z;
  total = total > 0 && total < 10 ? -total : +total;
  total++; --total;
  const shape: Shape = helper(Color.Red, Flag.A, NS.v);
  void [t, tagged, re, big, nn, opt, sat, u, fe, shape, new Derived(1, "o")];
  return total;
}
export async function* gen(): AsyncGenerator<number> { yield 1; yield* [2]; await Promise.resolve(); }
function assertIs(v: unknown): asserts v is number { if (typeof v !== "number") throw new Error("x"); }
function isU(v: U): v is Extract<U, { k: "a" }> { return v.k === "a"; }
export default function (): void { assertIs(1); void isU; void amb; }
`;

const LIB_TS = `export type Shape = { w: number };
export function helper(...xs: number[]): Shape { return { w: xs.length }; }
`;

const RICH_JS = `// @ts-check
/** @typedef {{ k: "a"; n: number } | { k: "b"; s: string }} V */
/**
 * @param {V} v
 * @returns {number}
 */
export function j(v) {
  /** @type {number} */
  let n = 0;
  if (v.k === "a") n = v.n;
  const o = /** @type {{ x: number }} */ ({ x: n });
  class K { constructor() { /** @type {number} */ this.p = o.x; } }
  return n + new K().p;
}
`;

/** Every read of `sf` the rewrite could widen (not only stale ones): the
 * hardest test of the translation, every place a read can sit. */
function everyRewritableRead(sf: ad.SourceFile, checker: ad.TypeChecker): ad.Node[] {
  const reads = allNodes(sf).filter((n) => n !== sf && !inJsDoc(n) && isReferenceRead(n) && rewritableWhy(n, checker) === null);
  return outermost(reads);
}

/** A name in a JSDoc comment: never a read (the stale list walks code
 * only, ts.walkPreorder). */
function inJsDoc(n: ad.Node): boolean {
  for (let a: ad.Node | undefined = n; a !== undefined; a = a.parent) if (ad.SyntaxKind[a.kind]!.startsWith("JSDoc")) return true;
  return false;
}

describe("node translation", () => {
  const { p, path } = load({ "main.ts": RICH_TS, "lib.ts": LIB_TS, "j.js": RICH_JS });
  const checker = p.getTypeChecker();
  const changed = [path("main.ts"), path("j.js")];
  const overlays: FileOverlay[] = changed.map((f) => {
    const sf = p.getSourceFile(f)!;
    return rewriteFile(sf, everyRewritableRead(sf, checker));
  });
  const q = p.overlay(new Map(overlays.map((fo) => [fo.file.fileName, fo.text])));
  const nodes = new NodeTranslation(overlays, (f) => p.getSourceFile(f), (f) => q.getSourceFile(f));
  afterAll(() => q.dispose());

  test("the rewrite widens reads in both files", () => {
    for (const fo of overlays) expect(fo.edits.length).toBeGreaterThan(fo.file.fileName.endsWith(".js") ? 5 : 40);
  });

  test("every changed file pairs, every node to one of its kind and back", () => {
    nodes.pairAll();
    for (const fo of overlays) {
      const widened = new Set(fo.edits.map((e) => e.node));
      const seen = new Set<ad.Node>();
      for (const n of allNodes(fo.file)) {
        const v = nodes.overlayOf(n);
        expect(v.kind, `${ad.SyntaxKind[n.kind]} at ${n.pos}`).toBe(n.kind);
        expect(seen.has(v)).toBe(false);
        seen.add(v);
        expect(nodes.originalOf(v)).toBe(n);
        // A widened read's counterpart is its trailing copy: the same text.
        if (widened.has(n)) expect(v.getText()).toBe(n.getText());
      }
    }
  });

  test("the fixture covers the node kinds the lowering meets", () => {
    // By number: SyntaxKind names some kinds twice (FirstTypeNode is
    // TypePredicate).
    const kinds = new Set(overlays.flatMap((fo) => allNodes(fo.file).map((n) => n.kind as number)));
    for (const k of [
      "JSDoc", "JSDocParameterTag", "JSDocReturnTag", "JSDocTypeTag", "JSDocTypedefTag", "EnumDeclaration", "ModuleDeclaration",
      "InterfaceDeclaration", "TypeAliasDeclaration", "MappedType", "ConditionalType", "TemplateLiteralType", "ClassDeclaration",
      "PrivateIdentifier", "ClassStaticBlockDeclaration", "Constructor", "GetAccessor", "SetAccessor", "Parameter",
      "ObjectBindingPattern", "ArrayBindingPattern", "BindingElement", "ComputedPropertyName", "SpreadAssignment", "SpreadElement",
      "ShorthandPropertyAssignment", "TypeAssertionExpression", "AsExpression", "NonNullExpression", "SatisfiesExpression",
      "ForStatement", "ForInStatement", "ForOfStatement", "LabeledStatement", "DoStatement", "SwitchStatement", "CaseBlock",
      "TryStatement", "CatchClause", "ThrowStatement", "ArrowFunction", "FunctionExpression", "TemplateExpression",
      "TaggedTemplateExpression", "RegularExpressionLiteral", "BigIntLiteral", "ConditionalExpression", "TypeOfExpression",
      "VoidExpression", "DeleteExpression", "PrefixUnaryExpression", "PostfixUnaryExpression", "YieldExpression",
      "AwaitExpression", "TypePredicate", "ImportDeclaration", "SuperKeyword", "ThisKeyword", "NewExpression", "ElementAccessExpression",
      "ParenthesizedExpression", "HeritageClause", "ExpressionWithTypeArguments",
    ]) expect(kinds, k).toContain((ad.SyntaxKind as unknown as Record<string, number>)[k]);
  });

  test("a file the overlay did not change answers with its own nodes", () => {
    const lib = p.getSourceFile(path("lib.ts"))!;
    for (const n of allNodes(lib)) {
      const v = nodes.overlayOf(n);
      expect(v.kind).toBe(n.kind);
      expect(v.getText()).toBe(n.getText());
      expect(nodes.originalOf(v)).toBe(n);
    }
  });

  test("the inserted text has no counterpart", () => {
    const fo = overlays[0]!;
    const e = fo.edits[0]!;
    const ov = q.getSourceFile(fo.file.fileName)!;
    // The `x` the inserted assignment writes.
    let target: ad.Node | null = null;
    ad.walkPreorder(ov, (n) => {
      if (target === null && n.pos <= e.overlayStart + 2 && ad.isIdentifier(n) && n.getStart(ov) === e.overlayStart + 2) target = n;
      return undefined;
    });
    expect(target).not.toBeNull();
    expect(() => nodes.originalOf(target!)).toThrow(/inserted text/);
  });
});

/** CheckerFacade's private methods: neither translated nor passed (they
 * run on the inner facade, inside its own methods). */
const PRIVATE = [
  "requireProject", "redirected", "anyType", "prefetchTypes", "typesWithPanicFence", "prefetchSymbols", "autoPrefetch",
  "intrinsic", "computeAwaitedType", "promiseArgumentOf",
];

describe("the overlay's checker", () => {
  test("every public facade method is classified once, and overridden", () => {
    const methods = Object.getOwnPropertyNames(CheckerFacade.prototype).filter((m) => m !== "constructor");
    const classified = [...TRANSLATED_METHODS, ...PASSED_METHODS];
    expect(new Set(classified).size).toBe(classified.length);
    expect([...classified, ...PRIVATE].sort()).toEqual([...methods].sort());
    for (const m of classified) expect(Object.prototype.hasOwnProperty.call(OverlayChecker.prototype, m), m).toBe(true);
  });
});

describe("position maps", () => {
  const { p, path } = load({ "main.ts": "let a = 1;\nlet b = a + a;\nconsole.log(a, b);\n" });
  const sf = p.getSourceFile(path("main.ts"))!;
  const reads = allNodes(sf).filter((n) => ad.isIdentifier(n) && n.text === "a" && !ad.isVariableDeclaration(n.parent!));
  const fo = rewriteFile(sf, reads);

  test("the overlay text is the rewrite of each read", () => {
    expect(fo.text).toBe("let a = 1;\nlet b = ((a = a as any), a) + ((a = a as any), a);\nconsole.log(((a = a as any), a), b);\n");
  });

  test("an original position maps there and back", () => {
    for (let pos = 0; pos <= sf.text.length; pos++) {
      const v = toOverlayPos(fo, pos);
      expect(toOriginalPos(fo, v), `${pos}`).toBe(pos);
      if (pos < sf.text.length) expect(fo.text[v]).toBe(sf.text[pos]);
    }
  });

  test("inserted text has no original position, but the rewrite's start is the read's", () => {
    for (const e of fo.edits) {
      expect(toOriginalPos(fo, e.overlayStart)).toBe(e.start);
      expect(toOriginalPos(fo, e.overlayStart + 1)).toBe(e.start);
      for (let i = e.overlayStart + 2; i < e.copyStart; i++) expect(toOriginalPos(fo, i)).toBeNull();
      expect(toOriginalPos(fo, e.copyStart + (e.end - e.start))).toBeNull();
    }
  });

  test("a JavaScript file's rewrite casts with JSDoc", () => {
    const js = load({ "m.js": "let a = 1;\nconsole.log(a);\n" });
    const jsf = js.p.getSourceFile(js.path("m.js"))!;
    const read = allNodes(jsf).filter((n) => ad.isIdentifier(n) && n.text === "a")[1]!;
    expect(rewriteFile(jsf, [read]).text).toBe("let a = 1;\nconsole.log(((a = /** @type {any} */ (a)), a));\n");
  });
});

describe("the rewritten node", () => {
  /** The overlay text of `src` with every read of `x` widened. */
  function rewritten(src: string): string {
    const { p, path } = load({ "main.ts": src });
    const sf = p.getSourceFile(path("main.ts"))!;
    const c = p.getTypeChecker();
    const reads = allNodes(sf).filter((n) => ad.isIdentifier(n) && n.text === "x" && !isDeclarationName(n) && rewritableWhy(n, c) === null);
    return rewriteFile(sf, reads).text.split("\n")[1]!;
  }
  const DECL = "type R = { k: 'a' | 'b'; s: { t: number }; m(): number }; let x: R = { k: 'a', s: { t: 1 }, m: () => 1 }; let y = 'k' as const;\n";

  test.each([
    ["an access chain goes into the copy", "console.log(x.s.t, x['k'], x!.k, (x).k);", "console.log(((x = x as any), x.s.t), ((x = x as any), x['k']), ((x = x as any), x!.k), ((x = x as any), (x).k));"],
    ["a callee too", "console.log(x.m());", "console.log(((x = x as any), x.m)());"],
    ["not a write", "x.k = 'b'; x.s.t++; delete (x as Partial<R>).k;", "((x = x as any), x).k = 'b'; ((x = x as any), x.s).t++; delete (((x = x as any), x) as Partial<R>).k;"],
    ["not an optional chain's link", "console.log(x?.s.t);", "console.log(x?.s.t);"],
  ])("%s", (_name, src, want) => {
    expect(rewritten(DECL + src)).toBe(want);
  });

  test("not past another widened read", () => {
    const { p, path } = load({ "main.ts": "let x: Record<string, number> = {}; let y = 'k';\nconsole.log(x[y]);\n" });
    const sf = p.getSourceFile(path("main.ts"))!;
    const reads = allNodes(sf).filter((n) => ad.isIdentifier(n) && (n.text === "x" || n.text === "y") && !isDeclarationName(n));
    expect(rewriteFile(sf, reads).text.split("\n")[1]).toBe("console.log(((x = x as any), x)[((y = y as any), y)]);");
  });
});

describe("overlay rounds", () => {
  test("a round after a disposed one reads its own text", () => {
    const { p, path } = load({ "main.ts": "let a = 1;\nconsole.log(a);\n" });
    const f = path("main.ts");
    for (const text of ["let a = 1;\nconsole.log(a + 1);\n", "let a = 1;\nconsole.log(a + 22);\n", "let a = 1;\nconsole.log(a);\n"]) {
      const q = p.overlay(new Map([[f, text]]));
      try {
        expect(q.getSourceFile(f)!.text).toBe(text);
      } finally {
        q.dispose();
      }
    }
    expect(p.getSourceFile(f)!.text).toBe("let a = 1;\nconsole.log(a);\n");
  });
});

describe("reads the rewrite leaves alone", () => {
  /** rewritableWhy of each use of `name` (an identifier, or an access
   * written so) in `src`, declarations aside, in source order. */
  function why(src: string, name: string): (string | null)[] {
    const { p, path } = load({ "main.ts": src });
    const sf = p.getSourceFile(path("main.ts"))!;
    const c = p.getTypeChecker();
    return allNodes(sf)
      .filter((n) => (ad.isIdentifier(n) ? n.text === name && !isDeclarationName(n) : (ad.isPropertyAccessExpression(n) && n.getText() === name)))
      .map((n) => rewritableWhy(n, c));
  }
  const DECL = "class A { a = 1; } let x: A | null = new A(); const o = { x: new A() as A | null };\n";

  test.each([
    ["a plain read", `${DECL}console.log(x);`, "x", [null]],
    ["a write target", `${DECL}x = null; x ??= null;`, "x", ["a write target", "a write target"]],
    ["a destructuring target", `${DECL}[x] = [null]; ({ a: x } = { a: null });`, "x", ["a destructuring target", "a destructuring target"]],
    ["a shorthand property", `${DECL}console.log({ x });`, "x", ["a shorthand property"]],
    ["an optional chain", `${DECL}console.log(o?.x);`, "o?.x", ["an optional chain"]],
    ["inside an optional chain", `${DECL}console.log(x?.a);`, "x", ["inside an optional chain"]],
    ["a heritage clause", "const Base = class {}; class K extends Base {} void K;", "Base", ["a heritage clause"]],
    ["arguments", "function f(): number { return arguments.length; } void f;", "arguments", ["arguments"]],
    ["a variable typed by its assignments", "let e; e = 1; console.log(e);", "e", ["a write target", "a variable typed by its assignments"]],
    ["a decorator", "function dec(_t: unknown, _c: unknown): void {} class K { @dec m(): void {} } void K;", "dec", ["a decorator"]],
  ])("%s", (_name, src, ref, want) => {
    expect(why(src, ref)).toEqual(want);
  });
});

const CLASSES = `class B { n = 1; }
class D1 extends B { a = 11; }
class D2 extends B { b = 22; }
let x: B = new D1();
const put = (): void => { x = new D2(); };
`;

const RECORDS = `type R1 = { k: "a"; n: number; a: number };
type R2 = { k: "b"; n: number; b: number };
let x: R1 | R2 = { k: "a", n: 1, a: 3 };
const put = (): void => { x = { k: "b", n: 2, b: 4 }; };
`;

/** The overlay of `src`, with the type each named declaration (`const y`,
 * a parameter `v`, a function `g`'s return) has in the original and in the
 * overlay. */
function overlayOf(src: string): {
  stats: ReturnType<typeof buildOverlay>["stats"];
  types: Record<string, [string, string]>;
  widened: string[];
} {
  const { p, path } = load({ "main.ts": src });
  const facts = analyzeNarrowing(p.getTypeChecker(), p.getSourceFiles());
  const { overlay, stats } = buildOverlay(p, facts);
  const sf = p.getSourceFile(path("main.ts"))!;
  const types: Record<string, [string, string]> = {};
  const widened: string[] = [];
  try {
    const c0 = p.getTypeChecker();
    const c1 = (overlay?.program ?? p).getTypeChecker();
    for (const n of allNodes(sf)) {
      if (overlay?.isWidened(n) === true) widened.push(`${n.getText()}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}`);
      const named = ad.isVariableDeclaration(n) || ad.isParameter(n) || ad.isBindingElement(n) ? n.name : null;
      if (named !== null && ad.isIdentifier(named) && /^[a-z]$/.test(named.text) && named.text !== "x") {
        types[named.text] = [c0.typeToString(c0.getTypeAtLocation(named)), c1.typeToString(c1.getTypeAtLocation(named))];
      }
      if (ad.isArrowFunction(n) && ad.isVariableDeclaration(n.parent!) && ad.isIdentifier(n.parent.name) && n.parent.name.text === "g") {
        const ret = (c: ad.TypeChecker): string => {
          const s = c.getSignatureFromDeclaration(n);
          return s === undefined ? "?" : c.typeToString(c.getReturnTypeOfSignature(s));
        };
        types["g()"] = [ret(c0), ret(c1)];
      }
    }
  } finally {
    overlay?.dispose();
  }
  return { stats, types, widened };
}

describe("types derived from a stale read", () => {
  test("an aliased tag", () => {
    const r = overlayOf(`${RECORDS}function go(): void { if (x.k === "a") { put(); const t = x.k; console.log(t); } }`);
    expect(r.types["t"]).toEqual(['"a"', '"a" | "b"']);
  });

  test("an alias, and a destructured alias", () => {
    const r = overlayOf(`${RECORDS}function go(): void { if (x.k === "a") { put(); const y = x; const { k } = x; console.log(y, k); } }`);
    expect(r.types["y"]).toEqual(["R1", "R1 | R2"]);
    expect(r.types["k"]).toEqual(['"a"', '"a" | "b"']);
  });

  test("a generic instantiation", () => {
    const r = overlayOf(`${CLASSES}function id<T>(v: T): T { return v; }\nif (x instanceof D1) { put(); const y = id(x); console.log(y); }`);
    expect(r.types["y"]).toEqual(["D1", "B"]);
  });

  test("a callback parameter", () => {
    const r = overlayOf(`${CLASSES}if (x instanceof D1) { put(); [x].forEach((v) => console.log(v)); }`);
    expect(r.types["v"]).toEqual(["D1", "B"]);
  });

  test("a closure over an alias", () => {
    const r = overlayOf(`${CLASSES}if (x instanceof D1) { put(); const y = x; const g = () => y; console.log(g()); }`);
    expect(r.types["g()"]).toEqual(["D1", "B"]);
    expect(r.widened).toEqual(["x:6"]);
  });

  test("a program with no stale read gets no overlay", () => {
    const r = overlayOf(`${CLASSES}if (x instanceof D1) { const y = x; console.log(y.a); }`);
    expect(r.stats).toMatchObject({ stale: 0, widened: 0, rounds: 0 });
    expect(r.types["y"]).toEqual(["D1", "D1"]);
  });
});

describe("put-back", () => {
  test("a read the callee needs narrowed keeps its narrowing", () => {
    const r = overlayOf(`${CLASSES}function need(d: D1): number { return d.a; }\nif (x instanceof D1) { put(); const y = x; console.log(need(x), y); }`);
    // `need(x)` reads after `y = x`'s widening, so only putting that back
    // keeps `x` a D1 there.
    expect(r.stats).toMatchObject({ stale: 1, widened: 0, putBack: 1 });
    expect(r.types["y"]).toEqual(["D1", "D1"]);
  });

  test("a member only the narrowed type has keeps its narrowing; the rest widen", () => {
    const r = overlayOf(
      `${CLASSES}function go(): void { if (x instanceof D1) { put(); console.log(x.a); } }\nfunction go2(): void { if (x instanceof D1) { put(); const y = x; console.log(y.n); } }`,
    );
    expect(r.stats).toMatchObject({ stale: 2, widened: 1, putBack: 1 });
    expect(r.widened).toEqual(["x:7"]);
    expect(r.types["y"]).toEqual(["D1", "B"]);
  });

  test("a closure that loses its narrowing to the inserted assignment puts its variable back", () => {
    // The namespace with code gives the analysis up: every read is stale.
    // TypeScript keeps `p`'s narrowing in the arrow (a parameter assigned
    // nowhere); the rewrite of `p.n` would assign `p` after the arrow and
    // end that, an error in the arrow, where no read is widened then.
    const r = overlayOf(`namespace N { export function f(): void {} }
class B { n = 1; }
class D1 extends B { a = 11; }
function go(p: B): number {
  if (p instanceof D1) {
    const g = (): number => p.a;
    N.f();
    return p.n + g();
  }
  return 0;
}`);
    expect(r.widened).toEqual([]);
    expect(r.stats).toMatchObject({ widened: 0, putBack: 2 });
    expect(r.stats.rounds).toBeGreaterThanOrEqual(2);
  });
});

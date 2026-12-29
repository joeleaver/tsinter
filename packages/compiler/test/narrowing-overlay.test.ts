/* The narrowing overlay's parts (unit N3 of
 * docs/design/narrowing-after-calls.md, src/frontend/overlay), pinned on
 * small programs:
 *
 *   translation  every original node of a syntax-rich file (JSDoc and a
 *                JavaScript file included) has one overlay counterpart of
 *                its kind, and back, with every rewritable read widened
 *                (a widened shorthand's is a property assignment);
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
import { readsOver, rewritableWhy, rewriteFile, toOriginalPos, toOverlayPos, type FileOverlay } from "../src/frontend/overlay/rewrite.js";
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
  const deep = obj?.q.toFixed(arr.length)!.length;
  let dflt = 0;
  ({ a: dflt, b: dflt = total } = { a: 1 } as { a: number; b?: number });
  const back: { /** documented */ total?: number } = { /** documented */ total };
  ({ total = dflt } = back);
  const sat = { n: 1 } satisfies { n: number };
  const u = typeof total === "number" ? void 0 : delete (obj as { z?: number }).z;
  total = total > 0 && total < 10 ? -total : +total;
  total++; --total;
  const shape: Shape = helper(Color.Red, Flag.A, NS.v);
  void [t, tagged, re, big, nn, opt, deep, sat, u, fe, shape, new Derived(1, "o")];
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
        const shorthand = ad.isShorthandPropertyAssignment(n) && widened.has(n.name);
        expect(v.kind, `${ad.SyntaxKind[n.kind]} at ${n.pos}`).toBe(shorthand ? ad.SyntaxKind.PropertyAssignment : n.kind);
        expect(seen.has(v)).toBe(false);
        seen.add(v);
        expect(nodes.originalOf(v)).toBe(n);
        // A widened read's counterpart is its trailing copy: the same
        // text, but for another widened read in it.
        if (widened.has(n) && !fo.edits.some((e) => e.node !== n && e.start >= n.getStart() && e.end <= n.end)) expect(v.getText()).toBe(n.getText());
      }
    }
  });

  test("a widened shorthand: its name is the property's, its value the copy", () => {
    const names = overlays[0]!.edits.map((e) => e.node).filter((n) => ad.isShorthandPropertyAssignment(n.parent!) && n.parent.name === n);
    expect(names.map((n) => n.getText())).toEqual(["a", "b", "total"]);
    const c = new OverlayChecker(q.getTypeChecker(), nodes);
    for (const name of names) {
      const prop = name.parent as ad.ShorthandPropertyAssignment;
      const v = nodes.overlayOf(prop as ad.Node) as ad.PropertyAssignment;
      expect(nodes.overlayOf(name)).toBe(v.name);
      const value = nodes.shorthandValueOf(prop)!;
      expect(value.getText()).toBe(name.getText());
      expect(value.pos).toBeGreaterThan(v.name.end);
      expect(nodes.originalOf(value)).toBe(name);
      // The same answers as the original's checker gives, by declaration.
      const decls = (k: ad.TypeChecker, s: ad.Symbol | undefined): readonly ad.Node[] => (s === undefined ? [] : k.declarationsOf(s));
      expect(decls(c, c.getSymbolAtLocation(name))).toEqual([prop]);
      expect(decls(checker, checker.getSymbolAtLocation(name))).toEqual([prop]);
      const valueDecls = decls(c, c.getShorthandAssignmentValueSymbol(prop));
      expect(valueDecls.length).toBe(1);
      expect(valueDecls[0]).toBe(decls(checker, checker.getShorthandAssignmentValueSymbol(prop))[0]);
      expect(c.typeToString(c.getTypeAtLocation(name))).toBe(checker.typeToString(checker.getTypeAtLocation(name)));
      const ctx = [c, checker].map((k) => {
        const t = k.getContextualType(name);
        return t === undefined ? null : k.typeToString(t);
      });
      expect(ctx[0]).toBe(ctx[1]);
    }
    // One that is not widened is a shorthand in the overlay, too.
    const target = allNodes(overlays[0]!.file).find((n) => ad.isShorthandPropertyAssignment(n) && n.objectAssignmentInitializer !== undefined)!;
    expect(nodes.shorthandValueOf(target)).toBeUndefined();
    expect(c.declarationsOf(c.getShorthandAssignmentValueSymbol(target)!)).toEqual(checker.declarationsOf(checker.getShorthandAssignmentValueSymbol(target)!));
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
  "intrinsic", "computeAwaitedType", "promiseArgumentOf", "checkersSymbolAt",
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

  test("an edit inside another's copy, and a shorthand's name", () => {
    const src = "let a = 1;\nlet f = (n: number) => [n];\nconsole.log(f?.(a), { a });\na";
    const t = load({ "main.ts": src });
    const file = t.p.getSourceFile(t.path("main.ts"))!;
    const ids = allNodes(file).filter((n) => ad.isIdentifier(n) && (n.text === "a" || n.text === "f") && !isDeclarationName(n));
    const o = rewriteFile(file, ids);
    expect(o.text.split("\n").slice(2)).toEqual([
      "console.log(((f = f as any), f?.(((a = a as any), a))), { a: ((a = a as any), a) });",
      "((a = a as any), a)",
    ]);
    for (let pos = 0; pos <= src.length; pos++) {
      const v = toOverlayPos(o, pos);
      expect(toOriginalPos(o, v), `${pos}`).toBe(pos);
      if (pos < src.length) expect(o.text[v]).toBe(src[pos]);
    }
    expect(o.edits.map((e) => o.text.slice(e.copyStart, e.copyEnd))).toEqual(["f?.(((a = a as any), a))", "a", "a", "a"]);
    // Every position of the inserted text, but the anchors, has none; each
    // original character has one place, and a shorthand's name two.
    const back = [...o.text].map((_, i) => toOriginalPos(o, i));
    const shorthand = o.edits[2]!;
    expect(toOriginalPos(o, shorthand.overlayStart)).toBe(shorthand.start);
    expect(o.text.slice(shorthand.overlayStart, shorthand.overlayStart + 5)).toBe("a: ((");
    expect(back.slice(shorthand.overlayStart, shorthand.overlayStart + 6)).toEqual([shorthand.start, null, null, shorthand.start, shorthand.start, null]);
    expect(back[shorthand.copyEnd]).toBeNull();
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
    ["an optional chain, whole", "console.log(x?.s.t, x?.m(), x?.['k'], x.m?.(), x.s?.t);", "console.log(((x = x as any), x?.s.t), ((x = x as any), x?.m()), ((x = x as any), x?.['k']), ((x = x as any), x.m?.()), ((x = x as any), x.s?.t));"],
    ["and what is over it", "console.log(x?.s!, x?.s!.t, (x?.s).t, x?.m().toFixed(1));", "console.log(((x = x as any), x?.s!), ((x = x as any), x?.s!.t), ((x = x as any), (x?.s).t), ((x = x as any), x?.m().toFixed(1)));"],
    ["a read in the chain's arguments too", "console.log(x.m?.call(x));", "console.log(((x = x as any), x.m?.call(((x = x as any), x))));"],
    ["not a deleted optional chain", "delete (x as Partial<R>)?.k; delete x?.k; delete x.s?.t;", "delete (((x = x as any), x) as Partial<R>)?.k; delete x?.k; delete ((x = x as any), x.s)?.t;"],
    ["a shorthand", "const o = { x, y: { x } };", "const o = { x: ((x = x as any), x), y: { x: ((x = x as any), x) } };"],
    ["a shorthand's default, not its name", "({ x } = { x }); ({ y = x.k } = {});", "({ x } = { x: ((x = x as any), x) }); ({ y = ((x = x as any), x.k) } = {});"],
  ])("%s", (_name, src, want) => {
    expect(rewritten(DECL + src)).toBe(want);
  });

  test("a read that is an optional chain", () => {
    const { p, path } = load({ "main.ts": "let x: { s?: { t: number } } | undefined;\nconsole.log(x?.s, x?.s?.t);\n" });
    const sf = p.getSourceFile(path("main.ts"))!;
    const reads = allNodes(sf).filter((n) => ad.isPropertyAccessExpression(n) && n.getText() === "x?.s");
    expect(rewriteFile(sf, reads).text.split("\n")[1]).toBe("console.log(((x?.s = x?.s as any), x?.s), ((x?.s = x?.s as any), x?.s?.t));");
  });

  test("an index that is a widened read goes into the copy", () => {
    const { p, path } = load({ "main.ts": "let x: Record<string, number> = {}; let y = 'k';\nconsole.log(x[y]);\n" });
    const sf = p.getSourceFile(path("main.ts"))!;
    const reads = allNodes(sf).filter((n) => ad.isIdentifier(n) && (n.text === "x" || n.text === "y") && !isDeclarationName(n));
    expect(rewriteFile(sf, reads).text.split("\n")[1]).toBe("console.log(((x = x as any), x[((y = y as any), y)]));");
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
    ["a shorthand destructuring target", `${DECL}({ x } = { x }); ({ x = x } = o); for ({ x } of [o]);`, "x", ["a destructuring target", null, "a destructuring target", null, "a destructuring target"]],
    ["a shorthand property", `${DECL}console.log({ x });`, "x", [null]],
    ["a shorthand of a variable typed by its assignments", "let e; e = 1; console.log({ e });", "e", ["a write target", "a variable typed by its assignments"]],
    ["an optional chain", `${DECL}console.log(o?.x);`, "o?.x", [null]],
    ["inside an optional chain", `${DECL}console.log(x?.a);`, "x", [null]],
    ["a deleted optional chain", `${DECL}delete x?.a; delete (x?.a)!;`, "x", ["inside a deleted optional chain", "inside a deleted optional chain"]],
    ["a heritage clause", "const Base = class {}; class K extends Base {} void K;", "Base", ["a heritage clause"]],
    ["arguments", "function f(): number { return arguments.length; } void f;", "arguments", ["arguments"]],
    ["a variable typed by its assignments", "let e; e = 1; console.log(e);", "e", ["a write target", "a variable typed by its assignments"]],
    ["a decorator", "function dec(_t: unknown, _c: unknown): void {} class K { @dec m(): void {} } void K;", "dec", ["a decorator"]],
  ])("%s", (_name, src, ref, want) => {
    expect(why(src, ref)).toEqual(want);
  });
});

describe("a CommonJS export", () => {
  test("a shorthand of module.exports keeps its alias", () => {
    const { p, path } = load({ "m.js": "let x = 1;\nmodule.exports = { x };\nconst o = { x };\nvoid o;\n" });
    const sf = p.getSourceFile(path("m.js"))!;
    const c = p.getTypeChecker();
    const names = allNodes(sf).filter((n) => ad.isShorthandPropertyAssignment(n.parent ?? n) && ad.isIdentifier(n));
    expect(names.map((n) => rewritableWhy(n, c))).toEqual(["a CommonJS export", null]);
  });
});

describe("the reads a widened one answers for", () => {
  test.each([
    ["x.s.t", "x", ["x.s", "x.s.t"]],
    ["x!.s.t", "x", ["x!.s", "x!.s.t"]],
    // TypeScript does not see `x` past a `!` between accesses.
    ["x.s!.t", "x", ["x.s"]],
    ["(x.s).t", "x", ["x.s"]],
    ["x?.s?.t", "x", ["x?.s", "x?.s?.t"]],
    ["x[0]!.n", "x", ["x[0]"]],
    ["a[x].n", "x", ["a[x]", "a[x].n"]],
    ["a[x]!.n", "x", ["a[x]", "a[x]!.n"]],
    ["f(x).n", "x", []],
  ])("%s, of %s", (src, name, want) => {
    const { p, path } = load({ "main.ts": `declare let x: any, a: any, f: any;\nvoid ${src};\n` });
    const sf = p.getSourceFile(path("main.ts"))!;
    const read = allNodes(sf).find((n) => ad.isIdentifier(n) && n.text === name && !isDeclarationName(n))!;
    expect(readsOver(read).map((n) => n.getText())).toEqual(want);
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

describe("reads on one access chain", () => {
  const CHAIN = `class P { s: { t: string | number } = { t: "p" }; n = 1; }
class P1 extends P { a = 1; }
let x: P = new P1();
const put = (): void => { x = new P(); };
`;

  test("the one nearest the root is widened, and forgets the others", () => {
    const r = overlayOf(`${CHAIN}if (x instanceof P1 && typeof x.s.t === "string") { put(); const y = x.s.t; const z = x?.s?.t; console.log(y, z); }`);
    // The second read follows the first's assignment.
    expect(r.widened).toEqual(["x:5"]);
    expect(r.types["y"]).toEqual(["string", "string | number"]);
    expect(r.types["z"]).toEqual(["string", "string | number"]);
    expect(r.stats).toMatchObject({ putBack: 0, rounds: 1 });
  });

  test("the next one has its turn when the root's is put back", () => {
    const r = overlayOf(`class P { n = 1; }
class P1 extends P { s: { t: string | number } = { t: "p" }; }
let x: P = new P1();
const put = (): void => { x = new P1(); };
if (x instanceof P1 && typeof x.s.t === "string") { put(); const y = x.s.t; console.log(y); }`);
    expect(r.widened).toEqual(["x.s.t:5"]);
    expect(r.types["y"]).toEqual(["string", "string | number"]);
    expect(r.stats).toMatchObject({ widened: 1, putBack: 1, rounds: 2 });
  });

  test("an element of an array union", () => {
    const r = overlayOf(`type R = { n: number; a: number };
type Q = { n: number; b: number };
let x: R[] | Q[] = [{ n: 1, a: 1 }];
const put = (): void => { x = [{ n: 2, b: 2 }]; };
put();
const y = x[0]!;
console.log(y.n);`);
    expect(r.widened).toEqual(["x:6"]);
    expect(r.types["y"]![0]).toBe("R");
    expect(["R | Q", "Q | R"]).toContain(r.types["y"]![1]);
  });

  test("an optional chain that only adds its own undefined is not narrowed", () => {
    const r = overlayOf(`class K { s: string | null = "s"; }
let x: K | undefined = new K();
const put = (): void => { x = undefined; };
function go(): void { put(); console.log(x?.s, x?.s?.length); }
go();`);
    expect(r.stats).toMatchObject({ stale: 0, widened: 0 });
  });
});

describe("put-back", () => {
  test("a shorthand whose object needs it narrowed", () => {
    const r = overlayOf(`${CLASSES}function need(w: { x: D1 }): number { return w.x.a; }\nif (x instanceof D1) { put(); const y = { x }; console.log(y.x.n); }\nx = new D1(); if (x instanceof D1) { put(); console.log(need({ x })); }`);
    expect(r.stats).toMatchObject({ stale: 2, widened: 1, putBack: 1 });
    expect(r.widened).toEqual(["x:7"]);
    expect(r.types["y"]).toEqual(["{ x: D1; }", "{ x: B; }"]);
  });

  test("a use of a shorthand's property puts the shorthand back", () => {
    const r = overlayOf(`${CLASSES}if (x instanceof D1) { put(); const o = { x };\nconsole.log(o.x.a); }`);
    expect(r.stats).toMatchObject({ stale: 1, widened: 0, putBack: 1 });
  });

  test("a closure's shorthand that loses its narrowing names its variable", () => {
    // As the arrow below, with `{ p }` the read that errs.
    const r = overlayOf(`namespace N { export function f(): void {} }
class B { n = 1; }
class D1 extends B { a = 11; }
let u: B | null = new D1();
function go(p: B): number {
  if (p instanceof D1 && u !== null) {
    const g = (): { p: D1 } => ({ p });
    N.f();
    const w = u;
    console.log(w);
    return p.n + g().p.a;
  }
  return 0;
}
go(u);`);
    // u's read stays widened: p's are the ones put back.
    expect(r.widened).toEqual(["u:9"]);
  });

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

/* The places of the narrowing overlay's text (src/frontend/overlay/place.ts),
 * pinned on the text and on the trees:
 *
 *   table    what is written at each place, and that the overlay's tree is
 *            the original's, node for node, and each position maps back;
 *   corpus   the same trees over every corpus program and fixture, with its
 *            semicolons, without them, and with a JSDoc comment in front of
 *            every read: no read of any of them may change the parse, be it
 *            widened or (TypeScript) asserted to its type;
 *   refused  a place that does is refused by name, never put back: the
 *            reads put back might have nothing to check at run time. */
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test, vi } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import type { NarrowingFacts } from "../src/frontend/narrowing/index.js";
import { isReferenceRead } from "../src/frontend/narrowing/stale-reads.js";
import { LostReads } from "../src/frontend/overlay/lost-reads.js";
import { assertable, copyTarget, rewritableWhy, rewriteFile, toOriginalPos, toOverlayPos, type FileOverlay } from "../src/frontend/overlay/rewrite.js";
import { NodeTranslation, ShapeMismatch } from "../src/frontend/overlay/translate.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";

const dir = mkdtempSync(join(tmpdir(), "overlay-places-"));

function programOf(paths: readonly string[]): ad.Ts7Program {
  return ad.createProgram([...paths, ambientDtsPath(), fallbackDtsPath()], { ...options7(), allowJs: true });
}

/** Can `n` be a reference: a variable's or `this`'s members? */
function rooted(n: ad.Node): boolean {
  let e = n;
  while (ad.isParenthesizedExpression(e) || ad.isNonNullExpression(e) || ad.isPropertyAccessExpression(e) || ad.isElementAccessExpression(e)) e = e.expression;
  return e.kind === ad.SyntaxKind.ThisKeyword || (ad.isIdentifier(e) && !["module", "exports"].includes(e.text));
}

/** The reads of `sf` that could be widened, none inside another. */
function widenable(sf: ad.SourceFile, checker: ad.TypeChecker, name?: string): ad.Node[] {
  const out: ad.Node[] = [];
  ad.walkPreorder(sf, (n) => {
    if (n === sf || !isReferenceRead(n) || !rooted(n) || rewritableWhy(n, checker) !== null) return undefined;
    if (name !== undefined && !(ad.isIdentifier(n) && n.text === name)) return undefined;
    out.push(n);
    return "skip";
  });
  return out;
}

/** The assertion of each read of `reads` that may have one, by its text. */
function assertions(reads: readonly ad.Node[], checker: ad.TypeChecker): Map<ad.Node, string> {
  const lost = new LostReads(checker, { isNarrowedRead: () => false } as unknown as NarrowingFacts);
  return new Map(reads.filter((r) => lost.mayAssert(r)).map((r) => [r, lost.assertedText(r)]));
}

/** The trees of each rewritten file, paired: where they part, or null. */
function parts(p: ad.Ts7Program, overlays: readonly FileOverlay[]): string[] {
  const q = p.overlay(new Map(overlays.map((fo) => [fo.file.fileName, fo.text])));
  try {
    return overlays.flatMap((fo) => {
      try {
        new NodeTranslation([fo], (f) => p.getSourceFile(f), (f) => q.getSourceFile(f)).pairAll();
        return [];
      } catch (e) {
        if (!(e instanceof ShapeMismatch)) throw e;
        return [`${e.message} ${JSON.stringify(e.at.getText().slice(0, 80))}`];
      }
    });
  } finally {
    q.dispose();
  }
}

/** The overlay text with each rewrite of `x` (whose copy is `C`) written
 * `<C>`. */
const brief = (text: string): string => {
  let t = text;
  for (const head of ["((x = x as any), ", "((x = /** @type {any} */ (x)), "]) {
    for (let i = t.lastIndexOf(head); i >= 0; i = t.lastIndexOf(head)) {
      let end = i + head.length;
      for (let depth = 0; depth > 0 || t[end] !== ")"; end++) depth += t[end] === "(" ? 1 : t[end] === ")" ? -1 : 0;
      t = `${t.slice(0, i)}<${t.slice(i + head.length, end)}>${t.slice(end + 1)}`;
    }
  }
  return t;
};

const TS: [name: string, src: string, want: string][] = [
  ["a statement without its semicolon", "f()\nx?.m()\nx.n", "f();\n<x?.m()>;\n<x.n>"],
  ["one with it", "f();\nx?.m() ;x.n", "f();\n<x?.m()> ;<x.n>"],
  ["comments stay between the two", "f() // a;\n/* b */ x\n/** c */\nx.n", "f(); // a;\n/* b */ <x>;\n/** c */\n<x.n>"],
  ["each kind of rewrite", "f()\nx.k = 1\nx.m`a`\nx`b`\n;(x).n\nx!.n\nx[x]\nx ? 1 : 2", "f();\n<x>.k = 1;\n<x.m>`a`;\n<x>`b`\n;<(x).n>;\n<x!.n>;\n<x[<x>]>;\n<x> ? 1 : 2"],
  ["only what starts the statement", "f()\ng(x)\nx.n + x.n", "f()\ng(<x>);\n<x.n> + <x.n>"],
  ["after a value that ends in a brace", "var a = {}\nx.n\nvar b = function () {}\nx.n\nvar c = () => {}\nx.n\nvar d = class {}\nx.n", "var a = {};\n<x.n>\nvar b = function () {};\n<x.n>\nvar c = () => {};\n<x.n>\nvar d = class {};\n<x.n>"],
  ["not after a statement that ends in one", "{}\nx.n\nfunction a() {}\nx.n\nclass B {}\nx.n\nenum E {}\nx.n\ninterface I {}\nx.n\nnamespace N { f() }\nx.n\ntry {} finally {}\nx.n\nswitch (1) {}\nx.n", "{}\n<x.n>\nfunction a() {}\n<x.n>\nclass B {}\n<x.n>\nenum E {}\n<x.n>\ninterface I {}\n<x.n>\nnamespace N { f() }\n<x.n>\ntry {} finally {}\n<x.n>\nswitch (1) {}\n<x.n>"],
  ["after a body", "if (1) f()\nx.n\nif (1) f(); else f()\nx.n\nif (1) f(); else {}\nx.n\nfor (;;) f()\nx.n\nfor (f of []) f()\nx.n\nfor (f in {}) {}\nx.n\nwhile (1) f()\nx.n\na: f()\nx.n\na: {}\nx.n", "if (1) f();\n<x.n>\nif (1) f(); else f();\n<x.n>\nif (1) f(); else {}\n<x.n>\nfor (;;) f();\n<x.n>\nfor (f of []) f();\n<x.n>\nfor (f in {}) {}\n<x.n>\nwhile (1) f();\n<x.n>\na: f();\n<x.n>\na: {}\n<x.n>"],
  ["never a body", "if (1)\nx.n\nelse\nx.n\nwhile (1)\nx.n\nfor (;;)\nx.n\na:\nx.n\ndo\nx.n\nwhile (1)\nx.n\ndo x.n; while (1) x.n", "if (1)\n<x.n>\nelse\n<x.n>\nwhile (1)\n<x.n>\nfor (;;)\n<x.n>\na:\n<x.n>\ndo\n<x.n>\nwhile (1);\n<x.n>\ndo <x.n>; while (1); <x.n>"],
  ["after a declaration with no body", "declare function a(): void\nx.n\ndeclare module 'm'\nx.n\ntype T = typeof f\nx.n\ndeclare let z: T\nx.n\nexport { f }\nx.n\nimport 'p'\nx.n", "declare function a(): void;\n<x.n>\ndeclare module 'm';\n<x.n>\ntype T = typeof f;\n<x.n>\ndeclare let z: T;\n<x.n>\nexport { f };\n<x.n>\nimport 'p';\n<x.n>"],
  ["each list, its first statement aside", "{\nx.n\nx.n\n}\nswitch (1) {\ncase 1:\nx.n\nx.n\ndefault:\nx.n\nx.n\n}\nnamespace N {\nx.n\nx.n\n}\nclass C { static {\nx.n\nx.n\n} }\nfunction g() {\nx.n\nx.n\nreturn\nx.n\n}", "{\n<x.n>;\n<x.n>\n}\nswitch (1) {\ncase 1:\n<x.n>;\n<x.n>\ndefault:\n<x.n>;\n<x.n>\n}\nnamespace N {\n<x.n>;\n<x.n>\n}\nclass C { static {\n<x.n>;\n<x.n>\n} }\nfunction g() {\n<x.n>;\n<x.n>\nreturn;\n<x.n>\n}"],
  ["after a directive", "function g() {\n'use strict'\nx.n\ndebugger\nx.n\n}", "function g() {\n'use strict';\n<x.n>\ndebugger;\n<x.n>\n}"],
  ["inside another statement's copy", "f()\nx.m(() => {\nf()\nx.n\n})\nx.n", "f();\n<x.m>(() => {\nf();\n<x.n>\n});\n<x.n>"],
  ["a comparison that closes an angle", "f(1 < 2, f > x.n)\nf < 2 > x\nf([f < 2, f > x.m()])\nf(1 < 2 | f > x)\nf(1 < 2, (f > x))\nf(1 < 2, () => { f > x })", "f(1 < 2, <f > x.n>);\n<f < 2 > x>\nf([f < 2, <f > x.m()>])\nf(1 < 2 | <f > x>)\nf(1 < 2, (<f > x>))\nf(1 < 2, () => { <f > x> })"],
  ["no other comparison", "f(f > x)\nf(x < 2, f >= x)\nf(f > x, 1 < 2)", "f(f > <x>)\nf(<x> < 2, f >= <x>)\nf(f > <x>, 1 < 2)"],
];
const JS: [name: string, src: string, want: string][] = [
  ["a cast", "f(/** @type {string} */ x)\n/** @type {string} */\nx?.m();\n/** @type {string} */ (x).n", "f(/** @type {string} */ /** */<x>);\n/** @type {string} */\n/** */<x?.m()>;\n/** @type {string} */ (<x>).n"],
  ["no comment, or another", "f(x, /* a */ x)\nx.n", "f(<x>, /* a */ <x>);\n<x.n>"],
  ["a typed assignment", "f()\n/** @type {string} */\nx.k = 'a'\n/** Doc. */\nx.k = 'b'", "f()\n/** @type {string} */\nx.k = 'a';\n/** Doc. */\n/** */<x>.k = 'b'"],
];

describe("the text at each place", () => {
  const DECLS = "var x = /** @type {any} */ (f), f = /** @type {any} */ (null);\n";
  test.each([...TS.map((r) => ["p.ts", ...r] as const), ...JS.map((r) => ["p.js", ...r] as const)])("%s: %s", (file, _name, src, want) => {
    const path = join(mkdtempSync(join(dir, "t-")), file);
    writeFileSync(path, DECLS + src);
    const p = programOf([path]);
    try {
      const sf = p.getSourceFile(path)!;
      // `x[x]`: both are reads, one in the other's copy.
      const reads: ad.Node[] = [];
      ad.walkPreorder(sf, (n) => {
        if (ad.isIdentifier(n) && n.text === "x" && n.pos >= DECLS.length - 1 && isReferenceRead(n) && rewritableWhy(n, p.getTypeChecker()) === null) reads.push(n);
        return undefined;
      });
      const fo = rewriteFile(sf, reads);
      expect(brief(fo.text.slice(DECLS.length))).toBe(want);
      expect(parts(p, [fo])).toEqual([]);
      for (let pos = 0; pos < sf.text.length; pos++) {
        const v = toOverlayPos(fo, pos);
        expect(fo.text[v]).toBe(sf.text[pos]);
        expect(toOriginalPos(fo, v)).toBe(pos);
      }
    } finally {
      p.dispose();
    }
  });
});

/** Assertions at the same places: `x` (and here `x.n`) is asserted, and
 * written `[…]`; `y` is widened. */
const ASSERTED: [name: string, src: string, assert: string[], want: string][] = [
  ["a statement without its semicolon", "f()\nx.m()\nx.n = 1\nx\nx!.n", ["x"], "f();\n[x].m();\n[x].n = 1;\n[x];\n[x]!.n"],
  ["a body", "if (1)\nx.m()\nx.m()", ["x"], "if (1)\n[x].m();\n[x].m()"],
  ["a shorthand, a list's first", "{\nx.m({ x })\n}", ["x"], "{\n[x].m({ x: [x] })\n}"],
  ["a comparison that closes an angle has none", "f(1 < 2, f > x.n)\nf(1 < 2, x > f)\nf(1 < 2, f > x.n.n)", ["x", "x.n"], "f(1 < 2, f > x.n)\nf(1 < 2, [x] > f)\nf(1 < 2, f > x.n.n)"],
  ["one in a copy that starts its statement", "f()\ny.n.m()\ny.n.m()", ["y.n"], "f();\n<[y.n].m>();\n<[y.n].m>()"],
];

describe("the text of an assertion at each place", () => {
  const DECLS = "var x = null as any, f = null as any, y = null as any;\n";
  test.each(ASSERTED)("%s", (_name, src, assert, want) => {
    const path = join(mkdtempSync(join(dir, "a-")), "p.ts");
    writeFileSync(path, DECLS + src);
    const p = programOf([path]);
    try {
      const sf = p.getSourceFile(path)!;
      const checker = p.getTypeChecker();
      const asserted = new Map<ad.Node, string>();
      const widened: ad.Node[] = [];
      ad.walkPreorder(sf, (n) => {
        if (n === sf || n.pos < DECLS.length - 1 || !isReferenceRead(n)) return undefined;
        if (assert.includes(n.getText()) && assertable(n, checker)) asserted.set(n, "N");
        else if (n.getText() === "y") widened.push(n);
        return undefined;
      });
      const fo = rewriteFile(sf, widened, asserted);
      const text = fo.text.slice(DECLS.length).replaceAll(/\(([\w.]+) as N\)/g, "[$1]").replaceAll(/\(\(y = y as any\), (.*?)\)(?=\(\))/g, "<$1>");
      expect(text).toBe(want);
      expect(parts(p, [fo])).toEqual([]);
    } finally {
      p.dispose();
    }
  });
});

const ROOT = resolve(import.meta.dirname, "../../..");

/** Every source file under `d`, sorted. */
function sources(d: string): string[] {
  return readdirSync(d, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /(?<!\.d)\.[cm]?[jt]sx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

/** `sf`'s text without the semicolons a line break can stand for (before a
 * statement that starts with a name, or the list's end). */
function withoutSemicolons(sf: ad.SourceFile): string {
  const at = new Set<number>();
  ad.walkPreorder(sf, (n) => {
    const list = (n as { statements?: readonly ad.Statement[] }).statements;
    list?.forEach((s, i) => {
      const next = list[i + 1];
      if (sf.text[s.end - 1] !== ";" || ad.isEmptyStatement(s)) return;
      if (next === undefined || (/[\w$]/.test(sf.text[next.getStart(sf)]!) && sf.text.slice(s.end, next.getStart(sf)).includes("\n"))) at.add(s.end - 1);
    });
    return undefined;
  });
  return [...sf.text].length === sf.text.length ? Array.from(sf.text, (c, i) => (at.has(i) ? "" : c)).join("") : sf.text;
}

/** `sf`'s text with a JSDoc comment in front of every rewrite. */
function withComments(sf: ad.SourceFile, checker: ad.TypeChecker): string {
  const doc = /\.[cm]?jsx?$/.test(sf.fileName) ? "/** @type {any} */ " : "/** Doc. */ ";
  const at = new Set(widenable(sf, checker).filter((r) => !ad.isJsxExpression(r.parent)).map((r) => copyTarget(r).getStart(sf)));
  let out = "";
  let from = 0;
  for (const i of [...at].sort((a, b) => a - b)) {
    out += sf.text.slice(from, i) + doc;
    from = i;
  }
  return out + sf.text.slice(from);
}

describe("every read of the corpus keeps the tree", () => {
  const files = [...sources(join(ROOT, "tests/corpus")), ...sources(join(ROOT, "tests/fixtures"))];
  test.each(["as written", "without semicolons", "after comments"] as const)("%s", (how) => {
    const bad: string[] = [];
    let edits = 0;
    let asserts = 0;
    for (let i = 0; i < files.length; i += 200) {
      const out = mkdtempSync(join(dir, "c-"));
      const paths = files.slice(i, i + 200).map((f, k) => {
        const path = join(out, `${k}-${f.split("/").pop()!}`);
        writeFileSync(path, readFileSync(f));
        return path;
      });
      let p = programOf(paths);
      try {
        if (how !== "as written") {
          const texts = paths.map((f) => {
            const sf = p.getSourceFile(f)!;
            return how === "after comments" ? withComments(sf, p.getTypeChecker()) : withoutSemicolons(sf);
          });
          p.dispose();
          paths.forEach((f, k) => writeFileSync(f, texts[k]!));
          p = programOf(paths);
        }
        const checker = p.getTypeChecker();
        const reads = paths.map((f) => [p.getSourceFile(f)!, widenable(p.getSourceFile(f)!, checker)] as const);
        const widened = reads.map(([sf, rs]) => rewriteFile(sf, rs)).filter((fo) => fo.edits.length > 0);
        edits += widened.reduce((n, fo) => n + fo.edits.length, 0);
        bad.push(...parts(p, widened));
        const asserted = reads.map(([sf, rs]) => rewriteFile(sf, [], assertions(rs, checker))).filter((fo) => fo.asserted.size > 0);
        asserts += asserted.reduce((n, fo) => n + fo.asserted.size, 0);
        bad.push(...parts(p, asserted));
      } finally {
        p.dispose();
      }
    }
    expect(bad).toEqual([]);
    expect(edits).toBeGreaterThan(60_000);
    expect(asserts).toBeGreaterThan(40_000);
  }, 120_000);
});

describe("a place place.ts does not know", () => {
  test("is refused by name, and no read put back", async () => {
    vi.resetModules();
    vi.doMock("../src/frontend/overlay/place.js", async (original) => ({ ...(await original<object>()), unendedBefore: () => null }));
    try {
      const { compile } = await import("../src/index.js");
      const d = mkdtempSync(join(dir, "r-"));
      const entry = join(d, "main.ts");
      writeFileSync(entry, `class B { n = 1; m(): void {} }
let x: B | null = new B()
let s: "a" | "b" = "a"
const put = () => { x = new B(); s = "b" }
if (x && s === "a") {
  put()
  x?.m()
  console.log({ a: 1, b: 2 }[s])
}
`);
      const r = await compile(entry, { outPath: join(d, "p.wasm"), outDir: d, backend: "wasm", narrowingOverlay: true });
      expect(r.ok ? "built" : r.diagnostics.map((g) => `${g.code} ${g.message} at ${g.loc?.start}`)).toEqual([
        `SC1090 checking a narrowed variable again, after a call that may have replaced it, in this statement is not supported yet at ${readFileSync(entry, "utf8").indexOf("{\n  put()")}`,
      ]);
    } finally {
      vi.doUnmock("../src/frontend/overlay/place.js");
      vi.resetModules();
    }
  }, 120_000);
});

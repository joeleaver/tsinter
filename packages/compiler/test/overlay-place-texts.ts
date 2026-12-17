/* Statements with a read of `x` in every place its rewrite may stand, and
 * their overlay text in short: `<C>` for `((x = x as any), C)`, `{C}` for
 * `{v:((x = x as any), C)}.v`, `[x]` for
 * `x = x as any;` (narrowing-overlay-places.test.ts; the places alone, with
 * the rules for them off: wasm-narrowing-overlay-net.test.ts). */
import * as ad from "../src/frontend/ts7/adapter.js";
import { isReferenceRead } from "../src/frontend/narrowing/stale-reads.js";
import { rewritableWhy, type FileOverlay } from "../src/frontend/overlay/rewrite.js";
import { NodeTranslation, ShapeMismatch } from "../src/frontend/overlay/translate.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";

/** What declares `x` and `f`. */
export const TEXT_DECLS = "var x = /** @type {any} */ (f), f = /** @type {any} */ (null);\n";

export const TS_TEXTS: [name: string, src: string, want: string][] = [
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
  ["a comparison that closes an angle", "f(1 < 2, f > x.n)\nf < 2 > x\nf([f < 2, f > x.m()])\nf(1 < 2 | f > x)\nf(1 < 2, (f > x))\nf(1 < 2, () => { f > x })", "f(1 < 2, f > {x.n})\nf < 2 > {x}\nf([f < 2, f > {x.m()}])\nf(1 < 2 | f > {x})\nf(1 < 2, (f > {x}))\nf(1 < 2, () => { f > {x} })"],
  ["after a `>` with no `<`", "f(f > x)\nf(x < 2, f >= x)\nf(f > x, 1 < 2)", "f(f > {x})\nf(<x> < 2, f >= <x>)\nf(f > {x}, 1 < 2)"],
  ["a shift that closes two", "f(1 < 2, 1 < f >> x.n)\nf(1 < 2, 1 < (f >> x))\nf([1 < 2, 1 < f >>> x])\nf(1 < f, 1 < f, f < 2 >>> x)\nf(1 < 2, f > 1 >> x)\nf(f >> x, f >>> x)", "f(1 < 2, 1 < f >> {x.n})\nf(1 < 2, 1 < (f >> {x}))\nf([1 < 2, 1 < f >>> {x}])\nf(1 < f, 1 < f, f < 2 >>> {x})\nf(1 < 2, f > 1 >> {x})\nf(f >> {x}, f >>> {x})"],
  ["two rewrites at one start", "f()\nx.l(v => v < 3).n > x.n ? f() : f()\nx < 1 > x\nx.l < 1 > x > x", "f();\n<x.l>(v => v < 3).n > {x.n} ? f() : f();\n<x> < 1 > {x};\n<x.l> < 1 > {x} > {x}"],
];
/** In JavaScript. */
export const JS_TEXTS: [name: string, src: string, want: string][] = [
  ["a cast", "f(/** @type {string} */ x)\n/** @type {string} */\nx?.m();\n/** @type {string} */ (x).n", "f(/** @type {string} */ /** */<x>);[x]\n/** @type {string} */\nx?.m();\n/** @type {string} */ (<x>).n"],
  ["no comment, or another", "f(x, /* a */ x)\nx.n", "f(<x>, /* a */ <x>);\n<x.n>"],
  ["a typed assignment", "f()\n/** @type {string} */\nx.k = 'a'\n/** Doc. */\nx.k = 'b'", "f();[x]\n/** @type {string} */\nx.k = 'a';[x]\n/** Doc. */\nx.k = 'b'"],
  ["a typed function", "f()\n/** @param {number} a */\nx.k = (a) => a\n/** @returns {number} */ x.p = x.q = function () { return 1 }\n/** @template T\n * @param {T} a */\nx.p ??= (a) => a\n{\n/** @this {string} */\nx.o.p.f = function () {}\n}", "f();[x]\n/** @param {number} a */\nx.k = (a) => a;[x]\n/** @returns {number} */ x.p = <x>.q = function () { return 1 };[x]\n/** @template T\n * @param {T} a */\nx.p ??= (a) => a\n{[x]\n/** @this {string} */\nx.o.p.f = function () {}\n}"],
  ["no type arguments", "f(1 < 2, /** @type {number} */ (f) > x.n)\nf(1 < 2, 1 < f >> x)", "f(1 < 2, /** @type {number} */ (f) > <x.n>)\nf(1 < 2, 1 < f >> <x>)"],
];

/** The reads of `x` in a text above (`x[x]`: both, one in the other's
 * copy). */
export function textReads(p: ad.Ts7Program, sf: ad.SourceFile): ad.Node[] {
  const reads: ad.Node[] = [];
  ad.walkPreorder(sf, (n) => {
    if (ad.isIdentifier(n) && n.text === "x" && n.pos >= TEXT_DECLS.length - 1 && isReferenceRead(n) && rewritableWhy(n, p.getTypeChecker()) === null) reads.push(n);
    return undefined;
  });
  return reads;
}

export function programOf(paths: readonly string[]): ad.Ts7Program {
  return ad.createProgram([...paths, ambientDtsPath(), fallbackDtsPath()], { ...options7(), allowJs: true });
}

/** The trees of each rewritten file, paired: where they part, or null. */
export function parts(p: ad.Ts7Program, overlays: readonly FileOverlay[]): string[] {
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

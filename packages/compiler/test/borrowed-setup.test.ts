/* GH #961: which `[].slice.call(x)` a compile claims, and what the checker
 * then answers (src/frontend/borrowed, overlay/lists.ts):
 *
 *   text       an empty list literal is written as an `any[]`, wherever it
 *              stands, and the texts pair node by node with the original;
 *   types      what is computed from a claimed slice is `any`;
 *   claims     a call whose values go where the checker expects something
 *              narrower is left alone, and with it only its own `[]`;
 *   operators  the operators its values reach, and no others. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import * as ad from "../src/frontend/ts7/adapter.js";
import { type BorrowedSetup, setUpBorrowed } from "../src/frontend/borrowed/setup.js";
import { rewriteFile } from "../src/frontend/overlay/rewrite.js";
import { ambientDtsPath, fallbackDtsPath } from "../src/frontend/program.js";
import { options7 } from "./ts7/harness.js";

const open: { dispose(): void }[] = [];
afterAll(() => {
  for (const p of open.reverse()) p.dispose();
});

function nodes(n: ad.Node): ad.Node[] {
  const out: ad.Node[] = [n];
  ad.forEachChild(n, (c) => {
    out.push(...nodes(c));
  });
  return out;
}

/** `files` (name → text; the last is the entry) set up. */
function load(files: Record<string, string>): { p: ad.Ts7Program; sfs: ad.SourceFile[]; setup: BorrowedSetup } {
  const dir = mkdtempSync(join(tmpdir(), "borrowed-"));
  const paths = Object.entries(files).map(([name, text]) => {
    const f = join(dir, name);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, text);
    return f;
  });
  const p = ad.createProgram([...paths, ambientDtsPath(), fallbackDtsPath()], options7());
  open.push(p);
  const sfs = paths.map((f) => p.getSourceFile(f)!);
  const setup = setUpBorrowed(p, sfs, sfs.at(-1));
  open.push(setup);
  return { p, sfs, setup };
}

const texts = (ns: Iterable<ad.Node>): string[] => [...ns].sort((a, b) => a.pos - b.pos).map((n) => n.getText());
const claimed = (src: string): string[] => texts(load({ "main.js": src }).setup.calls.calls);

describe("an empty list typed any[]", () => {
  test.each([
    ["in a call", "f([].slice);", "f((/** @type {any[]} */ ([])).slice);"],
    ["against a keyword", "function f(){return[].slice}", "function f(){return(/** @type {any[]} */ ([])).slice}"],
    ["after typeof", "g(typeof[].slice);", "g(typeof(/** @type {any[]} */ ([])).slice);"],
    ["over lines", "f([\n].slice);", "f((/** @type {any[]} */ ([\n])).slice);"],
  ])("%s", (_name, src, want) => {
    const sf = load({ "main.js": src }).sfs[0]!;
    const list = nodes(sf).find((n) => ad.isArrayLiteralExpression(n))!;
    expect(rewriteFile(sf, [], new Map(), [list]).text).toBe(want);
  });
});

describe("types after a claimed slice", () => {
  test("the original's nodes answer with any", () => {
    const { sfs, setup } = load({ "main.js": "const f = (x) => [].slice.call(x)[1];\nconst r = f('ab');\nconst all = [].slice.call('ab').map((v) => v);\nconst none = [];\nconsole.log(r, all, none);\n" });
    const c = setup.program.getTypeChecker();
    const typeOf = (name: string): string => c.typeToString(c.getTypeAtLocation(nodes(sfs[0]!).find((n) => ad.isIdentifier(n) && n.text === name)!));
    expect([typeOf("r"), typeOf("all"), typeOf("v")]).toEqual(["any", "any[]", "any"]);
    expect(setup.program.getSourceFile(sfs[0]!.fileName)).toBe(sfs[0]);
  });

  test("a program without such a call is the program itself", () => {
    const { p, setup } = load({ "main.js": "console.log([].join.call('ab'), [1].slice(0), typeof [].slice);" });
    expect(setup.program).toBe(p);
    expect([setup.calls.calls.size, setup.lists.size]).toEqual([0, 0]);
  });
});

/** In a function, so that a caller could catch what the call throws. */
const inside = (body: string): string => `function run(x, y) {\n${body}\n}\ntry { run('ab', 1); } catch {}\n`;
const CALL = "[].slice.call(x)";

describe("claims", () => {
  test.each([
    ["an own variable", `const l = ${CALL}; return l;`],
    ["elements and callbacks", `return ${CALL}.map((v, i) => [v, i]).filter((v) => v[0]);`],
    ["a list that starts empty", `let l = []; l = ${CALL}; return l;`],
    ["pushed into a list that starts empty", `const l = []; l.push(${CALL}[0]); return l;`],
    ["joined to an empty list", `return [].concat(${CALL});`],
    ["reduced into an empty list", `return ${CALL}.reduce((a, v) => { a.push(v); return a; }, []);`],
    ["a choice", `return x ? ${CALL} : [7];`],
    ["compared and added", `return ${CALL}.sort((a, b) => a < b ? -1 : 1).reduce((a, b) => a + b);`],
    ["a method that replaces it with an empty list", `class A { m() { return ${CALL}; } } class B extends A { m() { return []; } } return new B().m();`],
    ["a key, and text to convert", `const o = { a: 1 }; return ${CALL}.map((k) => [o[k], parseInt(k, 10)]);`],
    ["text built up", `let s = ''; for (const v of ${CALL}) s += v; return s;`],
  ])("%s", (_name, body) => {
    expect(claimed(inside(body))).toEqual([CALL]);
  });

  test.each([
    ["a variable that holds numbers", `let l = [1]; l = ${CALL}; return l;`],
    ["a field that holds numbers", `const o = { l: [1] }; o.l = ${CALL}; return o;`],
    ["a parameter with a default", `const g = (l = [1]) => l; return g(${CALL});`],
    ["a sum", `let n = 0; for (const v of ${CALL}) n += v; return n;`],
    ["an update", `const l = ${CALL}; l[0]++; return l;`],
    ["a library's number", `return Math.max(...${CALL});`],
    ["a library's text", `return 'abc'.indexOf(${CALL}[0]);`],
    ["a key", `return [5, 6][${CALL}[0]];`],
    ["pushed into numbers", `const l = [1]; l.push(${CALL}[0]); return l;`],
    ["through a function", `const f = (z) => [].slice.call(z); let l = [1]; l = f(x); return l;`],
    ["through a property", `const o = { f: (z) => [].slice.call(z) }; let l = [1]; l = o.f(x); return l;`],
    ["through a promise", `(async () => { const f = async (z) => [].slice.call(z); let l = [1]; l = await f(x); return l; })();`],
    ["a method replaced by one returning numbers", `class A { m() { return ${CALL}; } } class B extends A { m() { return [1]; } } return new B().m();`],
    ["a method that replaces one returning numbers", `class A { m() { return [1]; } } class B extends A { m() { return ${CALL}; } } return new B().m();`],
  ])("not %s", (_name, body) => {
    expect(claimed(inside(body))).toEqual([]);
  });

  test("the slices whose holes a typed map would lose", () => {
    const whole = (body: string): string[] => texts(load({ "main.js": inside(body) }).setup.calls.whole);
    expect(whole(`return ${CALL}.map((v) => v + '');`)).toEqual([CALL]);
    expect(whole(`const g = (z) => [].slice.call(z); const l = g(x); return l.map((v, i) => i);`)).toEqual(["[].slice.call(z)"]);
    expect(whole(`return Array.prototype.slice.call(x).map((v) => [v]);`)).toEqual(["Array.prototype.slice.call(x)"]);
    expect(whole(`return ${CALL}.map((v) => v).filter((v) => v + '');`)).toEqual([]);
  });

  // Such a `map` answers undefined where the list has a hole.
  const HOLES: readonly (readonly [string, string])[] = [
    ["a deletion", "delete l[1];"],
    ["a write past the end", "l[9] = 1;"],
    ["a write at a position nobody knows", "l[y] = 1;"],
    ["a longer length", "l.length = 9;"],
    ["a destructuring", "[l[5]] = [1];"],
    ["a loop's head", "for (l[5] of [1]) y;"],
    ["a library function", "Reflect.deleteProperty(l, 0);"],
  ];
  test.each(HOLES)("not a list that gets a hole before a typed map: %s", (_name, make) => {
    for (const call of [CALL, "Array.prototype.slice.call(x)"]) {
      const calls = (then: string): string[] => claimed(inside(`const l = ${call}; ${make} return ${then};`));
      expect([calls("l.map((v) => v + '')"), calls("l.map((v) => v)"), calls("l.filter((v) => v + '')")]).toEqual([[], [call], [call]]);
      expect(calls("Array.prototype.map.call(l, (v) => v + '')")).toEqual([]);
      // Nothing could catch the error here, and the answer would be wrong.
      expect(claimed(`let y = 1;\nconst x = [1];\nconst l = ${call};\n${make}\nconsole.log(l.map((v) => v + ''));\n`)).toEqual([]);
    }
  });

  test("a list joined to others before a typed map", () => {
    // (`y` has no type, so what its methods answer keeps its holes.)
    const calls = (list: string): string[] => claimed(inside(`return ${list}.map((v) => v + '');`));
    for (const plain of [`${CALL}.concat([1, 2], "a", 5)`, `[].concat(${CALL})`, `${CALL}.concat(${CALL})`, `y.concat(${CALL})`]) expect(calls(plain), plain).not.toEqual([]);
    for (const other of [`${CALL}.concat([1, , 2])`, `${CALL}.concat(y)`, `[1, ,].concat(${CALL})`, `[${CALL}[0], , 1]`]) expect(calls(other), other).toEqual([]);
  });

  test("not in a function that reads arguments beside its parameters", () => {
    const calls = (params: string): string[] => claimed(`function f(${params}) { return [].slice.call(arguments, 1); }\ntry { f(1); } catch {}\n`);
    expect([calls(""), calls("a"), calls("a, ...b")]).toEqual([["[].slice.call(arguments, 1)"], [], ["[].slice.call(arguments, 1)"]]);
    expect(claimed(`function f(a) { return () => [].slice.call(arguments, 1); }\n`)).toEqual([]);
    expect(claimed(`function f(a) { const g = function () { return [].slice.call(arguments); }; return g(a); }\nf(1);\n`)).toEqual(["[].slice.call(arguments)"]);
  });

  test("each list for itself, a binding's calls together", () => {
    const src = `const s = [].slice;\nfunction a(x) { return s.call(x); }\nfunction b(x) { let l = [1]; l = s.call(x, 1); return l; }\nfunction c(x) { return ${CALL}; }\na(1); b(1); c(1);\n`;
    expect(claimed(src)).toEqual([CALL]);
  });

  test("a binding that certainly holds the method", () => {
    const call = "slice.call(x, 1)";
    const f = `function f(x) { return ${call}; }\n`;
    expect(claimed(`var slice = [].slice;\n${f}f('ab');\n`)).toEqual([call]);
    expect(claimed(`${f}try { f('ab'); } catch {}\nvar slice = [].slice;\n`)).toEqual([]);
    expect(claimed(`var slice = [].slice;\n${f}f('ab');\nslice = null;\n`)).toEqual([]);
  });

  test("a binding used for its calls alone", () => {
    const f = "function f(x) { return slice.call(x, 1); }\nf('ab');\n";
    const all = ["slice.call(x, 1)"];
    expect(claimed(`const slice = [].slice;\n${f}`)).toEqual(all);
    expect(claimed(`const slice = [].slice;\n${f}(slice).apply(f, z);\n`)).toEqual(all);
    for (const use of ["typeof slice;", "if (slice) f(1);", "module.exports = { slice };", "f(slice);", "slice?.call(1);", "slice.call;", "slice.length;"]) {
      expect(claimed(`const slice = [].slice;\n${f}${use}\n`), use).toEqual([]);
    }
    expect(load({ "a.mjs": `export const slice = [].slice;\n${f}` }).setup.calls.calls.size).toBe(0);
    expect(load({ "a.mjs": `const slice = [].slice;\nexport { slice as s };\n${f}` }).setup.calls.calls.size).toBe(0);
  });

  test("where nothing can catch the error, the call runs", () => {
    expect(claimed(`const l = [].slice.call(process.argv, 2);\nconsole.log(Math.floor(l[0]));\n`)).toEqual(["[].slice.call(process.argv, 2)"]);
    expect(claimed(`let n = 0;\ntry { const l = ${CALL.replace("(x)", "('1')")}; n = Math.floor(l[0]); } catch {}\n`)).toEqual([]);
    for (const listens of ["process.on('uncaughtException', () => {});", "process.once('exit', () => {});", "const { on } = process; on.call(process, 'exit', () => {});"]) {
      expect(claimed(`${listens}\nconsole.log(Math.floor([].slice.call('1')[0]));\n`), listens).toEqual([]);
    }
  });

  test("not a value in a statement the lowering refused", () => {
    const src = inside(`const l = ${CALL};\nif (l[0] instanceof y) return l;\nconst g = [() => l, y == x];\nreturn g;`);
    const { sfs, setup } = load({ "main.js": src });
    // (A refusal can name a part of its statement.)
    const refused = (text: string): BorrowedSetup | null => {
      const start = src.indexOf(text);
      return setup.without([{ loc: { file: sfs[0]!.fileName, start, end: start + text.length } }]);
    };
    expect([setup.calls.calls.size, refused("y == x")]).toEqual([1, null]);
    const fewer = refused("y) return")!;
    open.push(fewer);
    expect([fewer.calls.calls.size, fewer.lists.size]).toEqual([0, 0]);
  });

  test("not a value compared by == with anything but null", () => {
    for (const test of ["l[0] == y", "7 != l[0]", "l[0] == l[1]"]) expect(claimed(inside(`const l = ${CALL};\nif (${test}) return l;`)), test).toEqual([]);
    for (const test of ["l[0] == null", "undefined != l[0]", "l.length == y.length", "typeof l[0] == 'string'"]) {
      expect(claimed(inside(`const l = ${CALL};\nif (${test}) return l;`)), test).toHaveLength(1);
    }
  });

  test("a refused statement that only names the value", () => {
    const src = inside(`for (const v of ${CALL}) switch (v) { case 1: return 1; case 'a': return 2; }`);
    const { sfs, setup } = load({ "main.js": src });
    const start = src.indexOf("1:");
    const fewer = setup.without([{ loc: { file: sfs[0]!.fileName, start, end: start + 1 } }])!;
    open.push(fewer);
    expect([setup.calls.calls.size, fewer.calls.calls.size]).toEqual([1, 0]);
  });

  test("nothing is exempt where the build was refused", () => {
    const src = `if (process.argv.length > 9) console.log([].slice.call(process.argv)[0]);\n`;
    const { sfs, setup } = load({ "main.js": src });
    const at = { loc: { file: sfs[0]!.fileName, start: src.indexOf("console"), end: src.indexOf(";") } };
    expect([setup.calls.calls.size, setup.without([at])]).toEqual([1, null]);
    const fewer = setup.without([at], true)!;
    open.push(fewer);
    expect(fewer.calls.calls.size).toBe(0);
  });

  test("a build refused elsewhere has no borrowed call at all", () => {
    for (const src of [inside(`return ${CALL};`), `function f(x) { return [].join.call(x); }\n`]) {
      const { setup } = load({ "main.js": src });
      expect([setup.calls.joins, setup.without([])]).toEqual([true, null]);
      const none = setup.without([], true)!;
      open.push(none);
      expect([none.calls.joins, none.calls.calls.size, none.lists.size, none.without([], true)]).toEqual([false, 0, 0, null]);
    }
    const { setup } = load({ "main.js": "console.log([1].join());\n" });
    expect(setup.without([], true)).toBe(null);
  });

  test("a typed file that takes the list", () => {
    const lib = "export function list(x) { return [].slice.call(x); }\n";
    const calls = (main: string): number => load({ "lib.js": lib, "main.ts": `import { list } from "./lib.js";\n${main}\n` }).setup.calls.calls.size;
    expect(calls("console.log(list('ab').length);")).toBe(1);
    expect(calls("let l: number[] = [1]; try { l = list('ab'); } catch {} console.log(l);")).toBe(0);
  });
});

test("the operators a slice's values reach", () => {
  const src = inside(`const l = ${CALL}; const g = (p, q) => p - q; g(l[0], 2);\nreturn [y * 2, l[0] * 2, -l[1], ~y, l.length + 1, Array.prototype.slice.call(x)[0] % 3];`);
  expect(texts(load({ "main.js": src }).setup.calls.operators)).toEqual(["p - q", "l[0] * 2", "-l[1]", "Array.prototype.slice.call(x)[0] % 3"]);
});

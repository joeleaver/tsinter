/* A void call's value as an argument of a library method (SEMANTICS.md S083).
 * All of them had a build before void mode.
 *
 * READ_ROWS and CHECKED_ROWS: the method reads what the function returned, as
 * Node does (wasm-void-result-matrix.test.ts).
 *
 * CHECKED_ROWS again, with the methods' optional numbers not taught to read a
 * void call's value (wasm-void-retry.test.ts): void mode refuses the program,
 * and it is lowered again, that read undefined (thenables/void-retry.ts).
 * `untaught` is what the program does then.
 *
 *   CK  the call returns undefined: Node's answer, as before void mode
 *   CP  the same in a loop, a closure and other places of a program
 *   CA  the same beside a result kept for a promise, which is still adopted
 *   CV  the call returns something else: refused, it reads undefined, as
 *       before void mode ("before"): the program had a build
 *   CU  a value nothing refused reads, beside a read that is refused: kept
 *   CE  the call runs once, in its place
 *   CN  an object as a number: NaN, unless it has a conversion of its own
 *   CO  the arguments are all evaluated, and then converted in order */
import type { MatrixRow, Outcome } from "./void-result-rows.js";

const M = "match" as const;
type CheckedRow = MatrixRow & { untaught: "match" | "before" };
const read = (id: string, body: string, node: string, payload: Outcome = M): MatrixRow => ({ id, prelude: "", body, node: `${node}\na\n`, payload, nothing: M });
const row = (id: string, body: string, node: string, untaught: CheckedRow["untaught"] = M): CheckedRow => ({ ...read(id, body, node), untaught });

/** `un` and `vo` return nothing, where another function gives a value (or
 * void mode stays off). */
const NONE = "let n = 0; const five = (): number => 5; five(); function un(): undefined { n++; return undefined; } function vo(): void { n++; }\n";
/** `h` and `u` return 5. */
const GIVES = "const five = (): number => 5; const h: () => void = five; const u = five as unknown as () => undefined;\n";
/** All of them, `cu` and `c5` that also print, and a `say`. */
const BOTH = `${GIVES}const log: number[] = []; const un = (): undefined => undefined; const say = (s: string): string => { console.log(s); return s; };
const cu = (): undefined => { console.log("call"); return undefined; }; const c5 = ((): number => { console.log("call"); return 5; }) as unknown as () => undefined;\n`;
const PROMISE = 'let n = 0; const pr = async (): Promise<number> => { await null; console.log("p"); return 1; }; const g: () => void = () => pr(); function un(): undefined { n++; return undefined; }\n';
/** `two`, a number no literal spells, and a class. */
const TWO = "const two = [1, 2].length;\n";
const K = `class K { n = 1; }\n${TWO}`;
/** `o` returns a plain object. */
const O = `${TWO}const o = (() => ({ a: 1 })) as unknown as () => undefined;\n`;
const OWN = 'class P { toString(): string { return "p"; } }\n';
/** `big` and `sym` return what ToNumber refuses. */
const THROWS = `const big = (() => 1n) as unknown as () => undefined; const sym = (() => Symbol("q")) as unknown as () => undefined; const say = (n: number): number => { console.log("say"); return n; };
const attempt = (f: () => number[]): void => { try { console.log(f().join()); } catch (e) { console.log((e as Error).message); } };\n`;
const NO_BIG = "Cannot convert a BigInt value to a number";
const NO_SYM = "Cannot convert a Symbol value to a number";

/** Methods whose argument is read by a path of its own, and values of every
 * kind. */
export const READ_ROWS: readonly MatrixRow[] = [
  read("CK01", `${NONE}console.log([1, 2].join(un()), n);`, "1,2 1"),
  read("CK02", `${NONE}\n// @ts-expect-error void is no separator to TypeScript\nconsole.log([1, 2].join(vo()), n);`, "1,2 1"),
  read("CV01", `${GIVES}console.log([1, 2].join(u()), [1, 2].join(h() as undefined));`, "152 152"),
  read("CV06", `${GIVES}const un = (): undefined => undefined; const z = (() => 0) as unknown as () => undefined; console.log(new ArrayBuffer(8).slice(1, u()).byteLength, new ArrayBuffer(8).slice(z(), z()).byteLength, new ArrayBuffer(8).slice(1, un()).byteLength);`, "4 0 7"),
  read("CV07", `${GIVES}const un = (): undefined => undefined; const nul = (() => null) as unknown as () => undefined; const s = (() => "-") as unknown as () => undefined; console.log(new Uint8Array(2).join(u()), new Uint8Array(2).join(nul()), new Uint8Array(2).join(s()), new Uint8Array(2).join(un()), new Uint8Array(2).join(void u()));`, "050 0null0 0-0 0,0 0,0"),
  read("CV08", `${GIVES}const un = (): undefined => undefined; const t = (() => "2") as unknown as () => undefined; const b = (() => true) as unknown as () => undefined; console.log([1, 2, 3, 4, 5, 6, 7].toSpliced(0, u()).join(), [1, 2, 3].toSpliced(0, t()).join(), [1, 2, 3].toSpliced(0, b()).join(), [1, 2, 3].toSpliced(1, un()).join());`, "6,7 3 2,3 1,2,3"),
  read("CV09", `${GIVES}const o = (() => ({ a: 1 })) as unknown as () => undefined; console.log(new Uint8Array(2).join(o()), "abc".startsWith("a", o()), [1, 2, 3].fill(9, o(), 2).join());`, "0[object Object]0 true 9,9,3"),
  // CV10 (before: stopped by name, as an argument that is no literal follows).
  read("CV10", `${GIVES}const o = (() => ({ valueOf() { console.log("v"); return 1; } })) as unknown as () => undefined; const say = (x: number): number => { console.log("say"); return x; }; console.log("before"); console.log([1, 2, 3, 4].fill(9, o(), say(3)).join());`, "before\nsay\nv\n1,9,9,4"),

  // An object as a number. Before: a value kept with no dynamic form (a
  // class, a Map, an array the program writes) and a function each stopped
  // by name in last place, and any object where an argument that is no
  // literal followed it ("returned an object and other arguments follow").
  read("CN01", `const pick = (): (() => number) => () => 1; const f: () => void = pick; console.log("abcabc".startsWith("a", f() as undefined));`, "true"), // stopped: a function's text (S019)
  read("CN02", `const f: () => void = () => new Map([[1, 2]]); console.log("abcabc".startsWith("a", f() as undefined));`, "true"), // stopped: no dynamic form
  read("CN03", `${K}const f = (() => K) as unknown as () => undefined; console.log(new ArrayBuffer(8).slice(f()).byteLength); console.log(new K().n);`, "8\n1"), // stopped: no dynamic form
  read("CN04", `${K}const f = (() => new K()) as unknown as () => undefined; console.log([1, 2, 3].fill(9, f(), two).join()); console.log(new K().n);`, "9,9,3\n1"), // stopped: an argument follows
  read("CN05", `${K}const f = (() => [1, 2]) as unknown as () => undefined; console.log([1, 2, 3, 4].toSpliced(1, f()).join()); console.log(new K().n);`, "1,2,3,4\n1"), // stopped: no dynamic form
  read("CN06", `${K}const f = (() => () => 1) as unknown as () => undefined; console.log([1, 2, 3, 4].toSpliced(1, f()).join()); console.log(new K().n);`, "1,2,3,4\n1"), // stopped: a function's text (S019)
  read("CN07", `${K}const f = (() => new Map([[1, 2]])) as unknown as () => undefined; console.log(new Uint8Array(new ArrayBuffer(8), f()).length); console.log(new K().n);`, "8\n1"), // stopped: no dynamic form
  read("CN08", `${O}// @ts-expect-error a target is a number to TypeScript
const moved = [1, 2, 3].copyWithin(o(), two).join();
// @ts-expect-error a start is a number to TypeScript
const part = "abc".substr(o(), two);
console.log([1, 2, 3].fill(9, o(), two).join(), moved, part);`, "9,9,3 3,2,3 ab"), // stopped: an argument follows
  read("CN09", `${O}const e = (() => new Error("1")) as unknown as () => undefined; const x = (() => /1/) as unknown as () => undefined; console.log([1, 2, 3].fill(9, e(), two).join(), [1, 2, 3].fill(9, x(), two).join());`, "9,9,3 9,9,3"), // stopped: an argument follows
  // An array's number is its text's: 0, 1, NaN; stopped: an argument follows.
  read("CN10", `${O}const none: number[] = []; const e = (() => none) as unknown as () => undefined; const one = (() => [1]) as unknown as () => undefined; const s = (() => ["1"]) as unknown as () => undefined; const twos = (() => [1, 2]) as unknown as () => undefined;
console.log([1, 2, 3].fill(9, e(), two).join(), [1, 2, 3].fill(9, one(), two).join(), ["x", "y", "z"].fill("w", s(), two).join(), [1, 2, 3].fill(9, twos(), two).join());`, "9,9,3 1,9,3 x,w,z 9,9,3"),
  read("CN11", `${O}console.log([1, 2, 3, 4].fill(9, o(), -1).join());`, "9,9,9,4"), // stopped: `-1` was no literal
  // Beside a class with a `toString`, which none of these is (a function
  // stopped: any conversion in the program was one it might have).
  read("CN12", `${OWN}const f: () => void = () => new Map([[1, 2]]); console.log(new P().toString(), "abc".startsWith("a", f() as undefined));`, "p true"),
  read("CN13", `${OWN}const f: () => void = () => () => 1; console.log(new P().toString()); console.log("abc".startsWith("a", f() as undefined));`, "p\ntrue"),
  // Values that hold a Map have no dynamic form: a dictionary, a tuple, an
  // array of arrays, of objects and of several, each by its own text.
  read("CN14", `${OWN}const m = new Map([[1, 2]]); const dict: Record<string, Map<number, number>> = {}; dict["k"] = m; const d: () => void = () => dict; const pair: [Map<number, number>, number] = [m, 1]; const t: () => void = () => pair; class E { m = m; } const one: [E | number] = [1]; const o: () => void = () => one;
console.log(new P().toString(), "abc".startsWith("a", d() as undefined), "abc".startsWith("a", t() as undefined), "abc".startsWith("b", o() as undefined));`, "p true true true"), // stopped: no dynamic form
  read("CN15", `${OWN}class E { m = new Map([[1, 2]]); } const none: E[][] = []; const inner: (E | number)[][] = [[1]]; const one = [[new E()]]; const e: () => void = () => none; const i: () => void = () => inner; const o: () => void = () => one;
console.log(new P().toString(), "abc".startsWith("b", e() as undefined), "abc".startsWith("b", i() as undefined), "abc".startsWith("a", o() as undefined));`, "p false true true"), // stopped: no dynamic form
  read("CN16", `${OWN}const u: () => void = () => new URLSearchParams(""); const w: () => void = () => new URLSearchParams("a=1"); const b: () => void = () => new Uint32Array([1]); const two: () => void = () => new Uint32Array([1, 2]);
console.log(new P().toString(), "abc".startsWith("a", u() as undefined), "abc".startsWith("a", w() as undefined), "abc".startsWith("b", b() as undefined), "abc".startsWith("a", two() as undefined));`, "p true true true true"), // stopped: no dynamic form
  // A conversion of its own runs, or stops: never NaN.
  read("CN17", `class B { m = new Map([[1, 2]]); } class S extends B { toString(): string { return "1"; } } const mk = (own: boolean): B => own ? new S() : new B(); const f: () => void = () => mk(false); const g: () => void = () => mk(true); console.log("abc".startsWith("a", f() as undefined), "abc".startsWith("b", g() as undefined));`, "true true"),
  read("CN18", `function one(): number { return 1; } one.toString = (): string => "1"; const f: () => void = () => one; console.log("before"); console.log("abc".startsWith("b", f() as undefined));`, "before\ntrue", { stop: "converting a '() => void' function's result to a number, a function or class that may have a conversion of its own", out: "before\n" }),
  // A literal with a `valueOf`, seen through a narrower type that has none
  // (a copy the program could tell from it, so with no dynamic form: S125).
  read("CN19", `const o = { x: 1, valueOf(): number { return 1; } }; const f = (a: { x: number }): number => a.x; const n: { x: number } = o; const g: () => void = () => n; const d: any = JSON.parse("{}"); d.x = 1; console.log(d.x, f(o)); console.log("abc".startsWith("b", g() as undefined));`, "1 1\ntrue", { stop: "reading a '() => void' function's result that has no dynamic form", out: "1 1\n" }),
  // No element has a conversion, but one of its class's subclasses may.
  read("CN20", `class B { n = 1; } class S extends B { toString(): string { return "1"; } } const ms: [Map<number, number>, B] = [new Map([[1, 2]]), new S()]; const f: () => void = () => ms; console.log("before"); console.log("abc".startsWith("a", f() as undefined));`, "before\ntrue"), // stopped: a conversion of its own
  // A text or a number this build does not have, which nobody looks at.
  read("CT01", `${K}const f: () => void = () => () => 1; const m: () => void = () => new Map([[1, 2]]); const a = [1, 2].join(f() as undefined); const b = [1, 2].join(m() as undefined); const c = \`\${f()}\`; const d = \`\${m()}\`; console.log(a.length > 0, b.length > 0, c.length > 0, d.length > 0, new K().n);`, "true true true true 1"), // stopped
  read("CT02", `${K}const f: () => void = () => 1n; const v: any = f(); const w = v?.b; console.log(v?.b, v.c, typeof v, new K().n);`, "undefined undefined bigint 1"), // stopped
  // The name of an arrow a concise arrow returns is its own: none.
  read("CT03", `${K}const f: () => void = () => () => 1; console.log(f(), new K().n);`, "[Function (anonymous)] 1"), // was [Function: f]
  // An any field that a literal's own type calls void: develop has no build.
  read("CT04", `${K}const f: () => void = () => 5; console.log("before"); const q: { r: any } = { r: f() }; console.log(q.r === undefined, new K().n);`, "before\nfalse 1", { refuse: "a '() => void' function's result in an 'any' field of an object literal" }),
  // An object's own conversion, which its type shows, runs.
  read("CT06", `const s = (() => ({ valueOf: () => "1" })) as unknown as () => void; const b = (() => ({ valueOf: () => true })) as unknown as () => void; const both = (() => ({ toString() { return "0"; }, valueOf() { return 1; } })) as unknown as () => void;
console.log("abc".startsWith("b", s() as undefined), "abc".startsWith("b", b() as undefined), "abc".startsWith("b", both() as undefined), [1, 2, 3].fill(9, both() as undefined).join());`, "true true true 1,9,9"), // was false
  // (Alone: beside a literal with a valueOf too, the type does not say that this one has none.)
  read("CT09", `const t = (() => ({ toString() { return "1"; } })) as unknown as () => void; console.log("abc".startsWith("b", t() as undefined), [1, 2, 3].fill(9, t() as undefined).join());`, "true 1,9,9"), // was false
  read("CT07", `const f = (() => ({ valueOf(): number { throw new RangeError("boom"); } })) as unknown as () => void; try { console.log("abc".startsWith("b", f() as undefined)); } catch (e) { console.log((e as Error).message); }`, "boom"), // was false
  read("CT08", `${K}function* gen() { yield 1; } const f: () => void = () => gen(); const v: any = f(); const w = v?.b; const i = v?.[0]; console.log(v?.b, v?.length, new K().n);`, "undefined undefined 1"), // stopped
  // A class's prototype takes no member here.
  read("CN21", `class B { n = 1; }\nB.prototype.toString = (): string => "1"; const f: () => void = () => new B(); console.log("abc".startsWith("b", f() as undefined));`, "true", { refuse: "assignment to non-variables" }),

  // The order. Before: each value was converted where its argument stands.
  read("CO01", `${O}const say = (n: number): number => { console.log("say", n); return n; };
// @ts-expect-error a count with items after it is a number to TypeScript
console.log([1, 2, 3].toSpliced(0, o(), say(7)).join());
console.log(new Uint8Array(new ArrayBuffer(8), o(), say(4)).length);`, "say 7\n7,1,2,3\nsay 4\n4"), // stopped before "say 7"
  read("CO02", `const own = (name: string, n: number) => (() => { console.log(name); return { valueOf() { console.log("value of", name); return n; } }; }) as unknown as () => undefined; const x = own("x", 1); const y = own("y", 3); console.log([1, 2, 3, 4].fill(9, x(), y()).join());`, "x\ny\nvalue of x\nvalue of y\n1,9,9,4"), // stopped after "x"
  // Node's TypeError, after the later argument (stopped before it, saying
  // that the function "returned an object").
  read("CO03", `${THROWS}attempt(() => [1, 2, 3].fill(9, big(), say(2))); attempt(() => [1, 2, 3].fill(9, sym(), say(2)));`, `say\n${NO_BIG}\nsay\n${NO_SYM}`),
  read("CO04", `${THROWS}attempt(() => [1, 2, 3].fill(9, big(), sym())); attempt(() => [1, 2, 3].fill(9, sym(), big()));`, `${NO_BIG}\n${NO_SYM}`), // stopped at the first
  // The separator is the one read before the limit ran (before: "a,b|c",
  // the later separator's pieces).
  read("CO05", `let sep = ","; const f = (() => { sep = "-"; return 5; }) as unknown as () => undefined; console.log("a,b-c".split(sep, f()).join("|"), sep);`, "a|b-c -"),
  // The method took the length before the conversion shortened the array
  // (before: 1,9,9, the shorter length's answer).
  read("CO06", `const xs = [1, 2, 3, 4]; const f = (() => ({ valueOf() { xs.pop(); return 1; } })) as unknown as () => undefined; console.log("before"); console.log(xs.fill(9, f()).join());`, "before\n1,9,9,9", { stop: "a '() => void' function's result as an array method's argument, whose conversion to a number changed the array's length", out: "before\n" }),
];

export const CHECKED_ROWS: readonly CheckedRow[] = [
  // The library's arguments that take undefined.
  row("CK03", `${NONE}console.log("a,b".split(",", un()).length, n);`, "2 1"),
  row("CK04", `${NONE}console.log("abc".startsWith("a", un()), "abc".endsWith("c", un()), n);`, "true true 2"),
  row("CK05", `${NONE}console.log("abc".substr(1, un()), n);`, "bc 1"),
  row("CK06", `${NONE}console.log([1, 2].fill(3, un()).join(), [1, 2].fill(4, 1, un()).join(), n);`, "3,3 1,4 2"),
  row("CK07", `${NONE}console.log([1, 2, 3].copyWithin(0, 1, un()).join(), n);`, "2,3,3 1"),
  row("CK09", `${NONE}console.log(new Uint8Array(new ArrayBuffer(4), un()).length, n);`, "4 1"),

  // Wherever the read is.
  row("CP01", `${NONE}console.log("abc".substr(1, un()).startsWith("b", un()), "a,b,c".split(",", "a,b".split(",", un()).length).length, n);`, "true 2 3"),
  row("CP02", `${NONE}console.log("a,b".split(",", un()).length + [1, 2].fill(3, un(), un()).length, n);`, "4 3"),
  row("CP03", `${NONE}let t = 0; for (let i = 0; i < 3; i++) t += "a,b".split(",", un()).length; console.log(t, n);`, "6 3"),
  row("CP04", `${NONE}const mk = (s: string) => () => s.split(",", un()).length; console.log(mk("a,b")() + mk("c")(), n);`, "3 2"),
  row("CP05", `${NONE}function k<T>(x: T): number { return [x].length + "a,b".split(",", un()).length; } console.log(k(1) + k("s"), n);`, "6 2"),
  row("CP06", `${NONE}class C { a = "a,b".split(",", un()).length; static b = "abc".substr(1, un()); } console.log(new C().a, C.b, n);`, "2 bc 2"),
  row("CP07", `${NONE}async function f(): Promise<number> { await null; return "a,b".split(",", un()).length; } console.log(await f(), n);`, "2 1"),

  // What a promise adopts is still adopted.
  row("CA01", `${PROMISE}const v = g(); await v; let w: void; w = g(); await w; console.log("a,b".split(",", un()).length);`, "p\np\n2"),
  row("CA02", `${PROMISE}async function f() { const v = g(); return v; } await f(); console.log("a,b".split(",", un()).length);`, "p\n2"),
  row("CA03", `${PROMISE}const u: void | Promise<void> = g(); await u; const o = { r: g() }; await o.r; console.log("a,b".split(",", un()).length);`, "p\np\n2"),

  // Another value.
  row("CV02", `${GIVES}console.log("a,b,c,d,e,f".split(",", u()).length);`, "5", "before"),
  row("CV03", `${GIVES}console.log("abcdefgh".startsWith("f", u()));`, "true", "before"),
  row("CV04", `${GIVES}console.log("abcdefgh".substr(1, u()));`, "bcdef", "before"),
  row("CV05", `${GIVES}console.log([1, 2].fill(3, u()).join());`, "1,2", "before"),

  // A returned value that no refused operation reads never stops the program.
  row("CU01", `${BOTH}const wrap = (f: () => void) => f(); wrap(() => log.push(1)); console.log("a,b".split(",", un()).length, log.length);`, "2 1"),
  row("CU02", `${BOTH}const r = h(); console.log("a,b".split(",", un()).length);`, "2"),
  row("CU03", `${BOTH}const r = h(); await r; console.log("abc".substr(1, un()));`, "bc"),
  row("CU04", `${BOTH}function fire(cb: () => void): void { return cb(); } fire(five); console.log([1, 2].fill(3, un()).join());`, "3,3"),

  // Effects before and after.
  row("CE01", `${BOTH}console.log(say("x"), "a,b".split(say(","), cu()).length, say("y"));`, "x\n,\ncall\ny\nx 2 y"),
  row("CE02", `${BOTH}console.log("before"); console.log(say("x"), "a,b,c,d,e,f".split(say(","), c5()).length, say("y")); console.log("after");`, "before\nx\n,\ncall\ny\nx 5 y\nafter", "before"),
  row("CE03", `${BOTH}const take = (f: () => undefined): number => "a,b".split(",", f()).length; for (const f of [cu, cu, c5]) console.log(take(f)); console.log("after");`, "call\n2\ncall\n2\ncall\n2\nafter", "before"),
  row("CE04", `${BOTH}console.log("abcdefgh".substr(1, cu()), [1, 2].fill(3, cu()).join()); console.log("abcdefgh".substr(1, c5())); console.log("after");`, "call\ncall\nbcdefgh 3,3\ncall\nbcdef\nafter", "before"),
];

/* A void call's value as an argument of a library method (SEMANTICS.md S083).
 * All of them had a build before void mode.
 *
 * READ_ROWS and CHECKED_ROWS: the method reads what the function returned, as
 * Node does (wasm-void-result-matrix.test.ts).
 *
 * CHECKED_ROWS again, with the methods' optional numbers not taught to read a
 * void call's value (wasm-void-retry.test.ts): void mode refuses the program,
 * and it is lowered again with that read checked (thenables/void-retry.ts).
 * `untaught` is what the program does then.
 *
 *   CK  the call returns undefined: Node's answer, as before void mode
 *   CP  the same in a loop, a closure and other places of a program
 *   CA  the same beside a result kept for a promise, which is still adopted
 *   CV  the call returns something else: when checked a stop by name
 *   CU  a value nothing refused reads, beside a read that is refused: kept
 *   CE  the call runs once, in its place, and a stop comes at the read */
import type { MatrixRow, Outcome } from "./void-result-rows.js";

const M = "match" as const;
type CheckedRow = MatrixRow & { untaught: Outcome };
const read = (id: string, body: string, node: string, payload: Outcome = M): MatrixRow => ({ id, prelude: "", body, node: `${node}\na\n`, payload, nothing: M });
const row = (id: string, body: string, node: string, untaught: Outcome = M): CheckedRow => ({ ...read(id, body, node), untaught });

/** `un` and `vo` return nothing, where another function gives a value (or
 * void mode stays off). */
const NONE = "let n = 0; const five = (): number => 5; five(); function un(): undefined { n++; return undefined; } function vo(): void { n++; }\n";
/** `h` and `u` return 5. */
const GIVES = "const five = (): number => 5; const h: () => void = five; const u = five as unknown as () => undefined;\n";
/** All of them, `cu` and `c5` that also print, and a `say`. */
const BOTH = `${GIVES}const log: number[] = []; const un = (): undefined => undefined; const say = (s: string): string => { console.log(s); return s; };
const cu = (): undefined => { console.log("call"); return undefined; }; const c5 = ((): number => { console.log("call"); return 5; }) as unknown as () => undefined;\n`;
const PROMISE = 'let n = 0; const pr = async (): Promise<number> => { await null; console.log("p"); return 1; }; const g: () => void = () => pr(); function un(): undefined { n++; return undefined; }\n';
const stops = (out?: string): Outcome => ({ stop: "a '() => void' function's result read as 'undefined' where the function returned another value", ...(out === undefined ? {} : { out }) });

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
  read("CV10", `${GIVES}const o = (() => ({ valueOf() { console.log("v"); return 1; } })) as unknown as () => undefined; const say = (x: number): number => { console.log("say"); return x; }; console.log("before"); console.log([1, 2, 3, 4].fill(9, o(), say(3)).join());`, "before\nsay\nv\n1,9,9,4", { stop: "a '() => void' function's result as a library method's argument, where the function returned an object and other arguments follow", out: "before\n" }),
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
  row("CV02", `${GIVES}console.log("a,b,c,d,e,f".split(",", u()).length);`, "5", stops()),
  row("CV03", `${GIVES}console.log("abcdefgh".startsWith("f", u()));`, "true", stops()),
  row("CV04", `${GIVES}console.log("abcdefgh".substr(1, u()));`, "bcdef", stops()),
  row("CV05", `${GIVES}console.log([1, 2].fill(3, u()).join());`, "1,2", stops()),

  // A returned value that no refused operation reads never stops the program.
  row("CU01", `${BOTH}const wrap = (f: () => void) => f(); wrap(() => log.push(1)); console.log("a,b".split(",", un()).length, log.length);`, "2 1"),
  row("CU02", `${BOTH}const r = h(); console.log("a,b".split(",", un()).length);`, "2"),
  row("CU03", `${BOTH}const r = h(); await r; console.log("abc".substr(1, un()));`, "bc"),
  row("CU04", `${BOTH}function fire(cb: () => void): void { return cb(); } fire(five); console.log([1, 2].fill(3, un()).join());`, "3,3"),

  // Effects before and after.
  row("CE01", `${BOTH}console.log(say("x"), "a,b".split(say(","), cu()).length, say("y"));`, "x\n,\ncall\ny\nx 2 y"),
  row("CE02", `${BOTH}console.log("before"); console.log(say("x"), "a,b,c,d,e,f".split(say(","), c5()).length, say("y")); console.log("after");`, "before\nx\n,\ncall\ny\nx 5 y\nafter", stops("before\nx\n,\ncall\n")),
  row("CE03", `${BOTH}const take = (f: () => undefined): number => "a,b".split(",", f()).length; for (const f of [cu, cu, c5]) console.log(take(f)); console.log("after");`, "call\n2\ncall\n2\ncall\n2\nafter", stops("call\n2\ncall\n2\ncall\n")),
  row("CE04", `${BOTH}console.log("abcdefgh".substr(1, cu()), [1, 2].fill(3, cu()).join()); console.log("abcdefgh".substr(1, c5())); console.log("after");`, "call\ncall\nbcdefgh 3,3\ncall\nbcdef\nafter", stops("call\ncall\nbcdefgh 3,3\ncall\n")),
];

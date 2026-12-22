/* Programs that void mode refused and that had a build before it: a void
 * call's value read by an operation that was never taught one (SEMANTICS.md
 * S083, thenables/void-checked.ts). Run by wasm-void-result-matrix.test.ts.
 *
 *   CK  the call returns undefined: Node's answer, as before void mode
 *   CA  the same beside a result kept for a promise, which is still adopted
 *   CV  the call returns something else: a stop by name, never undefined
 *   CU  a value nothing refused reads, beside a read that is refused: kept
 *   CE  what runs before and after a checked read */
import type { MatrixRow, Outcome } from "./void-result-rows.js";

const M = "match" as const;
const row = (id: string, body: string, node: string, payload: Outcome = M): MatrixRow => ({ id, prelude: "", body, node: `${node}\na\n`, payload, nothing: M });

/** `un` and `vo` return nothing, where another function gives a value (or
 * void mode stays off). */
const NONE = "let n = 0; const five = (): number => 5; five(); function un(): undefined { n++; return undefined; } function vo(): void { n++; }\n";
/** `h` and `u` return 5. */
const GIVES = "const five = (): number => 5; const h: () => void = five; const u = five as unknown as () => undefined;\n";
/** All of them, and a `z` that returns 0. */
const BOTH = `${GIVES}const log: number[] = []; const z: () => void = () => 0; const un = (): undefined => undefined; const say = (s: string): string => { console.log(s); return s; };\n`;
const PROMISE = 'let n = 0; const pr = async (): Promise<number> => { await null; console.log("p"); return 1; }; const g: () => void = () => pr(); function un(): undefined { n++; return undefined; }\n';
const STOPS_AFTER = (out: string): Outcome => ({ stop: "a '() => void' function's result read as 'undefined' where the function returned another value", out });
const STOPS: Outcome = { stop: "a '() => void' function's result read as 'undefined' where the function returned another value" };

export const CHECKED_ROWS: readonly MatrixRow[] = [
  // Optional arguments of the library.
  row("CK01", `${NONE}console.log([1, 2].join(un()), n);`, "1,2 1"),
  row("CK02", `${NONE}\n// @ts-expect-error void is no separator to TypeScript\nconsole.log([1, 2].join(vo()), n);`, "1,2 1"),
  row("CK03", `${NONE}console.log([1, 2, 3].slice(1, un()).length, "abc".slice(1, un()), "abc".substring(1, un()), n);`, "2 bc bc 3"),
  row("CK04", `${NONE}console.log("a".padStart(3, un()) + "|", "abc".startsWith("a", un()), n);`, "  a| true 2"),
  row("CK05", `${NONE}console.log((1.5).toFixed(un()), new Error(un()).message + "|", n);`, "2 | 2"),
  row("CK06", `${NONE}console.log(new Map<string, number>(un()).size, new Set<number>(un()).size, n);`, "0 0 2"),
  // A variable, a spread, and other places of no taught operation.
  row("CK07", `${NONE}const v = un(); console.log([1, 2].join(v), "abc".slice(v), n);`, "1,2 abc 1"),
  row("CK08", `${NONE}const o = { a: 1, ...un() }; console.log(o.a, n);`, "1 1"),

  // What a promise adopts is still adopted.
  row("CA01", `${PROMISE}const v = g(); await v; let w: void; w = g(); await w; console.log("abc".slice(un()));`, "p\np\nabc"),
  row("CA02", `${PROMISE}async function f() { const v = g(); return v; } await f(); console.log("abc".slice(un()));`, "p\nabc"),
  row("CA03", `${PROMISE}const u: void | Promise<void> = g(); await u; const o = { r: g() }; await o.r; console.log("abc".slice(un()));`, "p\np\nabc"),

  // Another value: Node's answer where the operation reads it, or a stop.
  row("CV01", `${GIVES}console.log([1, 2].join(u()), [1, 2].join(h() as undefined));`, "152 152"),
  row("CV02", `${GIVES}console.log("abcdefgh".slice(u()));`, "fgh", STOPS),
  row("CV03", `${GIVES}console.log("a".padStart(u()!, "b"));`, "bbbba", STOPS),
  row("CV04", `${GIVES}const v = h(); await v; console.log("abc".slice(undefined), "abcdefgh".slice(u()));`, "abc fgh", STOPS),

  // A returned value that no refused operation reads never stops the program.
  row("CU01", `${BOTH}const wrap = (f: () => void) => f(); wrap(() => log.push(1)); console.log("abc".slice(un()), log.length);`, "abc 1"),
  row("CU02", `${BOTH}const r = h(); console.log("abc".slice(un()));`, "abc"),
  row("CU03", `${BOTH}if (!z()) console.log("f"); console.log(h() === undefined, String(h()), "abc".slice(un()));`, "f\nfalse 5 abc"),
  row("CU04", `${BOTH}const cbs: (() => void)[] = [h, z]; const rs = cbs.map((c) => c()); console.log(rs.length, "abc".slice(un()));`, "2 abc"),

  // The call runs once, in its place, and the stop comes at the read.
  row("CE01", `${BOTH}const c = (): undefined => { console.log("call"); return undefined; }; console.log(say("a"), "abc".slice(c()), say("b"));`, "a\ncall\nb\na abc b"),
  row("CE02", `${BOTH}const v = u(); console.log("before"); console.log("abcdefgh".slice(v)); console.log("after");`, "before\nfgh\nafter", STOPS_AFTER("before\n")),
  row("CE03", `${BOTH}const v = u(); console.log(typeof v); console.log(say("a"), "abcdefgh".slice(v), say("b"));`, "number\na\nb\na fgh b", STOPS_AFTER("number\na\n")),
];

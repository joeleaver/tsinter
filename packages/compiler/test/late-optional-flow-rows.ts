/* Programs for wasm-late-optional.test.ts: a record that is there on one way
 * through a function and missing on another, for each kind of control flow
 * (the cases on small IR are in late-optional-held-cases.ts). Each is lowered
 * again with `first` known and has to answer as Node. */
import type { Row } from "./two-lane-rows.js";

const row = (id: string, body: string): Row => ({ id: `flow-${id}`, src: `interface S { k: number; first: string | undefined }
interface O { k: number; first?: string }
${body}
for (const n of [9]) { const o: O = { k: n }; console.log(typeof o, o.k); }
export {};` });

export const FLOW: Row[] = [
  row("break", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { let x: S = xs[0]!; while (true) { x = xs[i]!; if (i > 0) break; x.k = 2; break; } const c = { ...x, k: 5 }; return JSON.stringify(c) + Object.keys(c).join(); };
console.log(f(0), f(1));`),
  row("continue", `const xs: S[] = [{ k: 1, first: undefined }];
let n = 0;
const f = (): string => { let out = ''; let x: S = xs[0]!; for (let i = 0; i < 3; i++) { if (i === 1) { x = xs[7]!; continue; } out += Object.keys({ ...x, k: i }).join() + ';'; } return out; }; console.log(f(), n);`),
  row("for-update", `const xs: S[] = [{ k: 1, first: undefined }, { k: 0, first: 'b' }];
const log: string[] = [];
const f = () => { let x: S = xs[0]!; let i = 0; for (; i < 2 && x.k >= 0; log.push(Object.keys({ ...x, k: i }).join())) { i++; x = xs[i]!; if (i > 1) break; } x = xs[5]!; log.push(Object.keys({ ...x, k: 1 }).join()); }; f(); console.log(log);`),
  row("label", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { const x: S = xs[i]!; out: { if (i > 0) break out; x.k = 3; } return Object.keys({ ...x, k: 1 }).join(); };
console.log(f(0), f(1));`),
  row("label-loop", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { let x: S = xs[i]!; outer: for (const a of [1, 2]) { for (const b of [1, 2]) { if (i > 0) break outer; if (a === b) continue outer; x.k = a; } } return Object.keys({ ...x, k: 1 }).join(); };
console.log(f(0), f(1));`),
  row("try", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { const x: S = xs[i]!; try { x.k = 4; } catch { } return Object.keys({ ...x, k: 1 }).join(); };
console.log(f(0), f(1));`),
  row("catch", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { let x: S = xs[0]!; try { x = xs[i]!; if (i > 0) throw new Error('e'); x.k = 1; } catch { return 'c' + Object.keys({ ...x, k: 1 }).join(); } return Object.keys({ ...x, k: 1 }).join(); };
console.log(f(0), f(1));`),
  row("finally", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { let o = '';
const x: S = xs[i]!; try { if (i > 0) return 'r'; x.k = 1; } finally { o = Object.keys({ ...x, k: 1 }).join(); console.log(o); } return o; }; console.log(f(0), f(1));`),
  row("boxed", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (): string => { let x: S = xs[0]!;
const show = () => Object.keys({ ...x, k: 1 }).join(); const a = show(); x = xs[3]!; return a + show(); }; console.log(f());`),
  row("async-throws", `const xs: S[] = [{ k: 1, first: undefined }];
async function no(): Promise<void> { throw new Error('x'); } function f(i: number): string { const x: S = xs[i]!; if (i > 0) { no().catch(() => console.log('c')); } return Object.keys({ ...x, k: 1 }).join(); } console.log(f(0), f(1));`),
  row("switch", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (n: number): string => { let x: S = xs[0]!; x.k = n; switch (x.k) { case 1: x = xs[5]!; case 2: return Object.keys({ ...x, k: 1 }).join(); default: x = xs[6]!; } return 'd' + Object.keys({ ...x, k: 1 }).join(); };
console.log(f(1), f(2), f(3));`),
  row("short", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number, q: boolean): string => { const x: S = xs[i]!;
const b = q && x.k > 0; return String(b) + Object.keys({ ...x, k: 1 }).join(); }; console.log(f(0, true), f(1, false));`),
  row("short2", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number, q: boolean): string => { const x: S = xs[i]!;
const b = q || x.k > 0 ? 'y' : 'n'; return b + Object.keys({ ...x, k: 1 }).join(); }; console.log(f(0, true), f(1, true));`),
  row("chain", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (i: number): string => { const x: S = xs[i]!;
const b = (x as S | undefined)?.k; return String(b) + Object.keys({ ...x, k: 1 }).join(); }; console.log(f(0), f(1));`),
  row("recursion", `const xs: S[] = [{ k: 1, first: undefined }];
function a(x: S, n: number): string { return n === 0 ? Object.keys({ ...x, k: 1 }).join() : b(n % 2 ? xs[n]! : x, n - 1); } function b(x: S, n: number): string { return a(x, n); } console.log(a(xs[0]!, 0), a(xs[0]!, 1), a(xs[0]!, 2));`),
  row("param", `const xs: S[] = [{ k: 1, first: undefined }];
function f(x: S, i: number): string { x.k = 1; x = xs[i]!; return Object.keys({ ...x, k: 1 }).join(); } console.log(f(xs[0]!, 0), f(xs[0]!, 1));`),
  row("alias", `const xs: S[] = [{ k: 1, first: undefined }];
function f(i: number): string { let x: S = xs[i]!;
const y = x; x = xs[0]!; x.k = 2; return Object.keys({ ...y, k: 1 }).join() + Object.keys({ ...x, k: 1 }).join(); } console.log(f(0), f(1));`),
  row("write-value", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (): string => { let x: S = xs[0]!; x.k = (x = xs[4]!, 7); return Object.keys({ ...x, k: 1 }).join(); };
console.log(f(), xs);`),
  row("forof", `interface L { s: S; list: number[] } const xs: S[] = [{ k: 2, first: undefined }];
const f = (): string => { let x: S = xs[0]!;
let o = ''; for (const c of String(x.k + 10)) { o += c + Object.keys({ ...x, k: 1 }).join() + ';'; x = xs[9]!; } return o; }; console.log(f());`),
  row("dowhile", `const xs: S[] = [{ k: 1, first: undefined }];
const f = (): string => { let x: S = xs[0]!;
let i = 0; let o = ''; do { o += Object.keys({ ...x, k: i }).join() + ';'; if (i === 0) { x = xs[8]!; i++; continue; } i++; } while (i < 2); return o; }; console.log(f());`),
  row("throw-order", `const xs: S[] = [{ k: 1, first: undefined }];
const say = (s: string) => { console.log(s); return s; };
for (const i of [0, 1]) try { const x = xs[i]!; const t = { ...x, first: say('v') }; x.first = say('w'); console.log(t, x); } catch (e) { console.log((e as Error).message); }`),
];

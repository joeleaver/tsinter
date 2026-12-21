/* GH #798: a call whose callee is an optional member step — `o?.m()`,
 * `o?.[k]()`, `o?.a.b()`, `o?.[k].m()`, `o?.m?.()` — is that step's chain.
 * A null or undefined `o` skips the key, the call and its arguments, and
 * the whole expression answers undefined; otherwise the call runs over the
 * guarded `o`, with `this` bound to it. `o?.[k]()` lowered as a call of
 * the finished `o?.[k]` instead, so a nullish `o` threw "is not a
 * function" (exprs/optional-chain.ts, calls/call-early.ts). Both WasmGC
 * lanes; every answer is Node's. */
import { describe, test } from "vitest";
import { check, type Row } from "./two-lane-rows.js";

const PRE = `let n = 0;
const side = (): "f" => { n++; return "f"; };
const say = (t: string, f: () => unknown): void => { try { console.log(t, f()); } catch (e) { console.log(t, e instanceof TypeError, (e as Error).message); } };
const k = "f";`;

const ROWS: Row[] = [
  {
    // 'any' receivers: nullish ones, a record, and a class instance whose
    // method reads 'this'.
    id: "any-receivers",
    src: `${PRE}
const ka = "a";
class Q { tag = "q"; f(): string { return "Q:" + this.tag; } m(): string { return "m:" + this.tag; } }
const live: any = { f: () => "LF", a: { b: () => "AB" }, m: () => "LM", nf: 5 };
for (const o of [undefined, null, live, new Q()] as any[]) {
  say("[k]()", () => o?.[k]());
  say("[side()]()", () => o?.[side()]());
  say(".m()", () => o?.m());
  say("[k](side())", () => o?.[k](side()));
  say("[side()]().length", () => o?.[side()]().length);
  say(".a.b()", () => o?.a.b());
  say("[ka].b()", () => o?.[ka].b());
  console.log("n", n);
}
const q: any = new Q();
say("this", () => q?.[k]() + q?.["m"]());
say("not a function", () => live?.nf());
say("not a function, computed", () => live?.["nf"]());
say("missing", () => live?.["zz"]());`,
  },
  {
    // Static receivers: one record arm, several record arms, and a class
    // instance, each behind undefined or null.
    id: "static-receivers",
    src: `${PRE}
type R = { tag: string; f: () => string; g?: () => string; a: { b: () => string } };
type A = { kind: "a"; f: () => string }; type B = { kind: "b"; f: () => string };
class C { tag: string; inner: C | undefined; constructor(t: string, i?: C) { this.tag = t; this.inner = i; } m(): string { return "m:" + this.tag; } }
const mk = (t: string, g: boolean): R => g ? { tag: t, f: () => "F" + t, g: () => "G" + t, a: { b: () => "B" + t } } : { tag: t, f: () => "F" + t, a: { b: () => "B" + t } };
const gr = (b: number): R | undefined => b === 0 ? undefined : mk("r" + b, b > 1);
const gn = (b: number): R | null => b === 0 ? null : mk("n" + b, b > 1);
const gu = (b: number): A | B | undefined => b === 0 ? undefined : b === 1 ? { kind: "a", f: () => "A" } : { kind: "b", f: () => "B" };
const gc = (b: number): C | null => b === 0 ? null : new C("c" + b, b > 1 ? new C("in") : undefined);
for (const b of [0, 1, 2]) {
  say("r.f()", () => gr(b)?.f()); say("r[k]()", () => gr(b)?.[k]()); say("r[side()]()", () => gr(b)?.[side()]());
  say("n[side()]()", () => gn(b)?.[side()]()); say("r.a.b()", () => gr(b)?.a.b()); say("r[k]().length", () => gr(b)?.[k]().length);
  say("r.g?.()", () => gr(b)?.g?.()); say("n.g?.()", () => gn(b)?.g?.());
  say("u.f()", () => gu(b)?.f()); say("u[side()]()", () => gu(b)?.[side()]());
  say("c.m()", () => gc(b)?.m()); say("c.inner?.m()", () => gc(b)?.inner?.m()); say("c.inner!.m()", () => gc(b)?.inner!.m());
  console.log("n", n);
}`,
  },
  {
    // `o?.m?.()` over 'any' binds `o` first, then reaches the engine's
    // optional method call, which the WasmGC backend refuses by name. It
    // was refused as a computed member value.
    id: "any-optional-method-call",
    src: `${PRE}
const o: any = Math.random() > 2 ? {} : undefined;
console.log(o?.m?.());`,
    refuses: /SC3001/,
    refusesText: /expr:jsOp/,
  },
];

for (const backend of ["wasm", "wasm-native"] as const) {
  describe(`a call of an optional member step (${backend})`, () => {
    for (const row of ROWS) test(row.id, () => check(row, backend), 120_000);
  });
}

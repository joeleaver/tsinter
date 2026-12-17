// GH #627: `{ ...base }` lists its members in canonical order and Node in
// base's own order, so a crossing into dynamic code holds them in hidden
// locals. An array literal in an `unknown` slot, and a copy of a JSON value,
// cross in a pass over the finished functions (islandViewPass), which must
// declare those locals in whichever function holds the literal.
const base = { port: 80, host: "x" };
const over = { port: 2, host: "y" };
type R = { port: number; host: string };
const parsed = JSON.parse('{"host":"j"}') as R;
function show(x: unknown, n: number = 0): number { console.log(x, n); return n; }
{ // top level
  show([{ ...base }]);
}
{ // a copy of a JSON value
  const c = { ...base, ...parsed }; console.log(c, c.port);
}
// instance fields
class A1 { f: any = [{ ...base }]; g: number = show([{ ...base }]); }
show(new A1().f, new A1().g);
// static field and block
class A2 { static s: unknown = [{ ...base }]; static { const c = { ...base, ...parsed }; console.log(c, c.port); } }
show(A2.s);
// static field
class A3 { static s: unknown = [{ ...base }]; }
show(A3.s);
// private field
class A4 { #p: unknown = [{ ...base }]; p(): unknown { return this.#p; } }
show(new A4().p());
// subclass without a constructor
class A5 { f: unknown = [{ ...base }]; }
class B5 extends A5 { g: unknown = [{ ...over }]; }
const b5 = new B5(); show(b5.f); show(b5.g);
{ // default parameter
  function d(x: unknown = [{ ...base }]): void { show(x); }
  d(); d(1);
}
{ // arrow
  const a = (x: unknown = [{ ...base }]): unknown => x;
  show(a());
}
// constructor and method defaults
class M6 { q: unknown; constructor(q: unknown = [{ ...base }]) { this.q = q; } m(x: unknown = [{ ...base }]): unknown { return x; } }
show(new M6().q); show(new M6().m());
// generic
function g<T>(v: T): T { show([{ ...base }]); const c = { ...base, ...parsed }; console.log(c, c.port); return v; }
g(1); g("a");
{ // loop
  for (let i = 0; i < 2; i++) { show([{ ...base }], i); const c = { ...base, ...parsed }; console.log(c, c.port); }
}
{ // closure
  const n = [1, 2].map((v) => { show([{ ...base }], v); const c = { ...base, ...parsed }; console.log(c, c.port); return v; }); console.log(n);
}
{ // generator
  function* gen(): Generator<number> { show([{ ...base }]); yield 1; const c = { ...base, ...parsed }; console.log(c, c.port); }
  for (const v of gen()) console.log(v);
}
{ // async
  async function f(): Promise<void> { show([{ ...base }], await Promise.resolve(5)); const c = { ...base, ...parsed }; console.log(c, c.port); }
  f();
}
{ // switch
  switch (base.port) { case 80: show([{ ...base }]); }
}
{ // evaluation order
  const say = (n: number): number => { console.log("ev", n); return n; };
  show([{ ...base, b: say(1), a: say(2) }, { ...over, port: say(3) }]);
}
// getter
class G7 { get v(): number { return show([{ ...base }]); } }
console.log(new G7().v);
{ // catch
  try { throw new Error("e"); } catch { show([{ ...base }]); } finally { show([{ ...base }]); }
}
{ // object method
  const o = { m(): void { show([{ ...base }]); } };
  o.m();
}
{ // conditional
  const t: unknown = base.port > 1 ? [{ ...base }] : 1; show(t);
}
{ // short circuit
  const t = base.port > 1 && show([{ ...base }]); console.log(t);
}
{ // return
  function r(): unknown { return [{ ...base }]; }
  show(r());
}

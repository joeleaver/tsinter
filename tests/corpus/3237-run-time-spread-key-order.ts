// GH #633: spread literals whose key order only the run knows. An optional
// key may be absent or come late, a conditional spread or a null source brings
// nothing, and a Record's keys are its own.
{ // optional keys of the source
  type R = { a?: number; b: number };
  const r: R = { b: 1 };
  const o = { ...r, a: 2 };
  console.log(Object.keys(o).join());
  function f(c: boolean, u: { x: number; y: number } | undefined) {
    const k = { ...(c ? { z: 1 } : {}), b: 2 };
    console.log(Object.keys(k).join());
    const m = { ...u, a: 3 };
    console.log(Object.keys(m).join());
  }
  f(true, { x: 1, y: 2 }); f(false, undefined);
}
{ // conditional and absent sources
  type U = { a?: number; b?: number; c?: number };
  function f(c: boolean, u: { b?: number; a?: number } | undefined): void {
    const k: U = { ...(c ? { c: 1 } : {}), a: 2 };
    console.log(Object.keys(k).join());
    const m: U = { ...u, c: 3 };
    console.log(Object.keys(m).join());
  }
  f(true, { b: 1, a: 2 }); f(false, undefined);
}
{ // late keys, explicit undefined, defaults
  // the run decides
  type O = { a?: number; b: number; u?: number | undefined };
  function go(o: O, c: boolean, n: { y: number; x: number } | null): void {
    console.log({ ...o, a: 2 }, { ...o, a: "s", q: 1 });
    const r = { w: 0, ...o, u: 1 }; console.log(r, Object.keys(r).join());
    console.log({ ...(c ? { z: 1 } : {}), b: 2 }, { b: 2, ...(c ? {} : { z: 1 }), a: 1 });
    console.log({ ...n, a: 1 });
    const d = { x: 5, y: 6 }; console.log({ ...d, ...n }, { ...n, ...d });
    const z = { ...(c ? { z: undefined } : {}), b: 2 }; console.log(z, Object.keys(z).join());
  }
  const late: O = { b: 1 }; late.a = 9;
  go(late, true, { y: 1, x: 2 }); go({ a: 1, b: 2, u: undefined }, false, null); go({ b: 3 }, true, null);
}
{ // Record sources spread into a declared type
  type Cfg = { a?: number; b?: number; c?: number };
  const e1: Record<string, number | undefined> = { c: 1, a: 2 };
  const e2: Record<string, number | undefined> = { b: 3, a: 4 };
  const cfg: Cfg = { ...e1, ...e2 };
  console.log(cfg, Object.keys(cfg).join(), JSON.stringify(cfg));
  const un: Record<string, number | undefined> = { c: undefined, b: 1 };
  const c2: Cfg = { ...un };
  console.log(c2, Object.keys(c2).join());
}
{ // a JSON value's order, and a clone's
  // optional shape from JSON, then spread
  type J = { n?: number; s: string };
  const parsed = JSON.parse('{"s":"v","n":2}') as J;
  const o = { ...parsed, z: 1 };
  console.log(Object.keys(o).join(), o);
  const c = structuredClone({ ...parsed, n: 3 }); console.log(c);
  const src: J = { s: "k", n: 1 };
  const d = { ...src, z: 1 }; console.log(d, structuredClone(d));
}
{ // an optional key the override fills
  type R = { b: number; a?: number };
  const r: R = { b: 1 }; r.a = 5;
  const s: { a?: number; b: number } = { b: 1, a: 7 };
  const o = { ...s, a: 2 };
  console.log(Object.keys(o).join());
  const p = { ...s, b: 9, c: 1 };
  console.log(Object.keys(p).join(), JSON.stringify(p), p);
}
function g<T>(o: T): T[] { return [o]; }
{ // fresh literals into generics and into any
  const a0 = { n: 1, t: [1, 2] }, b0 = { t: [3], n: 2 };
  const p = { ...a0, x: 1 }, q = { ...b0, x: 2 }; console.log(p, q);
  console.log(g({ ...b0, x: 5 }), g<{ x: number; n: number; t: number[] }>({ ...b0, x: 6 }));
  const any1: any = JSON.parse("{}"); const c: any = any1.k ? any1 : { ...b0, x: 7 }; console.log(c);
  const dy = (o: any): void => { o.z = 1; console.log(o); }; dy({ ...b0, x: 8 }); dy({ x: 1, t: [2], n: 3 });
}
{ // a record whose keys come in another order than its type's, spread or assigned wherever a copy can land
  type Show = (n: string, v: unknown) => void;
  const show: Show = (n, v) => console.log(n, Object.keys(v as object).join(), JSON.stringify(v), v);
  interface Opts { port: number; host: string }
  const o: Opts = { host: "h", port: 1 }, on = o.port === 1;
  show("argument", { ...o, w: 1 });
  const u: unknown = { ...o }; show("unknown", u);
  const us: unknown[] = [{ ...o }, { ...o, k: 1 }]; show("element", us);
  show("ternary", on ? { ...o, w: 1 } : null);
  const t: any = on ? { ...o, w: 1 } : 5; t.add = 1; show("ternary any", t);
  const ret = (): unknown => ({ ...o }); show("return", ret());
  let later: unknown = null; later = { ...o, z: 0 }; show("assignment", later);
  const n: any = { inner: { ...o }, list: [{ ...o }] }; n.inner.p = 1; n.list[0].q = 2; show("nested", n);
  const un: string | Opts = on ? { ...o } : "s"; show("union", un);
  const dyn: any = o; show("from any", { ...dyn, x: 1 });
}
{ // into an index signature
  interface B { zb: number; za: number }
  const b: B = { za: 2, zb: 1 }, b2: B = { zb: 1, za: 2 }, on = b.zb === 1;
  const print = <T extends object>(r: T): void => console.log(Object.keys(r).join(), JSON.stringify(r), r);
  const r1: Record<string, number> = { ...b }; print(r1);
  const r2: Record<string, number> = { ...b2, q: 1 }; print(r2);
  const r3: Record<string, number> = { q: 1, ...b, zb: 9 }; print(r3);
  const take = (r: Record<string, number>): void => print(r); take({ ...b });
  const r4: Record<string, number | undefined> = { ...(on ? {} : { k: 5 }), z: 1, k: 2 }; print(r4);
  const r5: Record<string, number | undefined> = { a: 1, ...(on ? { a: undefined } : {}), b: 2 }; print(r5);
  const m: Record<string, number> = { c: 1 };
  const r6: Record<string, number> = { ...m, ...b, w: (m.c = 9), x: (m.d = 4), y: (b.za = 8) }; print(r6);
  print(m);
}
{ // Object.assign: the target's keys, then each source's
  interface S { sp: number; sh: string }
  const s: S = { sh: "h", sp: 1 }, x = { b: 1, c: "q" }, y = { c: "w", a: 3, b: 5 };
  const into = Object.assign({ ...s }, { c: 1 }); console.log(into, Object.keys(into).join()); into.sp = 4; console.log(into);
  const merged = Object.assign({}, x, y); console.log(merged, JSON.stringify(merged), { ...merged, z: 1 });
  const rec: Record<string, number | string> = { q: 1 }; Object.assign(rec, s); console.log(rec);
  const any: any = { f: 1 }; Object.assign(any, s); console.log(any);
}
{ // a literal handed on by an expression into an any or unknown slot, wherever the slot is
  interface T { t1: number; t2: string }
  const src: T = { t2: "b", t1: 1 }, keep: T = { t1: 7, t2: "k" }, on = src.t1 === 1, off = !on;
  const none = (): T | null => (on ? null : keep), some = (): T | null => (on ? keep : null);
  const show = (n: string, v: any): void => { v.add = 1; console.log(n, Object.keys(v).join(), JSON.stringify(v), v); };
  const i: { w: any } = { w: on ? { ...src } : null }; show("property", i.w);
  const u: { n: number; w: unknown } = { n: 1, w: on ? { ...src, k: 1 } : null }; show("unknown property", u.w);
  const d: { n: number; d: { w: any } } = { n: 1, d: { w: off ? null : { k: 0, t: on ? [{ ...src }] : 5 } } };
  show("nested", d.d.w); show("nested element", d.d.w.t[0]);
  const l: { w: any }[] = [{ w: on ? { ...src } : "s" }]; show("element", l[0]!.w);
  const f = (o: { w: any }): any => o.w; show("argument", f({ w: on ? (off ? 1 : { ...src }) : null }));
  const r = (): { w: unknown } => ({ w: none() ?? { ...src } }); show("return", r().w);
  const o: { w: any } = { w: none() || { ...src } }; show("or", o.w);
  const a: { w: any } = { w: on && { ...src } }; show("and", a.w);
  const c: { w: any } = { w: 0 }; c.w = (on ? { ...src } : null)!; show("assignment", c.w);
  const t: [number, any] = [1, on ? { ...src } : null]; show("tuple", t[1]);
  const two: { w: any } = { w: off ? { ...src, j: 1 } : { ...keep, k: 2 } }; show("two", two.w);
  const k: { w: any } = { w: off ? { ...src } : keep }; k.w.t2 = "w"; console.log(k.w === keep, keep.t2, k);
  const n: { w: any } = { w: some() ?? { ...src } }; keep.t1 = 8; console.log(n.w === keep, n);
  console.log(src, i, u, l, i.w === src);
}

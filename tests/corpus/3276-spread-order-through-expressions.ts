// GH #633: a spread literal over a record built in another order than its
// type, handed on by an expression before it reaches a dynamic slot: a
// parenthesis, a cast, `satisfies`, a comma, a non-null assertion, a
// conditional (one arm, two arms, nested, with a typed record in the other
// arm), `&&` and `||`, a binding, an enclosing object or array. Node's key
// order survives each, into an any property, an unknown binding, an any
// container and an argument.
interface T { t1: number; t2: string }
const src: T = { t2: "b", t1: 1 };
const keep: T = { t2: "k", t1: 7 };
const on = src.t2 === "b", off = !on;
let ticks = 0;
function tick(): void { ticks++; }
function read(n: string, v: any): void {
  console.log(n, v, JSON.stringify(v), v !== null && typeof v === "object" ? Object.keys(v).join() : "-");
}
function grow(n: string, v: any): void {
  const tg: any = Array.isArray(v) ? v[0] : v.in !== undefined ? v.in : v;
  tg.add = 1;
  tg.t2 = "w";
  console.log(n, v, JSON.stringify(v), keep.t2);
}
const f = (o: any): any => o;
{ // into an any property
  const p1: { w: any } = { w: ({ ...src, k: 1 }) }; read("paren", p1.w);
  const p2: { w: any } = { w: { ...src, k: 1 } as unknown }; read("as unknown", p2.w);
  const p3: { w: any } = { w: (on ? { ...src, k: 1 } : null) as any }; read("conditional as any", p3.w);
  const p4: { w: any } = { w: { ...src, k: 1 } satisfies object }; read("satisfies", p4.w);
  const p5: { w: any } = { w: (on ? { ...src, k: 1 } : null) satisfies object | null }; read("conditional satisfies", p5.w);
  const p6: { w: any } = { w: (tick(), { ...src, k: 1 }) }; read("comma", p6.w);
  const p7: { w: any } = { w: (on ? { ...src, k: 1 } : null)! }; read("non-null", p7.w);
  const p8: { w: any } = { w: on ? (off ? null : { ...src, k: 1 }) : 5 }; read("nested conditional", p8.w);
  const p9: { w: any } = { w: off ? { ...src, k: 1 } : { ...src, j: 2 } }; read("two spreads", p9.w);
  const p10: { w: any } = { w: on ? { ...src, k: 1 } : keep }; read("typed record in the other arm", p10.w);
  const p11: { w: any } = { w: off ? { ...src, k: 1 } : keep }; read("the typed record taken", p11.w);
  const p12: { w: any } = { w: on && { ...src, k: 1 } }; read("and", p12.w);
  const p13: { w: any } = { w: { in: { ...src, k: 1 } } }; read("enclosing object", p13.w);
  const p14: { w: any } = { w: on ? { in: on ? { ...src, k: 1 } : null } : null }; read("enclosing conditionals", p14.w);
  const p15: { w: any } = { w: [on ? { ...src, k: 1 } : null] }; read("enclosing array", p15.w);
  const p16: { w: any } = { w: on ? [{ ...src, k: 1 }] : null }; read("array in a conditional", p16.w);
  const t = on ? { ...src, k: 1 } : null; const p17: { w: any } = { w: t }; read("bound first", p17.w);
}
{ // into an unknown binding, an any container, an argument
  const u1: unknown = { ...src, k: 1 } as any; read("unknown, as any", u1);
  const u2: unknown = (tick(), on ? { ...src, k: 1 } : null); read("unknown, comma", u2);
  const u3: unknown = off ? { ...src, k: 1 } : { ...src, j: 2 }; read("unknown, two spreads", u3);
  const u4: unknown = on ? { in: { ...src, k: 1 } } : null; read("unknown, enclosing", u4);
  const i1: any = { w: (on ? { ...src, k: 1 } : null)! }; read("any container, non-null", i1.w);
  const i2: any = { w: on ? (off ? null : { ...src, k: 1 }) : 5 }; read("any container, nested", i2.w);
  const i3: any = { w: [on ? { ...src, k: 1 } : null] }; read("any container, array", i3.w);
  read("argument, satisfies", f({ ...src, k: 1 } satisfies object));
  read("argument, or", f((off ? src : null) || { ...src, k: 1 }));
  read("argument, enclosing conditionals", f(on ? { in: on ? { ...src, k: 1 } : null } : null));
  read("argument, typed record taken", f(off ? { ...src, k: 1 } : keep));
}
{ // keys added afterwards stay on the copy
  const a: { w: any } = { w: ({ ...src, k: 1 }) }; grow("grown paren", a.w);
  const b: unknown = on ? { in: { ...src, k: 1 } } : null; grow("grown enclosed", b);
  const c: any = { w: [on ? { ...src, k: 1 } : null] }; grow("grown element", c.w);
  grow("grown argument", f(off ? { ...src, k: 1 } : { ...src, j: 2 }));
}
keep.t1 = 99; src.t1 = 98;
console.log(src, keep, ticks);

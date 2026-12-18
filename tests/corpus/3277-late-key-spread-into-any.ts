// GH #633: a spread over a record whose optional key was written after it
// was built (so it comes last), or never, landing in dynamic slots; beside
// them, a spread over a record built in its type's order, and a literal that
// copies the fields by name, which keep their order everywhere too.
interface O { o1?: number; o2: string }
const late: O = { o2: "b" };
late.o1 = 1;
const never: O = { o2: "n" };
const typed: O = { o2: "k" };
typed.o1 = 7;
const on = late.o2 === "b", off = !on;
function read(n: string, v: any): void {
  console.log(n, v, JSON.stringify(v), v !== null && typeof v === "object" ? Object.keys(v).join() : "-");
}
function grow(n: string, v: any): void {
  const tg: any = v.in !== undefined ? v.in : v;
  tg.add = 1;
  tg.o2 = "w";
  console.log(n, v, JSON.stringify(v), Object.keys(tg).join(), typed.o2);
}
const f = (o: any): any => o;
{ // the late key
  const a: { w: any } = { w: on ? { ...late } : null }; read("property", a.w);
  const b: unknown = on ? { ...late, k: 1 } : null; read("unknown", b);
  const c: any = { w: on ? { in: { ...late } } : null }; read("nested", c.w);
  read("argument", f(on ? { ...late, k: 2 } : typed));
  const d: any[] = [0, (on ? { ...late } : null)!]; read("element", d[1]);
  function r(): unknown { return off ? null : { ...late, j: 1 }; } read("return", r());
  const e: { w: any } = { w: { ...late, o2: "x" } }; read("overridden", e.w);
  const g: { w: any } = { w: { ...late, o3: 0, o1: 5 } }; read("late key overridden", g.w);
  const h: unknown = { ...never, k: 1 }; read("never written", h);
  const i: { w: any } = { w: on ? { ...never, o1: 3 } : null }; read("written by the literal", i.w);
  const j: { w: any } = { w: off ? { ...late } : typed }; read("the typed record taken", j.w);
}
{ // keys added afterwards
  const a: { w: any } = { w: on ? { ...late } : null }; grow("grown", a.w);
  const b: unknown = on ? { in: { ...late, k: 1 } } : null; grow("grown nested", b);
  grow("grown argument", f({ ...never }));
}
// built in its type's order, and copied by name
interface U { u1: number; u2: string }
const inOrder: U = { u1: 1, u2: "b" };
{
  const a: { w: any } = { w: on ? { ...inOrder } : null }; read("in order", a.w);
  const b: unknown = { u1: inOrder.u1, u2: inOrder.u2 }; read("by name", b);
  const c: any = { w: on ? { u2: "z", u1: 2 } : null }; read("by name, reordered", c.w);
  grow("grown by name", f(on ? { u1: inOrder.u1, u2: inOrder.u2 } : inOrder));
  read("in order, conditional", f(on ? { ...inOrder, k: 1 } : inOrder));
}
late.o1 = 98; inOrder.u1 = 98;
console.log(late, never, typed, inOrder);

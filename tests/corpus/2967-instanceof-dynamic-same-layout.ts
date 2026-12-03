// GH #300: `instanceof` on an `unknown` or `any` value asks the instance's
// run-time class, never its layout. D1, D2 and P have one field each of
// the same type, so a test by struct shape would take any of them (or a
// plain record of that shape) for the others.
class D1 {
  a = 11;
}
class D2 {
  b = 22;
}
class P {
  a = 0;
}

const mk = (): unknown => new D2();
const u = mk();
console.log(u instanceof D1, u instanceof D2);

const mka = (): any => new D2();
const v = mka();
console.log(v instanceof D1, v instanceof D2);

const id = (x: unknown): unknown => x;
const rec: { a: number } = { a: 5 };
const vr = id(rec);
console.log(vr instanceof D1, vr instanceof P);

const vp = id(new P());
console.log(vp instanceof D1, vp instanceof P);

const bag: unknown[] = [new D1(), new D2(), new P()];
for (const x of bag) console.log(x instanceof D1, x instanceof D2, x instanceof P);

// A dynamic value leaving into a class slot is checked by the same test.
const back: any[] = [new D1(), new P()];
const d: D1 = back[0];
console.log(d.a);

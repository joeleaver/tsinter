// GH #300: `instanceof` on an `unknown` or `any` value asks the instance's
// run-time class, never its layout — here classes in hierarchies. S1 and
// S2 extend B with fields of the same type, and R1/R1a and R2/R2a are two
// unrelated hierarchies of one layout.
class B {}
class S1 extends B {
  x = 1;
}
class S2 extends B {
  y = 2;
}

const mk = (): unknown => new S2();
const w = mk();
console.log(w instanceof S1, w instanceof S2, w instanceof B);

const mka = (): any => new S1();
const z = mka();
console.log(z instanceof S1, z instanceof S2, z instanceof B);

class R1 {
  r = 1;
}
class R1a extends R1 {
  k = 1;
}
class R2 {
  r = 2;
}
class R2a extends R2 {
  k = 2;
}

const anyId = (x: any): any => x;
const r2a: R2 = new R2a();
const v2 = anyId(r2a);
console.log(v2 instanceof R1, v2 instanceof R1a, v2 instanceof R2, v2 instanceof R2a);

const id = (x: unknown): unknown => x;
const v1 = id(new R1());
console.log(v1 instanceof R1, v1 instanceof R1a, v1 instanceof R2);

const bag: unknown[] = [new S1(), new S2(), new R1a(), new R2(), new B()];
for (const x of bag) console.log(x instanceof B, x instanceof S1, x instanceof S2, x instanceof R1, x instanceof R1a, x instanceof R2);

// A dynamic value leaving into a class slot is checked by the same test.
const back: any[] = [new S1(), new R1a()];
const s: B = back[0];
const r: R1 = back[1];
console.log(s instanceof S1, r instanceof R1a);

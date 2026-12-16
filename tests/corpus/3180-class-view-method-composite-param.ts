// A class instance shared with dynamic code hands out its methods through
// its view. A method's record, array or record-or-undefined parameter
// takes a value shared from typed code as that same value, by reference
// (SEMANTICS.md S115, the class-view method note). Playweft's body.ts
// passes a GameObject (with get/set over a Handle record) into
// `o: unknown` only to brand-check it; such a class used to refuse at
// compile time.
interface Handle { comp: number; field: string }

class Obj {
  #idx: number;
  constructor(i: number) { this.#idx = i; }
  #live(verb: string, asking?: number): boolean { return verb.length + (asking ?? 0) + this.#idx > 0; }
  get(f: Handle): number { return f.comp + this.#idx; }
  set(f: Handle, v: number): void { f.comp = v; }
  sum(xs: number[]): number { let t = 0; for (const x of xs) t += x; xs.push(t); return t; }
  maybe(f: Handle | undefined): string { return f === undefined ? "none" : f.field; }
  static liveness(o: unknown, verb: string, asking?: number): boolean | undefined {
    return o !== null && typeof o === "object" && #idx in o ? o.#live(verb, asking) : undefined;
  }
}

const g = new Obj(1);
console.log(Obj.liveness(g, "x", 2), Obj.liveness(5, "x"), g.get({ comp: 1, field: "a" }));

// Dynamic code calls the methods with values typed code shared with it.
const dyn: any = g;
const h: Handle = { comp: 1, field: "pos" };
const xs: number[] = [1, 2, 3];
const shared: any = { h, xs };
console.log(dyn.get(shared.h));
dyn.set(shared.h, 7);
console.log(h.comp, dyn.get(h));
console.log(dyn.sum(shared.xs), xs.length, xs[3]);
console.log(dyn.maybe(h), dyn.maybe(undefined));
const m = dyn.get;
console.log(typeof m, m === dyn.get, m.call(g, h));

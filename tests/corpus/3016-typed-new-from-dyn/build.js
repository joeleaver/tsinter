// The JavaScript spelling: `new Float32Array(x)` (and the other kinds)
// over a value known only at run time.
const show = (a) => {
  let s = "";
  for (let i = 0; i < a.length; i++) s += (i ? "," : "") + a[i];
  return a.constructor.name + "(" + a.length + ") " + s;
};

export function runJs() {
  const parts = JSON.parse('{"positions":[0,1.1,2,-3.5,1e40,-0],"tris":[0,1,4294967297,-1],"n":3,"s":"2","bad":"x","nul":null,"yes":true}');
  const pos = new Float32Array(parts.positions);
  console.log(show(pos));
  console.log(show(new Uint32Array(parts.tris)), show(new Int32Array(parts.tris)), show(new Uint8Array(parts.tris)));
  console.log(show(new Float32Array(parts.n)), show(new Uint32Array(parts.s)), show(new Int32Array(parts.bad)));
  console.log(show(new Float32Array(parts.missing)), show(new Uint32Array(parts.nul)), show(new Int32Array(parts.yes)));
  const held = JSON.parse("{}");
  held.f = pos;
  held.u = new Uint32Array([7, 4294967295]);
  held.b = new Uint8Array([200, 7]);
  console.log(show(new Int32Array(held.f)), show(new Float32Array(held.u)), show(new Uint32Array(held.b)), show(new Uint8Array(held.u)));
  const copy = new Float32Array(held.f);
  copy[0] = 9;
  console.log(pos[0], copy[0], copy !== pos);
  held.sp = [1, , 3];
  console.log(show(new Float32Array(held.sp)), show(new Uint32Array(held.sp)));
  for (const bad of [-1, Infinity]) {
    try {
      held.n = bad;
      new Uint32Array(held.n);
    } catch (e) {
      console.log(e instanceof RangeError, e.message);
    }
  }
  held.n = 2.5;
  const make2 = (K, x, y) => new K(x, y);
  console.log(show(new Int32Array(held.n)), show(make2(Float32Array, held.f, 99)), show(make2(Uint8Array, [1, 2], 5)));
}

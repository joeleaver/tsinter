// A typed array passed to a dynamic call, stored in a dynamic value and
// read back into a typed slot: one array throughout, as in Node. Index
// writes from the dynamic side convert like a typed write (fround, ToUint32,
// ToInt32) and are seen by the typed side; past the end they do nothing.
const G = globalThis as any;

G.take = (x: any) => x.length;
const u = new Uint32Array([0, 1, 2]);
console.log(G.take(u), G.take(new Uint32Array(4)), G.take(new Float32Array(2)));
const h: any = { u };
console.log(h.u[2], h.u === u);

// Dynamic-side writes, seen by the typed side.
G.poke = (x: any, i: number, v: any) => {
  x[i] = v;
};
G.poke(u, 0, -1);
G.poke(u, 1, "7");
G.poke(u, 2, 4294967301);
G.poke(u, 3, 9);
console.log(u[0], u[1], u[2], u.length);
h.u[0] = 1.9;
h.u[1] = true;
h.u[2] = null;
console.log(u[0], u[1], u[2]);

const f = new Float32Array(3);
const hf: any = f;
hf[0] = 1.1;
hf[1] = NaN;
hf[2] = "x";
hf[3] = 5;
console.log(f[0], f[1], f[2], f.length);

const i32 = new Int32Array(3);
G.poke(i32, 0, 2147483648);
G.poke(i32, 1, -2147483649);
G.poke(i32, 2, undefined);
console.log(i32[0], i32[1], i32[2]);

// Back into typed slots: the same array.
const back: Uint32Array = h.u;
const backF: Float32Array | null = hf;
const none: Int32Array | null = h.missing ?? null;
console.log(back === u, backF === f, none === null);
back[0] = 77;
console.log(h.u[0], u[0]);

// A function returning a typed array to dynamic code, and one taking it back.
G.make = (): Float32Array => f;
G.size = (a: Float32Array | null): number => (a === null ? 0 : a.length);
const mk: any = G.make();
console.log(mk === f, G.size(mk), G.size(null));
const made: Float32Array = G.make();
made[2] = 0.5;
console.log(f[2], hf[2]);

// Views over one buffer stay distinct arrays; a write through one is seen
// through the other.
const view = u.subarray(1);
const hv: any = view;
const viewBack: Uint32Array = hv;
console.log(viewBack === view, viewBack === u, hv.length, hv[0]);
hv[0] = 123;
console.log(u[1]);

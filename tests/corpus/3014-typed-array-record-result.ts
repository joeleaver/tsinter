// A record of typed arrays returned to dynamic code (Playweft
// bridge.ts:349, `G.pw_meshRead = meshRead`): the result union
// `MeshOut | "model" | null` crosses, the record as a copy whose typed-array
// fields are the SAME arrays, so a later write on the typed side is seen
// through the dynamic record, and the reverse, as in Node.
const G = globalThis as any;

type MeshOut = { positions: Float32Array; normals: Float32Array | null; triangles: Uint32Array; ids: Int32Array };

const store: MeshOut[] = [];

function meshRead(i: number): MeshOut | "model" | null {
  if (i === 0) return null;
  if (i === 1) return "model";
  const m: MeshOut = {
    positions: new Float32Array([i, 2, 3]),
    normals: i > 4 ? new Float32Array([0.5]) : null,
    triangles: new Uint32Array([0, 1, 2]),
    ids: new Int32Array([-i]),
  };
  store.push(m);
  return m;
}
G.pw_meshRead = meshRead;

const m: any = G.pw_meshRead(5);
console.log(m.positions.length, m.positions[0], m.triangles[2], m.normals[0], m.ids[0]);
console.log(G.pw_meshRead(1), G.pw_meshRead(0), G.pw_meshRead(3).normals);

// The fields are the stored arrays.
const s = store[0]!;
console.log(m.positions === s.positions, m.triangles === s.triangles, m.normals === s.normals);
s.positions[1] = 7.7;
s.triangles[0] = 42;
console.log(m.positions[1], m.triangles[0]);
m.positions[2] = 1.5;
m.ids[0] = 3.9;
console.log(s.positions[2], s.ids[0]);

// A prototype and freeze over the dynamic record (stdlib.js's MESH object),
// from a reader that keeps no copy of its own; its arrays are the caller's.
const shared = new Float32Array([4, 5, 6]);
const tris = new Uint32Array([2, 1, 0]);
G.pw_meshPeek = (): MeshOut | "model" | null => ({ positions: shared, normals: null, triangles: tris, ids: new Int32Array(1) });
const k: any = G.pw_meshPeek();
const MESH = {
  get count(): number {
    return 1;
  },
};
Object.setPrototypeOf(k, MESH);
Object.freeze(k);
console.log(Object.isFrozen(k), k.count, k.positions[0], k.normals, k.positions === shared);
// Freezing the record does not freeze its typed arrays.
shared[0] = 11;
k.triangles[0] = 9;
console.log(k.positions[0], tris[0]);

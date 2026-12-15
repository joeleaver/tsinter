// Prototype-literal methods (SEMANTICS.md S161; Playweft stdlib/mesh.ts):
// a frozen object literal of methods with an explicit `this: I`, set as a
// data record's prototype by Object.setPrototypeOf. Calls dispatch on the
// prototype; what Node shows of the record (printing, keys, JSON, `in`,
// hasOwn, frozen state) stays its own data; copies lose the prototype.
interface MeshData { positions: number[]; triangles: number[]; normals?: number[] }
interface Mesh {
  readonly positions: number[];
  readonly triangles: number[];
  readonly normals?: number[];
  vertexCount(): number;
  scaled(k: number): number[];
  describe(label: string): string;
}

const branded = new WeakSet<object>();

const MESH = Object.freeze({
  vertexCount(this: Mesh): number {
    return this.positions.length / 3;
  },
  scaled(this: Mesh, k: number): number[] {
    return this.positions.map((p) => p * k);
  },
  describe(this: Mesh, label: string): string {
    const n = this.normals === undefined ? "no normals" : `${this.normals.length} normals`;
    return `${label}: ${this.vertexCount()} vertices, ${this.triangles.length / 3} triangles, ${n}`;
  },
});

function mesh(data: MeshData): Mesh {
  Object.setPrototypeOf(data, MESH);
  Object.freeze(data);
  branded.add(data);
  return data as Mesh;
}

const tri = mesh({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 1, 2] });
const quad = mesh({ positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], triangles: [0, 1, 2, 0, 2, 3], normals: [0, 0, 1] });

console.log(tri.vertexCount(), quad.vertexCount());
console.log(tri.scaled(2));
console.log(tri.describe("tri"));
console.log(quad.describe("quad"));

// What Node shows of the record is its own data.
console.log(tri);
console.log(quad);
console.log(Object.keys(quad), JSON.stringify(tri));
console.log("vertexCount" in tri, "describe" in quad, "positions" in tri, "normals" in tri, "normals" in quad);
console.log(Object.hasOwn(tri, "vertexCount"), Object.hasOwn(tri, "positions"));
console.log(Object.isFrozen(tri), branded.has(tri));

// Setting a prototype on a frozen record throws, as in Node.
try {
  Object.setPrototypeOf(tri, MESH);
  console.log("same prototype: no throw");
} catch (e) {
  console.log(String(e));
}

// A spread copy loses the prototype: its methods are gone.
const copy: Mesh = { ...tri };
console.log(copy, "vertexCount" in copy, branded.has(copy));
try {
  copy.vertexCount();
} catch (e) {
  console.log(String(e));
}
try {
  console.log(copy.describe("copy"));
} catch (e) {
  console.log(String(e));
}

// Through an array, a parameter and a ternary.
const meshes: Mesh[] = [tri, quad, copy];
let total = 0;
for (const m of meshes) {
  try {
    total += m.vertexCount();
  } catch (e) {
    console.log(String(e));
  }
}
console.log(total);
try {
  meshes[2]!.scaled(3);
} catch (e) {
  console.log(String(e));
}
const pick = (m: Mesh, other: Mesh, first: boolean): number => (first ? m : other).vertexCount();
console.log(pick(tri, quad, false), pick(quad, copy, true));

// structuredClone copies the data and drops the prototype.
const cloned = structuredClone(quad) as Mesh;
console.log(cloned, "describe" in cloned);
try {
  cloned.describe("clone");
} catch (e) {
  console.log(String(e));
}

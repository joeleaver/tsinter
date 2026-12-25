// The bridge: a hit is an object, a miss a scalar.
import * as raw from "pw";

const G = globalThis as unknown as Record<string, unknown>;
G.pw_action = (kind: number): boolean | number | number[] | null => {
  if (kind === 0) return raw.give_f64(1) !== 0;
  if (kind === 1) return raw.give_f64(2);
  if (kind === 2) return [raw.give_f64(3), raw.give_f64(4)];
  return null;
};
G.pw_plane = (idx: number): number[] | false | null => {
  if (idx < 0) return null;
  if (idx === 0) return false;
  const out: number[] = [];
  for (let i = 0; i < 6; i++) out.push(raw.give_f64(i) + idx);
  return out;
};
G.pw_socket = (idx: number, name: string): { ref: string; kind: "2d" | "3d" } | number => {
  if (idx < 0) return idx;
  return { ref: `${name}:${idx}`, kind: name === "" ? "2d" : "3d" };
};
const mesh = (n: number): Mesh => ({ positions: new Float32Array([n, n + 0.5, n + 1]), triangles: new Uint32Array([0, 1, n]) });
G.pw_mesh = (idx: number): Mesh | "model" | null => (idx < 0 ? null : idx === 0 ? "model" : mesh(idx));
G.pw_cut = (idx: number): [Mesh | null, Mesh | null] | string => (idx < 0 ? "no such mesh" : [mesh(idx), null]);
const held: { count: number } = { count: 0 };
G.pw_held = (idx: number): { count: number } | string => (idx === 0 ? held : "");

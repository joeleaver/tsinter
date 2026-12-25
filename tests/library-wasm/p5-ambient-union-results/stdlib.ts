// The stdlib: tells a hit from a miss as the engine's own library does.
type Read = boolean | number | string | [number, number] | [number, number, number] | null;
export function get(kind: number): Read {
  if (kind < 9) return pw_action(kind);
  return "text";
}
export function plane(idx: number): { readonly point: readonly number[]; readonly normal: readonly number[] } | null {
  const p = pw_plane(idx);
  if (p === null) throw new Error("no camera");
  if (p === false) return null;
  return Object.freeze({ point: Object.freeze([p[0], p[1], p[2]] as const), normal: Object.freeze([p[3], p[4], p[5]] as const) });
}
export function under(idx: number, socket: string | undefined): { under: string; kind: "2d" | "3d" } {
  const found = pw_socket(idx, socket === undefined ? "" : socket);
  if (typeof found === "number") throw new Error(`no socket (${found})`);
  return { under: found.ref, kind: found.kind };
}
export function corners(idx: number): number {
  const found = pw_mesh(idx);
  if (found === null) throw new Error("no mesh");
  if (found === "model") throw new Error("still loading");
  return found.positions.length + found.positions[1] + found.triangles[2];
}
export function cut(idx: number): string {
  const both = pw_cut(idx);
  if (typeof both === "string") throw new RangeError(both);
  const side = (s: Mesh | null): string => (s === null ? "none" : String(s.positions[0]));
  return `${side(both[0])} ${side(both[1])}`;
}
export function hold(): string {
  const a = pw_held(0);
  const b = pw_held(0);
  if (typeof a === "string" || typeof b === "string") return "a word";
  a.count += 1;
  return `${a === b} ${b.count} ${pw_held(1) === ""}`;
}

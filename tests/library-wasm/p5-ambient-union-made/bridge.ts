// The bridge: each function has the type it was written with.
const G = globalThis as unknown as Record<string, unknown>;
G.pw_spot = (idx: number, name: string): { at: string; side: "left" | "right" } | number => {
  if (idx < 0) return idx;
  return { at: `${name}:${idx}`, side: name === "" ? "left" : "right" };
};
G.pw_wide = (kind: number): boolean | number | number[] | null => {
  if (kind === 0) return true;
  if (kind === 1) return false;
  if (kind === 2) return 0.25;
  if (kind === 3) return null;
  const x = kind / 2;
  const y = -1;
  return [x, y];
};
G.pw_pair = (kind: number): boolean | number | [number, number] | null => {
  if (kind === 0) return true;
  if (kind === 1) return false;
  if (kind === 2) return 0.25;
  if (kind === 3) return null;
  const x = kind / 2;
  const y = -1;
  return [x, y];
};
function filled(n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(i + 0.5);
  return out;
}
G.pw_list = (idx: number): number[] | false | null => (idx < 0 ? null : idx === 0 ? false : filled(6));
interface Built { xs: Float32Array; ks: Uint32Array }
G.pw_shape = (idx: number): Built | "none" | null => {
  if (idx < 0) return null;
  if (idx === 0) return "none";
  const out: Built = { xs: new Float32Array([idx]), ks: new Uint32Array([0, 1, idx]) };
  return out;
};
const missing = (what: string): Error => new RangeError(`${what} is not here`);
G.pw_part = (): never => {
  throw missing("part");
};
G.pw_make = (): never => {
  throw new Error("make");
};
G.pw_sides = (): never => {
  throw missing("sides");
};

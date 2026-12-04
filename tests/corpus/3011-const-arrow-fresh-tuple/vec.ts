// An exported `const` arrow: no importer can rebind it (an ES module's
// imports are read-only views of the exporter's binding), so every call
// of it, here or in main.ts, runs this one function.
export const vec2 = (a: number): [number, number] => {
  const r: [number, number] = [a, 0];
  r[1] = a * 2;
  return r;
};

export function pairs(n: number): number[] {
  const out: number[] = [];
  for (const v of n > 9 ? [n] : vec2(n)) out.push(v);
  return out;
}

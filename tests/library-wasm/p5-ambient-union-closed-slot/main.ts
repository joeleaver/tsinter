interface Kit {
  field<Names extends string>(name: string): { name: string; width: number } & { readonly names?: Names };
  readonly version: number;
}
const kit: Kit = {
  field(name: string) {
    return { name, width: 5 };
  },
  version: 1,
};
const made = { n: 4 };
(globalThis as unknown as Record<string, unknown>).pw_spot = (x: number): { n: number } | number => (x > 0 ? made : x);
const pair: [number, number] = [2, 1];
const other: number[] = [3];
function first(t: [number, number] | undefined, by: number): number[] {
  const r: number[] = t ?? other;
  r[0] = by;
  return r;
}
export function all(x: number): string {
  const s = pw_spot(x);
  if (typeof s !== "number") s.n++;
  const f = kit.field<"a" | "b">("team");
  const r = first(typeof s === "number" ? undefined : pair, f.width);
  return `${typeof s === "number" ? s : s.n} ${made.n} ${f.name} ${f.names} ${r.join()} ${pair.join()} ${other.join()}`;
}

import "./bridge.ts";

function said(f: () => string): string {
  try {
    return f();
  } catch (e) {
    return `${e instanceof RangeError} ${(e as Error).name}: ${(e as Error).message}`;
  }
}
const word = (v: boolean | number | [number, number] | null): string => {
  if (!Array.isArray(v)) return `${typeof v} ${v}`;
  const [x, y] = v;
  return `pair ${x} ${y} ${v.length} ${JSON.stringify(v)}`;
};
export function spot(idx: number, name: string): string {
  const r = pw_spot(idx, name);
  return typeof r === "number" ? `miss ${r}` : `${r.at} ${r.side}`;
}
export function wide(kind: number): string {
  return word(pw_wide(kind));
}
export function pair(kind: number): string {
  return word(pw_pair(kind));
}
export function list(idx: number): string {
  const p = pw_list(idx);
  return p === null ? "none" : p === false ? "off" : `${p.length} ${p.join()}`;
}
export function shape(idx: number): string {
  const m = pw_shape(idx);
  if (m === null || m === "none") return String(m);
  return `${m.xs[0]} ${m.xs.length} ${m.ks[2]}`;
}
export function thrown(): string {
  const all = [(): Shape | string | null => pw_part(1), (): Shape | string | null => pw_make(1), (): Shape | string | null => pw_sides(1)];
  return all.map((f) => said(() => typeof f())).join("; ");
}

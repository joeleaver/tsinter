import "./bridge.ts";
function told(r: { n: number } | number): string {
  return typeof r === "number" ? `n${r}` : `r${r.n}`;
}
export function typed(): string {
  return told(pw_f(new Float32Array([1, 2])));
}
export function clone(): string {
  return told(pw_f(structuredClone({ a: 1 })));
}

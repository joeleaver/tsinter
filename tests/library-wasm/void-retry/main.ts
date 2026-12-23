// A program void mode refuses (`vis` returns a copy of `q`, and `unknown`
// values are compared) is lowered again in library mode too (SEMANTICS.md
// S083): the exports, their results and the state between calls are Node's.
const q = { x: 2, z: 4 };
const vis: (p: { x: number }) => void = (p) => p;
let calls = 0;
const count = (): void => { calls++; };
export function compared(k: number): number {
  vis(q);
  const v: unknown = count();
  return v === k ? -1 : q.z;
}
export function called(): number { return calls; }

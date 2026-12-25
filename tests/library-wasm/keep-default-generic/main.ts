import * as pw from "pw";
type T = [number, number];
const l: T[] = [[1, 2]];
const d0 = [0];
const get = async (i: number): Promise<T> => l[i]!;
const o: { a: any; b: number } = {
  a: <X>(x: X): number => {
    const f = async (): Promise<number[]> => {
      const z: number[] = ((await get(0)) as T | undefined) ?? d0;
      await null;
      return z;
    };
    f();
    return 1;
  },
  b: 1,
};
const ws = new WeakSet<object>();
const bad: any = JSON.parse("1");
function add(): void {
  ws.add(bad);
}
let keep = (): number[] => [];
let last: number[] = [];
function h(on: boolean): void {
  if (!on) return;
  keep = () => (l[0] as T | undefined) ?? d;
  const d = [0];
  last = d;
}
export function run(): void {
  try {
    add();
    try {
      h(false);
    } catch {
      pw.log("inner");
    }
    JSON.parse("1");
  } catch {
    pw.log("outer");
  }
  pw.log("end" + o.b);
}
export function two(): void {
  h(true);
  pw.log("two" + last.length + keep().length);
}

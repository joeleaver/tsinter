// Erased exports beside live ones: `ek` (declare) and `Shape` (a type)
// are not in the module record; `ok` and `area` are.
export declare const ek: number;
export interface Shape {
  w: number;
}
export const ok = 1;
export const area = (s: Shape): number => s.w * 2;

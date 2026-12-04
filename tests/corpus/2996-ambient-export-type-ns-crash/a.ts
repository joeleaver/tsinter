// `export declare const ek` merged with a namespace that holds only types:
// type stripping erases both (the namespace emits nothing), so this module
// exports `ok` but not `ek`.
export declare const ek: number;
export namespace ek { export type T = number; }
export const ok = 1;
console.log("a.ts runs");

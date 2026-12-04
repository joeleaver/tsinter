// `export declare` defines nothing: type stripping erases the statement, so
// this module exports `ok` and `readHere` but not `ek`.
export declare const ek: number;
export const ok = 1;
export const readHere = (): number => ek;
console.log("a.ts runs");

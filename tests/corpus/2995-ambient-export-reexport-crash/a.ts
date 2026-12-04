// `export declare` defines nothing: type stripping erases the statement, so
// this module exports `ok` but not `ek`.
export declare const ek: number;
export const ok = 1;
console.log("a.ts runs");

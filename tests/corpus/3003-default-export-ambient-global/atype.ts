// `export default Size` of a type alias: the statement still reads `Size`
// off the global object, which defines it here, so nothing throws.
type Size = { w: number };
(globalThis as unknown as Record<string, unknown>).Size = "a global";
export default Size;
console.log("atype runs");

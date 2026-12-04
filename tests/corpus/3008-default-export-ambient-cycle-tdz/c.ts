import "./d.ts";
declare const q: string;
(globalThis as unknown as Record<string, unknown>).q = "q from the global object";
export default q;
console.log("c done");

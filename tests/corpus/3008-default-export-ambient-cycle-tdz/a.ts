import "./b.ts";
declare const k: number;
(globalThis as unknown as Record<string, unknown>).k = 9;
export default k;
(globalThis as unknown as Record<string, unknown>).k = 10;
console.log("a done");

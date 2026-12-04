// An expression default over an ambient global: evaluated once, here.
declare const base: number;
(globalThis as unknown as Record<string, unknown>).base = 20;
export default base * 2 + 1;

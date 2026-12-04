// `export default k` of a `declare const`: the default is the global
// object's `k` when the statement runs (9), not the later write (10).
declare const k: number;
(globalThis as unknown as Record<string, unknown>).k = 9;
export default k;
(globalThis as unknown as Record<string, unknown>).k = 10;

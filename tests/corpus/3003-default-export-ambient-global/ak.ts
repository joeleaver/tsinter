// `export default k` of a `declare const` snapshots the global object's
// value at the statement: the later write does not reach importers.
declare const k: number;
(globalThis as unknown as Record<string, unknown>).k = 7;
export default k;
(globalThis as unknown as Record<string, unknown>).k = 8;

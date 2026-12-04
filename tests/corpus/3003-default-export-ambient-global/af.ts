// `export default f` of a `declare function`: type stripping erases the
// declaration but not the export, so the module's `default` is whatever
// the global object holds under `f` when the statement runs.
declare function f(): number;
(globalThis as unknown as Record<string, unknown>).f = (): number => 42;
export default f;

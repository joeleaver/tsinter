// `export default f` of a `declare function`: the default is the function
// the global object holds under `f` when the statement runs.
declare function f(): string;
(globalThis as unknown as Record<string, unknown>).f = (): string => "f from the global object";
export default f;

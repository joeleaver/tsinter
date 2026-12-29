/* `p[k]` in a loop over `Object.keys(p)` of a generic function whose call wrote
 * a literal `{}` for `p` (GH #1168, exprs/empty-keys-loop.ts). Corpus 3280 is
 * what runs; here is where the object may have a key when the loop starts, or
 * the loop is not over its keys: the read is refused as for any `{}`. */
import { describe, test } from "vitest";
import { check } from "./two-lane-rows.js";

const REFUSED: Record<string, string> = {
  "another call than one that writes {}": `function make<F extends { [k: string]: string }>(p: F): number {
  let n = 0;
  for (const k of Object.keys(p)) if (p[k] !== undefined) n++;
  return n;
}
const e = {}; console.log(make({}), make(e));`,
  "a use before the loop": `function make<F extends { [k: string]: string }>(p: F): number {
  let n = 0;
  (p as any).a = "x";
  for (const k of Object.keys(p)) if (p[k] !== undefined) n++;
  return n;
}
console.log(make({}));`,
  "another Object": `const Object = { keys: (o: {}): string[] => ["a"] };
function make<F extends { [k: string]: string }>(p: F): number {
  let n = 0;
  for (const k of Object.keys(p)) if (p[k] === undefined) n++;
  return n;
}
console.log(make({}));
export {};`,
};

describe.concurrent.each(["wasm", "wasm-native"] as const)("a loop over the keys of a literal {} (%s)", (lane) => {
  test.each(Object.entries(REFUSED))("refused: %s", (id, src) =>
    check({ id, src, refuses: /SC1090/, refusesText: /dynamic keyed reads of '\{\}' .* \(instantiating 'make' with <\{\}>\)/ }, lane));
});

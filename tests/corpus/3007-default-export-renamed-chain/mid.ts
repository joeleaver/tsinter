// One hop: each default re-exported under a new name, and one imported
// as `d` and re-exported from the local binding.
export { default as x } from "./ak.ts";
export { default as g } from "./af.ts";
export { default as lv } from "./alet.ts";
import d from "./ak.ts";
export { d };

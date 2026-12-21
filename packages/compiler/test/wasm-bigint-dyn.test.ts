/* BigInt in the dynamic world (unknown, any, JavaScript sources): the
 * BIGINT kind's typeof/truthiness/===/String/inspect/JSON/keys, any-typed
 * arithmetic and comparisons with V8's mixing TypeError, and zod 4's
 * BIGINT_FORMAT_RANGES construction (fixtures/bigint/); a BigInt against a
 * string and ++/-- on a BigInt-valued property (GH #625). */
import { bigintRows } from "./wasm-bigint-harness.js";

bigintRows("BigInt dynamic values", ["dyn-unknown", "dyn-narrow", "dyn-any", "zod-ranges.js", "js-mixed.js", "dyn-review", "dyn-str-cmp", "dyn-prop-update"]);

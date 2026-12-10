/* Unit LIS1's module table (tools/split/lis1-lower-island.mjs): each module
 * of frontend/lowering/island/ (no extension) → its header comment and
 * the top-level declarations of lower-island.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "detect": {
    header:
      "Island-boundary lowering: island-expression detection (isIslandExpr,\n" +
      " * the test in front of every engine-op lowering), the --dynamic gate on\n" +
      " * every ISLAND_SURFACE lowering, and the island-backed ambient global\n" +
      " * functions (parseFloat, isFinite).",
    decls: ["isIslandExpr", "requireDynamicApi", "islandGlobalFnOf"],
  },
  "marshal-in": {
    header:
      "jsval marshaling into the island: jsvalIn and its boundary fences (one\n" +
      " * call-time fence stub per function definition, a function value the\n" +
      " * JS deferral gate fences at call time), and a static RegExp crossing\n" +
      " * as a fresh engine RegExp.",
    decls: ["stubs", "stubByDefinition", "islandFuncValueFence", "jsvalIn", "islandRegexpOf"],
  },
  "fetch": {
    header:
      "User-code `fetch(url, init)` on the island-backed ambient global, and\n" +
      " * the object literal built natively in the island (fetch's init, and\n" +
      " * any lowering that knows a literal is island-bound).",
    decls: ["lowerFetchCall", "lowerIslandObjectLiteral"],
  },
  "dynamic-import": {
    header:
      "`import(...)` in the island: a specifier embedded at collection time,\n" +
      " * or one of the program's own modules through its namespace-builder\n" +
      " * function (each export's island value, or a trap function for an\n" +
      " * export with no island representation).",
    decls: ["lowerDynamicImportCall", "lowerOwnModuleImport", "dynNsBuilderOf", "exportJsvalValue", "islandTrapFnValue"],
  },
  "method-calls": {
    header:
      "The island method-call surface: `Math.<fn>(...)` and the number/string\n" +
      " * methods the static runtime does not implement, `Math.PI` and the other\n" +
      " * value properties, and a Math member's ToNumber'd arguments.",
    decls: ["lowerIslandMethodCall", "lowerMathProperty", "lowerMathArgs"],
  },
  "npm-fences": {
    header:
      "The npm package boundary fences for node_modules-declared symbols: the\n" +
      " * package a type or symbol is declared by, and the static build's\n" +
      " * chokepoint for member reads and method calls on one.",
    decls: ["npmPackageOf", "npmMemberFence", "npmPackageOfSymbol"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, lowerIslandMethodCall, is 131 lines). */
export const OVERSIZE_REASONS = {};

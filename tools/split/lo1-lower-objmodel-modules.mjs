/* Unit LO1's module table (tools/split/lo1-lower-objmodel.mjs): each module
 * of frontend/lowering/objmodel/ (no extension) → its header comment and
 * the top-level declarations of lower-objmodel.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "shared": {
    header:
      "Units U3 + U4 (docs/design/dynamic-values.md §4.6 \"U3 + U4 plan as\n" +
      " * built\"): the lowering side of the ES5 object model on dynamic values.\n" +
      " * Every construct of objmodel/ lowers to an `om.*` libCall (backend/wasm/\n" +
      " * objmodel.ts) when its decisive operand is a dynamic value on the WasmGC\n" +
      " * lanes' one dynamic world; anything else returns null and keeps the\n" +
      " * existing path. This module: the helpers its modules share (whether the\n" +
      " * object model is on, whether an expression is a dynamic value, and the\n" +
      " * jsval / libCall builders).",
    decls: ["omActive", "strip", "isDynNode", "js", "undefJs", "lib"],
  },
  "statics": {
    header:
      "The Object statics over dynamic operands: `Object.prototype` as a\n" +
      " * value, `Object.prototype.hasOwnProperty.call(o, k)`, and\n" +
      " * Object.<member>(...) (defineProperty, keys, getPrototypeOf, ...).",
    decls: ["lowerObjectPrototypeRead", "OM_PRIM_OK", "lowerHasOwnPropertyCall", "lowerObjModelStatic"],
  },
  "keys": {
    header:
      "Symbol keys on dynamic objects (SEMANTICS.md S016's symbol-keys\n" +
      " * amendment): a symbol key's reserved property key, whether the program\n" +
      " * names `Symbol` at all, and the reserved-prefix guard on a runtime\n" +
      " * string key (dyn.ts keyGuard).",
    decls: ["symbolKeyOf", "symbolPrograms", "programUsesSymbols", "guardDynKey", "guardDynKeyLoc"],
  },
  "operators": {
    header:
      "The operators over dynamic values: `delete`, a reference to an ES5\n" +
      " * constructor, `instanceof`, `new`, and the for-in receiver and keys.",
    decls: [
      "lowerObjModelDelete", "es5RefGuard", "lowerEs5Ref", "lowerObjModelInstanceof", "lowerObjModelNew",
      "lowerObjModelForInReceiver", "lowerObjModelForInKeysOf",
    ],
  },
  "codegen": {
    header:
      "SEMANTICS.md S132: the `Function` constructor and `eval` throw Node's\n" +
      " * --disallow-code-generation-from-strings EvalError.",
    decls: ["isFunctionCtorType", "lowerCodegenSite"],
  },
  "es5-analysis": {
    header:
      "Unit U4: the ES5 analysis of JavaScript sources (collectEs5, decided\n" +
      " * once per lowering): ES5 constructors, the bindings and object\n" +
      " * literals that reach the object model, and the TypeScript functions\n" +
      " * that are dynamic constructors.",
    decls: [
      "Es5Info", "OM_TARGET_MEMBERS", "DESC_KEYS", "DATA_DESC_KEYS", "isCjsExportTable", "rootedInRequire", "walk",
      "usesThis", "collectTsDynCtors", "collectEs5",
    ],
  },
  "widened-arrays": {
    header:
      "GH #204: JavaScript array bindings written with elements of another\n" +
      " * kind than their literals' are the dynamic array (part of collectEs5).",
    decls: ["collectWidenedArrays"],
  },
  "es5-types": {
    header:
      "Lowerer.typeOf's ES5 answer (es5TypeOf), and the calls of functions\n" +
      " * returning a widened array binding (retsCall).",
    decls: ["es5TypeOf", "retsCall"],
  },
  "builtin-box": {
    header:
      "Builtins as dynamic values: the standard-library Error, Object and\n" +
      " * globalThis taken as values, their statics called through the value,\n" +
      " * and Node's own global-object property names.",
    decls: [
      "ERROR_STATICS", "BOX_BUILTINS", "NODE24_GLOBALS", "isNodeGlobalName", "builtinBoxPosition", "isGlobalBox",
      "lowerBuiltinBox", "builtinBoxOperand", "builtinBoxValue", "globalObjectValue", "lowerBuiltinBoxCall",
    ],
  },
  "dyn-class": {
    header:
      "`class X extends <dynamic> {}` (no members) in JavaScript: the class\n" +
      " * as a dynamic value (om/dyn-class.ts dynClass), and the name an\n" +
      " * anonymous class expression takes from where it is bound.",
    decls: ["isDynClassDecl", "lowerDynClass", "namedEvaluationName"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, collectEs5, is 239 lines). */
export const OVERSIZE_REASONS = {};

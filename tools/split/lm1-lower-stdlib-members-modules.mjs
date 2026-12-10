/* Unit LM1's module table (tools/split/lm1-lower-stdlib-members.mjs): each
 * module of frontend/lowering/stdlib-members/ (no extension) → its header
 * comment and the top-level declarations of lower-stdlib-members.ts it
 * holds (a variable statement is named by its declarators joined with
 * commas). A module writes its declarations in their original order. The
 * original file's header (the directory's design) heads shared.ts, the
 * modules' shared plumbing. */
export const MODULES = {
  "shared": {
    header:
      "Step 2B (round-3 survey, `stdlib:js`): standard-library members that had\n" +
      " * no lowering, each desugared onto machinery that already exists, so every\n" +
      " * lane gets the same behavior from one place. Every form here is Node's\n" +
      " * algorithm spelled over existing intrinsics; where a form cannot be exact\n" +
      " * the function returns null and the member fence keeps the site.\n" +
      " *\n" +
      " *   - strings: startsWith/endsWith with a position, split with a limit,\n" +
      " *     lastIndexOf with a fromIndex, substr, concat, codePointAt,\n" +
      " *     String.fromCodePoint.\n" +
      " *   - arrays: unshift, reverse, splice with inserted items.\n" +
      " *\n" +
      " * This module: the plumbing the other modules of this directory share\n" +
      " * (the IR spelling helpers, the interned-helper builder internHelper,\n" +
      " * and the argument readers optionalNumber, stringArg and guardedRecv).",
    decls: [
      "num", "ref", "bin", "or", "and", "isNaNOf", "truncOf", "floorOf", "ternary", "strLen", "arrLen", "decl",
      "assign", "ifThen", "ret", "exprStmt", "whileLoop", "internHelper", "optionalNumber", "stringArg", "guardedRecv",
    ],
  },
  "strings": {
    header:
      "String members (Step 2B): startsWith/endsWith with a position, split\n" +
      " * with a limit, lastIndexOf with a fromIndex, substr, concat\n" +
      " * (lowerStringMemberExtra), codePointAt (codePointAtOn) and\n" +
      " * String.fromCodePoint (lowerStringFromCodePoint).",
    decls: ["lowerStringMemberExtra", "codePointAtOn", "lowerStringFromCodePoint"],
  },
  "arrays": {
    header:
      "Array members (Step 2B): unshift, reverse and splice with inserted\n" +
      " * items (lowerArrayMemberExtra), over the interned insert helper.",
    decls: ["insertedItems", "insertAtHelper", "lowerArrayMemberExtra"],
  },
  "numbers": {
    header: "`x.toString(radix)` on a number (Step 2B): lowerNumberToStringRadix.",
    decls: ["lowerNumberToStringRadix"],
  },
  "iterables": {
    header:
      "Iterable sources (Step 2B): the values `[...x]` takes from x\n" +
      " * (iterableArray), `new Set(iterable)` (lowerSetFromIterable) and\n" +
      " * `Array.from(iterable[, mapFn])` (lowerArrayFromIterable).",
    decls: [
      "iterableArray", "convertIterable", "lowerSetFromIterable", "NOT_ITERABLE", "fromMapHelper",
      "lowerArrayFromIterable", "arrayFromMapMapped",
    ],
  },
  "object-statics": {
    header:
      "Object statics (Step 2B): Object.hasOwn over an index-signature record\n" +
      " * (recordHasOwnIndexHelper).",
    decls: ["recordHasOwnIndexHelper"],
  },
  "array-length-fill": {
    header:
      "Array lengths and bulk writes: `new Array(n)` (lowerNewArrayLength),\n" +
      " * `arr.length = n` (lowerArrayLengthWrite), Array.prototype.fill\n" +
      " * (lowerArrayFill) and Array.prototype.copyWithin (lowerArrayCopyWithin).",
    decls: ["NEW_ARRAY_HOLES_MAX", "lowerNewArrayLength", "lowerArrayLengthWrite", "lowerArrayFill", "lowerArrayCopyWithin"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, lowerStringMemberExtra, is 153 lines). */
export const OVERSIZE_REASONS = {};

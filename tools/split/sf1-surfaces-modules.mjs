/* Unit SF1's module table (tools/split/sf1-surfaces.mjs): each module of
 * frontend/lowering/surfaces/ (no extension) → its header comment and the
 * top-level declarations of surfaces.ts it holds (a variable statement is
 * named by its declarators joined with commas). A module writes its
 * declarations in their original order. A table a module-level initializer
 * reads stays in its reader's module (WIN32_TARGET_CONSTS reads
 * BUILTIN_MODULE_CONSTS while it evaluates, so both are in
 * module-lookup.ts). The original file's header listed these
 * responsibilities; each module's header now says its own. */
export const MODULES = {
  "syntax": {
    header:
      "Syntax tables of the lowerer: the statement and expression kinds\n" +
      " * rejected wholesale with their diagnostics (UNSUPPORTED_STMT,\n" +
      " * UNSUPPORTED_EXPR), the narrow-first hint every union fence shares, and\n" +
      " * the compound-assignment operator table.",
    decls: ["UNSUPPORTED_STMT", "UNSUPPORTED_EXPR", "NARROW_FIRST", "CompoundOp", "COMPOUND_ASSIGN_OPS"],
  },
  "options": {
    header:
      "The options-record stance of the builtin-module lowerings: the\n" +
      " * drop-safety test of an option value (sideEffectFreeOptionValue), the\n" +
      " * fence-or-drop rule for an option key (fenceOrDropOptionKey), and each\n" +
      " * API's documented option names (the *_DOCUMENTED_OPTIONS sets).",
    decls: [
      "sideEffectFreeOptionValue", "fenceOrDropOptionKey",
      "HTTP_CLIENT_DOCUMENTED_OPTIONS", "HTTP_SERVER_DOCUMENTED_OPTIONS", "AGENT_DOCUMENTED_OPTIONS",
      "HTTPS_CLIENT_DOCUMENTED_OPTIONS", "TLS_SERVER_DOCUMENTED_OPTIONS", "HTTP2_SECURE_SERVER_DOCUMENTED_OPTIONS",
      "FS_WATCH_DOCUMENTED_OPTIONS", "FS_READDIR_DOCUMENTED_OPTIONS", "FS_WRITE_FILE_DOCUMENTED_OPTIONS",
      "DNS_LOOKUP_DOCUMENTED_OPTIONS", "QS_PARSE_DOCUMENTED_OPTIONS", "QS_STRINGIFY_DOCUMENTED_OPTIONS",
      "READLINE_DOCUMENTED_OPTIONS",
    ],
  },
  "methods": {
    header:
      "The lowered method surfaces of the standard containers: the Array,\n" +
      " * Map, Set and Set-composition method-name sets and the string\n" +
      " * intrinsic-method table (STR_METHODS). Membership is only half of each\n" +
      " * check: the resolved symbol must be declared by the standard library\n" +
      " * (provenance.ts's isStdlibMember).",
    decls: ["ARRAY_METHODS", "MAP_METHODS", "SET_METHODS", "SET_COMBINE_METHODS", "STR_METHODS"],
  },
  "island": {
    header:
      "The island surface: the standard-library APIs with no static runtime\n" +
      " * implementation, marshaled through the dynamic island under --dynamic\n" +
      " * (ISLAND_SURFACE and its entry shape), and the boundary-crossing\n" +
      " * diagnostic messages.",
    decls: ["IslandFnEntry", "ISL_N1", "ISL_N2", "boundaryIntoIslandMsg", "boundaryOutOfIslandMsg", "ISLAND_SURFACE"],
  },
  "math-number": {
    header:
      "The static Math and Number surfaces: the Math functions lowered to\n" +
      " * libCalls (STATIC_MATH_FNS), the Math constants, and the static Number\n" +
      " * methods.",
    decls: ["STATIC_MATH_FNS", "MATH_CONSTANTS", "STATIC_NUMBER_METHODS"],
  },
  "module-fns": {
    header:
      "The node builtin-module FUNCTION tables: the lowerable surface of each\n" +
      " * supported module keyed by canonical module name (BUILTIN_MODULE_FNS,\n" +
      " * with node:path's per-platform tables) and the alternate libCall\n" +
      " * spellings of tabled members (BUILTIN_MODULE_FN_ALIASES). Bound per\n" +
      " * target by module-lookup.ts.",
    decls: [
      "BuiltinModuleFn", "PATH_MODULE_FNS", "PATH_WIN32_MODULE_FNS", "PATH_HOST_MODULE_FNS",
      "BUILTIN_MODULE_FNS", "BUILTIN_MODULE_FN_ALIASES",
    ],
  },
  "ambient": {
    header:
      "The ambient-authority surface: one row per stdlib or node-builtin\n" +
      " * surface whose reach the determinism attestation and the fence\n" +
      " * detector witness (AMBIENT_SURFACE_FNS), each projecting one\n" +
      " * surface-manifest entry.",
    decls: ["AmbientSurfaceRow", "AMBIENT_SURFACE_FNS"],
  },
  "module-lookup": {
    header:
      "The builtin-module lookups: the module constants (BUILTIN_MODULE_CONSTS\n" +
      " * and their win32-target overrides), url's per-target tables, the\n" +
      " * per-target bindings of the function and constant tables\n" +
      " * (builtinModuleFnsOf, builtinModuleFnOf, builtinModuleConstOf, ...),\n" +
      " * the fence-hint lookup, and node:module's builtinModules list.",
    decls: [
      "BUILTIN_MODULE_CONSTS", "WIN32_TARGET_CONSTS", "URL_WIN32_MODULE_FNS", "URL_HOST_MODULE_FNS",
      "builtinModuleFnsOf", "builtinModuleConstExprOf", "ownEntry", "builtinModuleFnOf", "builtinFenceHintOf",
      "builtinModuleConstOf", "builtinConstLit", "NODE_BUILTIN_MODULES_V24", "builtinModulesArrayLit",
    ],
  },
  "fence-hints": {
    header:
      "Member-specific fence hints for recognized builtin modules whose member\n" +
      " * has no lowering (BUILTIN_MODULE_FENCE_HINTS, read through\n" +
      " * module-lookup.ts's builtinFenceHintOf).",
    decls: ["ZLIB_HINT", "ASSERT_LOOSE_HINT", "ASSERT_MODULE_HINTS", "BUILTIN_MODULE_FENCE_HINTS"],
  },
  "provenance": {
    header:
      "The provenance predicates: which world declared a symbol (the standard\n" +
      " * library, @types/node), the lib fence's member chokepoint\n" +
      " * (stdlibMemberFence), and the stdlib-global recognizers\n" +
      " * (stdlibGlobalNameOf, isStdlibGlobal, stdlibGlobalAliasDecl, ...).",
    decls: [
      "stdlibMemberFence", "isStdlibMember", "isChildSurfaceMember", "isStdlibSymbol", "stdlibGlobalNameOf",
      "isStdlibGlobal", "stdlibGlobalMember", "stdlibGlobalAliasDecl", "bindingNeverWritten", "nodeTypesOnlySymbol",
    ],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, BUILTIN_MODULE_FNS, is 261 lines). */
export const OVERSIZE_REASONS = {};

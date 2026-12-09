/* Unit LI1's module table (tools/split/li1-lower-inspect.mjs): each module
 * of frontend/lowering/inspect/ (no extension) → its header comment and
 * the top-level declarations of lower-inspect.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. The original file's
 * header (the spoke's design) heads util-module.ts, the spoke's entry. */
export const MODULES = {
  "shared": {
    header:
      "The util inspect/format spoke's shared pieces: IR construction\n" +
      " * shorthand (string/number/boolean literals, string concatenation) and\n" +
      " * the compile-time renderings of strings and property names\n" +
      " * (inspectQuote, inspectKey).",
    decls: ["str", "num", "boolLit", "concatAll", "inspectQuote", "inspectKey"],
  },
  "support": {
    header:
      "util.inspect's type support gate: which static types have an inspect\n" +
      " * lowering (inspectSupport, the deepUnsupportedReason twin) and the\n" +
      " * error-hierarchy gate (errorRenderable, isErrorClass).",
    decls: ["errorRenderable", "isErrorClass", "inspectSupport"],
  },
  "render-expr": {
    header:
      "The per-type rendering expression: inspectExpr renders one value of a\n" +
      " * static type (scalars inline, composites through the interned helper),\n" +
      " * and the cycle tests that decide whether a helper joins the runtime\n" +
      " * seen/circular protocol (typeReachesItself, holdsDynamicSlot).",
    decls: ["isNumberFlag", "inspectExpr", "undefGuard", "inspectExprRaw", "holdsDynamicSlot", "typeReachesItself"],
  },
  "helper": {
    header:
      "inspectHelper: the interned per-type `%util.insp.<n>` helper —\n" +
      " * formatValue over a static type (empty composites, the depth budget,\n" +
      " * and the runtime frame engine for everything else).",
    decls: ["inspectHelper"],
  },
  "console-value": {
    header:
      "The console/format top-level value rendering: Node's formatWithOptions\n" +
      " * rest-argument rule over one statically-typed value (formatValueExpr,\n" +
      " * per-arm union dispatch), and one console.log argument outside the\n" +
      " * direct scalar set (lowerConsoleInspectArg).",
    decls: ["formatValueExpr", "formatValueExprRaw", "formatUnionHelper", "lowerConsoleInspectArg"],
  },
  "inspect-call": {
    header:
      "The util.inspect call site: its options argument, direct function/class\n" +
      " * names, and lowerInspectCall.",
    decls: ["parseInspectOptions", "fnKindWord", "directCallableInspect", "lowerInspectCall"],
  },
  "format": {
    header:
      "util.format / util.formatWithOptions over compile-time format strings:\n" +
      " * the %s/%o/%O/%d/%i/%f/%j/%c conversions of one argument, the dyn\n" +
      " * toString/toNumber helpers they use, the %o array gate, and\n" +
      " * lowerFormatCall.",
    decls: [
      "formatSArg", "jsvalAsDyn", "formatOArg", "constAfter", "FORMAT_SPECS", "convertSpecArg",
      "dynToStringHelper", "dynToNumberHelper", "lowerFormatCall", "typeTreeHasArray",
    ],
  },
  "runtime-scan": {
    header:
      "Runtime format strings (board #237), the scan half: the IR shorthand\n" +
      " * for the synthesized scan helpers, the format-string scan loop, and the\n" +
      " * interned helpers that count a runtime format string's specifiers and\n" +
      " * apply its arguments.",
    decls: [
      "ref", "f64Bin", "cmp", "and", "assign", "strI", "formatScanStmts", "SCAN_LOCALS", "formatSpecsHelper",
      "formatApplyHelper",
    ],
  },
  "runtime-format": {
    header:
      "Runtime format strings (board #237), the call half: each argument's\n" +
      " * conversions (or the diagnostic a fence would raise), console's\n" +
      " * rest-argument rendering, and lowerRuntimeFormat for console and\n" +
      " * util.format calls whose format string is not a compile-time constant.",
    decls: ["RuntimeFormatArg", "tryConvert", "formatArgHelper", "runtimeFormatString", "lowerRuntimeFormat",
      "consoleRestText"],
  },
  "util-module": {
    header:
      "The node:util inspect/format lowering (a spoke module like\n" +
      " * lower-assert.ts): STATIC util.inspect — one synthesized traversal\n" +
      " * helper per argument type (the deepStrictEqual precedent, interned per\n" +
      " * typeKey), producing Node v24's byte-exact DEFAULT-options rendering —\n" +
      " * and util.format/formatWithOptions over compile-time format strings.\n" +
      " *\n" +
      " * The division of labor: the synthesized helpers own the TRAVERSAL the\n" +
      " * static type dictates (fields, elements, entries, union arms, depth\n" +
      " * bookkeeping); scr_inspect.c owns everything the type cannot know —\n" +
      " * scalar formatting (-0, the quoting ladder, string splitting), Buffer\n" +
      " * hex, and the layout engine (frames, break-length, grid grouping).\n" +
      " * Checked-dynamic values render ENTIRELY in the runtime (the dyn\n" +
      " * carries its own shape); island `any` values render their scalar kinds\n" +
      " * and throw catchably on composites (the runtime tag is all there is).\n" +
      " *\n" +
      " * Options fence honestly, never approximate: depth takes any numeric\n" +
      " * literal plus null/Infinity (cycle-capable types are safe unbounded —\n" +
      " * the circular machinery cuts every cycle), colors:false / compact:3 /\n" +
      " * breakLength:80 are the accepted no-op spellings, and everything else\n" +
      " * names itself in the diagnostic. Values whose rendering would need\n" +
      " * runtime type identity the static type lacks fence the same way: class\n" +
      " * hierarchies (a subclass's name and extra fields are dynamic), function\n" +
      " * values inside composites (no runtime name exists), Uint8Array-vs-\n" +
      " * Buffer ambiguity.\n" +
      " *\n" +
      " * CYCLIC runtime data renders Node's exact `<ref *N>`/`[Circular *N]`\n" +
      " * markers: helpers over cycle-capable composites (typeReachesItself)\n" +
      " * drive the runtime seen/circular protocol (insp.circCheck/seenPush/\n" +
      " * refWrap — scr_inspect.c), numbering in discovery order per top-level\n" +
      " * value, exactly formatValue's ctx.seen/ctx.circular.\n" +
      " *\n" +
      " * Known-divergence corners (SEMANTICS.md): errors render the STACKLESS\n" +
      " * `[Name: message]` form (compiled binaries carry no JS stack), and\n" +
      " * record/class property order follows declaration order (SEMANTICS.md\n" +
      " * 36's existing stance).\n" +
      " *\n" +
      " * This module: the spoke's entry (lowerUtilModuleCall, the module\n" +
      " * dispatch), util.styleText and util.getCallSites; the rest of the\n" +
      " * spoke is the other modules of this directory.",
    decls: ["lowerUtilModuleCall", "STYLE_NAMES", "VOID_T", "styleHelper", "lowerStyleTextCall", "lowerGetCallSitesCall"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, inspectHelper, is 577 lines). */
export const OVERSIZE_REASONS = {};

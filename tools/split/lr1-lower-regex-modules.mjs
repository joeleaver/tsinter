/* Unit LR1's module table (tools/split/lr1-lower-regex.mjs): each module
 * of frontend/lowering/regex/ (no extension) → its header comment and
 * the top-level declarations of lower-regex.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "ir-helpers": {
    header:
      "Board #301's regex lowering: the small IR builders its modules share\n" +
      " * (string and number literals, local refs, binary operators) and the\n" +
      " * lifted-helper registry (one `%regex.<kind>.N` function per key per\n" +
      " * Lowerer, pushed onto its liftedFns).",
    decls: ["NUMS", "unparen", "strLit", "num", "ref", "bin", "companionHelpers", "helperName"],
  },
  "static-facts": {
    header:
      "Board #301's regex lowering: static regex facts — the (pattern, flags)\n" +
      " * of a regex known at compile time, its capture count and named groups\n" +
      " * by the one build-time regex compiler, and which captures always\n" +
      " * participate in a match.",
    decls: ["staticRegexOf", "RegexShape", "staticRegexShape", "captureAlwaysParticipates"],
  },
  "exec-companion": {
    header:
      "Board #301's regex lowering: exec/match result COMPANIONS. A binding\n" +
      " * every write of which is a direct `re.exec(s)` / `s.match(re)` call (or\n" +
      " * null) in its declaring function keeps the match's capture positions\n" +
      " * and subject in hidden locals, so `m.index`, `m.input` and `m.groups`\n" +
      " * read Node's values (the result itself stays the honest string[] row —\n" +
      " * its nonparticipating captures undefined on the WasmGC lanes, S064).",
    decls: [
      "ExecCompanionEntry", "ExecCompanionUse", "execOrMatchRegexOf", "isNullish", "enclosingFunction",
      "companionWrites", "lowerExecCompanionDecl", "companionRejectionReason", "execCompanionFor",
      "lowerExecCompanionRead",
    ],
  },
  "members": {
    header:
      "Board #301's regex lowering: `re.lastIndex` reads and writes, and the\n" +
      " * flag accessors (`re.global` …) over `.flags`. The backends implement\n" +
      " * the regex intrinsics with the spec's lastIndex rules\n" +
      " * (backend/wasm/regex-state.ts, runtime scr_regex.c).",
    decls: [
      "FLAG_GETTERS", "lowerRegexMemberRead", "lowerRegexLastIndexWrite", "lowerRegexLastIndexIncDec",
      "lowerRegexLastIndexUpdate",
    ],
  },
  "replace": {
    header:
      "Board #301's regex lowering: FUNCTION replacers — `s.replace(re, fn)`,\n" +
      " * `s.replaceAll(re, fn)` and the string-pattern forms: the regex forms\n" +
      " * collect every match first (Symbol.replace's own order — the `collect`\n" +
      " * intrinsic) and call the replacer over the rows afterwards, so the\n" +
      " * replacer never runs while the matcher is mid-match; the string forms\n" +
      " * collect occurrences the same way (`strCollect`). Also string-pattern\n" +
      " * `replace` / `replaceAll` with a replacement template (the\n" +
      " * `strReplace` / `strReplaceAll` intrinsics — GetSubstitution).",
    decls: ["stringOrUndefinedType", "lowerReplaceCall", "Role", "lowerFunctionReplace", "buildReplaceHelper"],
  },
  "crossing": {
    header:
      "Board #301's regex lowering: the fence on a RegExp VALUE crossing into\n" +
      " * the island, where its lastIndex would not be shared (GH #86).",
    decls: ["regexCrossingChecked"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, buildReplaceHelper, is about 150 lines). */
export const OVERSIZE_REASONS = {};

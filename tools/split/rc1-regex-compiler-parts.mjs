/* Unit RC1's modules of regex-compiler.ts's top-level declarations
 * (rxc/control.ts, rxc/constants.ts), RegexCompilerBuilder's parts (rxc/)
 * and its comment and bookkeeping repoints; tools/split/rc1-regex-compiler.mjs
 * runs them. */
export const DECLS = {
  control: {
    header:
      "The regex compiler's control flow: RA, the A whose structured\n" +
      " * constructs track block depth so a `br` names its target by label\n" +
      " * (Lbl), never by a hand-counted depth. Every function\n" +
      " * RegexCompilerBuilder (regex-compiler.ts) builds is written through it.",
    names: ["Lbl", "RA"],
  },
  constants: {
    header:
      "The regex compiler's constants: the code-unit helper C, the per-opcode\n" +
      " * classes (OPC_*, opcodeClasses), the quantifier check's atom kinds\n" +
      " * (K_*), the nesting limit, the flags-string mask (FM) and the cr_op\n" +
      " * codes RegexCompilerBuilder's parts use (CR_SUB, CR_UNION).",
    names: [
      "C", "OPC_UNKNOWN", "OPC_RANGE16", "OPC_RANGE32", "OPC_CONSUME", "OPC_NEUTRAL", "OPC_BACKREF", "opcodeClasses",
      "K_ATOM", "K_ASSERT", "K_LOOK_Q", "K_LOOK_NQ", "MAX_NESTING", "FM", "CR_SUB", "CR_UNION",
    ],
  },
};

export const PARTS = {
  inline: {
    header:
      "RegexCompilerBuilder part: the helper methods. Most emit their code\n" +
      " * inline in the function being built (pattern reads, bytecode bytes,\n" +
      " * CharRange ops, escape and atom pieces, the V8 parser state a group\n" +
      " * saves); aliasLookup builds one alias-blob lookup function per blob.",
    exportName: "rxcInlinePart",
    methods: [
      "ch", "isDigit", "e8", "get8", "opSize", "opClass", "crRef", "crOp", "crPair", "aliasLookup", "spells", "hexVal",
      "normalChar", "setChar", "totalCaptures", "hasNamed", "prevIf", "modIf", "emitBackrefOp", "stateOpen",
      "stateClose", "stateLocals",
    ],
  },
  "pattern-access": {
    header:
      "RegexCompilerBuilder part: the embedded tables' one-time set-up\n" +
      " * (fInitTables) and the pattern's code-unit and code-point access.",
    exportName: "rxcPatternAccessPart",
    accessors: ["fInitTables", "fCh", "fCpAt"],
  },
  bytecode: {
    header:
      "RegexCompilerBuilder part: the bytecode buffer (libregexp's DynBuf:\n" +
      " * reserve, emit, patch, read, dbuf_insert, the backward-term move) and\n" +
      " * the passes over the finished bytecode (need_check_adv and\n" +
      " * capture-init, the register count).",
    exportName: "rxcBytecodePart",
    accessors: [
      "fReserve", "fEmit8", "fEmit16", "fEmit32", "fPatch8", "fPatch32", "fGet8", "fGet16", "fInsert", "fMoveToFront",
      "fNeedCheckAdv", "fRegisterCount",
    ],
  },
  "char-ranges": {
    header:
      "RegexCompilerBuilder part: the CharRange algebra (libunicode.c cr_*:\n" +
      " * compress, op, invert, membership), case closure, \\d\\s\\w and the\n" +
      " * General_Category ranges.",
    exportName: "rxcCharRangesPart",
    accessors: ["fCrCompress", "fCrOp", "fCrInvert", "fCrHas", "fCaseClose", "fDsw", "fGc1", "fCrTrim", "fI32Push2"],
  },
  "unicode-property": {
    header:
      "RegexCompilerBuilder part: \\p{...} / \\P{...}: the alias lookups\n" +
      " * (General_Category, Script, binary properties), a property's ranges,\n" +
      " * and parse_unicode_property.",
    exportName: "rxcUnicodePropertyPart",
    accessors: ["fGcLookup", "fScLookup", "fBinLookup", "fPropCr", "fUnicodeProperty"],
  },
  "escapes-classes": {
    header:
      "RegexCompilerBuilder part: escapes and character classes:\n" +
      " * lre_parse_escape, get_class_atom, the bracketed class and\n" +
      " * re_emit_range.",
    exportName: "rxcEscapesClassesPart",
    accessors: ["fParseEscape", "fClassAtom", "fCharClass", "fEmitRange"],
  },
  captures: {
    header:
      "RegexCompilerBuilder part: group names (identifier tables, the name\n" +
      " * buffer, re_parse_group_name, name equality) and the capture scan\n" +
      " * (re_parse_captures, the total capture count).",
    exportName: "rxcCapturesPart",
    accessors: ["fIdentFirst", "fIdentNext", "fNbufPut", "fGroupName", "fStrEq", "fScanCaptures", "fTotalCaptures"],
  },
  quantifier: {
    header:
      "RegexCompilerBuilder part: quantifiers: the digit parsers, the brace\n" +
      " * look-ahead, the quantifier suffix and its emission over the atom.",
    exportName: "rxcQuantifierPart",
    accessors: ["fDigitsClamped", "fDigitsSigned", "fLooksLikeQuant", "fQuantifier", "fEmitQuant"],
  },
  atoms: {
    header:
      "RegexCompilerBuilder part: the non-group atoms: a literal character, a\n" +
      " * class atom outside brackets, and the back references (\\k<name>, \\0,\n" +
      " * \\1-\\9).",
    exportName: "rxcAtomsPart",
    accessors: ["fEmitLiteral", "fClassAtomTerm", "fNamedBackref", "fZeroEscape", "fNumberedBackref"],
  },
  groups: {
    header:
      "RegexCompilerBuilder part: the groups: capturing groups, lookaround,\n" +
      " * modifier groups (re_parse_modifiers) and the '(' dispatch.",
    exportName: "rxcGroupsPart",
    accessors: ["fCapture", "fLookaround", "fModifiers", "fModifierGroup", "fGroup"],
  },
  parse: {
    header:
      "RegexCompilerBuilder part: the parse proper: the atom dispatch, a\n" +
      " * term, an alternative, a disjunction, a name's UTF-8, and the whole\n" +
      " * pattern under the current flags (fCore).",
    exportName: "rxcParsePart",
    accessors: ["fAtom", "fTerm", "fAlternative", "fDisjunction", "fEmitUtf8", "fCore"],
  },
  "annex-b": {
    header:
      "RegexCompilerBuilder part: Annex-B family classification after the\n" +
      " * strict parse failed (brace leniency, legacy numerics, lenient\n" +
      " * controls, class-range escapes; a tier policy, no libregexp\n" +
      " * counterpart).",
    exportName: "rxcAnnexBPart",
    accessors: ["fBraceLeniency", "fLegacyNumeric", "fLenientControl", "fClassRangeEscape", "fAnnexBFamily"],
  },
};

/* Section comments that lead a helper method moving to rxc/inline.ts
 * belong to the function builders after it: they go with the first of
 * those. */
export const DETACHED_DOCS = [
  { in: "crRef", startsWith: "/* ── CharRange algebra", to: "fCrCompress" },
  { in: "hexVal", startsWith: "/* ── escapes, atoms, classes", to: "fParseEscape" },
  { in: "prevIf", startsWith: "/* ── terms", to: "fEmitLiteral" },
];

export const REPOINTS = [
  // regex-compiler.ts ends within the 700-line limit, so it leaves the list
  // of files still to be split (the guard fails lint until it does).
  ["eslint.config.mjs", '  "backend/wasm/regex-compiler.ts",\n', ""],
  // The header's pointer to RA, which moved.
  [
    "packages/compiler/src/backend/wasm/regex-compiler.ts",
    " * CONTROL FLOW. Every structured construct goes through RA (below), which\n",
    " * CONTROL FLOW. Every structured construct goes through RA (rxc/control.ts), which\n",
  ],
  // Comments that name regex-compiler.ts for a moved builder.
  [
    "packages/compiler/src/backend/wasm/regexp-escape.ts",
    " * fParseEscape (regex-compiler.ts) is its successor.",
    " * fParseEscape (rxc/escapes-classes.ts) is its successor.",
  ],
  [
    "tests/harness/wasm-differential.test.ts",
    "retired in unit E for regex-compiler.ts's fAnnexBFamily)",
    "retired in unit E for the regex compiler's fAnnexBFamily, rxc/annex-b.ts)",
  ],
  // The list of split classes.
  [
    "packages/compiler/test/wasm-install-part-engines.test.ts",
    " * UrlEngine (url-whatwg.ts, parts under urlw/) and FunctionLowering\n * (smb/function-lowering.ts, parts under smb/). installPart itself:\n",
    " * UrlEngine (url-whatwg.ts, parts under urlw/), FunctionLowering\n * (smb/function-lowering.ts, parts under smb/) and RegexCompilerBuilder\n * (regex-compiler.ts, parts under rxc/). installPart itself:\n",
  ],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * interpreter, the WHATWG URL engine and the resumable-function\n * lowering). */",
    " * interpreter, the WHATWG URL engine, the resumable-function lowering\n * and the regex compiler). */",
  ],
  [
    "AGENTS.md",
    "`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`) and\n`FsBuilder` (`backend/wasm/fs.ts`, parts under `backend/wasm/fsb/`)\nare split the same way.\n",
    "`FunctionLowering` (`backend/wasm/smb/function-lowering.ts`, parts under `backend/wasm/smb/`),\n`FsBuilder` (`backend/wasm/fs.ts`, parts under `backend/wasm/fsb/`) and\n`RegexCompilerBuilder` (`backend/wasm/regex-compiler.ts`, parts under `backend/wasm/rxc/`)\nare split the same way.\n",
  ],
];

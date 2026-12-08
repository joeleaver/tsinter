/* Unit M1's module table (tools/split/m1-lower-modules.mjs): each module
 * of frontend/lowering/modules/ (no extension) → its header comment and
 * the top-level declarations of lower-modules.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. */
export const MODULES = {
  "files": {
    header:
      "Splitting each source file into its function and class declarations and the\n" +
      " * top-level statements of its init body, and (--dynamic) the program modules\n" +
      " * reachable only through dynamic `import()`, appended to the module graph.",
    decls: ["FileParts", "splitFiles", "dynamicImportProgramTargetOf", "dynamicProgramImportsOf", "appendDynamicImportModules"],
  },
  "collect-program": {
    header:
      "The program-collection pass: signatures, class shapes (bases before\n" +
      " * subclasses) and file-scope globals, over the whole program.",
    decls: ["baseFirstClassOrder", "collectProgram"],
  },
  "npm-imports": {
    header:
      "The npm-import chokepoint, run during collection: npm imports, and\n" +
      " * (--dynamic) the packages dynamic `import()` and `createRequire` requires\n" +
      " * name, embedded at collection time.",
    decls: ["collectNpmImports", "collectDynamicImports", "collectCreateRequires"],
  },
  "json-imports": {
    header:
      "JSON module default imports: each document baked into a module global at\n" +
      " * build time, and how the program references the default-import bindings.",
    decls: ["JsonRefs", "jsonRefsMemo", "jsonRefs", "jsonOnlyCastElsewhere", "collectJsonImports"],
  },
  "artifacts": {
    header:
      "The module artifacts: the classes, records and unions the emitted IR module\n" +
      " * carries, closed over everything the lowered code references.",
    decls: ["moduleArtifacts"],
  },
  "globals": {
    header: "collectGlobals: registering each file's module-scope bindings as module globals.",
    decls: ["collectGlobals"],
  },
  "global-initializers": {
    header:
      "What a module global's binding and initializer allow collectGlobals to\n" +
      " * register: the bindings that own a global, scalar `module.exports =` values,\n" +
      " * untyped container `new`s, initializers a dyn global can hold, array-preserving\n" +
      " * calls, and frozen JavaScript globals.",
    decls: [
      "topLevelBindsName", "cjsScalarLiteral", "untypedContainerNew", "jsDynHoldableInitializer",
      "handleArrayPreservingCall", "jsFrozenGlobal",
    ],
  },
  "var-globals": {
    header:
      "Module-scope `var` globals (their entry-init notes and the nested `var`s\n" +
      " * hoisted out of top-level blocks), and JavaScript collection failures\n" +
      " * deferred to runtime fences.",
    decls: ["deferJsCollectionDiags", "noteVarGlobalEntryInit", "collectNestedVarGlobals"],
  },
  "file-init": {
    header:
      "Each file's %init function: its top-level statements in order, the\n" +
      " * `export default` binding, and the declaration symbols they register under.",
    decls: ["defaultExportSymbolOf", "declSymbolOf", "lowerDefaultExport", "lowerFileInit"],
  },
  "main": {
    header: "%main: the entry file's %init call (each init runs its own dependencies first).",
    decls: ["buildMain"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why. */
export const OVERSIZE_REASONS = {
  "globals": "one 840-line function (collectGlobals); cut in a later refactor unit, not a pure move",
};

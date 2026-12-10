/* Unit LN1's module table (tools/split/ln1-lower-namespaces.mjs): each
 * module of frontend/lowering/namespaces/ (no extension) → its header
 * comment and the top-level declarations of lower-namespaces.ts it holds.
 * A module writes its declarations in their original order. The `collect`
 * module's header is null here: ln1-lower-namespaces.mjs fills it from the
 * source's own file comment (the namespace-lowering design overview), so
 * that text moves verbatim but for the closing paragraph it adds. */
export const MODULES = {
  "collect": {
    header: null,
    decls: [
      "nsZeroRuntime", "isAmbientModuleDecl", "nsTypeOnlyBody", "nsSymbolRuntimeKind",
      "collectNamespaceStmt", "registerTypeOnlyBlocks", "nsPathPrefix", "nsBlockKindOfSymbol",
    ],
  },
  "references": {
    header:
      "Namespace references: a module-namespace expression's source file, a\n" +
      " * qualified member reference's identifier, a writable qualified member\n" +
      " * target, `import x = N.y` statements, and a namespace object used as a\n" +
      " * value (its by-name fence, or Node's ReferenceError for an ambient one).",
    decls: [
      "moduleNsSourceFileOf", "nsMemberIdentOf", "nsWritableTarget", "lowerImportEquals",
      "lowerNsIdentifierValue",
    ],
  },
  "ambient-reads": {
    header:
      "Reads Node cannot serve: the roots of chains through a user-file\n" +
      " * ambient namespace, an initializer-less ambient variable, an undefined\n" +
      " * ambient function or a trap binding (a declaration whose initializer\n" +
      " * provably throws), the IR type the throwing read carries at its use\n" +
      " * site, and the undefRead itself (Node's catchable ReferenceError).",
    decls: [
      "ambientNsRootOf", "ambientUndefVarRootOf", "trapDeclRootOf", "bindingEverWritten",
      "contextualUndefReadType", "ambientUndefReadType", "ambientUndefinedFnSymbolOf", "nsUndefRead",
    ],
  },
  "order-fences": {
    header:
      "The namespace source-order fences: a use in init-executing position\n" +
      " * above an `import x = N.y` alias or the alias above its target, a\n" +
      " * qualified member read above its declaration, and a bare reference\n" +
      " * across the blocks of a merged namespace (Node's transform does not\n" +
      " * bind exported members across blocks).",
    decls: [
      "initExecutingPosition", "earliestSameFileDeclStart", "fenceEarlyAliasUse",
      "fenceEarlyNsMemberRef", "fenceCrossBlockNsRef",
    ],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, ambientUndefVarRootOf, is under 100 lines). */
export const OVERSIZE_REASONS = {};

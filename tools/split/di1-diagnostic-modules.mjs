/* Unit DI1's module table (tools/split/di1-diagnostic.mjs): each module of
 * diagnostics/registry/ (no extension) → its header comment and the
 * top-level declarations of diagnostics/diagnostic.ts it holds (a variable
 * statement is named by its declarators joined with commas). A module
 * writes its declarations in their original order. The `diagnostic`
 * module's header is null here: di1-diagnostic.mjs fills it from the
 * source's own file comment (the code-band map), so that text moves
 * verbatim but for the edits it names. */
export const MODULES = {
  "diagnostic": {
    header: null,
    decls: ["Milestone", "ScrDiagnostic"],
  },
  "ffi": {
    header:
      "The native-FFI refusals (SC5xxx): a malformed outbound FFI manifest, a\n" +
      " * binding that is not an ambient function declaration, a signature\n" +
      " * that disagrees with its declared ABI, and a native build failure.",
    decls: ["ffiProfileDiag", "ffiBindingDiag", "ffiSignatureDiag", "ffiNativeBuildDiag"],
  },
  "unsupported": {
    header:
      "The construct-fence tables: UNSUPPORTED (the supported-TypeScript-not-\n" +
      " * yet codes, SC1xxx, each with its feature text, milestone and hint,\n" +
      " * minted by unsupportedDiag) and FENCE_CODES (the codes the factory\n" +
      " * functions of the sibling modules mint), the two halves of the\n" +
      " * enumerable code registry the surface manifest catalogs.",
    decls: ["UnsupportedEntry", "UNSUPPORTED", "FENCE_CODES", "unsupportedDiag", "plural"],
  },
  "process": {
    header:
      "The process-level diagnostics, which report problems rather than\n" +
      " * language surface: the preflight gates (SC0xxx: TypeScript errors\n" +
      " * passed through, upstream checker panics, an entry the program does\n" +
      " * not contain, a malformed JSON module, a package's relaxed typing, a\n" +
      " * tsconfig without strictNullChecks), comptime evaluation failures\n" +
      " * (SC1110) and internal compiler errors (SC9001).",
    decls: [
      "tscPassthroughDiag", "isCheckerPanic", "checkerPanicDiag", "entryLoadDiag", "invalidJsonModuleDiag",
      "packageTypingDiag", "strictNullChecksFloorDiag", "comptimeFailedDiag", "iceDiag",
    ],
  },
  "type-rules": {
    header:
      "The scriptc type rules (SC2001–SC2009, SC2020): types the static tier\n" +
      " * cannot compile yet (each named type-shape family with its own code),\n" +
      " * standard-library surface with no lowering, record shape and union\n" +
      " * mismatches, and the cascade marker for a binding whose declaration\n" +
      " * did not compile; with them the `any`-typed and dynamic-only types,\n" +
      " * which share the SC2011 code of dynamic.ts's `any` operations.",
    decls: [
      "unsupportedTypeDiag", "requiresDynamicTypeDiag", "genericSignatureTypeDiag", "indexSignatureTypeDiag",
      "overloadedSignatureTypeDiag", "intersectionTypeDiag", "componentTypeDiag", "noLoweringDiag",
      "recordShapeMismatchDiag", "unionMismatchDiag", "blockedBindingUseDiag",
    ],
  },
  "dynamic": {
    header:
      "The dynamic-only refusals (SC2010–SC2013) and the npm embedding\n" +
      " * failure (SC2030): constructs, `any` operations, ambient APIs and npm\n" +
      " * packages that run only in the embedded dynamic engine.",
    decls: [
      "anyOpRequiresDynamicDiag", "requiresDynamicDiag", "requiresDynamicApiDiag", "requiresDynamicImportDiag",
      "requiresDynamicPackageDiag", "npmDeclaredOnlyDiag", "npmEmbedFailedDiag",
    ],
  },
  "library": {
    header:
      "The library-mode/profile refusals (SC4001–SC4011, SC4020–SC4023) and\n" +
      " * the library-mode runtime trap codes (SC4012–SC4019).",
    decls: [
      "libProfileDiag", "libExportUnresolvedDiag", "libUnmappableSignatureDiag", "libAsyncExportDiag",
      "libAsyncSurfaceDiag", "libFenceDiag", "libDynamicDiag", "libGenericExportDiag", "libSidecarDiag",
      "libSidecarMergedDiag", "libSidecarComputedDiag", "LIB_INBOUND_BYTES_TRAP_CODE", "LIB_RUNTIME_TRAP_CODES",
      "libNpmIneligibleDiag", "libIntBoundaryDiag",
    ],
  },
  "wasm-library": {
    header:
      "Library mode on the WasmGC lane (docs/design/wasm-library-mode.md):\n" +
      " * its texts for SC4002/SC4003/SC4004/SC4007, and its own codes SC4024\n" +
      " * (an ambient binding nothing defines), SC4025 (an import over the\n" +
      " * wasm-arity cap) and SC4026 (a capability the closed import world\n" +
      " * refuses).",
    decls: [
      "WASMLIB_HINT", "wasmLibExportUnresolvedDiag", "wasmLibSignatureDiag", "wasmLibAsyncExportDiag",
      "wasmLibGenericExportDiag", "wasmLibUnboundDiag", "wasmLibArityDiag", "wasmLibCapabilityDiag",
    ],
  },
};

/* Every module is within the ceiling. */
export const OVERSIZE_REASONS = {};

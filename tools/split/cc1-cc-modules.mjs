/* Unit CC1's module table (tools/split/cc1-cc.mjs): each module of
 * backend/cc/ (no extension) → its header comment and the top-level
 * declarations of cc.ts it holds (a variable statement is named by its
 * declarators joined with commas). A module writes its declarations in
 * their original order. A module-level `let` (the memos and pruneDone)
 * stays in the module of the one function that assigns it, and
 * LIB_RUNTIME_SOURCES (spread from RUNTIME_SOURCES while its module
 * evaluates) shares RUNTIME_SOURCES's module. */
export const MODULES = {
  "exec": {
    header:
      "The C driver's process helpers: execFileAsync (every compiler,\n" +
      " * archiver and probe run) and fileExists (the lazy-build caches' probe).",
    decls: ["execFileAsync", "fileExists"],
  },
  "options": {
    header:
      "compileC's contract: CcOptions (what one native build is asked to\n" +
      " * compile and link) and CcCompileError (its structured failure).",
    decls: ["CcOptions", "CcCompileError"],
  },
  "toolchain": {
    header:
      "The compiler driver: where the runtime sources live (runtimeSrcDir),\n" +
      " * which C compiler and cross target a build uses (SCRIPTC_CC /\n" +
      " * SCRIPTC_TARGET → CcDriver, resolveCc), the macOS version floor and\n" +
      " * the OS a produced binary runs on (targetPlatform).",
    decls: ["runtimeSrcDir", "CcDriver", "nativePlatformArgs", "resolveCc", "MACOS_MIN_VERSION", "pinTargetTriple", "targetPlatform"],
  },
  "engine": {
    header:
      "The vendored quickjs-ng builds: its pin and patch digest, the engine\n" +
      " * archive behind --dynamic (host and cross), and the libregexp objects\n" +
      " * behind static-build regex support.",
    decls: [
      "QJS_COMMIT", "qjsPatchMemo", "qjsPatchDigest", "vendorEngineDir", "ensureEngineArchive",
      "QJS_ENGINE_SOURCES", "buildEngineArchiveCross", "LRE_SOURCES", "ensureLreObjects",
    ],
  },
  "vendor-objects": {
    header:
      "The other lazily built, per-flavor vendored objects a native build\n" +
      " * links: zlib, the ieee754 Math object, the native regex engine, the\n" +
      " * cross-target libcurl import stub and the mbedTLS archive.",
    decls: [
      "MBEDTLS_VERSION", "ZLIB_VERSION",
      "vendorZlibDir", "ZLIB_SOURCES", "zlibDefines", "ensureZlibObjects",
      "vendorIeee754Dir", "IEEE754_INPUTS", "ieee754HashMemo", "ieee754InputsHash", "ensureIeee754Object",
      "REGEX_ENGINE_INPUTS", "regexEngineHashMemo", "regexEngineInputsHash", "ensureRegexEngineObject",
      "vendorCurlDir", "CURL_STUB_SYMBOLS", "ensureCurlStub",
      "vendorTlsDir", "ensureTlsArchive",
    ],
  },
  "lib-archive": {
    header:
      "The runtime source lists (the executable lane's RUNTIME_SOURCES and\n" +
      " * the library base drawn from it) and library mode's static archive\n" +
      " * (compileLibArchive).",
    decls: ["RUNTIME_SOURCES", "LIB_RUNTIME_SOURCES", "LibArchiveOptions", "compileLibArchive"],
  },
  "cache": {
    header:
      "The opt-in build cache (SCRIPTC_CACHE_DIR): the cache root, the\n" +
      " * compiler-version and runtime fingerprints in its keys, the per-flavor\n" +
      " * runtime objects and the size-capped LRU sweep.",
    decls: [
      "cacheRootDir", "ccVersionMemos", "ccVersionOnce", "ccacheMemo", "ccacheAvailable", "rtFingerprintMemo",
      "runtimeFingerprint", "ensureRuntimeObjects", "pruneDone", "pruneCache",
    ],
  },
  "compile": {
    header: "compileC: one C program compiled and linked with the runtime.",
    decls: ["compileC"],
  },
};

/* Modules that stay over eslint.config.mjs's SIZE_CEILING, and why: none
 * (the largest declaration, compileC, is 379 lines with its doc comment). */
export const OVERSIZE_REASONS = {};

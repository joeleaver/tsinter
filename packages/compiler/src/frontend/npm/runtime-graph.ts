/* The shape of the npm runtime graph (npm.ts). */

export type EmbeddedFormat = "esm" | "cjs" | "json";

export interface EmbeddedModule {
  /** The resolved REAL path (symlinks followed) — the loader's cache key. */
  key: string;
  source: string;
  format: EmbeddedFormat;
  /** CommonJS only: the synthesized ESM facade the island's module loader
   * evaluates when an ES module imports this file — default plus the LEXED
   * named exports (cjsEsmFacadeSource). ESM sources compile natively and
   * JSON keeps the loader's default-only wrapper, so both leave this
   * unset. */
  esm?: string;
}

export interface EmbeddedEdge {
  /** Importer's key. */
  from: string;
  /** The specifier as written in the importer's source. */
  specifier: string;
  /** Resolved target: an embedded module's key, or a "node:*" builtin. */
  to: string;
  /** Which call forms this resolution serves — Node picks the "exports"
   * condition set from the EDGE KIND, not the importer's format, so one
   * (from, specifier) can name TWO targets: a dual package's "import"
   * condition for import/import() sites and its "require" condition for
   * require() sites. "any" (relative files, builtins, edges whose kinds
   * agree) answers both lookups. */
  kind: "any" | "import" | "require";
}

/** What a dynamic import() specifier resolves to at build time. */
export type DynamicImportResolution =
  /** An embedded module's key or a shimmed builtin's "node:x" key —
   * island.importDyn loads it through the engine's module system. */
  | { kind: "module"; key: string }
  /** A Node builtin the island ships no shim for — a build diagnostic,
   * exactly like a static import of it. */
  | { kind: "unsupported-builtin"; builtin: string }
  /** The specifier resolves into the compiled program's own TypeScript —
   * fenced at the site (static imports are the way in). */
  | { kind: "program-module" }
  /** No resolution — a build diagnostic, like static imports. */
  | { kind: "unresolved"; message: string };

export interface NpmGraphError {
  /** Human-readable failure ("package 'x' requires 'node:stream', which
   * the island does not provide"). The caller attaches the import site. */
  message: string;
}

/** One Node builtin the embedded graph imports — the coverage report's
 * honesty about what the island must (or cannot) provide. */
export interface NpmBuiltinUse {
  /** Canonical "node:x" key. */
  builtin: string;
  /** Whether the island ships a shim for it. */
  shimmed: boolean;
  /** Unshimmed AND only require()/import() edges reach it: the build
   * embeds the island's lazy throw at the call instead of failing —
   * Node's laziness for those edge kinds (Node itself would LOAD the
   * builtin; the trap is the island's honest refusal at the only point
   * Node would have loaded it). Always false when shimmed or when any
   * static import reaches it (static keeps the eager build error). */
  lazy: boolean;
  /** The packages whose embedded code imports it (sorted). */
  packages: string[];
}

/** One unresolvable specifier reached ONLY by require()/dynamic import()
 * edges: the build embeds a runtime trap with Node's call-time error shape
 * (MODULE_NOT_FOUND for require, ERR_MODULE_NOT_FOUND for import()) instead
 * of failing — the coverage report lists these beside the builtins so the
 * build output stays honest about what the binary cannot reach. */
export interface NpmLazyTrap {
  /** The specifier as written at the call site. */
  specifier: string;
  /** The call forms that reach it (sorted, require first). "import" is a
   * STATIC import inside a lazily-reached module — Node links that whole
   * subgraph at the require()/import() boundary that reaches it, so the
   * failure surfaces there, at the call. */
  via: ("require" | "import()" | "import")[];
  /** The packages whose embedded code holds the call sites (sorted). */
  packages: string[];
  /** The specifier RESOLVED — to a native .node addon the island cannot
   * dlopen. The build embeds a throwing stub (Node's ERR_DLOPEN_FAILED
   * code) instead of the addon's raw bytes; the require/import() throws
   * at the call. Unset for the unresolvable rows above. */
  native?: boolean;
}

export interface NpmRuntimeGraph {
  modules: EmbeddedModule[];
  edges: EmbeddedEdge[];
  /** (importing file dir + specifier) → the package's runtime entry key. */
  entryOf: (fromFile: string, specifier: string) => string | null;
  /** Every Node builtin the embedded graph imports, shimmed or not. */
  builtins: NpmBuiltinUse[];
  /** Unresolvable lazily-reached specifiers embedded as runtime traps. */
  lazyTraps: NpmLazyTrap[];
  errors: NpmGraphError[];
}

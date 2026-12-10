/* The walk that builds the npm runtime graph (npm.ts). */

import { dirname, extname, resolve } from "node:path";
import { cjsLexedExportsOf } from "../cjs-lexer/lex.js";
import {
  type EmbeddedFormat,
  type EmbeddedModule,
  type EmbeddedEdge,
  type DynamicImportResolution,
  type NpmGraphError,
  type NpmRuntimeGraph,
} from "./runtime-graph.js";
import { cjsEsmFacadeSource } from "./cjs-facade.js";
import { SHIMMED_BUILTINS, builtinKeyOf } from "./builtins.js";
import { type ModuleSpecifiers, moduleSpecifiersOf } from "./module-specifiers.js";
import { type Host, realHost } from "./host.js";
import { PackageResolver } from "./package-resolver.js";
import { packageNameOf, packageNameOfPath } from "./package-json.js";
import { type NodeImportRefusal, probeNodeImportRefusal } from "./node-refusals.js";

export class NpmGraphBuilder {
  private readonly modules = new Map<string, EmbeddedModule>();
  private readonly edges: EmbeddedEdge[] = [];
  private readonly edgeSeen = new Set<string>();
  private readonly entries = new Map<string, string>(); // fromDir\0spec → key
  readonly errors: NpmGraphError[] = [];
  /** Canonical "node:x" → packages whose code imports it. */
  private readonly builtinsSeen = new Map<string, Set<string>>();
  /** Canonical "node:x" keys some STATIC import reaches — those keep the
   * eager build error, so their builtins never mark lazy. */
  private readonly builtinsEager = new Set<string>();
  /** Unresolvable (or native-addon) lazily-reached specifiers → merged
   * call forms/packages. */
  private readonly lazyTrapsSeen = new Map<
    string,
    { via: Set<"require" | "import()" | "import">; packages: Set<string>; native: boolean }
  >();
  /** Synthetic keys for embedded import()-not-found stubs. */
  private importTrapCount = 0;
  /** moduleSpecifiersOf per module key — sweepEdges parses each module
   * once; the `__require` attribution chain re-reads helper chunks
   * through this cache. */
  private readonly specifiersCache = new Map<string, ModuleSpecifiers | null>();

  private readonly resolver: PackageResolver;

  constructor(private readonly host: Host = realHost) {
    this.resolver = new PackageResolver(host, this.errors);
  }

  /** Registers one user-level npm import and walks everything it reaches.
   * Idempotent per (importing dir, specifier). */
  addImport(fromFile: string, specifier: string): void {
    this.resolveEntry(fromFile, specifier, false);
  }

  /** Registers one user-level RELATIVE import whose target lives inside
   * node_modules — the e2e driver shape (`import "../node_modules/vercel/
   * dist/index.js"`): tsc resolves the FILE into the program, but shipped
   * package code has exactly one execution home, the embedded engine.
   * Resolves with Node's file rules, embeds the reached graph EAGERLY (a
   * static import links at the root), and answers the runtime entry key.
   * Idempotent per (importing dir, specifier). */
  addFileImport(fromFile: string, specifier: string): string | null {
    const cacheKey = this.entryKeyFor(fromFile, specifier);
    const cached = this.entries.get(cacheKey);
    if (cached !== undefined) {
      if (cached !== "") this.walk(cached, [packageNameOfPath(cached) ?? cached], false);
      return cached === "" ? null : cached;
    }
    const abs = resolve(dirname(resolve(fromFile)), specifier);
    const file = this.resolver.resolveFile(abs);
    if (file === null) {
      this.errors.push({ message: `cannot resolve '${specifier}' from ${fromFile}` });
      this.entries.set(cacheKey, "");
      return null;
    }
    const key = this.host.realpath(file);
    this.entries.set(cacheKey, key);
    this.walk(key, [packageNameOfPath(key) ?? key], false);
    return key;
  }

  /** Registers one user-level dynamic `import(specifier)` and embeds what
   * it reaches, returning the build-time classification the lowering acts
   * on. Bare package specifiers take the same path as static imports;
   * builtins map to their island shim keys ("fs" → "node:fs") or report
   * the missing shim; RELATIVE specifiers — the shape static imports never
   * see, because tsc compiles those — resolve against the importing FILE
   * with Node's file/extension/directory rules and embed the reached JS
   * graph. A relative target that is TypeScript is the program's own
   * module (fenced at the site: static imports are the way in), and one
   * with an extension no loader executes (.wasm, .node, ...) embeds a stub
   * whose EVALUATION throws Node's exact ERR_UNKNOWN_FILE_EXTENSION
   * TypeError — the build succeeds and the import() rejects at runtime,
   * which is precisely what Node does. */
  addDynamicImport(fromFile: string, specifier: string): DynamicImportResolution {
    if (specifier.startsWith("./") || specifier.startsWith("../") || specifier.startsWith("/")) {
      const abs = specifier.startsWith("/")
        ? specifier
        : resolve(dirname(resolve(fromFile)), specifier);
      const file = this.resolver.resolveFile(abs);
      if (!file) {
        return {
          kind: "unresolved",
          message: `cannot resolve '${specifier}' from ${fromFile}`,
        };
      }
      const key = this.host.realpath(file);
      if (/\.(ts|tsx|mts|cts)$/.test(key)) return { kind: "program-module" };
      const ext = extname(key);
      if (ext !== ".js" && ext !== ".mjs" && ext !== ".cjs" && ext !== ".json") {
        if (!this.modules.has(key)) {
          const msg = `Unknown file extension "${ext}" for ${key}`;
          this.modules.set(key, {
            key,
            source:
              `throw Object.assign(new TypeError(${JSON.stringify(msg)}),` +
              `{code:"ERR_UNKNOWN_FILE_EXTENSION"});\n`,
            format: "esm",
          });
        }
        return { kind: "module", key };
      }
      // The reached subgraph sits behind THIS import() — a lazy boundary:
      // blocked edges inside it (static ones included) trap at runtime,
      // where Node fails the import()'s link.
      this.walk(key, [specifier], true);
      return { kind: "module", key };
    }
    const builtin = builtinKeyOf(specifier);
    if (builtin) {
      if (!SHIMMED_BUILTINS.has(builtin.slice(5))) {
        return { kind: "unsupported-builtin", builtin };
      }
      return { kind: "module", key: builtin };
    }
    const errorsBefore = this.errors.length;
    const key = this.resolveEntry(fromFile, specifier, true);
    if (key === null) {
      // A refusal NODE ITSELF would answer at runtime — the package isn't
      // installed, its exports refuse the subpath, or the matched target
      // file doesn't exist — is not a build error: Node evaluates the
      // import() and REJECTS it with exactly this error (the program may
      // never even call it). Embed the throwing stub with Node's message
      // and code, exactly like the ERR_UNKNOWN_FILE_EXTENSION stub above;
      // the resolveEntry error text it superseded comes off the list.
      // Failures that are NOT Node-shaped refusals (unreadable manifests,
      // deep-graph embed problems) stay build errors.
      const refusal = probeNodeImportRefusal(fromFile, specifier, this.host);
      if (refusal !== null) {
        this.errors.length = errorsBefore;
        return { kind: "module", key: this.refusalTrap(refusal) };
      }
      return {
        kind: "unresolved",
        message:
          this.errors[this.errors.length - 1]?.message ??
          `cannot resolve '${specifier}' from ${fromFile}`,
      };
    }
    return { kind: "module", key };
  }

  /** Embeds (once per distinct refusal) the ESM stub whose EVALUATION
   * throws a probed Node refusal — the import() rejects at runtime with
   * Node's exact message and code, the build succeeds. */
  private refusalTrap(refusal: NodeImportRefusal): string {
    const key = `scr:import-trap:${this.importTrapCount++}`;
    const props =
      `{code:${JSON.stringify(refusal.code)}` +
      (refusal.url === undefined ? `}` : `,url:${JSON.stringify(refusal.url)}}`);
    this.modules.set(key, {
      key,
      source: `throw Object.assign(new Error(${JSON.stringify(refusal.message)}),${props});\n`,
      format: "esm",
    });
    return key;
  }

  /** The runtime entry key a previously-added import resolved to. */
  entryOf(fromFile: string, specifier: string): string | null {
    const key = this.entries.get(this.entryKeyFor(fromFile, specifier));
    return key === undefined || key === "" ? null : key;
  }

  /** Registers one user-level createRequire(...) require and walks what
   * it reaches, answering the runtime entry key — resolveEntry's twin
   * under Node's "require" condition (a dual package embeds its CJS arm,
   * exactly what Node's createRequire loads). The cache key carries the
   * mode so a file both importing and requiring one specifier keeps two
   * entries, like the graph's own kind-split edges. */
  addRequire(fromFile: string, specifier: string): string | null {
    const cacheKey = `require\u0000${this.entryKeyFor(fromFile, specifier)}`;
    const cached = this.entries.get(cacheKey);
    if (cached !== undefined) {
      if (cached !== "") this.walk(cached, [packageNameOf(specifier)], false);
      return cached === "" ? null : cached;
    }
    const key = this.resolver.resolvePackage(dirname(resolve(fromFile)), specifier, "require", {
      importer: resolve(fromFile),
      chain: [],
    });
    this.entries.set(cacheKey, key ?? "");
    if (key) this.walk(key, [packageNameOf(specifier)], false);
    return key;
  }

  /** The embedded format of a resolved module key ("cjs"/"esm"/"json") —
   * the require lowering picks its export name by it (a CJS facade's
   * default IS module.exports; an ESM entry answers its namespace, the
   * require(esm) shape). */
  moduleFormatOf(key: string): EmbeddedFormat | null {
    return this.modules.get(key)?.format ?? null;
  }

  private entryKeyFor(fromFile: string, specifier: string): string {
    return `${dirname(resolve(fromFile))}\u0000${specifier}`;
  }

  private resolveEntry(fromFile: string, specifier: string, lazy: boolean): string | null {
    const cacheKey = this.entryKeyFor(fromFile, specifier);
    const cached = this.entries.get(cacheKey);
    if (cached !== undefined) {
      // A static import of an entry first reached through import():
      // re-walk eagerly so the subgraph promotes (Node links it now).
      if (cached !== "" && !lazy) this.walk(cached, [packageNameOf(specifier)], false);
      return cached === "" ? null : cached;
    }
    // User-level entries prefer the ESM ("import") condition — the engine
    // loads real ES modules natively; CJS-only packages fall back to the
    // require shim.
    const key = this.resolver.resolvePackage(dirname(resolve(fromFile)), specifier, "import", {
      importer: resolve(fromFile),
      chain: [],
    });
    this.entries.set(cacheKey, key ?? "");
    if (key) this.walk(key, [packageNameOf(specifier)], lazy);
    return key;
  }

  /** The cjs-lexer/lex.ts pass over every embedded CommonJS module: lex the
   * export names exactly as Node's vendored lexer would, follow the
   * re-export forms (`module.exports = require(…)`, table spreads/values,
   * the tsc/babel star patterns) through the ALREADY-RESOLVED edges
   * (builtin and unresolved targets are skipped; a require cycle
   * contributes what is known when re-entered, like Node's seen-set), then
   * synthesize each module's ESM facade. */
  private synthesizeCjsFacades(): void {
    const target = new Map<string, string>();
    // Following a CJS re-export IS a require: when a dual package embeds
    // kind-split edges, the "require" one names the module whose exports
    // Node's lexer chain would read.
    for (const e of this.edges) {
      const k = `${e.from}\u0000${e.specifier}`;
      if (e.kind === "require" || !target.has(k)) target.set(k, e.to);
    }
    const memo = new Map<string, Set<string>>();
    const namesOf = (key: string): Set<string> => {
      let names = memo.get(key);
      if (names) return names;
      memo.set(key, (names = new Set()));
      const mod = this.modules.get(key);
      if (!mod || mod.format !== "cjs") return names;
      const lexed = cjsLexedExportsOf(mod.source, key);
      for (const n of lexed.exports) names.add(n);
      for (const spec of lexed.reexports) {
        const to = target.get(`${key}\u0000${spec}`);
        if (to !== undefined && !to.startsWith("node:")) {
          for (const n of namesOf(to)) names.add(n);
        }
      }
      return names;
    };
    for (const mod of this.modules.values()) {
      if (mod.format === "cjs" && mod.esm === undefined) {
        mod.esm = cjsEsmFacadeSource(mod.key, [...namesOf(mod.key)]);
      }
    }
  }

  finish(): NpmRuntimeGraph {
    this.synthesizeCjsFacades();
    return {
      modules: [...this.modules.values()],
      edges: this.edges,
      entryOf: (fromFile, specifier) => {
        const key = this.entries.get(this.entryKeyFor(fromFile, specifier));
        return key === undefined || key === "" ? null : key;
      },
      builtins: [...this.builtinsSeen.entries()]
        .map(([builtin, packages]) => {
          const shimmed = SHIMMED_BUILTINS.has(builtin.slice(5));
          return {
            builtin,
            shimmed,
            lazy: !shimmed && !this.builtinsEager.has(builtin),
            packages: [...packages].sort(),
          };
        })
        .sort((a, b) => a.builtin.localeCompare(b.builtin)),
      lazyTraps: [...this.lazyTrapsSeen.entries()]
        .map(([specifier, t]) => ({
          specifier,
          via: (["require", "import()", "import"] as const).filter((v) => t.via.has(v)),
          packages: [...t.packages].sort(),
          ...(t.native ? { native: true } : {}),
        }))
        .sort((a, b) => a.specifier.localeCompare(b.specifier)),
      errors: this.errors,
    };
  }

  /* ── lazy runtime traps (require()/import() edges Node fails at the
   * call — the build embeds the failure instead of refusing) ─────────── */

  /** Records one unresolvable lazily-reached specifier for the build-time
   * inventory (the coverage report's lazy-trap rows). `via` carries only
   * the call forms whose OWN resolution failed — with per-kind condition
   * resolution, one form of a specifier can fail while another succeeds. */
  private noteLazyTrap(
    spec: string,
    via: { require: boolean; dynamicImport: boolean; static: boolean },
    pkgName: string,
    moduleLazy: boolean,
    native = false,
  ): void {
    let t = this.lazyTrapsSeen.get(spec);
    if (!t) this.lazyTrapsSeen.set(spec, (t = { via: new Set(), packages: new Set(), native }));
    if (via.require) t.via.add("require");
    if (via.dynamicImport) t.via.add("import()");
    if (via.static && moduleLazy) t.via.add("import");
    t.packages.add(pkgName);
  }

  /** Embeds the throwing ESM stub for an unresolvable dynamic import()
   * edge — Node's exact ERR_MODULE_NOT_FOUND shape at evaluation: bare
   * specifiers say `Cannot find package 'x' imported from <file>`,
   * relative ones resolve against the importer first and say `Cannot find
   * module '<abs>' imported from <file>` carrying the file:// url, which
   * is what Node's ESM resolver rejects with. Returns the stub's key (the
   * edge target). require() never reaches these: unresolvable require
   * edges embed NO edge and the island's require shim throws Node's
   * MODULE_NOT_FOUND at the call, with the LIVE require stack. */
  private importNotFoundTrap(from: string, spec: string): string {
    const key = `scr:import-trap:${this.importTrapCount++}`;
    let msg: string;
    let url: string | null = null;
    if (spec.startsWith("./") || spec.startsWith("../") || spec.startsWith("/")) {
      const abs = spec.startsWith("/") ? spec : resolve(dirname(from), spec);
      msg = `Cannot find module '${abs}' imported from ${from}`;
      url = `file://${abs}`;
    } else {
      msg = `Cannot find package '${packageNameOf(spec)}' imported from ${from}`;
    }
    const props =
      `{code:"ERR_MODULE_NOT_FOUND"` + (url === null ? `}` : `,url:${JSON.stringify(url)}}`);
    this.modules.set(key, {
      key,
      source: `throw Object.assign(new Error(${JSON.stringify(msg)}),${props});\n`,
      format: "esm",
    });
    return key;
  }

  /** The throwing stub embedded for a resolved .node native addon: Node's
   * ERR_DLOPEN_FAILED code (what a broken dlopen throws) with the island's
   * honest message. Evaluation throws — at the require() call, at a
   * facade-mediated import, at import() — and the CJS cache keeps no entry
   * for a throwing module, so every retry throws again, like Node. */
  static nativeAddonStub(key: string): string {
    const msg =
      `Cannot load native addon '${key}': scriptc binaries cannot load .node addons ` +
      `(the island has no process.dlopen)`;
    return `throw Object.assign(new Error(${JSON.stringify(msg)}),{code:"ERR_DLOPEN_FAILED"});\n`;
  }

  /* ── the walk ─────────────────────────────────────────────────── */

  /** Modules reached ONLY through lazy edges so far. Node has not linked
   * these at the root: the whole subgraph behind a require()/import()
   * boundary links AT THE CALL, so every blocked edge inside it — static
   * imports included — fails there at runtime, never at build time. A
   * later STATIC path promotes the module to eager: its edges re-sweep so
   * blocked static ones become build errors, exactly the graph Node would
   * refuse at link. */
  private readonly lazilyReached = new Set<string>();

  /** Embeds `key` and everything it reaches. `chain` is the package path
   * from the user's import to this module's package — diagnostics name it
   * so a failure five dependencies deep is attributable. `lazy` is the
   * REACHABILITY mode: true when every path from the user's import to this
   * module crosses a require()/dynamic-import() edge. */
  private walk(key: string, chain: readonly string[], lazy: boolean): void {
    const existing = this.modules.get(key);
    if (existing) {
      if (!lazy && this.lazilyReached.has(key)) {
        // Promotion: a static path reached a module first seen behind a
        // lazy boundary — Node links it at the root now, so its edge
        // sweep re-runs eagerly (pushes dedupe through edgeSeen).
        this.lazilyReached.delete(key);
        if (existing.format !== "json") {
          this.sweepEdges(key, existing.source, chain, false);
        }
      }
      return;
    }
    if (key.endsWith(".node")) {
      // A native addon: Node process.dlopen()s it; the island has no
      // dlopen, so the resolved edge embeds a throwing CJS STUB (Node's
      // ERR_DLOPEN_FAILED code) instead of megabytes of machine code the
      // engine could never execute — rolldown/oxc-style binding packages
      // require() their .node next to a wasm/js fallback, so the stub is
      // exactly the "addon missing" path those packages already handle.
      // The require sites are lazy by construction (an eager static
      // import of a .node would refuse under Node too), so the throw
      // lands at the call, the only point Node would have dlopen'd.
      this.modules.set(key, { key, source: NpmGraphBuilder.nativeAddonStub(key), format: "cjs" });
      return;
    }
    const source = this.host.readFile(key);
    if (source === null) {
      this.errors.push({
        message: `cannot read embedded module '${key}' (dependency chain: ${PackageResolver.chainOf(chain)})`,
      });
      return;
    }
    const format = this.resolver.formatOf(key);
    this.modules.set(key, { key, source, format });
    if (lazy) this.lazilyReached.add(key);
    if (format === "json") return;
    this.sweepEdges(key, source, chain, lazy);
  }

  /** moduleSpecifiersOf through the per-module cache (each module parses
   * once even across promotion re-sweeps, and the `__require` attribution
   * chain re-reads helper chunks it never sweeps itself). */
  private specifiersOf(key: string, source?: string): ModuleSpecifiers | null {
    let cached = this.specifiersCache.get(key);
    if (cached === undefined) {
      const text = source ?? this.host.readFile(key);
      cached = text === null ? null : moduleSpecifiersOf(text, key);
      this.specifiersCache.set(key, cached);
    }
    return cached;
  }

  /** The module whose scope DEFINES the `__require` helper that `key`'s
   * call sites invoke, or null when it is key's own (or unresolvable).
   * esbuild splits the helper into a shared chunk that every other chunk
   * imports; the helper closed over THAT chunk's banner require
   * (createRequire(import.meta.url)), so Node resolves its calls from the
   * DEFINING chunk — and the island's require shim looks the edge up
   * under that key at the call. Follows import → re-export hops through
   * intermediate chunks, bounded. */
  private requireHelperOriginOf(key: string): string | null {
    let cur = key;
    for (let hops = 0; hops < 8; hops++) {
      const specs = this.specifiersOf(cur);
      const next =
        specs === null
          ? null
          : cur === key
            ? specs.requireHelperImport
            : (specs.requireHelperImport ?? specs.requireHelperReexport);
      if (next === null) break;
      let target: string | null = null;
      if (next.startsWith("./") || next.startsWith("../")) {
        const file = this.resolver.resolveFile(resolve(dirname(cur), next));
        target = file === null ? null : this.host.realpath(file);
      } else if (builtinKeyOf(next) === null) {
        const errorsBefore = this.errors.length;
        target = this.resolver.resolvePackage(dirname(cur), next, "import", { importer: cur, chain: [] });
        if (target === null) this.errors.length = errorsBefore;
      }
      if (target === null) break;
      cur = target;
    }
    return cur === key ? null : cur;
  }

  /** One module's edge sweep. Per-edge semantics match Node's: an edge is
   * EAGER only when the module itself is eagerly reached AND the site is a
   * static import/export declaration — Node's link-time surface, where a
   * blocked edge fails the BUILD. Everything else is LAZY — Node fails
   * require at the CALL and import() at evaluation, and a subgraph behind
   * either boundary (its static edges included) links at that call — so a
   * blocked lazy edge embeds a runtime trap and the build succeeds: a
   * program that never executes the call runs fine under Node too. */
  private sweepEdges(key: string, source: string, chain: readonly string[], lazy: boolean): void {
    const pkgName = chain[chain.length - 1] ?? key;
    const pushEdge = (from: string, spec: string, to: string, kind: EmbeddedEdge["kind"]): void => {
      const edgeKey = `${from}\u0000${spec}\u0000${kind}`;
      if (this.edgeSeen.has(edgeKey)) return;
      this.edgeSeen.add(edgeKey);
      this.edges.push({ from, specifier: spec, to, kind });
    };
    for (const use of this.specifiersOf(key, source)?.uses ?? []) {
      const spec = use.specifier;
      const eager = !lazy && use.static;
      if (spec.startsWith("./") || spec.startsWith("../")) {
        // A relative file: no conditions apply, so every call form shares
        // one "any" edge. A blocked lazy one embeds the import trap only
        // for import()/static-in-lazy sites — require-reached specs embed
        // NO edge and the island's require shim throws Node's
        // MODULE_NOT_FOUND with the live require stack at the call.
        const file = this.resolver.resolveFile(resolve(dirname(key), spec));
        const to = file === null ? null : this.host.realpath(file);
        if (!to) {
          if (eager) {
            this.errors.push({
              message:
                `package '${pkgName}' cannot resolve '${spec}' from ${key}` +
                ` (dependency chain: ${PackageResolver.chainOf(chain)})`,
            });
          } else {
            this.noteLazyTrap(spec, use, pkgName, lazy);
            if (use.dynamicImport || (lazy && use.static)) {
              pushEdge(key, spec, this.importNotFoundTrap(key, spec), "import");
            }
          }
          continue;
        }
        // A resolved .node addon embeds as a throwing dlopen stub (see
        // walk) — the inventory row keeps the coverage report honest
        // about what the binary cannot reach.
        if (to.endsWith(".node")) this.noteLazyTrap(spec, use, pkgName, lazy, true);
        pushEdge(key, spec, to, "any");
        this.walk(to, chain, lazy || !use.static);
        continue;
      }
      const builtin = builtinKeyOf(spec);
      if (builtin) {
        let seen = this.builtinsSeen.get(builtin);
        if (!seen) this.builtinsSeen.set(builtin, (seen = new Set()));
        seen.add(pkgName);
        if (eager) this.builtinsEager.add(builtin);
        if (eager && !SHIMMED_BUILTINS.has(builtin.slice(5))) {
          this.errors.push({
            message:
              `package '${pkgName}' requires '${spec}', a Node builtin the island does not provide ` +
              `(available: ${[...SHIMMED_BUILTINS].map((b) => `node:${b}`).join(", ")}; ` +
              `imported from ${key}; dependency chain: ${PackageResolver.chainOf(chain)})`,
          });
          continue;
        }
        // The edge embeds pointing at the "node:x" key (for an unshimmed
        // builtin reached lazily, the island's require shim — "the island
        // does not provide the 'node:x' builtin" — or module loader
        // throws at the CALL, the only point Node would have loaded the
        // module either). Builtin resolution is location-independent
        // under Node, but the EDGE isn't: a call through the imported
        // `__require` helper asks from the DEFINING chunk's key at
        // runtime, so the edge registers there too (sentry's
        // `__require("domain")` sites live in one chunk, the helper in
        // another).
        pushEdge(key, spec, builtin, "any");
        if (use.requireViaHelper) {
          const origin = this.requireHelperOriginOf(key);
          if (origin !== null) pushEdge(origin, spec, builtin, "require");
        }
        continue;
      }
      // A bare dependency package: Node picks the "exports" condition set
      // from the EDGE KIND, never from the importer's format — import/
      // export declarations and import() resolve with ["node","import"],
      // require() with ["node","require"] — so a dual package legitimately
      // embeds TWO targets for one specifier, each behind its own
      // kind-tagged edge (the island's module loader asks with the import
      // kind, its require shim with the require kind).
      const depName = packageNameOf(spec);
      const nextChain = depName === pkgName ? chain : [...chain, depName];
      if (use.require) {
        // require edges attribute to the module whose scope DEFINES the
        // require function being called: a direct require() is this file's
        // own (its banner createRequire), but an esbuild `__require`
        // imported from a shared chunk closed over THAT chunk's require,
        // so Node resolves from the defining chunk — and the island's
        // require shim looks the edge up under its key at the call.
        const froms = new Set<string>();
        if (use.requireLocal) froms.add(key);
        if (use.requireViaHelper) froms.add(this.requireHelperOriginOf(key) ?? key);
        for (const from of froms) {
          const errorsBefore = this.errors.length;
          const to = this.resolver.resolvePackage(dirname(from), spec, "require", {
            importer: from,
            chain,
          });
          if (to === null) {
            // require failures are ALWAYS lazy — no edge embeds; the
            // island's require shim throws Node's MODULE_NOT_FOUND with
            // the live require stack at the call.
            this.errors.length = errorsBefore;
            this.noteLazyTrap(
              spec,
              { require: true, dynamicImport: false, static: false },
              pkgName,
              lazy,
            );
            continue;
          }
          // A package whose entry IS a .node addon (napi per-platform
          // binding packages: "main" names the addon) embeds the dlopen
          // stub — inventory row like the relative-specifier shape.
          if (to.endsWith(".node")) {
            this.noteLazyTrap(
              spec,
              { require: true, dynamicImport: false, static: false },
              pkgName,
              lazy,
              true,
            );
          }
          pushEdge(from, spec, to, "require");
          this.walk(to, nextChain, true);
        }
      }
      if (use.static || use.dynamicImport) {
        const errorsBefore = this.errors.length;
        const to = this.resolver.resolvePackage(dirname(key), spec, "import", { importer: key, chain });
        if (to === null) {
          if (!eager) {
            // Roll the resolver's diagnostics back off the build — the
            // blocked edge is lazy, so the failure belongs to the runtime
            // trap (and the coverage inventory), not the error list. The
            // trap is an ESM stub with Node's ERR_MODULE_NOT_FOUND shape,
            // behind an import-kind edge the require shim never matches.
            this.errors.length = errorsBefore;
            this.noteLazyTrap(
              spec,
              { require: false, dynamicImport: use.dynamicImport, static: use.static },
              pkgName,
              lazy,
            );
            if (use.dynamicImport || (lazy && use.static)) {
              pushEdge(key, spec, this.importNotFoundTrap(key, spec), "import");
            }
          }
          continue; // eager: error already recorded
        }
        if (to.endsWith(".node")) {
          this.noteLazyTrap(
            spec,
            { require: false, dynamicImport: use.dynamicImport, static: use.static },
            pkgName,
            lazy,
            true,
          );
        }
        pushEdge(key, spec, to, "import");
        this.walk(to, nextChain, lazy || !use.static);
      }
    }
  }
}

/** One-call convenience over NpmGraphBuilder. */
export function buildNpmRuntimeGraph(
  imports: readonly { fromFile: string; specifier: string }[],
): NpmRuntimeGraph {
  const b = new NpmGraphBuilder();
  for (const i of imports) b.addImport(i.fromFile, i.specifier);
  return b.finish();
}

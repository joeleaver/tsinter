/* The dynamic-only refusals (SC2010–SC2013) and the npm embedding
 * failure (SC2030): constructs, `any` operations, ambient APIs and npm
 * packages that run only in the embedded dynamic engine. */
import type { SrcLoc } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "./diagnostic.js";

/** An OPERATION on an `any`-typed value with no static lowering, in a
 * static build. The honest static subset of `any` compiles (bindings ride
 * the checked-dynamic tree — declarations, assignments, reads, equality,
 * typeof, truthiness, templates, calls through boxed functions), but the
 * operations that need JS's full coercion/mutation semantics (operators,
 * expando writes, computed member names, iteration) execute only in the
 * engine. Same code as the `any` type fence (SC2011) so the coverage
 * report and the two-tier retry treat both as one dynamic-capable family:
 * the island lifts exactly these sites. */
export function anyOpRequiresDynamicDiag(feature: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2011",
    message: `${feature} on 'any'-typed values runs in the embedded dynamic engine, which this build does not include`,
    loc,
    milestone: "M4",
    hint: "build with --dynamic to run 'any'-typed code in the embedded engine (adds ~620KB to the binary), or stay static with 'unknown' and a checked cast ('x as T')",
  };
}

/** A construct that needs the embedded dynamic-island engine was used in a
 * static build. Static is the default and never silently embeds the engine
 * (~620KB); the fix is spelled out in the hint, not applied implicitly.
 * "Requires" (vs SC2011/SC2012's "runs in"): the construct is engine-only
 * — it has no static form to stay with, so the hint offers no alternative. */
export function requiresDynamicDiag(feature: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2010",
    message: `${feature} requires the embedded dynamic engine, which this build does not include`,
    loc,
    milestone: "M4",
    hint: "build with --dynamic to embed the engine (adds ~620KB to the binary); static builds never include it",
  };
}

/** An ambient API with an island-backed lowering (Math.*, number/string
 * methods beyond the static set, parseFloat, ...) was used in a static
 * build. Same contract as SC2010, its own code so the coverage report can
 * name the construct: the call RUNS under --dynamic (the engine executes
 * it with JS-exact semantics); without the flag each use site reports the
 * choice instead of ICEing or failing at link time. */
export function requiresDynamicApiDiag(feature: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2012",
    message: `${feature} runs in the embedded dynamic engine, which this build does not include`,
    loc,
    milestone: "M4",
    hint: "build with --dynamic to run this call in the embedded engine (adds ~620KB to the binary); static builds never include it",
  };
}

/** An npm package import in a static build. The package's shipped JS has
 * exactly one execution home — the embedded engine — so the import itself
 * "requires" (SC2010's voice); its own code so the coverage report can
 * attribute sites per package. */
export function requiresDynamicImportDiag(pkg: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2013",
    message: `importing '${pkg}' requires the embedded dynamic engine, which this build does not include — the package's implementation runs there`,
    loc,
    milestone: "M4",
    hint: "build with --dynamic to run npm package code in the embedded engine (adds ~620KB to the binary); static builds never include it",
  };
}

/** A USE SITE of a value whose type the package's .d.ts declares, in a
 * static build. Message names ONLY the package (never the type) so the
 * coverage report groups all of a package's sites into one line. */
export function requiresDynamicPackageDiag(pkg: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2013",
    message: `values from the '${pkg}' package run in the embedded dynamic engine, which this build does not include`,
    loc,
    milestone: "M4",
    hint: "build with --dynamic to run npm package code in the embedded engine (adds ~620KB to the binary); static builds never include it",
  };
}

/** SEMANTICS.md S133: a program use of an npm package's DECLARED surface
 * (its shipped .d.ts) that the package's compiled JS implements nowhere
 * the lowering can see — a member the declarations promise but the JS
 * never defines statically (or defines through a construct inference
 * cannot follow). Node would answer at run time (often a TypeError); the
 * static build refuses by name at the use. */
export function npmDeclaredOnlyDiag(pkg: string, member: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2013",
    message: `'${member}' is declared by the '${pkg}' package's type declarations, but its compiled JavaScript defines no '${member}' the static build can reach (SEMANTICS.md S133)`,
    loc,
    milestone: "M4",
  };
}

/** Building the embedded npm runtime graph failed — the package's entry
 * or one of its internal modules can't resolve, or it needs a Node builtin
 * the island doesn't shim. Named per problem, at the import site. */
export function npmEmbedFailedDiag(detail: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2030",
    message: `cannot embed npm package code: ${detail}`,
    loc,
    milestone: "later",
    hint: "the package's runtime JS is embedded at build time and executed in the island; packages that reach outside the shimmed builtins (events, path, fs, os, process, util, buffer, stream, crypto, zlib, url, assert, and the rest of `scriptc coverage`'s shimmed table — http/https clients and net/tls load too; http2 and worker_threads are the notable absences) do not run yet",
  };
}

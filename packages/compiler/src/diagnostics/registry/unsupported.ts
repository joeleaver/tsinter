/* The construct-fence tables: UNSUPPORTED (the supported-TypeScript-not-
 * yet codes, SC1xxx, each with its feature text, milestone and hint,
 * minted by unsupportedDiag) and FENCE_CODES (the codes the factory
 * functions of the sibling modules mint), the two halves of the
 * enumerable code registry the surface manifest catalogs. */
import type { SrcLoc } from "../../ir/nodes.js";
import type { Milestone, ScrDiagnostic } from "./diagnostic.js";

interface UnsupportedEntry {
  feature: string;
  milestone: Milestone;
  hint?: string;
}

export const UNSUPPORTED: Record<string, UnsupportedEntry> = {
  SC1010: {
    feature: "package imports",
    milestone: "M4",
    hint:
      "relative imports (./file, ../dir/file), package.json-mediated project " +
      "imports (#alias via the imports field, self-name references via " +
      "exports), installed npm packages (their code runs under --dynamic), " +
      "and the built-in fs, fs/promises, path, os, url, crypto, zlib, " +
      "child_process, net, http, tls, https, http2, dgram, dns, util, " +
      "util/types, string_decoder, querystring, readline, events, stream, " +
      "stream/promises, stream/consumers, buffer, assert, assert/strict, worker_threads, " +
      "cluster, tty, async_hooks, timers, timers/promises, " +
      "diagnostics_channel, perf_hooks, and module modules (bare or " +
      "node:-prefixed) and node:test (node:-prefixed only, like in Node) " +
      "are supported",
  },
  // SC1011 (exports) shipped via export modifiers — retired, do not reuse.
  // Default exports/imports SHIPPED (expression, function/class declaration
  // — named and anonymous — `export { x as default }`, default re-exports,
  // and the CJS default interop). SC1012's remaining uses are the residual
  // edges, each named at its site: default imports of builtin modules
  // without a default surface, default-exporting a MUTABLE binding (Node
  // snapshots; not modeled), named imports from JSON modules, and the
  // require()-of-JSON forms.
  SC1012: {
    feature: "default exports/imports",
    milestone: "later",
    hint: "use named exports: export function f() {} / import { f } from \"./m\"",
  },
  // Namespace imports of USER modules shipped (`import * as ns from
  // "./m"` and `export * as ns from "./m"`: ns.member resolves statically
  // to the exporter's own registrations). SC1013's remaining uses name
  // their edges: the ns OBJECT as a first-class value, namespace imports
  // of JSON/CommonJS modules, runtime import = require(...) forms, and
  // require() in an ES module.
  SC1013: { feature: "namespace imports (* as ns)", milestone: "later" },
  SC1014: {
    feature: "re-exports and export lists",
    milestone: "later",
    hint: "export declarations directly: export function f() {}",
  },
  SC1015: { feature: "dynamic import()", milestone: "M4" },
  // ES-module cycles are ADMITTED whatever their top levels run: Node's
  // evaluation order, live bindings, and the TDZ ReferenceError of a read
  // before its module ran (module-tdz.ts's cycle mode; a var-like binding's
  // early read is a named run-time fence, SEMANTICS.md S124). SC1016
  // remains for the shapes that is not modeled, each named at its site:
  // cycles through CommonJS modules or require() edges, a runtime
  // namespace in a cycle that runs code while it evaluates, and the
  // async (top-level await) and import()-evaluated cycles, which keep the
  // declaration-only bar.
  SC1016: {
    feature: "circular imports",
    milestone: "later",
    hint: "ES-module cycles compile with Node's evaluation order and TDZ errors; the named shape is the part that does not — break the named edge, or move the named top-level code into a function body",
  },
  // Class DECLARATIONS shipped; SC1020's remaining use is class expressions.
  SC1020: { feature: "class expressions", milestone: "later" },
  // SC1021 (arrow functions/closures) and SC1022 (nested function
  // declarations) shipped — codes retired, do not reuse.
  // SC1023 (object literals) shipped as records — code retired, do not
  // reuse. (Spread, computed keys, getters/setters and `this` in
  // object-literal methods remain rejected via SC1090.)
  // SC1024 (arrays) shipped — code retired, do not reuse.
  // `var` declarations shipped (function-scope hoisting, redeclaration
  // merge, the shared-binding loop capture semantics). SC1030's remaining
  // uses are the var edges with no honest lowering — each names its shape
  // and remedy inline (a reference above the declaration whose early reads
  // would be an unrepresentable `undefined`; `var` loop bindings in
  // `for await`).
  SC1030: {
    feature: "var declarations",
    milestone: "later",
  },
  SC1031: { feature: "destructuring", milestone: "M2" },
  // SC1032 (multiple declarations in one statement) shipped — code retired,
  // do not reuse. (Multi-declaration for-loop initializers remain rejected
  // via SC1090.)
  // SC1033 (let without an initializer) shipped — code retired, do not
  // reuse.
  SC1040: {
    feature: "loose equality (== and !=)",
    milestone: "M4",
    hint: "use === / !== ('x == null' / 'x != null' — the null-or-undefined test — is supported; other loose comparisons need dynamic coercion semantics)",
  },
  // SC1041 (bitwise operators, ToInt32 semantics) shipped — code retired,
  // do not reuse.
  SC1042: {
    feature: "logical operators on mixed operand types",
    milestone: "later",
    hint: "give both operands the same type (number, string, or boolean)",
  },
  SC1043: { feature: "comparing non-number, non-string values", milestone: "M1" },
  SC1045: {
    feature: "increment/decrement in expression position",
    milestone: "later",
    hint: "use ++/-- as a standalone statement, or write x = x + 1",
  },
  SC1050: { feature: "labeled break/continue", milestone: "later" },
  // SC1051 (do-while loops) shipped — code retired, do not reuse.
  SC1052: { feature: "for-in loops", milestone: "M4" }, // for-of over arrays shipped in M1
  // SC1060 (switch statements) shipped — code retired, do not reuse.
  // SC1061 (exceptions: throw/try/catch/finally) shipped — code retired, do
  // not reuse. (Identifier catch bindings shipped too; what remains rejected
  // is destructuring patterns — SC1062 — un-narrowed binding uses —
  // SC1063 — and jumps crossing a finally — SC1090.)
  SC1062: {
    feature: "destructuring catch clause bindings",
    milestone: "later",
    hint: "bind an identifier (catch (e)) and narrow it — 'e instanceof Error' exposes .name/.message, typeof tests expose primitives",
  },
  SC1063: {
    feature: "this use of a catch binding",
    milestone: "later",
    hint: "a catch binding is typed by what was thrown — narrow before reading: 'if (e instanceof Error)' (then .name/.message), 'typeof e === \"string\"/\"number\"/\"boolean\"', or rethrow with 'throw e'; String(e) and `${e}` also compile ('Error: msg' for Error payloads — Node's String(), which has no stack), so 'e instanceof Error ? e.message : String(e)' works as-is",
  },
  SC1070: { feature: "async/await", milestone: "M3" },
  SC1071: { feature: "generators", milestone: "later" },
  // `this` in class methods (+ lexical capture by arrows) shipped; what
  // remains is `this` outside any method (top level, plain functions).
  SC1080: { feature: "'this' outside a class method", milestone: "later" },
  SC1090: { feature: "this syntax", milestone: "later" }, // generic fallback; message names the construct
  SC1100: {
    feature: "operations on 'unknown' values",
    milestone: "later",
    hint: "validate with 'as <type>' first — the cast checks the dynamic value at runtime and a mismatch ends the program",
  },
  SC1101: {
    feature: "converting typed values to 'unknown'",
    milestone: "later",
    hint: "numbers, strings, booleans, JSON-safe records/arrays/unions (a deep copy — the 'unknown' value never aliases the original), and functions over those (boxed, identity preserved) convert into 'unknown' slots; this value's type has no dynamic representation yet",
  },
  // Regex fences. SC1120 is the shared code for regex features outside the
  // supported slice (the rejection site names the construct). (SC1121,
  // the g/y statefulness fence, retired with board #301 — lastIndex is
  // modelled.)
  SC1120: {
    feature: "this regex feature",
    milestone: "later",
    hint: "supported: regexes with the g/i/m/s/u/y flags — .test()/.exec() (stateful through lastIndex with g/y), .match()/.matchAll()/.search(), replace/replaceAll with replacement templates or function replacers, split (with a limit), named capture groups (.groups, $<name> templates, \\k<name>), and .source/.flags/.lastIndex",
  },
};

/** The construct-fence codes MINTED BY FACTORY FUNCTIONS in the
 * sibling registry modules (never keys of UNSUPPORTED): the other half of
 * the enumerable code registry, indexed
 * so the surface manifest (coverage/surface-manifest.ts) can catalog every
 * refusal code a program's constructs can meet. `status` says what the
 * refusal means for the construct: "dynamic-only" codes mark constructs
 * that RUN under --dynamic (the report's dynamic-capable family —
 * SC2010/SC2011/SC2012/SC2013); "unsupported" codes mark constructs with
 * no lowering on either tier. Process-level codes are deliberately absent:
 * preflight gates (SC0001–SC0004), comptime evaluation failures (SC1110),
 * the alternate-backend tier refusal (SC3001), and internal errors
 * (SC9001/SC9002/SC9003/SC9004) report problems or engine tiers, not language/stdlib
 * surface. */
export const FENCE_CODES: Record<string, { name: string; status: "unsupported" | "dynamic-only" }> = {
  // SC2001 is the residual type fence: the named type-shape families each
  // carry their own code (SC2005 generic signatures, SC2006 index
  // signatures, SC2007 overloads, SC2008 intersections, SC2009 component
  // fences; standard-library types with no lowering report SC2020). What
  // remains here is the remainder the name enumerates.
  SC2001: { name: "values of types outside the compilable set (bigint and symbol primitives, constructor objects, and library-derived or unresolved generic shapes)", status: "unsupported" },
  SC2002: { name: "record shape flows outside the width-copy rules (shapes must match exactly or width-coerce)", status: "unsupported" },
  SC2003: { name: "union-to-union conversions outside the re-tagging rule", status: "unsupported" },
  SC2004: { name: "uses of a binding whose declaration did not compile (cascade marker)", status: "unsupported" },
  SC2005: { name: "values whose type keeps a generic call signature (a compiled function is one concrete signature)", status: "unsupported" },
  SC2006: { name: "index-signature object types outside the supported shape", status: "unsupported" },
  SC2007: { name: "values of overloaded function type (a compiled function value is one signature)", status: "unsupported" },
  SC2008: { name: "intersection types with no resolved lowering", status: "unsupported" },
  SC2009: { name: "supported container and function shapes over a component type outside its slot", status: "unsupported" },
  SC2010: { name: "constructs that exist only in the embedded dynamic engine", status: "dynamic-only" },
  SC2011: { name: "'any'-typed values and the operations on them", status: "dynamic-only" },
  SC2012: { name: "standard-library surface that runs in the embedded dynamic engine", status: "dynamic-only" },
  SC2013: { name: "npm package imports and values (the package's implementation runs in the embedded engine)", status: "dynamic-only" },
  SC2020: { name: "standard-library or @types/node surface with no lowering", status: "unsupported" },
  SC2030: { name: "npm package code that cannot be embedded for the dynamic engine", status: "unsupported" },
};

export function unsupportedDiag(
  code: keyof typeof UNSUPPORTED & `SC${number}`,
  loc: SrcLoc,
  featureOverride?: string,
  hintOverride?: string,
): ScrDiagnostic {
  const entry = UNSUPPORTED[code]!;
  const feature = featureOverride ?? entry.feature;
  const diag: ScrDiagnostic = {
    code,
    message: `${feature} ${plural(feature) ? "are" : "is"} not supported yet`,
    loc,
    milestone: entry.milestone,
  };
  const hint = hintOverride ?? entry.hint;
  if (hint !== undefined) diag.hint = hint;
  return diag;
}

/** GH #1107 (SEMANTICS.md S130): an export the program declares in a
 * `declare module` block and implements in a file of its own, where the two
 * do not go together. `problem` names the export and what differs. */
export function implementedExportDiag(problem: string, loc: SrcLoc, hint?: string): ScrDiagnostic {
  const diag: ScrDiagnostic = { code: "SC1013", message: `${problem} (SEMANTICS.md S130)`, loc, milestone: "later" };
  if (hint !== undefined) diag.hint = hint;
  return diag;
}

function plural(feature: string): boolean {
  const head = feature.split(" (")[0]!.trim();
  return /s$/.test(head) && !/(?:ness|this|ss)$/.test(head);
}

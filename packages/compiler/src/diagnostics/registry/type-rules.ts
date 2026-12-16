/* The scriptc type rules (SC2001–SC2009, SC2020): types the static tier
 * cannot compile yet (each named type-shape family with its own code),
 * standard-library surface with no lowering, record shape and union
 * mismatches, and the cascade marker for a binding whose declaration
 * did not compile; with them the `any`-typed and dynamic-only types,
 * which share the SC2011 code of dynamic.ts's `any` operations. */
import type { SrcLoc } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "./diagnostic.js";

export function unsupportedTypeDiag(typeText: string, loc: SrcLoc): ScrDiagnostic {
  // `any` gets its own wording AND its own code: it is not an unsupported
  // value type but a construct with a DYNAMIC lowering — under --dynamic,
  // any-typed code runs in the embedded engine. This build didn't opt in,
  // so each site reports the choice: pay ~620KB, or stay static with
  // 'unknown' + a checked cast. The distinct code lets the coverage report
  // separate "runs with --dynamic" from "cannot compile". One voice with
  // SC2010/SC2012: same message shape, same cost figure, same
  // stay-static alternative shape.
  if (typeText === "any") {
    return {
      code: "SC2011",
      message: `values of type 'any' run in the embedded dynamic engine, which this build does not include`,
      loc,
      milestone: "M4",
      hint: "build with --dynamic to run 'any'-typed code in the embedded engine (adds ~620KB to the binary), or stay static with 'unknown' and a checked cast ('x as T')",
    };
  }
  // The RESIDUAL type fence: the named families (generic signatures —
  // SC2005, index signatures — SC2006, overloads — SC2007, intersections —
  // SC2008, component fences — SC2009, standard-library types — SC2020)
  // all speak before badType reaches for this, so what lands here is the
  // remainder the registry entry enumerates: bigint/symbol primitives,
  // constructor objects, and library-derived or unresolved generic shapes.
  return {
    code: "SC2001",
    message:
      `values of type '${typeText}' cannot be compiled yet ` +
      `(supported: number, string, boolean, arrays, Maps, Sets, RegExp, functions, classes, records, unions of those, and 'unknown')`,
    loc,
    milestone: "M2",
  };
}

/** A type with a DYNAMIC representation but no static one — `any[]`,
 * records/functions with `any`-typed members, or a shipped-.d.ts type whose
 * values are island handles. The caller PROVED the claim by re-running
 * mapType with `dynamic: true` before choosing this wording, so the message
 * is a measured fact, not a guess. SC2011 like the bare-`any` arm of
 * unsupportedTypeDiag (one dynamic-family code per story: this is the
 * "values of this TYPE run in the engine" story), and "runs in" voice like
 * SC2012 — the value exists under --dynamic; the build just didn't opt in. */
export function requiresDynamicTypeDiag(typeText: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2011",
    message: `values of type '${typeText}' have no static representation but run in the embedded dynamic engine, which this build does not include`,
    loc,
    milestone: "M4",
    hint: "build with --dynamic to run these values in the embedded engine (adds ~620KB to the binary), or restate the type inside the static surface (https://github.com/joeleaver/tsinter/blob/develop/docs/src/app/limitations/page.mdx describes the boundary)",
  };
}

/** A value whose type keeps a GENERIC call signature (`let g: <T>(x: T) =>
 * T`, a stored generic function, a call result the checker left
 * higher-order generic): every compiled function is one concrete
 * signature, so a slot that keeps type parameters has no instance to hold
 * — the generic-value monomorphization rule, named instead of the generic
 * supported-types recitation. */
export function genericSignatureTypeDiag(typeText: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2005",
    message: `values of type '${typeText}' cannot be compiled: the signature keeps its type parameters, and a compiled function is always one concrete signature (generic functions monomorphize per pinned signature — declarations, methods, and never-reassigned bindings holding a generic arrow/function expression, an alias of a registered generic function, or a function initializer under a generic-signature annotation)`,
    loc,
    milestone: "M2",
    hint: "annotate the destination with a concrete signature (e.g. '(x: number) => number'), instantiate explicitly ('f<number>'), or call the generic function directly",
  };
}

/** An index-signature object type that STILL does not map: STRING and
 * NUMBER index signatures compile (declared fields + an overflow map for
 * undeclared keys, number keys canonicalized to their JS string spelling)
 * over the whole overflow-store value domain — data values, functions
 * (the command-registry pattern), Maps/Sets, nested index-signature
 * records, and 'unknown' — so reaching this means a symbol-keyed
 * signature, dual signatures with UNEQUAL value types, or a value type
 * with no representation at all (Dates, typed arrays beyond the domain,
 * lib API objects). The message points at the working alternatives. */
export function indexSignatureTypeDiag(typeText: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2006",
    message: `values of type '${typeText}' cannot be compiled: this index signature is outside the supported shape (string or number keys; values limited to numbers, strings, booleans, records, classes, arrays, unions, functions, Maps, Sets, RegExps, Promises, or 'unknown')`,
    loc,
    milestone: "M2",
    hint: "string- and number-keyed index signatures over the supported value types compile directly; symbol keys and dual signatures with unequal value types have no lowering",
  };
}

/** A value whose type declares TWO OR MORE call signatures (an overloaded
 * function type: `{ (x: "a"): string; (x: "b"): number }`, the on()-style
 * listener registries, overloaded stdlib functions stored as values): a
 * compiled function value is exactly one signature, so a multi-signature
 * slot has no instance to hold. CALLS of overloaded declarations resolve
 * per call site and compile — it is the VALUE position that fences. */
export function overloadedSignatureTypeDiag(typeText: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2007",
    message: `values of type '${typeText}' cannot be compiled: the type declares multiple call signatures (overloads), and a compiled function value is always one concrete signature`,
    loc,
    milestone: "M2",
    hint: "annotate the slot with the ONE signature the program actually calls (e.g. '(x: number) => string'), or wrap the overloaded function in a single-signature arrow",
  };
}

/** An intersection type that resolved to no lowering. The intersections
 * that DO compile never reach this: object-member intersections resolve
 * through the record path (`A & B` interns the combined shape),
 * function-with-properties hybrids map to `%call` records, and
 * mixin-instantiation intersections resolve by chain structure to their
 * pinned instantiation. What lands here is the remainder — an intersection
 * part outside those rules, or a mixin intersection no chain pins. */
export function intersectionTypeDiag(typeText: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2008",
    message: `values of type '${typeText}' cannot be compiled: this intersection resolves to no runtime shape`,
    loc,
    milestone: "M2",
    hint: "restate the intersection as a single interface or type literal with the combined members; mixin-produced intersections compile where the mixin chain pins one instantiation",
  };
}

/** A SUPPORTED shape over a component type outside its slot: the Map/Set
 * key-value domains, array and tuple elements, union arms, function
 * parameters/returns, and record members. The container is not the blocker
 * — `detail` (computed by describeComponentBlocker/
 * describeRecordMemberBlocker in frontend/types/blockers.ts, which mirror mapType's
 * own rules) names the component and the slot it cannot fill. */
export function componentTypeDiag(typeText: string, detail: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2009",
    message: `values of type '${typeText}' cannot be compiled: ${detail}`,
    loc,
    milestone: "M2",
    hint: "the outer shape is supported — the named component is the blocker; restate it inside the compilable set (number, string, boolean, arrays, Maps, Sets, RegExp, functions, classes, records, unions of those, and 'unknown')",
  };
}

/** A REACHED use of standard-library surface with no lowering — the scope
 * fence of the real-lib type world. The checker sees the full es2025
 * standard library, so `Symbol`, `new Date()`, `p.then(...)`, `Math.min`
 * with three arguments all TYPECHECK; each use site of surface (or a call
 * form of it) that nothing lowers reports here instead of the old minimal-
 * ambient "Cannot find name" — and never ICEs. `surface` names what was
 * used ('Symbol', 'Math.sumPrecise', 'new Date', 'string.normalize'). */
export function noLoweringDiag(
  surface: string,
  loc: SrcLoc,
  hint?: string,
  viaNodeTypes = false,
): ScrDiagnostic {
  // Same code, two provenances: with the project's @types/node adopted,
  // the checker also sees everything IT declares (Buffer, process.stdout,
  // fetch, the undici web globals, ...) — a reached use of node-typed
  // surface nothing lowers is the same fence, blamed at @types/node so the
  // report reads honestly ("typed by @types/node" — not "standard
  // library").
  return {
    code: "SC2020",
    message: viaNodeTypes
      ? `'${surface}' is typed by @types/node but has no tsinter lowering yet`
      : `'${surface}' is part of the standard library types but has no tsinter lowering yet`,
    loc,
    milestone: "later",
    hint:
      hint ??
      (viaNodeTypes
        ? "the type checker sees everything @types/node declares, but only the supported surface compiles (https://github.com/joeleaver/tsinter/blob/develop/docs/src/app/limitations/page.mdx)"
        : "the type checker sees the full standard library, but only the supported surface compiles (https://github.com/joeleaver/tsinter/blob/develop/docs/src/app/limitations/page.mdx)"),
  };
}

/** Records are monomorphic structs, so a value's shape must match the
 * expected shape exactly OR narrow through the width-copy family
 * (recordWidthPlan / the overflow capture: target fields copied off the
 * source, extra fields dropped, per-field lifts). What reaches this is
 * the RESIDUE those rules decline — `detail`, when the classifier has a
 * pointed answer (describeRecordWidthBlocker), names the first blocking
 * rule instead of leaving two near-identical type prints to eyeball. */
export function recordShapeMismatchDiag(
  expectedText: string,
  actualText: string,
  loc: SrcLoc,
  detail?: string,
): ScrDiagnostic {
  return {
    code: "SC2002",
    message:
      `record shapes must match exactly or width-coerce: expected '${expectedText}', got '${actualText}'` +
      (detail !== undefined ? ` — ${detail}` : ""),
    loc,
    milestone: "later",
    hint: "width subtyping compiles as a copy (each expected field copied off the source; extra fields drop) — this pair is outside the copy's rules; build a literal with exactly the expected fields instead",
  };
}

/** Union values carry a runtime tag assigned per-union: a value of one
 * union type flowing into a DIFFERENT union's slot re-tags at runtime when
 * every source arm has a home in the destination (`A | B` into `A | B | C`
 * — see unionRetagHelper). What this rejects is the remainder: a source arm
 * with no identical destination arm, where the value could not be
 * represented in the target union at all. */
export function unionMismatchDiag(
  expectedText: string,
  actualText: string,
  loc: SrcLoc,
): ScrDiagnostic {
  return {
    code: "SC2003",
    message:
      `union types must match exactly: expected '${expectedText}', got '${actualText}' ` +
      `(a union re-tags into another union only when every arm of the source has an identical arm in the destination, or is a record/array that width-coerces into exactly one destination arm)`,
    loc,
    milestone: "later",
    hint: "narrow the value to a SINGLE arm first (a discriminant check, or '!== undefined'/'!== null' for unit arms); a plain arm value widens into any union that contains it, and a whole union widens into any union whose arms include the source's",
  };
}

/** A use of a binding whose DECLARATION did not compile: the declaration
 * site already carries the real diagnostic (a fenced type, a blocked
 * signature, an unsupported binding form), and every later reference falls
 * through the resolution steps because no local/global/function was ever
 * registered under the symbol. This cascade marker names the binding and
 * points back at the root cause instead of misreporting the reference as
 * an unsupported construct of its own. */
export function blockedBindingUseDiag(name: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC2004",
    message: `uses of '${name}' inherit the blocker on its declaration`,
    loc,
    milestone: "later",
    hint: `the declaration of '${name}' did not compile — fix the diagnostic reported there and these sites clear with it`,
  };
}

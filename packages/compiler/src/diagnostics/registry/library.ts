/* The library-mode/profile refusals (SC4001–SC4011, SC4020–SC4023) and
 * the library-mode runtime trap codes (SC4012–SC4019). */
import type { SrcLoc } from "../../ir/nodes.js";
import type { ScrDiagnostic } from "./diagnostic.js";

/* ── SC4xxx: library-mode/profile refusals ─────────────────────────────────
 * The library-emission mode's own code block (design §5.4 + the ratified
 * SC4xxx range): neither preflight nor type rules nor backend coverage —
 * each refusal names the profile entry involved and the fix. Profile
 * teaching text no longer threads through individual factories: EVERY
 * library-mode refusal passes through one decoration pass
 * (library/fence-eval.ts's decorateLibraryRefusals — the SC4004/SC4005
 * rider generalized to any refusal code or manifest id), which attaches
 * the profile's text as the diagnostic's attributed `note`. */

/** SC4001 — the profile file itself is malformed: parse errors, unknown
 * fields at meaning-changing positions, prefix violations, duplicate
 * symbols, bad C identifiers. Anchored at the profile file. */
export function libProfileDiag(detail: string, profilePath: string): ScrDiagnostic {
  return {
    code: "SC4001",
    message: `library profile invalid: ${detail}`,
    loc: { file: profilePath, start: 0, end: 0 },
  };
}

/** SC4002 — an export-map entry names something the entry module does not
 * export as a function value. */
export function libExportUnresolvedDiag(exportName: string, detail: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4002",
    message: `library export '${exportName}' cannot be resolved: ${detail}`,
    loc,
    hint:
      "the export map may only name function declarations exported by the profile's ONE entry module; " +
      "a program with exports scattered across files writes a one-line facade module that re-exports them " +
      "and points the profile's entry at the facade",
  };
}

/** SC4003 — a mapped export's parameter or return is outside the v1
 * marshalling classes, or does not fit the class the profile declared. */
export function libUnmappableSignatureDiag(
  exportName: string,
  position: string,
  detail: string,
  loc: SrcLoc,
): ScrDiagnostic {
  return {
    code: "SC4003",
    message: `library export '${exportName}': ${position} ${detail}`,
    loc,
    hint:
      "marshalling classes: f64/u8/u32/i32 (TS number; the integer plumbing classes are param-only), i64/u64 (TS number, " +
      "prove-or-refuse at compile time — params and returns), bool, string, bytes (Uint8Array/Buffer), and a void return; " +
      "records and unions slot in when the contract-sidecar conversation (asks 2/3) lands — deferral, not permanent unsupport",
  };
}

/** SC4004 — a mapped export is async or a generator: a synchronous ABI
 * entry cannot be either. The profile's teaching arrives via the shared
 * decoration pass (the "async" shared key or an SC4004 key). */
export function libAsyncExportDiag(
  exportName: string,
  kind: "async" | "generator",
  loc: SrcLoc,
): ScrDiagnostic {
  return {
    code: "SC4004",
    message: `library export '${exportName}' is ${kind === "async" ? "an async function" : "a generator"} — a profile entry is a synchronous ABI symbol`,
    loc,
    hint: "expose a synchronous facade function and map that instead",
  };
}

/** SC4005 — the library module graph reaches event-loop or ambient-process
 * surface (async functions, generators, timers, sockets, signals, child
 * processes, ...): async_free is a v1 REQUIREMENT, derived from the module
 * graph, never observed at runtime. */
export function libAsyncSurfaceDiag(surface: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4005",
    message: `library mode requires an async_free module graph, and this graph reaches ${surface}`,
    loc,
    hint:
      "v1 library artifacts link no event loop, install no signal handlers, and create no threads — remove the surface from " +
      "everything the entry module reaches",
  };
}

/** SC4008 — the ask-5 determinism denial: the profile fences a surface by
 * its surface-manifest id, and the compiled library module graph REACHES
 * it. Minted only for manifest entries the static tier compiles (a fenced
 * surface the tier refuses anyway keeps its own code, with the fence's
 * teaching riding that refusal as the note); anchored at the reaching
 * construct. `surfaceCode` is the diagnostic code the manifest entry
 * carries, when it carries one. */
export function libFenceDiag(
  profileName: string,
  surfaceId: string,
  surfaceName: string,
  loc: SrcLoc,
  surfaceCode?: string,
  teaching?: string,
): ScrDiagnostic {
  const diag: ScrDiagnostic = {
    code: "SC4008",
    message: `the '${profileName}' profile fences '${surfaceId}' (${surfaceName}${surfaceCode !== undefined ? `, ${surfaceCode}` : ""}), and this library graph reaches it`,
    loc,
    hint:
      "the profile denies this surface at compile time (a determinism fence over the surface manifest's ids) — " +
      "remove the use from everything the entry module reaches, or lift the fence",
  };
  if (teaching !== undefined) diag.note = `from the '${profileName}' profile: ${teaching}`;
  return diag;
}

/** SC4006 — island/dynamic machinery on the library path: --dynamic,
 * --npm-static as a FLAG, `any`-typed island surface. Bare npm imports
 * themselves are not this code: an eligible package compiles statically
 * as part of the library graph, an ineligible one refuses SC4013. */
export function libDynamicDiag(what: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4006",
    message: `${what} is not available in library mode — the island engine and embedded npm graphs are executable-lane machinery`,
    loc,
    hint: "library artifacts are provable only for the static tier: no engine, no hidden init, no threads",
  };
}

/** SC4007 — a mapped export whose signature keeps type parameters: every
 * compiled function is one concrete signature (the SC2005 monomorphization
 * rule, re-anchored at the profile entry). */
export function libGenericExportDiag(exportName: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4007",
    message: `library export '${exportName}' is generic — a profile entry needs one concrete compiled signature`,
    loc,
    hint:
      "pin a concrete instantiation in the entry (or facade) module and map that: " +
      "export const update_f64 = update<number>",
  };
}

/** SC4009 — the contract sidecar cannot be projected: a profile
 * designation names nothing the entry declares, a designated type falls
 * outside the schema's closed vocabulary, or a contract convention const
 * is malformed. The sidecar records verdicts, never guesses — anything
 * unprojectable refuses with the offending declaration named. */
export function libSidecarDiag(detail: string, loc: SrcLoc, hint?: string): ScrDiagnostic {
  return {
    code: "SC4009",
    message: `contract sidecar: ${detail}`,
    loc,
    hint:
      hint ??
      "the sidecar's type table speaks a closed vocabulary (bool, number, string/Uint8Array, optional, arrays, " +
      "named records, string-literal-union enums, and kind-tagged unions of object literals) read from the entry " +
      "module's exported declarations in source order",
  };
}

/** SC4010 — a tabled or designated type's members gather from MORE THAN
 * ONE declaration site (interface merging, module augmentation, a
 * same-name exported declaration in another module): the merged member
 * order is a checker implementation detail no sidecar consumer can
 * reproduce from source, and declaration order IS the wire contract. The
 * teaching names every contributing site. */
export function libSidecarMergedDiag(name: string, sites: readonly string[], loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4010",
    message: `contract sidecar: '${name}' gathers members from ${sites.length} declaration sites (${sites.join(", ")}) — a tabled type's order must derive from ONE declaration site`,
    loc,
    hint:
      `merged declaration order is a checker implementation detail that no sidecar consumer can reproduce from source — ` +
      `collapse '${name}' into a single declaration and delete or rename the other site(s): ${sites.join(", ")}`,
  };
}

/** SC4011 — a conditional or mapped type produces a tabled or designated
 * type: type-level computation has no author-visible declaration order,
 * so its member order cannot be the wire contract. */
export function libSidecarComputedDiag(name: string, which: "conditional" | "mapped", loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4011",
    message: `contract sidecar: '${name}' is produced by a ${which} type — a tabled or designated type needs literal, declaration-ordered members`,
    loc,
    hint:
      "table and arm order is wire contract read from the declaration site, and a computed type's member order is " +
      "checker evaluation, not source — spell the union's arms (or the record's fields) literally in one declaration",
  };
}

/** SC4012 — the library-mode host-contract violation trap a generated
 * entry wrapper raises when an inbound value falls outside its marshalling
 * class's f64-exact range: a bytes buffer's declared length past 2^53−1
 * (no real buffer), or an i64/u64 parameter past ±(2^53−1) (ask 4 — the
 * value cannot ride f64 exactly, and silent rounding is a coercion the
 * author never wrote). In both shapes the host and the library disagree
 * about the call contract. A RUNTIME code, never a compile-time refusal:
 * it rides the structured trap-teaching message (library/trap-teaching.ts)
 * the wrapper delivers through the panic sink, alongside the trapping
 * export's C symbol and the profile's teaching and remediation text for
 * this code when the profile supplies them. */
export const LIB_INBOUND_BYTES_TRAP_CODE = "SC4012";

/** SC4013–SC4019 — the library-mode runtime detected-trap family. RUNTIME
 * codes like SC4012, never compile-time refusals: every trap the runtime
 * DETECTS in library mode reaches the panic sink as a structured
 * trap-teaching message (library/trap-teaching.ts's encoding), assembled by
 * the library trap funnel (scr_library.c) with the baseline human line
 * unchanged as field 0, one of these codes, and the trapping entry's
 * symbol; a profile may overlay teaching/remediation text per code through
 * the program TU's overlay table. The kinds are the runtime's ACTUAL trap
 * sites, classified by the funnel over the sites' message conventions:
 *
 *   SC4013  escaped exception at an entry (the "Uncaught ..." renderer,
 *           scr_library_check_exc — declared entries do not throw)
 *   SC4014  range trap ("scriptc: RangeError: ...": array/typed-array
 *           index out of bounds, pop() on empty, invalid count value)
 *   SC4015  type trap ("scriptc: TypeError: ...": a keyed read miss on a
 *           result type that cannot say undefined)
 *   SC4016  syntax trap ("scriptc: SyntaxError: ...": invalid regular
 *           expression at runtime construction)
 *   SC4017  out of memory ("scriptc: out of memory")
 *   SC4018  internal invariant failure ("scriptc: internal error: ...")
 *   SC4019  other detected trap (the family's residual: environment
 *           failures like getcwd/os lookups, unsupported regex
 *           operations, circular-structure conversion, the RC audit)
 *
 * There is no arithmetic/div-by-zero kind: JS division never traps, so the
 * runtime has no such site. The list here is the compile-time face of the
 * family (profile overlay filtering); the funnel's classification table in
 * scr_library.c is the runtime face — keep the two in step. */
export const LIB_RUNTIME_TRAP_CODES = [
  "SC4013",
  "SC4014",
  "SC4015",
  "SC4016",
  "SC4017",
  "SC4018",
  "SC4019",
] as const;

/** SC4020 — a bare npm specifier in a library graph naming a package that
 * fails the npm-static eligibility bar (own .d.ts, unminified shipped JS,
 * no build-transform markers) or whose static compilation the preflight
 * had to refuse. Library mode is STATIC-OR-REFUSE by construction: the
 * island/dynamic tier the executable lane falls back to does not exist on
 * this path (SC4006's ground), so the refusal names the package, the
 * specific bar it missed, and the remedy. */
export function libNpmIneligibleDiag(pkg: string, reason: string, loc: SrcLoc): ScrDiagnostic {
  return {
    code: "SC4020",
    message: `library mode compiles npm packages statically or not at all, and '${pkg}' cannot compile statically: ${reason}`,
    loc,
    hint:
      "library artifacts have no island/dynamic tier to fall back to — vendor the code you need from the package as project modules, or drop the dependency",
  };
}

/** SC4021/SC4022/SC4023 — the ask-4 integer-boundary refusals, one code
 * per failed obligation (the §2.4 check order picks exactly one). Every
 * refusal carries the teaching triple: the SLOT (its sidecar slot path +
 * the declared class), the FAILED OBLIGATION with the observed evidence
 * (`detail` — the proven range, the may-be-NaN finding, or the spelling
 * and its f64 read-back), and the AUTHOR'S FIX (`fix` — the concrete
 * edit that states intent), anchored at the offending expression.
 * Profile teachings ride any of the three codes as the attributed note
 * via the shared decoration pass. */
export function libIntBoundaryDiag(
  path: string,
  cls: "i64" | "u64",
  obligation: "representability" | "wholeness" | "range",
  detail: string,
  fix: string,
  loc: SrcLoc,
): ScrDiagnostic {
  const code = obligation === "representability" ? "SC4021" : obligation === "wholeness" ? "SC4022" : "SC4023";
  return {
    code,
    message: `integer slot '${path}' (${cls}) cannot be proven — ${obligation} failed: ${detail}`,
    loc,
    hint: fix,
  };
}

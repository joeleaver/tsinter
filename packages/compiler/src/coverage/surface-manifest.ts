/* The machine-readable surface manifest: what the static tier of the
 * default (WasmGC) build compiles at this compiler version, projected
 * MECHANICALLY from the tables that already decide support — the
 * diagnostics registry (diagnostics/registry/), the unsupported-syntax
 * dispatch tables and stdlib/builtin lowering tables
 * (lowering/surfaces/ambient.ts), and the supported-builtin-module list
 * (frontend/shared.ts) — and, where a table describes the legacy lowering
 * rather than the default build (the island-backed stdlib rows and the
 * dynamic-family fence codes), MEASURED by probe programs run through
 * analyze() (surface-probes.ts). Nothing here is hand-maintained: adding a table
 * row changes the manifest on the next generation, and the staleness test
 * (tests/harness/surface-manifest.test.ts) fails until the committed file
 * is regenerated (`pnpm manifest`).
 *
 * Schema (schemaVersion 1 — additive changes only; removals or meaning
 * changes bump the number):
 *   {
 *     schemaVersion: 1,
 *     compilerVersion: string,   // the exact published release version —
 *                                // a version pin matches this string
 *     coverage: string[],        // what is and is not projected (the
 *                                // manifest's own scope statement)
 *     entries: [{
 *       id: string,              // STABLE diff key: dotted path, lowercase
 *                                // kebab segments except verbatim member
 *                                // names ("stdlib.string.charCodeAt")
 *       kind: "syntax" | "stdlib" | "node-builtin" | "diagnostic-fence",
 *       name: string,            // human-readable surface name
 *       status: "static" | "dynamic-only" | "unsupported",
 *       code?: "SC____",         // REQUIRED on every non-static entry:
 *                                // the diagnostic code the compiler
 *                                // raises where the refusal applies
 *       note?: string,           // constraints and remediation prose
 *     }]
 *   }
 *
 * Two properties are contract, not incidental shape: (1) compilerVersion
 * is the exact published version string, so external tooling can match a
 * pinned release; (2) every entry whose status is not "static" carries
 * the diagnostic code the compiler actually raises for it — the sampling
 * harness asserts refusals match entry codes. renderSurfaceManifest is
 * byte-deterministic: entries sort by id, keys are emitted in one fixed
 * order, and the output carries no timestamps or absolute paths. */
import { FENCE_CODES, UNSUPPORTED } from "../diagnostics/registry/unsupported.js";
import { SUPPORTED_BUILTIN_MODULES, SUPPORTED_NODE_MODULES } from "../frontend/shared.js";
import { AMBIENT_SURFACE_FNS } from "../frontend/lowering/surfaces/ambient.js";
import { ARRAY_METHODS, MAP_METHODS, SET_COMBINE_METHODS, SET_METHODS, STR_METHODS } from "../frontend/lowering/surfaces/methods.js";
import { BUILTIN_MODULE_CONSTS } from "../frontend/lowering/surfaces/module-lookup.js";
import { BUILTIN_MODULE_FENCE_HINTS } from "../frontend/lowering/surfaces/fence-hints.js";
import { BUILTIN_MODULE_FNS } from "../frontend/lowering/surfaces/module-fns.js";
import { COMPOUND_ASSIGN_OPS, UNSUPPORTED_EXPR, UNSUPPORTED_STMT } from "../frontend/lowering/surfaces/syntax.js";
import { ISLAND_SURFACE, type IslandFnEntry } from "../frontend/lowering/surfaces/island.js";
import { MATH_CONSTANTS, STATIC_MATH_FNS, STATIC_NUMBER_METHODS } from "../frontend/lowering/surfaces/math-number.js";
import { DYNAMIC_FENCE_EVIDENCE, probeDynamicFence, probeIslandMethod, SurfaceProber } from "./surface-probes.js";

export type SurfaceEntryKind = "syntax" | "stdlib" | "node-builtin" | "diagnostic-fence";

export type SurfaceEntryStatus = "static" | "dynamic-only" | "unsupported";

export interface SurfaceManifestEntry {
  id: string;
  kind: SurfaceEntryKind;
  name: string;
  status: SurfaceEntryStatus;
  code?: string;
  note?: string;
}

export interface SurfaceManifest {
  schemaVersion: 1;
  compilerVersion: string;
  coverage: string[];
  entries: SurfaceManifestEntry[];
}

export const MANIFEST_SCHEMA_VERSION = 1;

/** The manifest's own scope statement: what the projection covers and —
 * just as load-bearing — what it deliberately leaves out, so absence is
 * never read as a support claim in either direction. */
const COVERAGE_NOTES: string[] = [
  "Entries describe the default build (the WasmGC lanes, wasm-native and wasm), projected mechanically from the compiler's own decision tables: the diagnostics registry, the unsupported-syntax dispatch tables, the stdlib and node-builtin lowering tables, and the supported-builtin-module list. The statuses of the island-backed number and string methods and of the dynamic-family diagnostic codes (SC2010-SC2013) are measured instead, by probe programs run through the compiler's own analysis. Nothing is hand-maintained; the manifest regenerates byte-identically from the source tree at this version.",
  "Absence from this manifest means 'not projected', never 'unsupported'. Surfaces lowered through dedicated code paths rather than tables are not yet projected: console, JSON, Promise/async and the timer surface, the net/http/tls/https/dgram/dns/assert/test/stream/readline module member surfaces, template literals, the regex slice, global functions (parseInt, parseFloat, isNaN, isFinite), and the process surface outside its ambient slice.",
  "The ambient-nondeterminism and ambient-authority surfaces ARE projected even where they lower through dedicated code paths — the Date compositions (stdlib.date.*), perf_hooks' performance.now, and the process global's ambient reads and authority calls (node-builtin.process.*) — so a determinism or authority policy can name each of them.",
  "stdlib and node-builtin member entries name surface whose LOWERED call forms are constrained (arity, argument shapes); declared call forms outside the lowered set are refused per site, with code SC2020 for standard-library and node-builtin surface.",
  "Entries with status 'unsupported' or 'dynamic-only' describe where the named code is raised: forms of the construct outside the supported subset are refused with that code — not that every form of the named feature is refused. Supported forms appear as their own static entries where a table projects them.",
  "Entries with status 'dynamic-only' compile when the build embeds the dynamic engine (--dynamic); without the flag each use site is refused with the entry's code.",
  "Process-level diagnostic codes are not surface entries: SC0001-SC0006 are preflight gates, SC1110 is a comptime evaluation failure, SC3001 is the WasmGC backend's refusal of a construct it does not compile yet or of a build option, SC9001/SC9002/SC9003/SC9004 are internal errors.",
  "No scheduling metadata is published; entry ids are the stable diff keys across releases.",
];

/** Stable kebab id segment from prose: quotes dropped, the parenthetical
 * tail dropped, non-alphanumeric runs collapsed to one dash. */
function kebab(text: string): string {
  return text
    .split(" (")[0]!
    .toLowerCase()
    .replace(/['"‘’“”]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Compound-assignment operator ids: spelled names, never punctuation. */
const COMPOUND_OP_NAMES: Record<string, string> = {
  "+": "plus",
  "-": "minus",
  "*": "times",
  "/": "divide",
  "%": "remainder",
  "**": "exponent",
  "&": "bitwise-and",
  "|": "bitwise-or",
  "^": "bitwise-xor",
  "<<": "shift-left",
  ">>": "shift-right",
  ">>>": "shift-right-unsigned",
};

function arityNote(min: number, max: number): string {
  if (min === max) {
    return min === 0
      ? "the lowered call form takes no arguments"
      : `the lowered call form takes exactly ${min} argument${min === 1 ? "" : "s"}`;
  }
  return `the lowered call form takes ${min} to ${max} arguments`;
}

/** Notes for island-backed rows whose static form is richer than an
 * arity range. Prose only: the STATUS is still measured, and a row whose
 * probe stops lowering fails generation instead of keeping this note. */
const ISLAND_STATIC_NOTES: Readonly<Record<string, string | undefined>> = {
  // Board #301: a string pattern or a regex, with a string template or a
  // function replacement (lowering/regex/replace.ts).
  "stdlib.string.replace":
    "compiles statically with a string or regex pattern and a string template or function replacement",
  "stdlib.string.replaceAll":
    "compiles statically with a string or regex pattern and a string template or function replacement",
};

export function generateSurfaceManifest(compilerVersion: string): SurfaceManifest {
  const prober = new SurfaceProber();
  try {
    return projectSurface(compilerVersion, prober);
  } finally {
    prober.dispose();
  }
}

function projectSurface(compilerVersion: string, prober: SurfaceProber): SurfaceManifest {
  const entries: SurfaceManifestEntry[] = [];
  const add = (e: SurfaceManifestEntry): void => {
    entries.push(e);
  };

  // ── syntax: the unsupported-syntax dispatch tables ────────────────────
  // Keys are numeric SyntaxKind values whose reverse mapping is unreliable
  // (First*/Last* aliases win), so ids derive from the entry's own feature
  // text — the registry feature when the row carries no override.
  for (const table of [UNSUPPORTED_STMT, UNSUPPORTED_EXPR]) {
    for (const entry of Object.values(table)) {
      const name = entry.feature ?? UNSUPPORTED[entry.code]!.feature;
      add({
        id: `syntax.${kebab(name)}`,
        kind: "syntax",
        name,
        status: "unsupported",
        code: entry.code,
      });
    }
  }

  // ── syntax: compound assignment (the one positive syntax table) ───────
  for (const op of Object.values(COMPOUND_ASSIGN_OPS)) {
    add({
      id: `syntax.compound-assignment.${COMPOUND_OP_NAMES[op]!}`,
      kind: "syntax",
      name: `compound assignment operator '${op}='`,
      status: "static",
      note: `compiles over the operand types the '${op}' operator supports`,
    });
  }

  // ── stdlib: string / array / map / set method surfaces ────────────────
  for (const [name, entry] of Object.entries(STR_METHODS)) {
    add({
      id: `stdlib.string.${name}`,
      kind: "stdlib",
      name: `string.prototype.${name}`,
      status: "static",
      note: arityNote(entry.minArgs, entry.maxArgs),
    });
  }
  for (const name of [...ARRAY_METHODS]) {
    add({ id: `stdlib.array.${name}`, kind: "stdlib", name: `Array.prototype.${name}`, status: "static" });
  }
  for (const name of [...MAP_METHODS]) {
    add({ id: `stdlib.map.${name}`, kind: "stdlib", name: `Map.prototype.${name}`, status: "static" });
  }
  for (const name of [...SET_METHODS]) {
    add({ id: `stdlib.set.${name}`, kind: "stdlib", name: `Set.prototype.${name}`, status: "static" });
  }
  for (const name of [...SET_COMBINE_METHODS]) {
    add({
      id: `stdlib.set.${name}`,
      kind: "stdlib",
      name: `Set.prototype.${name}`,
      status: "static",
      note: "compiles over Set receivers with Set arguments (the general ReadonlySetLike argument forms are refused per site)",
    });
  }

  // ── stdlib: the Math surface — wholly static (SEMANTICS.md S100) ───────
  for (const [name, stat] of Object.entries(STATIC_MATH_FNS)) {
    add({
      id: `stdlib.math.${name}`,
      kind: "stdlib",
      name: `Math.${name}`,
      status: "static",
      // Untabled shapes may have their own special-cased lowerings
      // (Math.min/max over one array spread), so no claim is made about them.
      note:
        stat!.variadic === true
          ? "compiles statically at any plain (non-spread) arity"
          : `compiles statically at arity ${stat!.arity}`,
    });
  }
  for (const name of Object.keys(MATH_CONSTANTS)) {
    add({
      id: `stdlib.math.${name}`,
      kind: "stdlib",
      name: `Math.${name}`,
      status: "static",
      note: "folds to its number at compile time",
    });
  }
  // The island-backed rows: each status is measured on the default build
  // (surface-probes.ts) — the legacy lowering sent all of them to the
  // embedded engine, the WasmGC lanes lower most of them statically.
  const islandRow = (receiver: "number" | "string", name: string, entry: IslandFnEntry): void => {
    const id = `stdlib.${receiver}.${name}`;
    const measured = probeIslandMethod(prober, receiver, name, entry);
    const prose = Object.hasOwn(ISLAND_STATIC_NOTES, id) ? ISLAND_STATIC_NOTES[id] : undefined;
    if (measured.status !== "static") {
      if (prose !== undefined) throw new Error(`manifest entry ${id} has a static note but measured ${measured.status} (${measured.code})`);
      add({
        id,
        kind: "stdlib",
        name: `${receiver}.prototype.${name}`,
        status: measured.status,
        code: measured.code,
        ...(measured.status === "unsupported"
          ? {
              note: `the default build refuses this call with ${measured.code}, and --dynamic does not compile it either (it refuses it with ${measured.dynamicCodes.join(", ")})`,
            }
          : {}),
      });
      return;
    }
    add({
      id,
      kind: "stdlib",
      name: `${receiver}.prototype.${name}`,
      status: "static",
      note: prose ?? arityNote(measured.minArgs, measured.maxArgs),
    });
  };
  for (const [name, stat] of Object.entries(STATIC_NUMBER_METHODS)) {
    add({
      id: `stdlib.number.${name}`,
      kind: "stdlib",
      name: `number.prototype.${name}`,
      status: "static",
      note: arityNote(stat!.minArgs, stat!.maxArgs),
    });
  }
  for (const [name, entry] of Object.entries(ISLAND_SURFACE.number)) {
    if (!Object.hasOwn(STATIC_NUMBER_METHODS, name)) islandRow("number", name, entry!);
  }
  for (const [name, entry] of Object.entries(ISLAND_SURFACE.string)) islandRow("string", name, entry!);
  // ISLAND_SURFACE.globals (parseFloat, isFinite) is deliberately NOT
  // projected: those globals also lower statically over exactly-typed
  // arguments through untabled call paths, so neither status would be
  // truthful from the island table alone — the coverage notes carry the
  // exclusion.

  // ── node-builtin: modules, members, constants, named fences ───────────
  const moduleId = (mod: string): string => `node-builtin.${mod.split("/").join(".")}`;
  for (const mod of SUPPORTED_BUILTIN_MODULES) {
    const prefixOnly = !SUPPORTED_NODE_MODULES.includes(mod);
    add({
      id: moduleId(mod),
      kind: "node-builtin",
      name: prefixOnly ? `node:${mod}` : mod,
      status: "static",
      note: prefixOnly
        ? "recognized module (node:-prefixed specifier only, matching Node)"
        : "recognized module (bare and node:-prefixed specifiers)",
    });
  }
  for (const [mod, members] of Object.entries(BUILTIN_MODULE_FNS)) {
    for (const member of Object.keys(members!)) {
      add({
        id: `${moduleId(mod)}.${member}`,
        kind: "node-builtin",
        name: `${mod}.${member}`,
        status: "static",
      });
    }
  }
  for (const [mod, members] of Object.entries(BUILTIN_MODULE_CONSTS)) {
    for (const member of Object.keys(members!)) {
      add({
        id: `${moduleId(mod)}.${member}`,
        kind: "node-builtin",
        name: `${mod}.${member}`,
        status: "static",
        note: (mod === "os" && member === "EOL") || (mod === "path" && (member === "sep" || member === "delimiter"))
          ? "constant value read; the host OS's value on the wasm and wasm-native lanes (SEMANTICS.md S118)"
          : "constant value read",
      });
    }
  }
  for (const [mod, members] of Object.entries(BUILTIN_MODULE_FENCE_HINTS)) {
    for (const [member, hint] of Object.entries(members!)) {
      add({
        id: `${moduleId(mod)}.${member}`,
        kind: "node-builtin",
        name: `${mod}.${member}`,
        status: "unsupported",
        code: "SC2020",
        ...(hint !== undefined ? { note: hint } : {}),
      });
    }
  }

  // ── ambient dedicated-path surfaces: the attestation's ground ─────────
  // Date/perf_hooks/process rows from the one ambient table — each entry
  // is fenceable by construction (its row carries the reach-witnessing
  // libCall spellings the fence detector uses).
  for (const row of AMBIENT_SURFACE_FNS) {
    add({
      id: row.id,
      kind: row.kind,
      name: row.name,
      status: "static",
      ...(row.note !== undefined ? { note: row.note } : {}),
    });
  }

  // ── diagnostic-fence: the enumerable refusal codes ─────────────────────
  for (const [code, entry] of Object.entries(UNSUPPORTED)) {
    add({
      id: `diagnostic.${code.toLowerCase()}`,
      kind: "diagnostic-fence",
      name: entry.feature,
      status: "unsupported",
      code,
      ...(entry.hint !== undefined ? { note: entry.hint } : {}),
    });
  }
  // The dynamic family's statuses are measured (surface-probes.ts): a
  // code's witness must still be refused by that code on the default
  // build; it is dynamic-only when --dynamic compiles the witness, and
  // unsupported when --dynamic refuses it too. A code no program reaches
  // is left out and named, with its reason, in the coverage notes.
  const unreachedNotes: string[] = [];
  for (const code of Object.keys(DYNAMIC_FENCE_EVIDENCE)) {
    if (FENCE_CODES[code]?.status !== "dynamic-only") {
      throw new Error(`DYNAMIC_FENCE_EVIDENCE has a row for ${code}, which is not a dynamic-only fence code`);
    }
  }
  for (const [code, entry] of Object.entries(FENCE_CODES)) {
    if (code in UNSUPPORTED) throw new Error(`diagnostic code ${code} is in both UNSUPPORTED and FENCE_CODES`);
    const id = `diagnostic.${code.toLowerCase()}`;
    if (entry.status !== "dynamic-only") {
      add({ id, kind: "diagnostic-fence", name: entry.name, status: entry.status, code });
      continue;
    }
    const measured = probeDynamicFence(prober, code);
    if ("unreached" in measured) {
      unreachedNotes.push(
        `${code} (${entry.name}) is not an entry: no program reaches it on the default build — ${measured.unreached}.`,
      );
      continue;
    }
    add({
      id,
      kind: "diagnostic-fence",
      name: entry.name,
      status: measured.status,
      code,
      ...(measured.status === "unsupported"
        ? {
            note: `the default build raises ${code} where a value or an operation has no compiled form, and --dynamic does not compile those forms either (it refuses them with ${measured.dynamicCodes.join(", ")})`,
          }
        : {}),
    });
  }

  // ── invariants, then the stable order ──────────────────────────────────
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.id)) throw new Error(`duplicate manifest id: ${e.id}`);
    seen.add(e.id);
    if (e.status !== "static" && e.code === undefined) {
      throw new Error(`manifest entry ${e.id} has status ${e.status} but no diagnostic code`);
    }
    if (e.code !== undefined && !/^SC\d{4}$/.test(e.code)) {
      throw new Error(`manifest entry ${e.id} has a malformed code: ${e.code}`);
    }
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    compilerVersion,
    coverage: [...COVERAGE_NOTES, ...unreachedNotes],
    entries,
  };
}

/** The manifest's one serialization: key order fixed by construction,
 * two-space indent, trailing newline — byte-identical for the same tree
 * and version on every platform. */
export function renderSurfaceManifest(manifest: SurfaceManifest): string {
  return JSON.stringify(manifest, null, 2) + "\n";
}

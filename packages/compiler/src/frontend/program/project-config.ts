/* The project's tsconfig as a load adopts it: the options scriptc forces, the ones
 * it adopts, and the project's @types/node. */

import { dirname, resolve } from "node:path";
import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { strictNullChecksFloorDiag, tscPassthroughDiag } from "../../diagnostics/registry/process.js";
import { isNodeModulesPath, projectDtsRuntimeSibling, resolveTypeDirective } from "../resolve.js";
import { SURFACE_LIB, SURFACE_TYPES, type AdoptedOptions } from "../package-options.js";
import { ADOPTED_OPTIONS, isNodeTypesPath } from "../shared.js";

export const BASE_OPTIONS: ts.Ts7CompilerOptions = {
  strict: true,
};

export const FORCED_OPTIONS: ts.Ts7CompilerOptions = {
  target: ts.ScriptTarget.ESNext as number,
  module: ts.ModuleKind.ESNext as number,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2025.d.ts"],
  types: [],
  allowImportingTsExtensions: true,
  allowJs: true,
  checkJs: true,
  resolveJsonModule: true,
  noEmit: true,
};

/** JSONC syntax validation for a tsconfig text: tsgo's parseConfigFile
 * RECOVERS silently over syntax errors (probed: a hard-broken file answers
 * empty options, no diagnostic), where 5.9.3's readConfigFile reported the
 * first parse error — a preflight-visible difference (broken config: fail
 * loudly, never adopt silently). tsconfig's grammar is JSON plus comments
 * and trailing commas, so stripping exactly those and handing the rest to
 * JSON.parse decides validity without either TypeScript's parser. The
 * MESSAGE is JSON.parse's, not 5.9.3's ("'}' expected.") — the one
 * remaining wording delta on this path, unpinned by any snapshot. */
function jsoncSyntaxError(text: string): string | null {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      const from = i;
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      out += text.slice(from, i + 1);
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      i = close < 0 ? text.length : close + 1;
      continue;
    }
    out += ch;
  }
  // Trailing commas: `,` followed only by whitespace before } or ].
  out = out.replace(/,(\s*[}\]])/g, "$1");
  if (out.trim() === "") return null; // an empty config file is legal
  try {
    JSON.parse(out);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** The ADOPTED subset of one tsconfig's options (extends resolved by
 * tsgo's parser), raw: S136's per-package reader. */
export function readAdoptedOptions7(host: ts.Ts7Host, configFile: string): AdoptedOptions {
  const parsed = host.parseConfigFile(configFile);
  const adopted: AdoptedOptions = {};
  for (const key of ADOPTED_OPTIONS) {
    const value = parsed.options[key];
    if (value !== undefined) adopted[key] = value;
  }
  // The package's own type surface (S136): its non-ES lib entries and its
  // explicit "types" list, read the way the entry's are (S130).
  adopted[SURFACE_LIB] = adoptedLibsOf(parsed.options["lib"]).sort();
  const types = parsed.options["types"];
  adopted[SURFACE_TYPES] = Array.isArray(types)
    ? types.filter((t): t is string => typeof t === "string" && t !== "node").sort()
    : [];
  return adopted;
}

/** The project's tsconfig adoption in the 7 world: tsgo's own config parser
 * (extends chains resolved server-side), the ADOPTED_OPTIONS subset taken,
 * the rest forced, the strictNullChecks floor enforced. */
export function adoptProjectConfig7(
  host: ts.Ts7Host,
  entryPath: string,
): {
  configFile: string | null;
  options: ts.Ts7CompilerOptions;
  diags: ScrDiagnostic[];
  syntheticDefaults?: boolean;
  /** Declaration files the project's include/files list names (S130). */
  includedDts?: string[];
  /** The project's non-ECMAScript lib files (S130), adopted with @types/node. */
  projectLibs?: string[];
} {
  const configFile = ts.findConfigFile(dirname(entryPath), ts.sys.fileExists) ?? null;
  if (!configFile) {
    return { configFile, options: { ...BASE_OPTIONS, ...FORCED_OPTIONS }, diags: [] };
  }
  const diags: ScrDiagnostic[] = [];
  const syntaxError = jsoncSyntaxError(ts.sys.readFile(configFile) ?? "");
  if (syntaxError !== null) {
    diags.push(tscPassthroughDiag(syntaxError, { file: configFile, start: 0, end: 0 }));
    return { configFile, options: { ...BASE_OPTIONS, ...FORCED_OPTIONS }, diags };
  }
  const parsed = host.parseConfigFile(configFile);
  const adopted: Record<string, unknown> = {};
  for (const key of ADOPTED_OPTIONS) {
    const value = parsed.options[key];
    if (value !== undefined) adopted[key] = value;
  }
  const nullChecks = adopted["strictNullChecks"] ?? adopted["strict"] ?? false;
  if (nullChecks !== true) {
    diags.push(strictNullChecksFloorDiag(configFile));
    adopted["strictNullChecks"] = true;
  }
  // The project's TYPE surface (SEMANTICS.md S130): its non-ES lib files
  // (dom, webworker, ... — the es2025 floor stays forced), its explicit
  // "types" packages, and the declaration files its include/files list
  // brings in (a global.d.ts declaring build-time defines). Types only:
  // every value they declare still meets the lowering's provenance fences.
  const forced: ts.Ts7CompilerOptions = { ...FORCED_OPTIONS };
  const projectTypes = parsed.options["types"];
  if (Array.isArray(projectTypes)) {
    forced.types = projectTypes.filter((t): t is string => typeof t === "string" && t !== "node");
  }
  const includedDts = parsed.fileNames
    .map((f) => resolve(f))
    .filter((f) => /\.d\.(m|c)?ts$/.test(f) && !isNodeModulesPath(f) && projectDtsRuntimeSibling(f) === null);
  return {
    configFile,
    options: { ...BASE_OPTIONS, ...adopted, ...forced },
    diags,
    syntheticDefaults: syntheticDefaultsOf7(parsed.options),
    includedDts,
    projectLibs: adoptedLibsOf(parsed.options["lib"]),
  };
}

/** The project's lib entries scriptc adopts: every non-ECMAScript lib
 * (dom, dom.iterable, webworker, scripthost, decorators, ...) in the
 * "lib.<name>.d.ts" spelling. ECMAScript levels (es5 … esnext and their
 * sub-libs) are not adopted: the es2025 floor is scriptc's own surface.
 * Only an EXPLICIT lib list adopts: tsc's implicit default (the target's
 * full lib, DOM included) is not, because lib.dom then declares the web
 * globals ahead of @types/node and their fences' attribution moves. */
function adoptedLibsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const name = entry.toLowerCase().replace(/^lib\./, "").replace(/\.d\.ts$/, "");
    if (/^es(\d+|next)(\.|$)/.test(name)) continue;
    const spelled = `lib.${name}.d.ts`;
    if (!out.includes(spelled)) out.push(spelled);
  }
  return out;
}

/** Whether the PROJECT's own compiler options let a default import bind a
 * module with no default export (`import path from "node:path"` — TS1259
 * without it), computed as TypeScript 5's tsc computes the effective
 * flag: explicit `allowSyntheticDefaultImports` wins; else
 * `esModuleInterop` (explicit, or implied by `module` node16/node18/
 * node20/nodenext/preserve); else `module: system`; else a `bundler`
 * module resolution (explicit, or implied by `module: preserve`). The
 * scriptc world forces its own module options, so the project's raw
 * module/moduleResolution must be read here, before forcing. */
function syntheticDefaultsOf7(raw: Record<string, unknown>): boolean {
  const synth = raw["allowSyntheticDefaultImports"];
  if (typeof synth === "boolean") return synth;
  // (tsgo answers the enum values; a spelled name is read as tsconfig
  // spells it.)
  const asEnum = (v: unknown, e: Record<string, string | number>): number | undefined => {
    if (typeof v === "number") return v;
    if (typeof v !== "string") return undefined;
    const key = Object.keys(e).find((k) => k.toLowerCase() === v.toLowerCase());
    return key !== undefined && typeof e[key] === "number" ? (e[key] as number) : undefined;
  };
  const mod = asEnum(raw["module"], ts.ModuleKind as unknown as Record<string, string | number>);
  const nodeLike =
    mod === ts.ModuleKind.Node16 ||
    mod === ts.ModuleKind.Node18 ||
    mod === ts.ModuleKind.Node20 ||
    mod === ts.ModuleKind.NodeNext ||
    mod === ts.ModuleKind.Preserve;
  const interop = raw["esModuleInterop"];
  if (typeof interop === "boolean" ? interop : nodeLike) return true;
  if (mod === ts.ModuleKind.System) return true;
  const res = asEnum(raw["moduleResolution"], ts.ModuleResolutionKind as unknown as Record<string, string | number>);
  if (res === ts.ModuleResolutionKind.Bundler) return true;
  return res === undefined && mod === ts.ModuleKind.Preserve;
}

/** The project's effective synthetic-default flag per loaded program
 * (syntheticDefaultsOf7) — preflight's default-import-of-a-builtin rule. */
export const syntheticDefaultsByProgram = new WeakMap<object, boolean>();

/** The target project's @types/node, resolved with the OWN resolver's
 * type-directive lookup anchored at the ENTRY (typeRoots-free — exactly the
 * secondary lookup 5.9.3 ran with typeRoots emptied). */
export function resolveNodeTypes7(entryPath: string): string | null {
  const file = resolveTypeDirective("node", entryPath);
  return file !== null && isNodeTypesPath(file) ? file : null;
}

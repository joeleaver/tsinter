/* The WasmGC library build (compile() with a library profile). */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { emitWasmModule, surveyWasmModule, WasmUnsupportedError } from "../backend/wasm/emitter.js";
import { checkerPanicDiag, isCheckerPanic } from "../diagnostics/registry/process.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { wasmLibAsyncExportDiag, wasmLibCapabilityDiag, wasmLibExportUnresolvedDiag, wasmLibGenericExportDiag } from "../diagnostics/registry/wasm-library.js";
import type { IrModule } from "../ir/nodes.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { validates } from "../frontend/lowering/pass-valid.js";
import { LibHostState, setLibHost } from "../frontend/lib-host.js";
import { loadWasmProfile, type WasmLibProfile } from "../library/wasm-profile.js";
import { BUDGET_LEFT_EXPORT, BUDGET_SET_EXPORT } from "../backend/wasm/lib-budget.js";
import type { CompileOptions, WasmLibContract, CompileResult } from "./options.js";
import { addedModuleRuns, addedOptions, type AddedLowerings, buildProgram, byPositionBuilds, finishedNeverLoads, goesOnWithoutValues, noteAdded, plainFirst } from "./kept-defaults-build.js";
import { backendRefusalDiag, INVALID_MODULE_KIND, invalidModuleDiag } from "./backend-refusals.js";
import { frontendOrGate } from "./frontend.js";
import { type LibraryEntry, setLibraryBoundary } from "./wasm-library-boundary.js";
import { WASMLIB_IMPORT_CAPABILITY, WASMLIB_KIND_RE } from "./wasm-library-refusals.js";

export async function compileWasmLibrary(entryPath: string, opts: CompileOptions, lib: { profilePath?: string }): Promise<CompileResult> {
  return buildProgram(async (added) => {
    const took: LibraryLowering = { genericValues: false, invalid: false, refusedAs: null };
    let built = await buildWasmLibrary(entryPath, opts, lib, true, took, added);
    // One with the crossing of its ambient unions, with defaults kept or with
    // type arguments put right goes back to the program without that, and tries
    // nothing else.
    if (built.ok || !goesOnWithoutValues(added, took.invalid)) return built;
    // GH #870: a module refused with the generic functions its `any` slots
    // take is the program without them.
    if (took.genericValues) built = await buildWasmLibrary(entryPath, opts, lib, false, took, added);
    // Refused again with its tuples shared: refused as it was without.
    return !built.ok && took.refusedAs !== null ? { ok: false, diagnostics: took.refusedAs, sourceTexts: built.sourceTexts } : built;
  });
}

/** Which lowering a module is (LowerResult). */
interface LibraryLowering {
  /** Do its `any` slots hold generic functions? */
  genericValues: boolean;
  /** Is it no valid module? */
  invalid: boolean;
  /** LowerResult.refusedAs. */
  refusedAs: ScrDiagnostic[] | null;
}

/** One build, with the generic functions `any` slots take or without them.
 * `took` is told which lowering the module is. */
async function buildWasmLibrary(entryPath: string, opts: CompileOptions, lib: { profilePath?: string }, genericValues: boolean, took: LibraryLowering, added: AddedLowerings): Promise<CompileResult> {
  const entryLoc = { file: entryPath, start: 0, end: 0 };
  if (opts.backend !== "wasm") {
    return {
      ok: false,
      diagnostics: [wasmLibCapabilityDiag(`library mode on --backend ${opts.backend ?? "wasm-native"}`, "library mode builds one WebAssembly module for --backend wasm; the same module runs on every host", entryLoc)],
      sourceTexts: new Map(),
    };
  }
  let profile: WasmLibProfile | null = null;
  if (lib.profilePath !== undefined) {
    const loaded = loadWasmProfile(resolve(lib.profilePath));
    if (!loaded.ok) return { ok: false, diagnostics: loaded.diagnostics, sourceTexts: new Map() };
    profile = loaded.profile;
  }
  const host = new LibHostState(profile);
  setLibHost(host);
  let lowered: LowerResult;
  /** The lowering that must build before `lowered` may. */
  let plain: LowerResult | null;
  let sourceTexts: Map<string, string>;
  try {
    const fe = frontendOrGate(entryPath, opts.npmStatic);
    if (!("preflight" in fe)) return { ok: false, diagnostics: [fe], sourceTexts: new Map() };
    try {
      const fail = (diagnostics: ScrDiagnostic[]): CompileResult => ({ ok: false, diagnostics, sourceTexts: fe.sourceTexts() });
      if (fe.preflight.length > 0) return fail(fe.preflight);
      const entryInfo = fe.entryExports();
      const constants = fe.entryConstantExports();
      // The exported functions: the profile's, or every `export function`.
      const exportNames = profile !== null ? [...profile.exports.keys()] : [...entryInfo.keys()];
      const diags: ScrDiagnostic[] = [];
      for (const name of exportNames) {
        const info = entryInfo.get(name);
        if (info === undefined) {
          diags.push(wasmLibExportUnresolvedDiag(name, "the entry module has no `export function` by that name", entryLoc));
          continue;
        }
        if (info.generic) diags.push(wasmLibGenericExportDiag(name, info.loc));
        else if (info.async || info.generator) diags.push(wasmLibAsyncExportDiag(name, info.async ? "async" : "generator", info.loc));
      }
      for (const reserved of ["_initialize", "memory", "tsinter_error_ptr", "tsinter_error_len", "tsinter_alloc", ...(profile?.budget === true ? [BUDGET_SET_EXPORT, BUDGET_LEFT_EXPORT] : []), ...(profile?.alloc != null ? [profile.alloc] : [])]) {
        if (exportNames.includes(reserved)) diags.push(wasmLibExportUnresolvedDiag(reserved, "the name is the module's own (reserved in library mode)", entryInfo.get(reserved)?.loc ?? entryLoc));
      }
      if (diags.length > 0) return fail(diags);
      try {
        lowered = fe.lower({
          dynamic: false,
          genericValues,
          ...addedOptions(added),
          libRoots: exportNames,
          ...(opts.narrowingAssert === true ? { narrowingAssert: true } : {}),
          ...(opts.narrowingOverlay === true ? { narrowingOverlay: true } : {}),
        });
      } catch (e) {
        if (!isCheckerPanic(e)) throw e;
        return fail([checkerPanicDiag(e.message.split("\n", 1)[0]!, entryLoc)]);
      }
      noteAdded(added, lowered, () => fe.sourceTexts());
      if (lowered.module === null) return fail(lowered.diagnostics);
      plain = plainFirst(lowered);
      // (Of kept defaults that fail, the next module is the one without them.)
      took.genericValues = (plain ?? lowered).withoutGenericValues !== undefined;
      took.invalid = !validates((plain ?? lowered).module!);
      took.refusedAs = lowered.refusedAs ?? null;
      const entry: LibraryEntry = { profile, host, exportNames, entryInfo, constants, entryLoc };
      if (!byPositionBuilds(lowered, fe.sourceTexts(), (m) => setLibraryBoundary(m, entry).length === 0)) return fail([]);
      // The one without its kept defaults first (plainFirst): a failure of
      // that one is none of the defaults'.
      if (plain !== null) {
        added.defaults.crossed = false;
        const wrong = setLibraryBoundary(plain.module!, entry);
        if (wrong.length > 0) return fail(wrong);
        added.defaults.crossed = true;
      }
      const wrong = setLibraryBoundary(lowered.module, entry);
      if (wrong.length > 0) return fail(wrong);
      sourceTexts = fe.sourceTexts();
    } finally {
      fe.dispose();
    }
  } finally {
    setLibHost(null);
  }
  const mod = lowered.module!;
  await mkdir(opts.outDir, { recursive: true });
  const wasmPath = opts.outPath.endsWith(".wasm") ? opts.outPath : `${opts.outPath.replace(/\.exe$/i, "")}.wasm`;
  /** The bytes of `m`, or why it has none. `trial`: addedModuleRuns. */
  const emit = (m: IrModule, trial = false): Uint8Array | CompileResult => {
    try {
      const bytes = emitWasmModule(m, sourceTexts);
      if (!addedModuleRuns(added, bytes, trial)) return { ok: false, diagnostics: [], sourceTexts };
      return finishedNeverLoads(added, bytes, trial) ? { ok: false, diagnostics: [invalidModuleDiag(entryPath)], sourceTexts, wasmSurvey: [INVALID_MODULE_KIND] } : bytes;
    } catch (err) {
      if (!(err instanceof WasmUnsupportedError)) throw err;
      const needs = WASMLIB_KIND_RE.exec(err.kind ?? "");
      if (needs !== null) {
        const [cap, why] =
          needs[2] !== undefined
            ? ["top-level await", "module evaluation must finish inside the first export call"]
            : (WASMLIB_IMPORT_CAPABILITY[needs[1]!] ?? [`the '${needs[1]}' runtime import`, "a library module imports only its host modules"]);
        return { ok: false, diagnostics: [wasmLibCapabilityDiag(cap, why, err.loc ?? entryLoc)], sourceTexts };
      }
      return { ok: false, diagnostics: [backendRefusalDiag(err, entryPath)], sourceTexts, wasmSurvey: surveyWasmModule(m) };
    }
  };
  if (plain !== null) {
    added.defaults.crossed = false;
    const without = emit(plain.module!, true);
    if (!(without instanceof Uint8Array)) return without;
    added.defaults.crossed = true;
  }
  const bytes = emit(mod);
  if (!(bytes instanceof Uint8Array)) return bytes;
  await mkdir(dirname(wasmPath), { recursive: true });
  await writeFile(wasmPath, bytes);
  const w = mod.wasmLib!;
  const contract: WasmLibContract = {
      exports: [
        ...(w.initialize ? [{ name: "_initialize", params: [], result: null }] : []),
        ...w.exports.map((e) => ({ name: e.name, params: [...e.params], result: e.result, ...(e.constant !== undefined ? { constant: true as const } : {}) })),
      ],
      imports: w.imports.map((i) => ({ module: i.module, name: i.name, params: [...i.params], result: i.result, ...(i.role !== null ? { role: i.role } : {}) })),
      alloc: w.alloc ?? (w.exports.some((e) => e.params.some((p) => p === "string" || p.startsWith("list<"))) ? "tsinter_alloc" : null),
      report: w.report,
      maxDepth: w.maxDepth,
      budget: w.budget ? { set: BUDGET_SET_EXPORT, left: BUDGET_LEFT_EXPORT } : null,
  };
  // The boundary as the host sees it, beside the module (a host's tests
  // can assert it: which exports are constant, every class, the limits).
  await writeFile(wasmPath.replace(/\.wasm$/, "") + ".lib.json", JSON.stringify({ format: 1, ...contract }, null, 2) + "\n");
  return {
    ok: true,
    binaryPath: wasmPath,
    cPath: wasmPath,
    backend: "wasm",
    library: contract,
    ...(lowered.narrowingAssert !== undefined ? { narrowingAssert: lowered.narrowingAssert } : {}),
    ...(lowered.narrowingOverlay !== undefined ? { narrowingOverlay: lowered.narrowingOverlay } : {}),
  };
}

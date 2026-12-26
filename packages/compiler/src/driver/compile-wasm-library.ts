/* The WasmGC library build (compile() with a library profile). */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { emitWasmModule, surveyWasmModule, WasmUnsupportedError } from "../backend/wasm/emitter.js";
import { checkerPanicDiag, iceDiag, isCheckerPanic } from "../diagnostics/registry/process.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { wasmLibArityDiag, wasmLibAsyncExportDiag, wasmLibCapabilityDiag, wasmLibExportUnresolvedDiag, wasmLibGenericExportDiag, wasmLibSignatureDiag } from "../diagnostics/registry/wasm-library.js";
import {
  type IrType,
  type SrcLoc,
  typeEquals,
  wasmLibClassType,
  wasmLibListClass,
  type IrWasmLib,
  type IrWasmLibClass,
} from "../ir/nodes.js";
import { validateModule } from "../ir/validate/module.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { LibHostState, setLibHost } from "../frontend/lib-host.js";
import { DEFAULT_MAX_DEPTH, loadWasmProfile, type WasmLibProfile } from "../library/wasm-profile.js";
import { BUDGET_LEFT_EXPORT, BUDGET_SET_EXPORT } from "../backend/wasm/lib-budget.js";
import type { CompileOptions, WasmLibContract, CompileResult } from "./options.js";
import { addedModuleRuns, addedOptions, type AddedLowerings, buildProgram, hasAdded, noteAdded } from "./kept-defaults-build.js";
import type { WrittenTypesBuild } from "./written-types-build.js";
import { backendRefusalDiag } from "./backend-refusals.js";
import { frontendOrGate } from "./frontend.js";
import { WASMLIB_IMPORT_CAPABILITY, WASMLIB_KIND_RE, wasmLibIrRefusals } from "./wasm-library-refusals.js";

export async function compileWasmLibrary(entryPath: string, opts: CompileOptions, lib: { profilePath?: string }, types: WrittenTypesBuild): Promise<CompileResult> {
  return buildProgram(async (added) => {
    const took: LibraryLowering = { genericValues: false, refusedAs: null };
    let built = await buildWasmLibrary(entryPath, opts, lib, true, took, added, types);
    // One with the crossing of its ambient unions, or with defaults kept, goes
    // back to the program without that, and tries nothing else.
    if (built.ok || hasAdded(added)) return built;
    // GH #870: a module refused with the generic functions its `any` slots
    // take is the program without them.
    if (took.genericValues) built = await buildWasmLibrary(entryPath, opts, lib, false, took, added, types);
    // Refused again with its tuples shared: refused as it was without.
    return !built.ok && took.refusedAs !== null ? { ok: false, diagnostics: took.refusedAs, sourceTexts: built.sourceTexts } : built;
  });
}

/** Which lowering a module is (LowerResult). */
interface LibraryLowering {
  /** Do its `any` slots hold generic functions? */
  genericValues: boolean;
  /** LowerResult.refusedAs. */
  refusedAs: ScrDiagnostic[] | null;
}

/** One build, with the generic functions `any` slots take or without them.
 * `took` is told which lowering the module is. */
async function buildWasmLibrary(entryPath: string, opts: CompileOptions, lib: { profilePath?: string }, genericValues: boolean, took: LibraryLowering, added: AddedLowerings, types: WrittenTypesBuild): Promise<CompileResult> {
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
  let sourceTexts: Map<string, string>;
  try {
    const fe = frontendOrGate(entryPath, opts.npmStatic, types);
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
      noteAdded(added, lowered);
      if (lowered.module === null) return fail(lowered.diagnostics);
      took.genericValues = lowered.withoutGenericValues !== undefined;
      took.refusedAs = lowered.refusedAs ?? null;
      const mod = lowered.module;
      // The exports' IR functions and classes.
      const fnByName = new Map(mod.functions.map((f) => [f.name, f]));
      const exports: IrWasmLib["exports"] = [];
      for (const name of exportNames) {
        const info = entryInfo.get(name)!;
        const fn = fnByName.get(name);
        if (fn === undefined) {
          diags.push(wasmLibExportUnresolvedDiag(name, "the export did not lower to a compiled function", info.loc));
          continue;
        }
        const what = `library export '${name}'`;
        const declared = profile?.exports.get(name);
        const params: IrWasmLibClass[] = [];
        if (declared !== undefined && declared.params.length !== fn.params.length) {
          diags.push(wasmLibSignatureDiag(what, `has ${fn.params.length} parameter(s), the profile ${declared.params.length}`, info.loc));
          continue;
        }
        let bad = false;
        fn.params.forEach((p, i) => {
          const cls = declared !== undefined ? (declared.params[i]!.cls as IrWasmLibClass) : wasmLibDefaultClass(p.type);
          const t = cls === null ? null : wasmLibClassType(cls);
          if (cls === null || t === null || !typeEquals(t, p.type)) {
            bad = true;
            diags.push(wasmLibSignatureDiag(what, `parameter ${i + 1} ('${p.name}') is '${p.type.kind}', which ${cls === null ? "has no class" : `does not fit class ${cls}`}`, info.loc));
          } else params.push(cls);
        });
        const rt = fn.returnType;
        let result: IrWasmLibClass | null = null;
        if (declared !== undefined ? declared.result !== null : rt.kind !== "void") {
          result = declared !== undefined ? (declared.result as IrWasmLibClass) : wasmLibDefaultClass(rt);
          const t = result === null ? null : wasmLibClassType(result);
          if (result === null || t === null || !typeEquals(t, rt)) {
            bad = true;
            diags.push(wasmLibSignatureDiag(what, `the result is '${rt.kind}', which ${result === null ? "has no class" : `does not fit class ${result}`}`, info.loc));
          }
        } else if (rt.kind !== "void") {
          bad = true;
          diags.push(wasmLibSignatureDiag(what, `returns '${rt.kind}', but the profile declares no result`, info.loc));
        }
        if (bad) continue;
        let constant = constants.get(name);
        if (constant !== undefined && result !== null) {
          // SEMANTICS.md S143 at compile time: a constant that does not fit
          // its integer class refuses (it would be the fence on every call).
          if (result === "s64" || result === "u64" || typeof constant === "string") constant = undefined;
          else if (result === "s32" || result === "u32") {
            const [lo, hi] = result === "s32" ? [-2147483648, 2147483647] : [0, 4294967295];
            if (typeof constant !== "number" || !Number.isInteger(constant) || constant < lo || constant > hi) {
              diags.push(wasmLibSignatureDiag(what, `returns the constant ${String(constant)}, which is not a ${result} (SEMANTICS.md S143)`, info.loc));
              continue;
            }
          }
        }
        const buffers = info.buffers.filter((i) => params[i] === "list<u8>");
        exports.push({ name, fnName: name, params, ...(buffers.length > 0 ? { buffers } : {}), result, ...(constant !== undefined && result !== null ? { constant } : {}) });
      }
      diags.push(...wasmLibIrRefusals(mod, profile));
      if (diags.length > 0) return fail(diags);
      mod.wasmLib = {
        exports,
        imports: host.imports(),
        report: profile?.report ?? null,
        alloc: profile?.alloc ?? null,
        maxDepth: profile?.maxDepth ?? DEFAULT_MAX_DEPTH,
        budget: profile?.budget ?? false,
        initialize: profile === null,
      };
      // SC4025: the wasm-level arity cap (wasm-bindgen's JS closures take at
      // most 8), counted on every import a call reaches; a pointer class is
      // two wasm parameters.
      if (profile?.maxImportParams != null) {
        const limit = profile.maxImportParams;
        const seenArity = new Set<string>();
        const visit = (node: unknown): void => {
          if (Array.isArray(node)) {
            for (const n of node) visit(n);
            return;
          }
          if (node === null || typeof node !== "object") return;
          const o = node as { kind?: unknown; module?: string; name?: string; loc?: SrcLoc };
          if (o.kind === "hostCall" && o.module !== "tsinter:memory") {
            const key = `${o.module}.${o.name}`;
            const imp = mod.wasmLib!.imports.find((i) => i.module === o.module && i.name === o.name);
            if (imp !== undefined && !seenArity.has(key)) {
              seenArity.add(key);
              const arity = imp.params.reduce((n, c) => n + (c === "string" || c.startsWith("list<") ? 2 : 1), 0);
              if (arity > limit) diags.push(wasmLibArityDiag(key, arity, limit, o.loc ?? entryLoc));
            }
          }
          for (const v of Object.values(o)) if (v !== null && typeof v === "object") visit(v);
        };
        for (const f of mod.functions) visit(f.body);
        if (diags.length > 0) return fail(diags);
      }
      const validation = validateModule(mod);
      if (validation.length > 0) return fail(validation.map((v) => iceDiag(v.message, v.loc)));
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
  let bytes: Uint8Array;
  try {
    bytes = emitWasmModule(mod, sourceTexts);
  } catch (err) {
    if (!(err instanceof WasmUnsupportedError)) throw err;
    const m = WASMLIB_KIND_RE.exec(err.kind ?? "");
    if (m !== null) {
      const [cap, why] =
        m[2] !== undefined
          ? ["top-level await", "module evaluation must finish inside the first export call"]
          : (WASMLIB_IMPORT_CAPABILITY[m[1]!] ?? [`the '${m[1]}' runtime import`, "a library module imports only its host modules"]);
      return { ok: false, diagnostics: [wasmLibCapabilityDiag(cap, why, err.loc ?? entryLoc)], sourceTexts };
    }
    return { ok: false, diagnostics: [backendRefusalDiag(err, entryPath)], sourceTexts, wasmSurvey: surveyWasmModule(mod) };
  }
  if (!addedModuleRuns(added, bytes)) return { ok: false, diagnostics: [], sourceTexts };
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

function wasmLibDefaultClass(t: IrType): IrWasmLibClass | null {
  switch (t.kind) {
    case "f64":
      return "f64";
    case "bool":
      return "bool";
    case "bigint":
      return "s64";
    case "string":
      return "string";
    case "bytes":
      return wasmLibListClass(t.elem);
    default:
      return null;
  }
}

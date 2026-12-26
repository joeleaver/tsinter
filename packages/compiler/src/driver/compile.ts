/* compile(): an executable build. */

import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { emitWasmModule, surveyWasmModule, WasmUnsupportedError } from "../backend/wasm/emitter.js";
import { EngineFormatError } from "../backend/wasm/engine.js";
import { compileWasmNative, NativeTargetUnportedError, nativeTargetOs, translateForNativeRunner } from "../backend/wasm-native.js";
import { Wasm2cHostImportError } from "../backend/wasm2c.js";
import { checkerPanicDiag, iceDiag, isCheckerPanic } from "../diagnostics/registry/process.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { serializeModule } from "../ir/serialize.js";
import { validateModule } from "../ir/validate/module.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import type { CompileOptions, CompileResult } from "./options.js";
import { backendRefusalDiag } from "./backend-refusals.js";
import { frontendOrGate } from "./frontend.js";
import { addedModuleRuns, addedOptions, type AddedLowerings, buildProgram, hasAdded, noteAdded } from "./kept-defaults-build.js";
import { compileWasmLibrary } from "./compile-wasm-library.js";
import { buildWrittenTypes, type WrittenTypesBuild } from "./written-types-build.js";
import { backendOptionRefusal } from "./backend-option.js";

/** The whole pipeline: load → preflight → lower → validate → emit (the
 * WasmGC module; wasm-native translates it and links it with the runner). */
export async function compile(entryPath: string, options: CompileOptions): Promise<CompileResult> {
  const refusal = backendOptionRefusal(options.backend);
  if (refusal !== null) {
    return {
      ok: false,
      diagnostics: [{ code: "SC3001", message: `${refusal.message} (${refusal.kind})`, loc: { file: entryPath, start: 0, end: 0 } }],
      sourceTexts: new Map(),
    };
  }
  // N4 (native): an unset backend is wasm-native, the native build; a
  // library build is the WasmGC library mode's, which emits for `wasm`.
  const opts: CompileOptions = { ...options, backend: options.backend ?? (options.library !== undefined ? "wasm" : "wasm-native") };
  if (opts.library !== undefined) return buildWrittenTypes(entryPath, opts, (types, to) => compileWasmLibrary(entryPath, to, opts.library!, types));
  return buildWrittenTypes(entryPath, opts, (types, to) => buildProgram((added) => compileExecutable(entryPath, to, added, types)));
}

/** One executable build, without compile()'s second one (exported for tests). */
export async function compileExecutable(entryPath: string, opts: CompileOptions, added: AddedLowerings, types: WrittenTypesBuild): Promise<CompileResult> {
  const fe = frontendOrGate(entryPath, opts.npmStatic, types);
  if (!("preflight" in fe)) return { ok: false, diagnostics: [fe], sourceTexts: new Map() };
  let lowered: LowerResult;
  let sourceTexts: Map<string, string>;
  // The frontend (and its tsgo server) is released as soon as lowering
  // ends — clang and the link never hold it open.
  try {
    const fail = (diagnostics: ScrDiagnostic[]): CompileResult => ({
      ok: false,
      diagnostics,
      sourceTexts: fe.sourceTexts(),
    });

    if (fe.preflight.length > 0) return fail(fe.preflight);

    try {
      lowered = fe.lower({
        dynamic: opts.dynamic ?? false,
        ...addedOptions(added),
        ...(opts.narrowingAssert === true ? { narrowingAssert: true } : {}),
        ...(opts.narrowingOverlay === true ? { narrowingOverlay: true } : {}),
      });
    } catch (e) {
      // The last-resort panic fence: an upstream tsgo panic that crossed a
      // checker call no statement/collection fence wrapped still becomes a
      // clean failed compile (anchored at the entry), never a crashed CLI.
      if (!isCheckerPanic(e)) throw e;
      return fail([
        checkerPanicDiag(e.message.split("\n", 1)[0]!, { file: entryPath, start: 0, end: 0 }),
      ]);
    }
    noteAdded(added, lowered);
    if (lowered.module === null) return fail(lowered.diagnostics);
    sourceTexts = fe.sourceTexts();
  } finally {
    fe.dispose();
  }
  let built = await buildExecutable(entryPath, opts, lowered, sourceTexts, added);
  // GH #870: a module refused with the generic functions its `any` slots
  // take is the program without them. One with the crossing of its ambient
  // unions, or with defaults kept, is not tried so: it goes back to the
  // program without that first.
  const without = lowered.withoutGenericValues;
  if (built.ok || hasAdded(added)) return built;
  if (without !== undefined) built = await buildExecutable(entryPath, opts, without, sourceTexts, added);
  // Refused again with its tuples shared: refused as it was without.
  return !built.ok && lowered.refusedAs !== undefined ? { ok: false, diagnostics: lowered.refusedAs, sourceTexts } : built;
}

/** The rest of the pipeline, over what the program lowered to. */
async function buildExecutable(entryPath: string, opts: CompileOptions, lowered: LowerResult, sourceTexts: Map<string, string>, added: AddedLowerings): Promise<CompileResult> {
  if (lowered.module === null) return { ok: false, diagnostics: lowered.diagnostics, sourceTexts };
  const validation = validateModule(lowered.module);
  if (validation.length > 0) return { ok: false, diagnostics: validation.map((v) => iceDiag(v.message, v.loc)), sourceTexts };

  await mkdir(opts.outDir, { recursive: true });
  const stem = basename(entryPath).replace(/\.(ts|js|mjs|cjs)$/, "");

  // The artifact is a WebAssembly module (wasm-native then translates and
  // links it), and a refusal is SC3001, by name.
  // The executable path becomes the module path: .exe (the Windows
  // default name) is not what a .wasm is called, and a caller that
  // already asked for .wasm keeps exactly the path it named. The
  // wasm-native lane keeps its module beside its translation instead.
  const wasmPath =
    opts.backend === "wasm-native"
      ? join(opts.outDir, `${stem}.wasm`)
      : opts.outPath.endsWith(".wasm")
        ? opts.outPath
        : `${opts.outPath.replace(/\.exe$/i, "")}.wasm`;
  // The IR is written before the module is emitted, so a build the
  // backend refuses leaves its IR too (the refusal carries irPath): the
  // frontend's output is worth reading exactly when the backend stopped
  // on it, and scripts/split-equiv.mjs compares it for every program.
  // Emitting does not modify the module, so the IR is the same either
  // side of it (test/emit-ir-wasm.test.ts pins that, for an emit that
  // succeeds and one that refuses part way).
  let wasmIrPath: string | undefined;
  if (opts.emitIr) {
    wasmIrPath = join(opts.outDir, `${stem}.ir.json`);
    await writeFile(wasmIrPath, serializeModule(lowered.module));
  }
  const irField = wasmIrPath !== undefined ? { irPath: wasmIrPath } : {};
  let bytes: Uint8Array;
  try {
    bytes = emitWasmModule(lowered.module!, sourceTexts);
  } catch (err) {
    if (err instanceof EngineFormatError) {
      // The island engine artifact a module needs failed its integrity
      // or shape check (engine.ts): a broken installation, reported as
      // a diagnostic — never an exception out of compile().
      return {
        ok: false,
        diagnostics: [{ code: "SC3002", message: err.message, loc: { file: entryPath, start: 0, end: 0 } }],
        sourceTexts,
        ...irField,
      };
    }
    if (!(err instanceof WasmUnsupportedError)) throw err;
    return {
      ok: false,
      diagnostics: [backendRefusalDiag(err, entryPath)],
      sourceTexts,
      wasmSurvey: surveyWasmModule(lowered.module!),
      ...irField,
    };
  }
  if (!addedModuleRuns(added, bytes)) return { ok: false, diagnostics: [], sourceTexts };
  await mkdir(dirname(wasmPath), { recursive: true });
  await writeFile(wasmPath, bytes);
  if (opts.backend === "wasm-native") {
    // The module, made native: translate it, then link the translation
    // with the runner. What the translator or the runner's host cannot
    // take refuses loudly, by name (a LinkError's moment moved to build
    // time), never a stub.
    // A cross target (SCRIPTC_TARGET) links the SAME module with that
    // target's runner; the runner's C host is Linux's so far, so a macOS
    // or Windows target refuses by name (wasm-native:target).
    try {
      nativeTargetOs();
    } catch (err) {
      if (!(err instanceof Error)) throw err;
      // Only an unported target gets the --backend wasm advice; a toolchain
      // that cannot be resolved (SCRIPTC_CC, a cross target without zig)
      // is named as itself.
      const advice = err instanceof NativeTargetUnportedError ? "; the native build needs a Linux host or target, and --backend wasm builds a WebAssembly module on every host" : "";
      return {
        ok: false,
        diagnostics: [{ code: "SC3001", message: `${err.message}${advice} (wasm-native:target)`, loc: { file: entryPath, start: 0, end: 0 } }],
        sourceTexts,
        ...irField,
      };
    }
    let c: string;
    try {
      c = translateForNativeRunner(bytes);
    } catch (err) {
      if (!(err instanceof Error)) throw err;
      const kind =
        err instanceof Wasm2cHostImportError
          ? `host:${err.importName}`
          : `wasm2c:${err.message.replace(/^wasm2c: /, "").replace(/ \((function|a constant expression)[^)]*\)$/, "")}`;
      return {
        ok: false,
        diagnostics: [
          {
            code: "SC3001",
            message: `the wasm-native lane cannot run this module yet: ${err.message} (${kind})`,
            loc: { file: entryPath, start: 0, end: 0 },
          },
        ],
        sourceTexts,
        ...irField,
      };
    }
    const nativeC = join(opts.outDir, `${stem}.c`);
    await writeFile(nativeC, c);
    await mkdir(dirname(opts.outPath), { recursive: true });
    await compileWasmNative({ cPath: nativeC, outPath: opts.outPath, sanitize: opts.sanitize ?? false });
    return {
      ok: true,
      binaryPath: opts.outPath,
      cPath: nativeC,
      backend: "wasm-native",
      ...irField,
      ...(lowered.narrowingAssert !== undefined ? { narrowingAssert: lowered.narrowingAssert } : {}),
      ...(lowered.narrowingOverlay !== undefined ? { narrowingOverlay: lowered.narrowingOverlay } : {}),
    };
  }
  return {
    ok: true,
    binaryPath: wasmPath,
    // The module IS the TU: one file, named twice.
    cPath: wasmPath,
    backend: "wasm",
    ...irField,
    ...(lowered.narrowingAssert !== undefined ? { narrowingAssert: lowered.narrowingAssert } : {}),
    ...(lowered.narrowingOverlay !== undefined ? { narrowingOverlay: lowered.narrowingOverlay } : {}),
  };
}

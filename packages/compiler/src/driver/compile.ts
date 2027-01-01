/* compile(): an executable build. */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { emitWasmModule, surveyWasmModule, WasmUnsupportedError } from "../backend/wasm/emitter.js";
import { EngineFormatError } from "../backend/wasm/engine.js";
import { compileWasmNative, NativeTargetUnportedError, nativeTargetOs, translateForNativeRunner } from "../backend/wasm-native.js";
import { Wasm2cHostImportError } from "../backend/wasm2c.js";
import { checkerPanicDiag, iceDiag, isCheckerPanic } from "../diagnostics/registry/process.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import { serializeModule } from "../ir/serialize.js";
import { validateModule } from "../ir/validate/module.js";
import type { LowerOptions, LowerResult } from "../frontend/lowering/lower-api.js";
import type { CompileOptions, CompileResult } from "./options.js";
import { runSteps, type Steps, wait } from "./build-steps.js";
import { backendRefusalDiag, INVALID_MODULE_KIND, invalidModuleDiag } from "./backend-refusals.js";
import { frontendOrGate } from "./frontend.js";
import { addedModuleRuns, addedOptions, type AddedLowerings, failsWhole, finishedNeverLoads, hasAdded, noteAdded, plainFirst, programSteps } from "./kept-defaults-build.js";
import { compileWasmLibrary } from "./compile-wasm-library.js";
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
  if (opts.library !== undefined) return compileWasmLibrary(entryPath, opts, opts.library);
  return runSteps(programSteps((added) => compileExecutable(entryPath, opts, added)));
}

/** The options of a build, and whether it is only asked about. */
export interface ExecutableOptions extends CompileOptions {
  /** For analyze(): everything is done for a `wasm` module but writing it, so
   * the build waits for nothing. */
  readonly asked?: AskedBuild;
}

/** What such a build tells beside its result. */
export interface AskedBuild {
  /** The options of the lowering whose module it built last: for a program
   * that builds, the one that gave it. */
  lowering: LowerOptions | null;
}

/** What the program lowers to, or why it has no lowering. `also`: options for
 * this lowering alone. */
function lowerExecutable(entryPath: string, opts: CompileOptions, added: AddedLowerings, also: LowerOptions = {}): { lowered: LowerResult; sourceTexts: Map<string, string> } | { refused: CompileResult } {
  const fe = frontendOrGate(entryPath, opts.npmStatic);
  if (!("preflight" in fe)) return { refused: { ok: false, diagnostics: [fe], sourceTexts: new Map() } };
  // The frontend (and its tsgo server) is released as soon as lowering
  // ends — clang and the link never hold it open.
  try {
    const fail = (diagnostics: ScrDiagnostic[]): { refused: CompileResult } => ({
      refused: { ok: false, diagnostics, sourceTexts: fe.sourceTexts() },
    });

    if (fe.preflight.length > 0) return fail(fe.preflight);

    let lowered: LowerResult;
    try {
      lowered = fe.lower({
        dynamic: opts.dynamic ?? false,
        ...addedOptions(added),
        ...(opts.narrowingAssert === true ? { narrowingAssert: true } : {}),
        ...(opts.narrowingOverlay === true ? { narrowingOverlay: true } : {}),
        ...also,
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
    return { lowered, sourceTexts: fe.sourceTexts() };
  } finally {
    fe.dispose();
  }
}

/** One build of the program, from its lowering on. */
export function* compileExecutable(entryPath: string, opts: ExecutableOptions, added: AddedLowerings): Steps<CompileResult> {
  if (opts.asked !== undefined) opts.asked.lowering = addedOptions(added);
  const answer = lowerExecutable(entryPath, opts, added);
  if ("refused" in answer) return answer.refused;
  const { lowered, sourceTexts } = answer;
  return yield* buildLowered(entryPath, opts, added, lowered, sourceTexts);
}

/** The same from what the program was lowered to. */
export function* buildLowered(entryPath: string, opts: ExecutableOptions, added: AddedLowerings, lowered: LowerResult, sourceTexts: Map<string, string>): Steps<CompileResult> {
  noteAdded(added, lowered, () => sourceTexts);
  if (lowered.module === null) return { ok: false, diagnostics: lowered.diagnostics, sourceTexts };
  // The one without its kept defaults first (plainFirst): a failure of that
  // one is none of the defaults', and goes on below as if there were none.
  const plain = plainFirst(lowered);
  if (plain !== null) added.defaults.crossed = false;
  const first = plain ?? lowered;
  let built = yield* buildExecutable(entryPath, opts, first, sourceTexts, added, plain === null);
  if (plain !== null && built.ok) {
    added.defaults.crossed = true;
    return yield* buildExecutable(entryPath, opts, lowered, sourceTexts, added);
  }
  // GH #870: a module refused with the generic functions its `any` slots
  // take is the program without them. One with the crossing of its ambient
  // unions, or with defaults kept, is not tried so: it goes back to the
  // program without that first.
  // Nor is one of lifts that came on together.
  if (built.ok || hasAdded(added) || failsWhole(added)) return built;
  const without = first.withoutGenericValues;
  if (without !== undefined) {
    if (opts.asked !== undefined) opts.asked.lowering = { ...opts.asked.lowering, ...WITHOUT_VALUES };
    const kept = first.lostDefaults === true ? yield* buildKeepingDefaults(entryPath, opts, without, added) : null;
    built = kept ?? (yield* buildExecutable(entryPath, opts, without, sourceTexts, added));
  }
  // A refused program that was lowered again and is refused here: refused
  // as it was the first time (LowerResult.refusedAs).
  return !built.ok && first.refusedAs !== undefined ? { ok: false, diagnostics: first.refusedAs, sourceTexts } : built;
}

/** The options that lower a program to the one without generic values. */
const WITHOUT_VALUES = { genericValues: false, ambientUnions: false } as const;

/** The build of `without`, the program without the generic functions its `any`
 * slots would take, with the defaults kept that it loses; null where they
 * cannot be, or where either of the two does not build. The frontend that made
 * `without` is gone, so the program is lowered again, and the lowering that
 * the kept defaults were compared with must be the same module. */
function* buildKeepingDefaults(entryPath: string, opts: ExecutableOptions, without: LowerResult, added: AddedLowerings): Steps<CompileResult | null> {
  try {
    const answer = lowerExecutable(entryPath, opts, added, WITHOUT_VALUES);
    if ("refused" in answer) return null;
    const { lowered, sourceTexts } = answer;
    const plain = lowered.withoutKeptDefaults?.module ?? null;
    if (plain === null || without.module === null || serializeModule(plain) !== serializeModule(without.module)) return null;
    if (!(yield* buildExecutable(entryPath, opts, without, sourceTexts, added, false)).ok) return null;
    added.defaults.crossed = true;
    const built = yield* buildExecutable(entryPath, opts, lowered, sourceTexts, added);
    return built.ok ? built : null;
  } catch {
    // Whatever it died of, the build of `without` alone answers.
    return null;
  } finally {
    added.defaults.crossed = false;
  }
}

/** The rest of the pipeline, over what the program lowered to. `link` false
 * only asks whether the module builds: everything is done but the C compiler's
 * part, and the result names the module. */
function* buildExecutable(entryPath: string, opts: ExecutableOptions, lowered: LowerResult, sourceTexts: Map<string, string>, added: AddedLowerings, link = true): Steps<CompileResult> {
  added.copyProof = lowered.copyProof;
  added.carryScan = lowered.carryScan;
  if (lowered.module === null) return { ok: false, diagnostics: lowered.diagnostics, sourceTexts };
  const validation = validateModule(lowered.module);
  if (validation.length > 0) return { ok: false, diagnostics: validation.map((v) => iceDiag(v.message, v.loc)), sourceTexts };

  if (opts.asked === undefined) yield* wait(mkdir(opts.outDir, { recursive: true }));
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
    yield* wait(writeFile(wasmIrPath, serializeModule(lowered.module)));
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
  if (!addedModuleRuns(added, bytes, !link)) {
    // What is built or refused in its place does not leave this one's IR.
    if (wasmIrPath !== undefined) yield* wait(rm(wasmIrPath));
    return { ok: false, diagnostics: [], sourceTexts };
  }
  if (opts.backend === "wasm") {
    if (finishedNeverLoads(added, bytes, !link)) {
      return { ok: false, diagnostics: [invalidModuleDiag(entryPath)], sourceTexts, wasmSurvey: [INVALID_MODULE_KIND], ...irField };
    }
    // One that is only asked about is not written. For analyze() none is, and
    // of a trial what takes its place may yet be refused, and a refusal writes
    // no module (one that an earlier build left at this path stays).
    if (!link || opts.asked !== undefined) return { ok: true, binaryPath: wasmPath, cPath: wasmPath, backend: "wasm", ...irField };
  }
  yield* wait(mkdir(dirname(wasmPath), { recursive: true }));
  yield* wait(writeFile(wasmPath, bytes));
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
    if (!link) return { ok: true, binaryPath: wasmPath, cPath: wasmPath, backend: "wasm-native", ...irField };
    const nativeC = join(opts.outDir, `${stem}.c`);
    yield* wait(writeFile(nativeC, c));
    yield* wait(mkdir(dirname(opts.outPath), { recursive: true }));
    yield* wait(compileWasmNative({ cPath: nativeC, outPath: opts.outPath, sanitize: opts.sanitize ?? false }));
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

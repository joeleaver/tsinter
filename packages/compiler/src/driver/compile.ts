/* compile(): an executable build. */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { CcCompileError } from "../backend/cc/options.js";
import { compileC } from "../backend/cc/compile.js";
import { emitModule } from "../backend/emission/emitter.js";
import { nativeRegexLiteralRefusal } from "../backend/regex-native.js";
import { emitLlvmModule, LlvmUnsupportedError } from "../backend/llvm/emitter.js";
import { emitWasmModule, surveyWasmModule, WasmUnsupportedError } from "../backend/wasm/emitter.js";
import { EngineFormatError } from "../backend/wasm/engine.js";
import { compileWasmNative, NativeTargetUnportedError, nativeTargetOs, translateForNativeRunner } from "../backend/wasm-native.js";
import { Wasm2cHostImportError } from "../backend/wasm2c.js";
import { checkerPanicDiag, iceDiag, isCheckerPanic } from "../diagnostics/registry/process.js";
import { ffiNativeBuildDiag } from "../diagnostics/registry/ffi.js";
import { type ScrDiagnostic } from "../diagnostics/registry/diagnostic.js";
import {
  moduleEmbedsBuiltin,
  moduleEmbedsCompressedNpm,
  moduleUsesAssert,
  moduleUsesCopying,
  moduleUsesDc,
  moduleUsesDgram,
  moduleUsesDynAsync,
  moduleUsesDynInvoke,
  moduleUsesEmitter,
  moduleUsesFetch,
  moduleUsesFsWatch,
  moduleUsesHttp2,
  moduleUsesHttpServer,
  moduleUsesIeee754,
  moduleUsesInspect,
  moduleUsesNet,
  moduleUsesNodeTest,
  moduleUsesProcessEvents,
  moduleUsesQs,
  moduleUsesRegex,
  moduleUsesSearchParams,
  moduleUsesStream,
  moduleUsesSymbol,
  moduleUsesTls,
  moduleUsesTlsCa,
  moduleUsesZlib,
} from "../ir/nodes.js";
import { serializeModule } from "../ir/serialize.js";
import { validateModule } from "../ir/validate/module.js";
import type { LowerResult } from "../frontend/lowering/lower-api.js";
import { loadFfiProfile, type FfiProfile } from "../ffi/profile.js";
import type { CompileOptions, CompileResult } from "./options.js";
import {
  backendRefusalDiag,
  legacyBigintRefusal,
  nativeRegexRefusalDiag,
  ffiNativeBuildDetail,
} from "./backend-refusals.js";
import { buildTargetPlatform } from "./target-platform.js";
import { frontendOrGate } from "./frontend.js";
import { compileWasmLibrary } from "./compile-wasm-library.js";

/** The whole pipeline: load → preflight → lower → validate → emit (the
 * WasmGC module; wasm-native translates it and links it with the runner). */
export async function compile(entryPath: string, options: CompileOptions): Promise<CompileResult> {
  // N4 (native): an unset backend is wasm-native, the native build; a
  // library build is the WasmGC library mode's, which emits for `wasm`.
  // c and llvm are reached only by an explicit pin (no CLI path does).
  const opts: CompileOptions = { ...options, backend: options.backend ?? (options.library !== undefined ? "wasm" : "wasm-native") };
  const wasmLane = opts.backend === "wasm" || opts.backend === "wasm-native" || opts.library !== undefined;
  if (opts.narrowingAssert === true && !wasmLane) {
    // Only the WasmGC emitter builds the checks (backend/wasm/emitter.ts).
    return {
      ok: false,
      diagnostics: [{ code: "SC3001", message: "narrowing assert mode runs on the WasmGC lanes only (pin --backend wasm or wasm-native) (narrowing-assert:lane)", loc: { file: entryPath, start: 0, end: 0 } }],
      sourceTexts: new Map(),
    };
  }
  if (opts.narrowingOverlay === true && !wasmLane) {
    // The reads the overlay puts back are checked, and only the WasmGC
    // emitter builds the checks.
    return {
      ok: false,
      diagnostics: [{ code: "SC3001", message: "the narrowing overlay runs on the WasmGC lanes only (pin --backend wasm or wasm-native) (narrowing-overlay:lane)", loc: { file: entryPath, start: 0, end: 0 } }],
      sourceTexts: new Map(),
    };
  }
  if (opts.library !== undefined) return compileWasmLibrary(entryPath, opts, opts.library);
  let ffi: FfiProfile | null = null;
  if (opts.ffiProfilePath !== undefined) {
    const loaded = loadFfiProfile(opts.ffiProfilePath);
    if (!loaded.ok) {
      return { ok: false, diagnostics: loaded.diagnostics, sourceTexts: new Map() };
    }
    ffi = loaded.profile;
  }
  const fe = frontendOrGate(entryPath, opts.npmStatic, opts.backend === "wasm" || opts.backend === "wasm-native");
  if (!("preflight" in fe)) return { ok: false, diagnostics: [fe], sourceTexts: new Map() };
  let lowered: LowerResult;
  let entryText: string;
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
        // The WasmGC tier compiles ONE module for every OS: it learns its
        // OS from the host at run time ("host" — SEMANTICS.md S118); the
        // C and LLVM lanes still compile for one target platform.
        targetPlatform: opts.backend === "wasm" || opts.backend === "wasm-native" ? "host" : buildTargetPlatform(),
        // The WasmGC tier's host supplies fetch (one `fetch` import,
        // SEMANTICS.md S098): the fetch slice lowers without --dynamic
        // there; the native lanes keep the requires-dynamic diagnostic.
        ...(opts.backend === "wasm" || opts.backend === "wasm-native" ? { hostFetch: true } : {}),
        // Unit U: the WasmGC lanes give every typed slot an undefined
        // (SEMANTICS.md S003/S006/S032 are retired there); the native
        // lanes keep trapping and their IR is unchanged.
        ...(opts.backend === "wasm" || opts.backend === "wasm-native" ? { undefSlots: true } : {}),
        // One dynamic world (dynamic-values design §4.1, Joe's ruling J1):
        // the WasmGC lanes lower any/unknown/object and JS residue as the
        // shared island value; the native lanes keep the checked-dynamic
        // world (SEMANTICS.md S014/S015/S016/S042, c/llvm only).
        ...(opts.backend === "wasm" || opts.backend === "wasm-native" ? { sharedDynamic: true } : {}),
        ...(opts.narrowingAssert === true ? { narrowingAssert: true } : {}),
        ...(opts.narrowingOverlay === true ? { narrowingOverlay: true } : {}),
        ...(ffi !== null ? { ffiImports: ffi.functions } : {}),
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
    if (lowered.module === null) return fail(lowered.diagnostics);

    const validation = validateModule(lowered.module);
    if (validation.length > 0) {
      return fail(validation.map((v) => iceDiag(v.message, v.loc)));
    }
    entryText = fe.entryText();
    sourceTexts = fe.sourceTexts();
  } finally {
    fe.dispose();
  }

  await mkdir(opts.outDir, { recursive: true });
  const stem = basename(entryPath).replace(/\.(ts|js|mjs|cjs)$/, "");

  // The WasmGC lanes (wasm-native, the default, and wasm) leave the
  // pipeline here: the artifact is a WebAssembly module (wasm-native then
  // translates and links it), and a refusal is SC3001, never a silent lane
  // change.
  if (opts.backend === "wasm" || opts.backend === "wasm-native") {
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

  // Legacy lanes (explicit backend c|llvm pins only, deleted at N4 PR3).
  // Both native backends hang off the same in-memory IrModule (never the JSON
  // dump); the LLVM backend's .ll takes the .c's seat on the exact clang
  // command line below — compileC accepts either. The llvm pin tries
  // LLVM first; a tier refusal retries ONLY the emit with the C backend
  // (the frontend ran once, the IR is backend-agnostic — nothing recompiles).
  // A regex literal the one regex compiler refuses refuses on the native
  // lanes too, by the wasm tier's key (SEMANTICS.md S102) — both native
  // backends, so it is checked once here, before either emits.
  const regexRefusal = nativeRegexLiteralRefusal(lowered.module!);
  if (regexRefusal !== null) {
    return { ok: false, diagnostics: [nativeRegexRefusalDiag(regexRefusal, entryPath)], sourceTexts };
  }
  const bigRefusal = legacyBigintRefusal(lowered.module!, entryPath);
  if (bigRefusal !== null) return { ok: false, diagnostics: [bigRefusal], sourceTexts };
  let cPath = join(opts.outDir, `${stem}.c`);
  let backend: "c" | "llvm" = "c";
  let llvmRefusal: string | undefined;
  if (opts.backend !== "c") {
    try {
      const ll = emitLlvmModule(lowered.module!);
      cPath = join(opts.outDir, `${stem}.ll`);
      await writeFile(cPath, ll);
      backend = "llvm";
    } catch (err) {
      if (!(err instanceof LlvmUnsupportedError)) throw err;
      // Explicit backend "llvm" keeps the fail-loudly contract (the
      // debugging/CI pin): SC3001, never a silent lane change.
      if (opts.backend === "llvm") {
        return { ok: false, diagnostics: [backendRefusalDiag(err, entryPath)], sourceTexts };
      }
      llvmRefusal = err.kind;
    }
  }
  if (backend === "c") {
    await writeFile(cPath, emitModule(lowered.module!, entryText));
  }
  // Kept-TU honesty: outDir persists across builds (the CLI's .scriptc/),
  // so a lane change would leave the PREVIOUS lane's TU beside the fresh
  // one — remove the loser so the surviving TU is always the one the
  // binary below was linked from.
  await rm(join(opts.outDir, `${stem}${backend === "llvm" ? ".c" : ".ll"}`), { force: true });

  let irPath: string | undefined;
  if (opts.emitIr) {
    irPath = join(opts.outDir, `${stem}.ir.json`);
    await writeFile(irPath, serializeModule(lowered.module));
  }

  await mkdir(dirname(opts.outPath), { recursive: true });
  try {
    await compileC({
      cPath,
      outPath: opts.outPath,
      sanitize: opts.sanitize ?? false,
      dynamic: opts.dynamic ?? false,
      // The link switch for scr_regex.c + libregexp: detected on the IR, so
      // regex-free programs keep the historical (pinned) command line.
      regex: moduleUsesRegex(lowered.module),
      // Array copying methods and the typed-array bridges live in one
      // optional TU, linked only when one of their IR intrinsics survives.
      copying: moduleUsesCopying(lowered.module),
      // The link switch for scr_fetch.c (the native bridge over scr_net +
      // scr_tls + scr_http's client parser + zlib — cc.ts implies those
      // units into the link): embedded npm code that references fetch gets
      // the bridge; everything else keeps its exact link line.
      fetch: moduleUsesFetch(lowered.module),
      // The island's node:http/https client bridge: embedded graphs that
      // import those builtins pull scr_net_island.c + the socket units.
      netIsland:
        moduleEmbedsBuiltin(lowered.module, "node:http") ||
        moduleEmbedsBuiltin(lowered.module, "node:https") ||
        moduleEmbedsBuiltin(lowered.module, "node:net") ||
        moduleEmbedsBuiltin(lowered.module, "node:tls"),
      // The link switch for scr_zlib.c + the vendored zlib: zlib.* libCalls on the IR,
      // node:zlib in the embedded graph, or COMPRESSED embedded module text
      // (emit-island.ts stores big npm sources as raw DEFLATE; the emitted
      // main installs scr_zlib_inflate_exact on the same predicate).
      zlib: moduleUsesZlib(lowered.module) || moduleEmbedsCompressedNpm(lowered.module),
      // The link switch for the object compiled from V8's ieee754.cc: a
      // Math transcendental on the IR (--dynamic builds always link it).
      ieee754: moduleUsesIeee754(lowered.module),
      // The link switch for scr_assert.c: assert.* libCalls on the IR (the
      // regex switch also pulls it — scr_regex.c calls the assert helpers).
      assert: moduleUsesAssert(lowered.module),
      // The link switch for scr_inspect.c: insp.* libCalls on the IR.
      inspect: moduleUsesInspect(lowered.module),
      // The link switch for scr_dyn_invoke.c: dynInvoke nodes or
      // dyn.defineProps libCalls on the IR.
      dynInvoke: moduleUsesDynInvoke(lowered.module),
      // The link switch for scr_dc.c: dc.* libCalls on the IR (the
      // diagnostics_channel registry and pub/sub).
      dc: moduleUsesDc(lowered.module),
      // The link switch for scr_async_dyn.c: the checked-dynamic async
      // surfaces (cc.ts also pulls it under the dynInvoke/dc gates).
      dynAsync: moduleUsesDynAsync(lowered.module),
      // The link switch for scr_events.c: process signal/exit listeners and
      // the stdin event surface on the IR.
      events: moduleUsesProcessEvents(lowered.module),
      // The link switch for scr_events_emitter.c: the node:events
      // EventEmitter surface on the IR (emitter.* libCalls or the
      // %EventEmitter class def).
      emitter: moduleUsesEmitter(lowered.module),
      // The link switch for scr_symbol.c: sym.* libCalls or a symbol-kind
      // type anywhere on the IR.
      symbol: moduleUsesSymbol(lowered.module),
      // The link switch for scr_url_params.c: sp.* libCalls, the
      // url.searchParams getter, or a searchParams-kind type on the IR.
      searchParams: moduleUsesSearchParams(lowered.module),
      // The link switch for scr_qs.c: the qs.* libCalls that live there
      // (parse/stringify/unescape; escape rides the always-linked encoder).
      qs: moduleUsesQs(lowered.module),
      // The link switch for scr_stream.c: the node:stream class surface on
      // the IR (stream libCalls or the %Readable-family class defs).
      stream: moduleUsesStream(lowered.module),
      // The link switch for scr_net.c: net.* (or http.* — http rides on
      // net) libCalls on the IR.
      net: moduleUsesNet(lowered.module),
      // The link switch for scr_http.c: http.* libCalls on the IR.
      http: moduleUsesHttpServer(lowered.module),
      http2: moduleUsesHttp2(lowered.module),
      // The link switch for scr_dgram.c: dgram.* or dns.* libCalls on the IR.
      dgram: moduleUsesDgram(lowered.module),
      // The link switch for scr_watch.c: fs.watch/watcher.* libCalls on the IR.
      watch: moduleUsesFsWatch(lowered.module),
      // The link switch for scr_test.c: test.* libCalls on the IR.
      nodeTest: moduleUsesNodeTest(lowered.module),
      // The link switch for scr_tls.c + the vendored mbedTLS archive:
      // tls.* or https.* libCalls on the IR.
      tls: moduleUsesTls(lowered.module),
      // The link switch for scr_tls_ca.c (the CA-store introspection unit
      // — plain PEM bookkeeping, no mbedTLS): tlsca.* libCalls on the IR.
      // cc.ts also compiles it under the tls gate (scr_tls.c consults the
      // unit's default-set override for its trust anchors).
      tlsCa: moduleUsesTlsCa(lowered.module),
      ...(ffi !== null
        ? {
            linkInputs: ffi.libraries,
            systemLibraries: ffi.systemLibraries,
          }
        : {}),
    });
  } catch (err) {
    if (ffi !== null && err instanceof CcCompileError) {
      return {
        ok: false,
        diagnostics: [
          ffiNativeBuildDiag(
            ffiNativeBuildDetail(err),
            opts.ffiProfilePath ?? entryPath,
          ),
        ],
        sourceTexts,
      };
    }
    throw err;
  }
  return {
    ok: true,
    binaryPath: opts.outPath,
    cPath,
    backend,
    ...(irPath !== undefined ? { irPath } : {}),
    ...(llvmRefusal !== undefined ? { llvmRefusal } : {}),
  };
}

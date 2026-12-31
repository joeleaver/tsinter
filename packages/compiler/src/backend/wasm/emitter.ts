/* STAGE D P3 SCOPE NOTE (worktree stage-d-p3, base f1f7c12): node:assert +
 * board #75 (listeners()/rawListeners() narrower-arity adapters). Named
 * claims: tests/corpus/1677-emitter-listeners.ts, 1680-assert-bytes.ts,
 * 1681-assert-funcs.ts.
 *
 * IR → WebAssembly (WasmGC). The wasm backend consumes the SAME in-memory
 * IrModule the C and LLVM backends do (never the JSON dump) and produces a
 * binary module — bytes, not text, and not a translation unit: nothing on
 * this lane reaches clang. A .wasm has no scr_* runtime linked beside it
 * and no C ABI to conform to; the runtime surface the other two backends
 * call into becomes, over time, either emitted GC code or a host import
 * (abi.ts is the import contract — one `write` for console output today).
 *
 * ONE WALK, two sinks. `emitWasmModule` and `surveyWasmModule` run the
 * SAME emitting walk; they differ only in what `refuse` does with a
 * construct outside the tier. The emit sink THROWS at the first one —
 * the compiler contract: never partial, never guessed code. The survey
 * sink RECORDS and returns, and the walk keeps going so it can name every
 * construct the program needs: a refused expression stands in as one
 * `unreachable` (stack-polymorphic, so surrounding emission stays
 * type-consistent) with its operands unwalked — an expression's operands
 * stay unreachable work until the expression's own kind lands — and a
 * refused statement emits nothing but still descends into nested BODIES.
 * The bytes a survey walk produces are garbage by construction and are
 * never assembled; only the emit sink's walk reaches `ModuleBuilder.emit`.
 * Sharing the dispatch is what keeps the two honest: a kind the emit path
 * refuses is definitionally in the survey, which the harness asserts on
 * every refused corpus program.
 *
 * REFUSAL AT USE, NOT AT DECLARATION. The IR's declaration sections
 * (records, unions, classes, globals) are deliberately NOT
 * gated: every module carries the five synthesized runtime error classes
 * (%Error, %TypeError, %RangeError, %SyntaxError, %DOMException) and a
 * per-file `%loaded` global whether the program mentions them or not, so
 * gating on their PRESENCE refuses every program for something it never
 * uses. Declarations become wasm artifacts lazily, at first use: a module
 * global gets its wasm slot when a varRef/assign first names it (and its
 * TYPE is gated right there); a declaration nothing reaches emits nothing
 * and is not work. Function signatures are the one exception with a
 * twist: every function must land in the type section, so its signature
 * and locals ARE gated — but only AFTER its body walk, so the census
 * stays dominated by the body constructs that are the real work items,
 * and the placeholder types the pre-pass uses for unmappable signatures
 * can never survive into emitted bytes (the post-body gate refuses before
 * `emit()` can run). The two whole-module emission modes have no use site
 * to refuse at and so are still gated up front.
 *
 * The switches over IrStmt/IrExpr list EVERY member with an exhaustive
 * `never` default (docs/ir.md's rule): a new IR kind breaks this build
 * loudly instead of silently falling into a generic refusal. As kinds are
 * implemented they move out of the grouped refusal arms into their own
 * case — the diff for one increment stays local, and the grouped arms
 * shrink to exactly the work that remains. */
import type {
  IrModule,
  SrcLoc,
} from "../../ir/nodes.js";
import { clearIcStats } from "./ic-stats.js";
import { setFlatCrossing } from "./stringsb/flat.js";
import { resetZeroTailTypes, setCanonNaNFunc, setCharsType, setTrapHook } from "./codeb/state.js";
import { ModuleBuilder } from "./module.js";
import { lowerResumableFunctions, type Refuse } from "./statemachine.js";
import { resolveGivenPromises } from "./given-promises.js";
import { addPresence } from "../shared/missing/add-presence.js";
import { checkNoPresence, checkPresence } from "../shared/missing/check.js";
import type { WModule } from "./smb/wir.js";
import { WasmUnsupportedError } from "./unsupported.js";
import type { I32Plan, Range } from "./i32.js";
import type { SureNumbers } from "./sure-numbers.js";
import { inlineArrayCallbacks } from "./inline-hof.js";
import { fillUnassignedUnions, isResumable } from "./unassigned-unions.js";
import type {
  FnState,
} from "./assembler/state.js";
import { installPart } from "../../partial-class/install-part.js";
import { radixIntPart } from "./assembler/coerce/radix-int.js";
import { radixScanPart } from "./assembler/coerce/radix-scan.js";
import { decimalScanPart } from "./assembler/coerce/decimal-scan.js";
import { toNumberPart } from "./assembler/coerce/to-number.js";
import { libFailurePart } from "./assembler/library/failure.js";
import { libBoundaryPart } from "./assembler/library/boundary.js";
import { libMemoryPart } from "./assembler/library/memory.js";
import { libHeapPart } from "./assembler/library/heap.js";
import { libRunPart } from "./assembler/library/run.js";
import { mathRandomPart } from "./assembler/scalar/math-random.js";
import { outputStagingPart } from "./assembler/output/staging.js";
import { numberToStringPart } from "./assembler/scalar/number-to-string.js";
import { intlNumberFormatPart } from "./assembler/scalar/intl-number-format.js";
import { toInt32FmodPart } from "./assembler/scalar/to-int32-fmod.js";
import { mathPart } from "./assembler/scalar/math.js";
import { hypotArrPart } from "./assembler/scalar/hypot-arr.js";
import { powPart } from "./assembler/scalar/pow.js";
import { scalarStringsPart } from "./assembler/scalar/strings.js";
import { promiseAwaitedPart } from "./assembler/promise/awaited.js";
import { fsPromisesPart } from "./assembler/promise/fs-promises.js";
import { promiseConstructorPart } from "./assembler/promise/constructor.js";
import { promiseTypedAdoptPart } from "./assembler/promise/typed-adopt.js";
import { promiseAllPart } from "./assembler/promise/all.js";
import { promiseRacePart } from "./assembler/promise/race.js";
import { promiseThenBridgePart } from "./assembler/promise/then-bridge.js";
import { promiseDynViewPart } from "./assembler/promise/dyn-view.js";
import { promiseDynAdoptPart } from "./assembler/promise/dyn-adopt.js";
import { promiseDynThenPart } from "./assembler/promise/dyn-then.js";
import { promiseIslandBridgePart } from "./assembler/promise/island-bridge.js";
import { assertLibCallPart } from "./assembler/assert/lib-call.js";
import { assertScalarEqPart } from "./assembler/assert/scalar-eq.js";
import { assertEqFailPart } from "./assembler/assert/eq-fail.js";
import { assertDynEqFailPart } from "./assembler/assert/dyn-eq-fail.js";
import { assertThrowsPart } from "./assembler/assert/throws.js";
import { assertShapeEndPart } from "./assembler/assert/shape-end.js";
import { assertIfErrorPart } from "./assembler/assert/if-error.js";
import { assertDynPart } from "./assembler/assert/dyn.js";
import { assertRegexPart } from "./assembler/assert/regex.js";
import { assertDeepEqualMemoPart } from "./assembler/assert/deep-equal-memo.js";
import { libcallTailPart } from "./assembler/libcall-node/tail.js";
import { libcallBufferPart } from "./assembler/libcall-node/buffer.js";
import { libcallQuerystringPart } from "./assembler/libcall-node/querystring.js";
import { libcallUrlPart } from "./assembler/libcall-node/url.js";
import { libcallEventsPart } from "./assembler/libcall-node/events-lib-call.js";
import { libcallEventsMaxListenersPart } from "./assembler/libcall-node/events-max-listeners.js";
import { libcallEventsDynPart } from "./assembler/libcall-node/events-dyn.js";
import { libcallStreamPart } from "./assembler/libcall-node/stream-lib-call.js";
import { libcallStreamIoPart } from "./assembler/libcall-node/stream-io.js";
import { libcallStreamFlowPart } from "./assembler/libcall-node/stream-flow.js";
import { libcallTimersPart } from "./assembler/libcall-node/timers.js";
import { libcallDiagnosticsChannelPart } from "./assembler/libcall-node/diagnostics-channel.js";
import { keysHashEqPart } from "./assembler/keys/hash-eq.js";
import { promiseSettleCheckPart } from "./assembler/promise/settle-check.js";
import { promiseVoidResolvePart } from "./assembler/promise/void-resolve.js";
import { copyOriginPart } from "./assembler/record/copy-origin.js";
import { typedIntegrityPart } from "./assembler/integrity/typed-integrity.js";
import { typedContainersPart } from "./assembler/integrity/typed-containers.js";
import { extrasPart } from "./assembler/extras/extras.js";
import { recordAttrKeysPart } from "./assembler/extras/attr-keys.js";
import { keysDynUnionPart } from "./assembler/keys/dyn-union.js";
import { keysMapInfoPart } from "./assembler/keys/map-info.js";
import { opsIntegerPart } from "./assembler/ops/integer.js";
import { opsBinaryPart } from "./assembler/ops/binary.js";
import { opsMapSetPart } from "./assembler/ops/map-set.js";
import { opsArrayPart } from "./assembler/ops/array.js";
import { undefSlotUndefPart } from "./assembler/undef/slot-undef.js";
import { netHostHooksPart } from "./assembler/net/host-hooks.js";
import { netListenersPart } from "./assembler/net/listeners.js";
import { netLibCallPart } from "./assembler/net/lib-call.js";
import { netDynValuesPart } from "./assembler/net/dyn-values.js";
import { netDynInvokePart } from "./assembler/net/dyn-invoke.js";
import { netTlsPart } from "./assembler/net/tls.js";
import { netDgramPart } from "./assembler/net/dgram.js";
import { httpListenersPart } from "./assembler/http/listeners.js";
import { httpLibCallPart } from "./assembler/http/lib-call.js";
import { httpDynHelpersPart } from "./assembler/http/dyn-helpers.js";
import { httpDynHandlePart } from "./assembler/http/dyn-handle.js";
import { processOutputStreamsPart } from "./assembler/process/output-streams.js";
import { processKillPart } from "./assembler/process/kill.js";
import { processEmitWarningPart } from "./assembler/process/emit-warning.js";
import { processWarningReportPart } from "./assembler/process/warning-report.js";
import { stringsPooledLiteralsPart } from "./assembler/strings/pooled-literals.js";
import { dynWalkerKitPart } from "./assembler/dyn/walker-kit.js";
import { dynFromPart } from "./assembler/dyn/from.js";
import { dynMatchPart } from "./assembler/dyn/match.js";
import { dynFitsPart } from "./assembler/dyn/fits.js";
import { dynCheckPart } from "./assembler/dyn/check.js";
import { dynEnvRecordPart } from "./assembler/dyn/env-record.js";
import { dynFnBoundaryPart } from "./assembler/dyn/fn-boundary.js";
import { newResultsPart } from "./assembler/dyn/new-results.js";
import { dynMisfitPart } from "./assembler/dyn/misfit.js";
import { viewRequestPart } from "./assembler/dyn/view-request.js";
import { dynCoercePart } from "./assembler/dyn/coerce.js";
import { dynPropIcPart } from "./assembler/dyn/prop-ic.js";
import { dynGlobalReadPart } from "./assembler/dyn/global-read.js";
import { streamInitDynPart } from "./assembler/stream/init-dyn.js";
import { errorsSetCellPart } from "./assembler/errors/set-cell.js";
import { errorsFenceFatalPart } from "./assembler/errors/fence-fatal.js";
import { presentPart } from "./assembler/undef/present.js";
import { undefReceiverThrowsPart } from "./assembler/undef/receiver-throws.js";
import { errorsKindPart } from "./assembler/errors/kind.js";
import { errorsUncaughtPart } from "./assembler/errors/uncaught.js";
import { errorsInspectHeadsPart } from "./assembler/errors/inspect-heads.js";
import { errorsSysErrorPart } from "./assembler/errors/sys-error.js";
import { errorsDomexceptionPart } from "./assembler/errors/domexception.js";
import { errorsThrowPart } from "./assembler/errors/throw.js";
import { errorsThrownLiftPart } from "./assembler/errors/thrown-lift.js";
import { errorsPlainErrorPart } from "./assembler/errors/plain-error.js";
import { jsonWritePart } from "./assembler/json/write.js";
import { structuredCloneValidatePart } from "./assembler/structured-clone/validate.js";
import { structuredClonePart } from "./assembler/structured-clone/clone.js";
import { islandShimsPart } from "./assembler/island/shims.js";
import { islandEnginePart } from "./assembler/island/engine.js";
import { islandSitesPart } from "./assembler/island/sites.js";
import { streamReadThunksPart } from "./assembler/stream/read-thunks.js";
import { streamDoneClosPart } from "./assembler/stream/done-clos.js";
import { streamWriteThunksPart } from "./assembler/stream/write-thunks.js";
import { opsBigintLibcallPart } from "./assembler/ops/bigint-libcall.js";
import { opsDynOperatorsPart } from "./assembler/ops/dyn-operators.js";
import { recordLayoutPart } from "./assembler/record/layout.js";
import { LackingKeys, recordLackingPart } from "./assembler/record/lacking.js";
import { recordAllocStruct } from "./assembler/record/fields.js";
import { markKeyCopies } from "./key-copies.js";
import { shapesThatCanLackKey } from "./missing-key-shapes.js";
import { tupleOpenPart } from "./assembler/record/tuple-open.js";
import { tupleViewsPart } from "./assembler/record/tuple-views.js";
import { tupleRegionsPart } from "./assembler/record/tuple-regions.js";
import { recordKeyWalkPart } from "./assembler/record/key-walk.js";
import { recordKeyedAccessPart } from "./assembler/record/keyed-access.js";
import { exprCorePart } from "./assembler/expr/core.js";
import { exprCollectionsPart } from "./assembler/expr/collections.js";
import { exprUnionsPart } from "./assembler/expr/unions.js";
import { exprChainsAsyncPart } from "./assembler/expr/chains-async.js";
import { exprCaughtBoundaryPart } from "./assembler/expr/caught-boundary.js";
import { exprDynOpsPart } from "./assembler/expr/dyn-ops.js";
import { exprDynFieldsPart } from "./assembler/expr/dyn-fields.js";
import { exprClassesPart } from "./assembler/expr/classes.js";
import { exprBytesPart } from "./assembler/expr/bytes.js";
import { exprGeneratorsRegexPart } from "./assembler/expr/generators-regex.js";
import { exprTemplatesMarshalPart } from "./assembler/expr/templates-marshal.js";
import { exprJsExitUndefPart } from "./assembler/expr/js-exit-undef.js";
import { streamSimplexCtorPart } from "./assembler/stream/simplex-ctor.js";
import { streamDuplexCtorPart } from "./assembler/stream/duplex-ctor.js";
import { promiseMicrotaskPart } from "./assembler/promise/microtask.js";
import { promisePayloadPart } from "./assembler/promise/payload.js";
import { processChdirErrorPart } from "./assembler/process/chdir-error.js";
import { processChildAdaptersPart } from "./assembler/process/child-adapters.js";
import { processHostFuncsPart } from "./assembler/process/host-funcs.js";
import { stringsSubstitutionPart } from "./assembler/strings/substitution.js";
import { stringsRegexPart } from "./assembler/strings/regex.js";
import { stringsWindowShadowsPart } from "./assembler/strings/window-shadows.js";
import { objmodelLibCallPart } from "./assembler/objmodel/lib-call.js";
import { objmodelBuiltinValuesPart } from "./assembler/objmodel/builtin-values.js";
import { objmodelConstructorReadPart } from "./assembler/objmodel/constructor-read.js";
import { loopCheckpointPart } from "./assembler/loop/checkpoint.js";
import { loopExitStatusPart } from "./assembler/loop/exit-status.js";
import { libcallNodePathArgsPart } from "./assembler/libcall-node/path-args.js";
import { libcallNodeCryptoZlibPart } from "./assembler/libcall-node/crypto-zlib.js";
import { outputConsolePart } from "./assembler/output/console.js";
import { fnEvalPatternsPart } from "./assembler/fn-eval/patterns.js";
import { fnEvalValuesPart } from "./assembler/fn-eval/values.js";
import { dynViewClassPart } from "./assembler/dyn/view-class.js";
import { dynViewTextPart } from "./assembler/dyn/view-text.js";
import { genValuesPart } from "./assembler/gen/values.js";
import { closuresListenerIdentityPart } from "./assembler/closures/listener-identity.js";
import { libCallIslandInspectPart } from "./assembler/expr/libcall/island-inspect.js";
import { libCallDynPart } from "./assembler/expr/libcall/dyn.js";
import { libCallErrorsRegexPart } from "./assembler/expr/libcall/errors-regex.js";
import { libCallMathStringPart } from "./assembler/expr/libcall/math-string.js";
import { libCallDateBuffersProcessPart } from "./assembler/expr/libcall/date-buffers-process.js";
import { libCallPathHostPart } from "./assembler/expr/libcall/path-host.js";
import { libCallProcessPart } from "./assembler/expr/libcall/process.js";
import { libCallFsSyncPart } from "./assembler/expr/libcall/fs-sync.js";
import { libCallChildProcessPart } from "./assembler/expr/libcall/child-process.js";
import { libCallFsStatIoPart } from "./assembler/expr/libcall/fs-stat-io.js";
import { libCallOsPart } from "./assembler/expr/libcall/os.js";
import { libCallFsPromisesEventsPart } from "./assembler/expr/libcall/fs-promises-events.js";
import { jsOpValuesPart } from "./assembler/expr/jsop/values.js";
import { jsOpCallMethodPart } from "./assembler/expr/jsop/call-method.js";
import { jsOpCallsPart } from "./assembler/expr/jsop/calls.js";
import { stmtControlPart } from "./assembler/stmt/control.js";
import { stmtStoresThrowPart } from "./assembler/stmt/stores-throw.js";
import { stmtSeamsPart } from "./assembler/stmt/seams.js";
import { stmtDispatchPart } from "./assembler/stmt/dispatch.js";
import { moduleRunPart } from "./assembler/module/run.js";
import { errorsExceptionsPart } from "./assembler/errors/exceptions.js";
import { errorsRuntimeCallsPart } from "./assembler/errors/runtime-calls.js";
import { stringsValuesPart } from "./assembler/strings/values.js";
import { closuresTypesPart } from "./assembler/closures/types.js";
import { islandEngineLinkPart } from "./assembler/island/engine-link.js";
import { processEnvPerfPart } from "./assembler/process/env-perf.js";
import { unionsArmsPart } from "./assembler/unions/arms.js";
import { classesLayoutPart } from "./assembler/classes/layout.js";
import { typesMapTypePart } from "./assembler/types/map-type.js";
import { typesContainersPart } from "./assembler/types/containers.js";
import { walkFunctionPart } from "./assembler/walk/function.js";
import { walkControlPart } from "./assembler/walk/control.js";
import { walkBindingsPart } from "./assembler/walk/bindings.js";
import { walkExprEntryPart } from "./assembler/walk/expr-entry.js";
import { buildersValuesPart } from "./assembler/builders/values.js";
import { buildersAsyncPart } from "./assembler/builders/async.js";
import { buildersDynPart } from "./assembler/builders/dyn.js";
import { buildersTextPart } from "./assembler/builders/text.js";
import { buildersHostPart } from "./assembler/builders/host.js";
import { buildersNetPart } from "./assembler/builders/net.js";
import { exprDispatchPart } from "./assembler/expr/dispatch.js";
import { AssemblerHelperState } from "./assembler/fields/helpers.js";
import { initAssembler, type EmissionGuess } from "./assembler/init.js";
import { gatesOf } from "./assembler/init-gates.js";

export { WasmUnsupportedError } from "./unsupported.js";

/** The program's source texts while a module is emitted (emitWasmModule's
 * `sourceTexts`): what a backend-built fence reads its line from. */
let fenceSourceTexts: ReadonlyMap<string, string> | null = null;

export function emitWasmModule(mod: IrModule, sourceTexts?: ReadonlyMap<string, string>): Uint8Array {
  // The resumable lowering shares the sink: a function it declines names
  // itself in the same census the walk feeds, and on this path throws out
  // of the pass exactly like a construct the walk refuses would.
  const refuse: Refuse = (kind, loc) => {
    throw new WasmUnsupportedError(kind, loc);
  };
  fenceSourceTexts = sourceTexts ?? null;
  // Whether a dynamic value can be a byte array, and whether byte arrays
  // carry their class, is known only once the module is built
  // (dynb/bytes-dyn.ts, codeb/bytes-marks.ts), as is whether a message reads
  // the marks of class fields (dyn/message-marks.ts), and so are the shapes
  // whose records can lack a key (record/lacking.ts): where a first guess was
  // wrong and mattered, it is built again. A `true` that came from a build
  // stands: the code it adds takes no maker away.
  const guess: EmissionGuess = { bytesDyn: null, marks: null, messageMarks: null, lacking: [] };
  try {
    for (;;) {
      const asm = assemble(mod, refuse, guess);
      const { bytesDyn, messageMarks, bytesB: { marks } } = asm;
      const again = { bytesDyn: bytesDyn.misjudged && guess.bytesDyn !== true, marks: marks.misjudged && guess.marks !== true };
      const lacking = asm.lacking.misjudged((id) => {
        const info = asm.recordInfos.get(id);
        return info == null ? null : recordAllocStruct(info);
      });
      if (!again.bytesDyn && !again.marks && !messageMarks.misjudged && lacking.length === 0) return asm.finish();
      if (again.bytesDyn) guess.bytesDyn = bytesDyn.made;
      if (again.marks) guess.marks = marks.needed;
      if (messageMarks.misjudged) guess.messageMarks = true;
      guess.lacking = [...guess.lacking, ...lacking];
      resetEmission();
    }
  } finally {
    fenceSourceTexts = null;
    resetEmission();
  }
}

function newAssembler(given: IrModule, refuse: Refuse, guess: EmissionGuess): Assembler {
  // The copies of keys first, while each still stands in its literal.
  const shapes = given.undefSlots === true ? shapesThatCanLackKey(given, guess.lacking) : new Set<string>();
  const copiedFrom = new Set<string>();
  const mod = given.undefSlots === true ? markKeyCopies(given, shapes, copiedFrom) : given;
  // An async function or generator is given its unions' undefined before it is
  // taken apart, any other once inlining has settled which locals are boxed.
  // An inlined callback's copies come with theirs, so that every function they
  // land in has it.
  // The missing-value checks come first: everything after sees them as
  // operands like any other. A module lowered without them gets none.
  const checked = mod.uncheckedMissing === true ? mod : addPresence(mod);
  if (mod.uncheckedMissing === true) checkNoPresence(mod);
  else checkPresence(checked);
  const resumed = lowerResumableFunctions(fillUnassignedUnions(resolveGivenPromises(checked), isResumable), refuse);
  const plain = new Set(mod.functions.filter((fn) => !isResumable(fn)).map((fn) => fn.name));
  const fillPlain = (m: WModule): WModule => fillUnassignedUnions(m, (fn) => plain.has(fn.name));
  const asm = new Assembler(fillPlain(inlineArrayCallbacks(resumed, fillPlain(resumed))), refuse, guess);
  asm.lacking = new LackingKeys(shapes, copiedFrom);
  return asm;
}

function assemble(mod: IrModule, refuse: Refuse, guess: EmissionGuess): Assembler {
  const asm = newAssembler(mod, refuse, guess);
  asm.run();
  return asm;
}

/** Clears the module-level settings one emission installs. */
function resetEmission(): void {
  setTrapHook(null);
  clearIcStats();
  setCanonNaNFunc(null);
  setFlatCrossing(null);
  setCharsType(null);
  resetZeroTailTypes();
}

/** The gates (init-gates.ts) that are on in an emission of `mod`, the host
 * functions it imports among them (without a library's boundary, whose imports are its
 * driver's to judge). */
export function emissionGates(mod: IrModule): Set<string> {
  const program = { ...mod };
  delete program.wasmLib;
  try {
    return gatesOf(newAssembler(program, () => {}, { bytesDyn: null, marks: null, messageMarks: null, lacking: [] }));
  } finally {
    resetEmission();
  }
}

/** What an emission of `mod` decides beside its functions' own code, as one
 * text; null where it refuses the module. It holds the gates, the types with a
 * slot for something (init-gates.ts NOT_GATES), the functions that may throw,
 * the calls left in each function once promises were resolved, callbacks
 * inlined and resumable functions split, and how often each function tests for
 * a pending exception. That last is counted while the module is emitted, which
 * a library's is not here: its exports and imports are made after the
 * lowering. The other four hold for a library too. */
export function emissionChoices(mod: IrModule, library: boolean): string | null {
  const refuse: Refuse = (kind, loc) => {
    throw new WasmUnsupportedError(kind, loc);
  };
  try {
    const asm = newAssembler(mod, refuse, { bytesDyn: null, marks: null, messageMarks: null, lacking: [] });
    if (!library) asm.run();
    const calls = asm.mod.functions.map((f) => [f.name, countCalls(f.body)]);
    return JSON.stringify(
      [gatesOf(asm), asm.integrityLive, asm.extrasLive, asm.copyOriginLive, asm.mayThrow, asm.mayThrowMethods, asm.bytesDyn.made, asm.bytesB.marks.needed, asm.messageMarks.read, calls, asm.pendingChecks],
      (_key, v: unknown) => (v instanceof Set || v instanceof Map ? [...(v as Iterable<unknown>)].map((e) => JSON.stringify(e)).sort() : v),
    );
  } catch (e) {
    if (e instanceof WasmUnsupportedError) return null;
    throw e;
  } finally {
    resetEmission();
  }
}

/** The calls and constructions in `v`, of every kind. */
function countCalls(v: unknown): number {
  if (v === null || typeof v !== "object") return 0;
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + countCalls(x), 0);
  let n = "kind" in v && /call|new|invoke|intrinsic/i.test(String(v.kind)) ? 1 : 0;
  for (const [key, x] of Object.entries(v)) if (key !== "loc" && key !== "type") n += countCalls(x);
  return n;
}

/** Every distinct construct this module needs from the wasm backend, in
 * first-encountered order — the work queue behind one program. Nothing
 * throws and nothing is assembled: this answers "what would it take to
 * compile this?", not "does it compile?". */
export function surveyWasmModule(mod: IrModule): string[] {
  const seen = new Set<string>();
  const refuse: Refuse = (kind) => {
    seen.add(kind);
  };
  try {
    assemble(mod, refuse, { bytesDyn: null, marks: null, messageMarks: null, lacking: [] });
  } finally {
    resetEmission();
  }
  return [...seen];
}

/* ── the assembler: one walk, both sinks ───────────────────────────────── */

export class Assembler extends AssemblerHelperState {
  readonly mb = new ModuleBuilder();
  /** Perf unit P1: integer lowering's plan (i32.ts). */
  i32Plan: I32Plan = { locals: new Map(), globals: new Map(), guardedSteps: new Set() };
  /** sure-numbers.ts's plan, made at the first float store that asks. */
  sureNumbers: SureNumbers | null = null;
  /** The same of isQuietNumber, made at the first negation that asks. */
  quietNumbers: SureNumbers | null = null;
  /** How many times each function tests for a pending exception after a call
   * (emitPendingCheck), for emissionChoices. */
  readonly pendingChecks = new Map<string, number>();
  libRandomFunc: number | null = null;
  libWriteFunc: number | null = null;
  fn!: FnState;

  constructor(
    readonly mod: WModule,
    readonly refuse: Refuse,
    guess: EmissionGuess,
  ) {
    super();
    initAssembler(this, mod, guess);
  }

  readonly i32Lookup = (id: string): Range | null => this.fn.i32Locals.get(id) ?? this.i32Plan.globals.get(id) ?? null;

  /** ` at <file>:<line>` for a fence's code tag, the form the frontend's
   * located fences carry (lowerer.ts locateRuntimeFences), from the
   * frontend's source texts (emitWasmModule's `sourceTexts`); "" without
   * them. */
  fenceSiteTag(loc: SrcLoc | undefined): string {
    if (loc === undefined) return "";
    const text = fenceSourceTexts?.get(loc.file);
    if (text === undefined) return "";
    let line = 1;
    for (let i = 0; i < loc.start && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
    return ` at ${loc.file}:${line}`;
  }
}

/* Assembler's methods that live in part files (partial-class/install-part.ts). */
installPart(Assembler, radixIntPart);
installPart(Assembler, radixScanPart);
installPart(Assembler, decimalScanPart);
installPart(Assembler, toNumberPart);
installPart(Assembler, libFailurePart);
installPart(Assembler, libBoundaryPart);
installPart(Assembler, libMemoryPart);
installPart(Assembler, libHeapPart);
installPart(Assembler, libRunPart);
installPart(Assembler, mathRandomPart);
installPart(Assembler, outputStagingPart);
installPart(Assembler, numberToStringPart);
installPart(Assembler, intlNumberFormatPart);
installPart(Assembler, toInt32FmodPart);
installPart(Assembler, mathPart);
installPart(Assembler, hypotArrPart);
installPart(Assembler, powPart);
installPart(Assembler, scalarStringsPart);
installPart(Assembler, promiseAwaitedPart);
installPart(Assembler, fsPromisesPart);
installPart(Assembler, promiseConstructorPart);
installPart(Assembler, promiseTypedAdoptPart);
installPart(Assembler, promiseAllPart);
installPart(Assembler, promiseRacePart);
installPart(Assembler, promiseThenBridgePart);
installPart(Assembler, promiseDynViewPart);
installPart(Assembler, promiseDynAdoptPart);
installPart(Assembler, promiseDynThenPart);
installPart(Assembler, promiseIslandBridgePart);
installPart(Assembler, assertLibCallPart);
installPart(Assembler, assertScalarEqPart);
installPart(Assembler, assertEqFailPart);
installPart(Assembler, assertDynEqFailPart);
installPart(Assembler, assertThrowsPart);
installPart(Assembler, assertShapeEndPart);
installPart(Assembler, assertIfErrorPart);
installPart(Assembler, assertDynPart);
installPart(Assembler, assertRegexPart);
installPart(Assembler, assertDeepEqualMemoPart);
installPart(Assembler, libcallTailPart);
installPart(Assembler, libcallBufferPart);
installPart(Assembler, libcallQuerystringPart);
installPart(Assembler, libcallUrlPart);
installPart(Assembler, libcallEventsPart);
installPart(Assembler, libcallEventsMaxListenersPart);
installPart(Assembler, libcallEventsDynPart);
installPart(Assembler, libcallStreamPart);
installPart(Assembler, libcallStreamIoPart);
installPart(Assembler, libcallStreamFlowPart);
installPart(Assembler, libcallTimersPart);
installPart(Assembler, libcallDiagnosticsChannelPart);
installPart(Assembler, keysHashEqPart);
installPart(Assembler, typedIntegrityPart);
installPart(Assembler, copyOriginPart);
installPart(Assembler, promiseSettleCheckPart);
installPart(Assembler, promiseVoidResolvePart);
installPart(Assembler, extrasPart);
installPart(Assembler, recordAttrKeysPart);
installPart(Assembler, typedContainersPart);
installPart(Assembler, keysDynUnionPart);
installPart(Assembler, keysMapInfoPart);
installPart(Assembler, opsIntegerPart);
installPart(Assembler, opsBinaryPart);
installPart(Assembler, opsMapSetPart);
installPart(Assembler, opsArrayPart);
installPart(Assembler, undefSlotUndefPart);
installPart(Assembler, netHostHooksPart);
installPart(Assembler, netListenersPart);
installPart(Assembler, netLibCallPart);
installPart(Assembler, netDynValuesPart);
installPart(Assembler, netDynInvokePart);
installPart(Assembler, netTlsPart);
installPart(Assembler, netDgramPart);
installPart(Assembler, httpListenersPart);
installPart(Assembler, httpLibCallPart);
installPart(Assembler, httpDynHelpersPart);
installPart(Assembler, httpDynHandlePart);
installPart(Assembler, processOutputStreamsPart);
installPart(Assembler, processKillPart);
installPart(Assembler, processEmitWarningPart);
installPart(Assembler, processWarningReportPart);
installPart(Assembler, stringsPooledLiteralsPart);
installPart(Assembler, dynWalkerKitPart);
installPart(Assembler, dynFromPart);
installPart(Assembler, dynMatchPart);
installPart(Assembler, dynFitsPart);
installPart(Assembler, dynCheckPart);
installPart(Assembler, dynEnvRecordPart);
installPart(Assembler, dynFnBoundaryPart);
installPart(Assembler, viewRequestPart);
installPart(Assembler, newResultsPart);
installPart(Assembler, dynMisfitPart);
installPart(Assembler, dynCoercePart);
installPart(Assembler, dynPropIcPart);
installPart(Assembler, dynGlobalReadPart);
installPart(Assembler, streamInitDynPart);
installPart(Assembler, errorsSetCellPart);
installPart(Assembler, errorsFenceFatalPart);
installPart(Assembler, undefReceiverThrowsPart);
installPart(Assembler, presentPart);
installPart(Assembler, errorsKindPart);
installPart(Assembler, errorsUncaughtPart);
installPart(Assembler, errorsInspectHeadsPart);
installPart(Assembler, errorsSysErrorPart);
installPart(Assembler, errorsDomexceptionPart);
installPart(Assembler, errorsThrowPart);
installPart(Assembler, errorsThrownLiftPart);
installPart(Assembler, errorsPlainErrorPart);
installPart(Assembler, jsonWritePart);
installPart(Assembler, structuredCloneValidatePart);
installPart(Assembler, structuredClonePart);
installPart(Assembler, islandShimsPart);
installPart(Assembler, islandEnginePart);
installPart(Assembler, islandSitesPart);
installPart(Assembler, streamReadThunksPart);
installPart(Assembler, streamDoneClosPart);
installPart(Assembler, streamWriteThunksPart);
installPart(Assembler, opsBigintLibcallPart);
installPart(Assembler, opsDynOperatorsPart);
installPart(Assembler, recordLayoutPart);
installPart(Assembler, tupleOpenPart);
installPart(Assembler, recordLackingPart);
installPart(Assembler, tupleRegionsPart);
installPart(Assembler, tupleViewsPart);
installPart(Assembler, recordKeyWalkPart);
installPart(Assembler, recordKeyedAccessPart);
installPart(Assembler, exprCorePart);
installPart(Assembler, exprCollectionsPart);
installPart(Assembler, exprUnionsPart);
installPart(Assembler, exprChainsAsyncPart);
installPart(Assembler, exprCaughtBoundaryPart);
installPart(Assembler, exprDynOpsPart);
installPart(Assembler, exprDynFieldsPart);
installPart(Assembler, exprClassesPart);
installPart(Assembler, exprBytesPart);
installPart(Assembler, exprGeneratorsRegexPart);
installPart(Assembler, exprTemplatesMarshalPart);
installPart(Assembler, exprJsExitUndefPart);
installPart(Assembler, streamSimplexCtorPart);
installPart(Assembler, streamDuplexCtorPart);
installPart(Assembler, promiseMicrotaskPart);
installPart(Assembler, promisePayloadPart);
installPart(Assembler, processChdirErrorPart);
installPart(Assembler, processChildAdaptersPart);
installPart(Assembler, processHostFuncsPart);
installPart(Assembler, stringsSubstitutionPart);
installPart(Assembler, stringsRegexPart);
installPart(Assembler, stringsWindowShadowsPart);
installPart(Assembler, objmodelLibCallPart);
installPart(Assembler, objmodelBuiltinValuesPart);
installPart(Assembler, objmodelConstructorReadPart);
installPart(Assembler, loopCheckpointPart);
installPart(Assembler, loopExitStatusPart);
installPart(Assembler, libcallNodePathArgsPart);
installPart(Assembler, libcallNodeCryptoZlibPart);
installPart(Assembler, outputConsolePart);
installPart(Assembler, fnEvalPatternsPart);
installPart(Assembler, fnEvalValuesPart);
installPart(Assembler, dynViewClassPart);
installPart(Assembler, dynViewTextPart);
installPart(Assembler, genValuesPart);
installPart(Assembler, closuresListenerIdentityPart);
installPart(Assembler, libCallIslandInspectPart);
installPart(Assembler, libCallDynPart);
installPart(Assembler, libCallErrorsRegexPart);
installPart(Assembler, libCallMathStringPart);
installPart(Assembler, libCallDateBuffersProcessPart);
installPart(Assembler, libCallPathHostPart);
installPart(Assembler, libCallProcessPart);
installPart(Assembler, libCallFsSyncPart);
installPart(Assembler, libCallChildProcessPart);
installPart(Assembler, libCallFsStatIoPart);
installPart(Assembler, libCallOsPart);
installPart(Assembler, libCallFsPromisesEventsPart);
installPart(Assembler, jsOpValuesPart);
installPart(Assembler, jsOpCallMethodPart);
installPart(Assembler, jsOpCallsPart);
installPart(Assembler, stmtControlPart);
installPart(Assembler, stmtStoresThrowPart);
installPart(Assembler, stmtSeamsPart);
installPart(Assembler, stmtDispatchPart);
installPart(Assembler, moduleRunPart);
installPart(Assembler, errorsExceptionsPart);
installPart(Assembler, errorsRuntimeCallsPart);
installPart(Assembler, stringsValuesPart);
installPart(Assembler, closuresTypesPart);
installPart(Assembler, islandEngineLinkPart);
installPart(Assembler, processEnvPerfPart);
installPart(Assembler, unionsArmsPart);
installPart(Assembler, classesLayoutPart);
installPart(Assembler, typesMapTypePart);
installPart(Assembler, typesContainersPart);
installPart(Assembler, walkFunctionPart);
installPart(Assembler, walkControlPart);
installPart(Assembler, walkBindingsPart);
installPart(Assembler, walkExprEntryPart);
installPart(Assembler, buildersValuesPart);
installPart(Assembler, buildersAsyncPart);
installPart(Assembler, buildersDynPart);
installPart(Assembler, buildersTextPart);
installPart(Assembler, buildersHostPart);
installPart(Assembler, buildersNetPart);
installPart(Assembler, exprDispatchPart);

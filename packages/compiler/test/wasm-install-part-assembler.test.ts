/* The Assembler's own parts, as emitter.ts installs them (parts under
 * backend/wasm/assembler/), and a real Assembler instance, whose fields
 * must not hide them. installPart itself: wasm-install-part.test.ts. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { ASSEMBLER_INIT_FIELDS } from "../src/backend/wasm/assembler/init.js";
import { gatesOf, NOT_GATES, SET_BESIDE, SET_BY_CALL } from "../src/backend/wasm/assembler/init-gates.js";
import { AssemblerConstructed } from "../src/backend/wasm/assembler/fields/constructed.js";
import { inlineArrayCallbacks } from "../src/backend/wasm/inline-hof.js";
import { lowerResumableFunctions } from "../src/backend/wasm/statemachine.js";
import { VOID, type IrModule, type SrcLoc } from "../src/ir/nodes.js";
import { radixIntPart } from "../src/backend/wasm/assembler/coerce/radix-int.js";
import { radixScanPart } from "../src/backend/wasm/assembler/coerce/radix-scan.js";
import { decimalScanPart } from "../src/backend/wasm/assembler/coerce/decimal-scan.js";
import { toNumberPart } from "../src/backend/wasm/assembler/coerce/to-number.js";
import { libFailurePart } from "../src/backend/wasm/assembler/library/failure.js";
import { libBoundaryPart } from "../src/backend/wasm/assembler/library/boundary.js";
import { libMemoryPart } from "../src/backend/wasm/assembler/library/memory.js";
import { libHeapPart } from "../src/backend/wasm/assembler/library/heap.js";
import { libRunPart } from "../src/backend/wasm/assembler/library/run.js";
import { mathRandomPart } from "../src/backend/wasm/assembler/scalar/math-random.js";
import { outputStagingPart } from "../src/backend/wasm/assembler/output/staging.js";
import { numberToStringPart } from "../src/backend/wasm/assembler/scalar/number-to-string.js";
import { intlNumberFormatPart } from "../src/backend/wasm/assembler/scalar/intl-number-format.js";
import { toInt32FmodPart } from "../src/backend/wasm/assembler/scalar/to-int32-fmod.js";
import { mathPart } from "../src/backend/wasm/assembler/scalar/math.js";
import { powPart } from "../src/backend/wasm/assembler/scalar/pow.js";
import { scalarStringsPart } from "../src/backend/wasm/assembler/scalar/strings.js";
import { promiseAwaitedPart } from "../src/backend/wasm/assembler/promise/awaited.js";
import { fsPromisesPart } from "../src/backend/wasm/assembler/promise/fs-promises.js";
import { promiseConstructorPart } from "../src/backend/wasm/assembler/promise/constructor.js";
import { promiseTypedAdoptPart } from "../src/backend/wasm/assembler/promise/typed-adopt.js";
import { promiseAllPart } from "../src/backend/wasm/assembler/promise/all.js";
import { promiseRacePart } from "../src/backend/wasm/assembler/promise/race.js";
import { promiseThenBridgePart } from "../src/backend/wasm/assembler/promise/then-bridge.js";
import { promiseDynViewPart } from "../src/backend/wasm/assembler/promise/dyn-view.js";
import { promiseDynAdoptPart } from "../src/backend/wasm/assembler/promise/dyn-adopt.js";
import { promiseDynThenPart } from "../src/backend/wasm/assembler/promise/dyn-then.js";
import { promiseSettleCheckPart } from "../src/backend/wasm/assembler/promise/settle-check.js";
import { promiseVoidResolvePart } from "../src/backend/wasm/assembler/promise/void-resolve.js";
import { copyOriginPart } from "../src/backend/wasm/assembler/record/copy-origin.js";
import { promiseIslandBridgePart } from "../src/backend/wasm/assembler/promise/island-bridge.js";
import { assertLibCallPart } from "../src/backend/wasm/assembler/assert/lib-call.js";
import { assertScalarEqPart } from "../src/backend/wasm/assembler/assert/scalar-eq.js";
import { assertEqFailPart } from "../src/backend/wasm/assembler/assert/eq-fail.js";
import { assertDynEqFailPart } from "../src/backend/wasm/assembler/assert/dyn-eq-fail.js";
import { assertThrowsPart } from "../src/backend/wasm/assembler/assert/throws.js";
import { assertShapeEndPart } from "../src/backend/wasm/assembler/assert/shape-end.js";
import { assertIfErrorPart } from "../src/backend/wasm/assembler/assert/if-error.js";
import { assertDynPart } from "../src/backend/wasm/assembler/assert/dyn.js";
import { assertRegexPart } from "../src/backend/wasm/assembler/assert/regex.js";
import { assertDeepEqualMemoPart } from "../src/backend/wasm/assembler/assert/deep-equal-memo.js";
import { libcallTailPart } from "../src/backend/wasm/assembler/libcall-node/tail.js";
import { libcallBufferPart } from "../src/backend/wasm/assembler/libcall-node/buffer.js";
import { libcallQuerystringPart } from "../src/backend/wasm/assembler/libcall-node/querystring.js";
import { libcallUrlPart } from "../src/backend/wasm/assembler/libcall-node/url.js";
import { libcallEventsPart } from "../src/backend/wasm/assembler/libcall-node/events-lib-call.js";
import { libcallEventsMaxListenersPart } from "../src/backend/wasm/assembler/libcall-node/events-max-listeners.js";
import { libcallEventsDynPart } from "../src/backend/wasm/assembler/libcall-node/events-dyn.js";
import { libcallStreamPart } from "../src/backend/wasm/assembler/libcall-node/stream-lib-call.js";
import { libcallStreamIoPart } from "../src/backend/wasm/assembler/libcall-node/stream-io.js";
import { libcallStreamFlowPart } from "../src/backend/wasm/assembler/libcall-node/stream-flow.js";
import { libcallTimersPart } from "../src/backend/wasm/assembler/libcall-node/timers.js";
import { libcallDiagnosticsChannelPart } from "../src/backend/wasm/assembler/libcall-node/diagnostics-channel.js";
import { keysHashEqPart } from "../src/backend/wasm/assembler/keys/hash-eq.js";
import { keysDynUnionPart } from "../src/backend/wasm/assembler/keys/dyn-union.js";
import { keysMapInfoPart } from "../src/backend/wasm/assembler/keys/map-info.js";
import { opsIntegerPart } from "../src/backend/wasm/assembler/ops/integer.js";
import { opsBinaryPart } from "../src/backend/wasm/assembler/ops/binary.js";
import { opsMapSetPart } from "../src/backend/wasm/assembler/ops/map-set.js";
import { opsArrayPart } from "../src/backend/wasm/assembler/ops/array.js";
import { undefSlotUndefPart } from "../src/backend/wasm/assembler/undef/slot-undef.js";
import { netHostHooksPart } from "../src/backend/wasm/assembler/net/host-hooks.js";
import { netListenersPart } from "../src/backend/wasm/assembler/net/listeners.js";
import { netLibCallPart } from "../src/backend/wasm/assembler/net/lib-call.js";
import { netDynValuesPart } from "../src/backend/wasm/assembler/net/dyn-values.js";
import { netDynInvokePart } from "../src/backend/wasm/assembler/net/dyn-invoke.js";
import { netTlsPart } from "../src/backend/wasm/assembler/net/tls.js";
import { netDgramPart } from "../src/backend/wasm/assembler/net/dgram.js";
import { httpListenersPart } from "../src/backend/wasm/assembler/http/listeners.js";
import { httpLibCallPart } from "../src/backend/wasm/assembler/http/lib-call.js";
import { httpDynHelpersPart } from "../src/backend/wasm/assembler/http/dyn-helpers.js";
import { httpDynHandlePart } from "../src/backend/wasm/assembler/http/dyn-handle.js";
import { processOutputStreamsPart } from "../src/backend/wasm/assembler/process/output-streams.js";
import { processKillPart } from "../src/backend/wasm/assembler/process/kill.js";
import { processEmitWarningPart } from "../src/backend/wasm/assembler/process/emit-warning.js";
import { stringsPooledLiteralsPart } from "../src/backend/wasm/assembler/strings/pooled-literals.js";
import { dynWalkerKitPart } from "../src/backend/wasm/assembler/dyn/walker-kit.js";
import { dynEnvRecordPart } from "../src/backend/wasm/assembler/dyn/env-record.js";
import { dynFromPart } from "../src/backend/wasm/assembler/dyn/from.js";
import { dynMatchPart } from "../src/backend/wasm/assembler/dyn/match.js";
import { dynFitsPart } from "../src/backend/wasm/assembler/dyn/fits.js";
import { dynCheckPart } from "../src/backend/wasm/assembler/dyn/check.js";
import { dynFnBoundaryPart } from "../src/backend/wasm/assembler/dyn/fn-boundary.js";
import { viewRequestPart } from "../src/backend/wasm/assembler/dyn/view-request.js";
import { dynCoercePart } from "../src/backend/wasm/assembler/dyn/coerce.js";
import { dynPropIcPart } from "../src/backend/wasm/assembler/dyn/prop-ic.js";
import { streamInitDynPart } from "../src/backend/wasm/assembler/stream/init-dyn.js";
import { errorsSetCellPart } from "../src/backend/wasm/assembler/errors/set-cell.js";
import { errorsFenceFatalPart } from "../src/backend/wasm/assembler/errors/fence-fatal.js";
import { undefReceiverThrowsPart } from "../src/backend/wasm/assembler/undef/receiver-throws.js";
import { errorsKindPart } from "../src/backend/wasm/assembler/errors/kind.js";
import { errorsUncaughtPart } from "../src/backend/wasm/assembler/errors/uncaught.js";
import { errorsInspectHeadsPart } from "../src/backend/wasm/assembler/errors/inspect-heads.js";
import { errorsSysErrorPart } from "../src/backend/wasm/assembler/errors/sys-error.js";
import { errorsDomexceptionPart } from "../src/backend/wasm/assembler/errors/domexception.js";
import { errorsThrowPart } from "../src/backend/wasm/assembler/errors/throw.js";
import { errorsThrownLiftPart } from "../src/backend/wasm/assembler/errors/thrown-lift.js";
import { errorsPlainErrorPart } from "../src/backend/wasm/assembler/errors/plain-error.js";
import { jsonWritePart } from "../src/backend/wasm/assembler/json/write.js";
import { structuredCloneValidatePart } from "../src/backend/wasm/assembler/structured-clone/validate.js";
import { structuredClonePart } from "../src/backend/wasm/assembler/structured-clone/clone.js";
import { islandShimsPart } from "../src/backend/wasm/assembler/island/shims.js";
import { islandEnginePart } from "../src/backend/wasm/assembler/island/engine.js";
import { islandSitesPart } from "../src/backend/wasm/assembler/island/sites.js";
import { streamReadThunksPart } from "../src/backend/wasm/assembler/stream/read-thunks.js";
import { streamDoneClosPart } from "../src/backend/wasm/assembler/stream/done-clos.js";
import { streamWriteThunksPart } from "../src/backend/wasm/assembler/stream/write-thunks.js";
import { opsBigintLibcallPart } from "../src/backend/wasm/assembler/ops/bigint-libcall.js";
import { opsDynOperatorsPart } from "../src/backend/wasm/assembler/ops/dyn-operators.js";
import { recordLayoutPart } from "../src/backend/wasm/assembler/record/layout.js";
import { tupleOpenPart } from "../src/backend/wasm/assembler/record/tuple-open.js";
import { tupleViewsPart } from "../src/backend/wasm/assembler/record/tuple-views.js";
import { tupleRegionsPart } from "../src/backend/wasm/assembler/record/tuple-regions.js";
import { recordKeyWalkPart } from "../src/backend/wasm/assembler/record/key-walk.js";
import { recordKeyedAccessPart } from "../src/backend/wasm/assembler/record/keyed-access.js";
import { exprCorePart } from "../src/backend/wasm/assembler/expr/core.js";
import { exprCollectionsPart } from "../src/backend/wasm/assembler/expr/collections.js";
import { exprUnionsPart } from "../src/backend/wasm/assembler/expr/unions.js";
import { exprChainsAsyncPart } from "../src/backend/wasm/assembler/expr/chains-async.js";
import { exprCaughtBoundaryPart } from "../src/backend/wasm/assembler/expr/caught-boundary.js";
import { exprDynOpsPart } from "../src/backend/wasm/assembler/expr/dyn-ops.js";
import { exprDynFieldsPart } from "../src/backend/wasm/assembler/expr/dyn-fields.js";
import { exprClassesPart } from "../src/backend/wasm/assembler/expr/classes.js";
import { exprBytesPart } from "../src/backend/wasm/assembler/expr/bytes.js";
import { exprGeneratorsRegexPart } from "../src/backend/wasm/assembler/expr/generators-regex.js";
import { exprTemplatesMarshalPart } from "../src/backend/wasm/assembler/expr/templates-marshal.js";
import { exprJsExitUndefPart } from "../src/backend/wasm/assembler/expr/js-exit-undef.js";
import { streamSimplexCtorPart } from "../src/backend/wasm/assembler/stream/simplex-ctor.js";
import { streamDuplexCtorPart } from "../src/backend/wasm/assembler/stream/duplex-ctor.js";
import { promiseMicrotaskPart } from "../src/backend/wasm/assembler/promise/microtask.js";
import { promisePayloadPart } from "../src/backend/wasm/assembler/promise/payload.js";
import { processChdirErrorPart } from "../src/backend/wasm/assembler/process/chdir-error.js";
import { processChildAdaptersPart } from "../src/backend/wasm/assembler/process/child-adapters.js";
import { processHostFuncsPart } from "../src/backend/wasm/assembler/process/host-funcs.js";
import { stringsSubstitutionPart } from "../src/backend/wasm/assembler/strings/substitution.js";
import { stringsRegexPart } from "../src/backend/wasm/assembler/strings/regex.js";
import { stringsWindowShadowsPart } from "../src/backend/wasm/assembler/strings/window-shadows.js";
import { objmodelLibCallPart } from "../src/backend/wasm/assembler/objmodel/lib-call.js";
import { objmodelBuiltinValuesPart } from "../src/backend/wasm/assembler/objmodel/builtin-values.js";
import { objmodelConstructorReadPart } from "../src/backend/wasm/assembler/objmodel/constructor-read.js";
import { loopCheckpointPart } from "../src/backend/wasm/assembler/loop/checkpoint.js";
import { loopExitStatusPart } from "../src/backend/wasm/assembler/loop/exit-status.js";
import { libcallNodePathArgsPart } from "../src/backend/wasm/assembler/libcall-node/path-args.js";
import { libcallNodeCryptoZlibPart } from "../src/backend/wasm/assembler/libcall-node/crypto-zlib.js";
import { outputConsolePart } from "../src/backend/wasm/assembler/output/console.js";
import { fnEvalPatternsPart } from "../src/backend/wasm/assembler/fn-eval/patterns.js";
import { fnEvalValuesPart } from "../src/backend/wasm/assembler/fn-eval/values.js";
import { dynViewClassPart } from "../src/backend/wasm/assembler/dyn/view-class.js";
import { genValuesPart } from "../src/backend/wasm/assembler/gen/values.js";
import { closuresListenerIdentityPart } from "../src/backend/wasm/assembler/closures/listener-identity.js";
import { libCallIslandInspectPart } from "../src/backend/wasm/assembler/expr/libcall/island-inspect.js";
import { libCallDynPart } from "../src/backend/wasm/assembler/expr/libcall/dyn.js";
import { libCallErrorsRegexPart } from "../src/backend/wasm/assembler/expr/libcall/errors-regex.js";
import { libCallMathStringPart } from "../src/backend/wasm/assembler/expr/libcall/math-string.js";
import { libCallDateBuffersProcessPart } from "../src/backend/wasm/assembler/expr/libcall/date-buffers-process.js";
import { libCallPathHostPart } from "../src/backend/wasm/assembler/expr/libcall/path-host.js";
import { libCallProcessPart } from "../src/backend/wasm/assembler/expr/libcall/process.js";
import { libCallFsSyncPart } from "../src/backend/wasm/assembler/expr/libcall/fs-sync.js";
import { libCallChildProcessPart } from "../src/backend/wasm/assembler/expr/libcall/child-process.js";
import { libCallFsStatIoPart } from "../src/backend/wasm/assembler/expr/libcall/fs-stat-io.js";
import { libCallOsPart } from "../src/backend/wasm/assembler/expr/libcall/os.js";
import { libCallFsPromisesEventsPart } from "../src/backend/wasm/assembler/expr/libcall/fs-promises-events.js";
import { jsOpValuesPart } from "../src/backend/wasm/assembler/expr/jsop/values.js";
import { jsOpCallMethodPart } from "../src/backend/wasm/assembler/expr/jsop/call-method.js";
import { jsOpCallsPart } from "../src/backend/wasm/assembler/expr/jsop/calls.js";
import { typedIntegrityPart } from "../src/backend/wasm/assembler/integrity/typed-integrity.js";
import { typedContainersPart } from "../src/backend/wasm/assembler/integrity/typed-containers.js";
import { stmtControlPart } from "../src/backend/wasm/assembler/stmt/control.js";
import { stmtStoresThrowPart } from "../src/backend/wasm/assembler/stmt/stores-throw.js";
import { stmtSeamsPart } from "../src/backend/wasm/assembler/stmt/seams.js";
import { stmtDispatchPart } from "../src/backend/wasm/assembler/stmt/dispatch.js";
import { moduleRunPart } from "../src/backend/wasm/assembler/module/run.js";
import { errorsExceptionsPart } from "../src/backend/wasm/assembler/errors/exceptions.js";
import { stringsValuesPart } from "../src/backend/wasm/assembler/strings/values.js";
import { closuresTypesPart } from "../src/backend/wasm/assembler/closures/types.js";
import { islandEngineLinkPart } from "../src/backend/wasm/assembler/island/engine-link.js";
import { processEnvPerfPart } from "../src/backend/wasm/assembler/process/env-perf.js";
import { unionsArmsPart } from "../src/backend/wasm/assembler/unions/arms.js";
import { classesLayoutPart } from "../src/backend/wasm/assembler/classes/layout.js";
import { typesMapTypePart } from "../src/backend/wasm/assembler/types/map-type.js";
import { typesContainersPart } from "../src/backend/wasm/assembler/types/containers.js";
import { walkFunctionPart } from "../src/backend/wasm/assembler/walk/function.js";
import { walkControlPart } from "../src/backend/wasm/assembler/walk/control.js";
import { walkBindingsPart } from "../src/backend/wasm/assembler/walk/bindings.js";
import { walkExprEntryPart } from "../src/backend/wasm/assembler/walk/expr-entry.js";
import { buildersValuesPart } from "../src/backend/wasm/assembler/builders/values.js";
import { buildersAsyncPart } from "../src/backend/wasm/assembler/builders/async.js";
import { buildersDynPart } from "../src/backend/wasm/assembler/builders/dyn.js";
import { buildersTextPart } from "../src/backend/wasm/assembler/builders/text.js";
import { buildersHostPart } from "../src/backend/wasm/assembler/builders/host.js";
import { buildersNetPart } from "../src/backend/wasm/assembler/builders/net.js";
import { extrasPart } from "../src/backend/wasm/assembler/extras/extras.js";
import { recordAttrKeysPart } from "../src/backend/wasm/assembler/extras/attr-keys.js";
import { exprDispatchPart } from "../src/backend/wasm/assembler/expr/dispatch.js";

describe("the Assembler's parts", () => {
  const parts: [string, object][] = [
    ["radixIntPart", radixIntPart],
    ["radixScanPart", radixScanPart],
    ["decimalScanPart", decimalScanPart],
    ["toNumberPart", toNumberPart],
    ["libFailurePart", libFailurePart],
    ["libBoundaryPart", libBoundaryPart],
    ["libMemoryPart", libMemoryPart],
    ["libHeapPart", libHeapPart],
    ["libRunPart", libRunPart],
    ["mathRandomPart", mathRandomPart],
    ["outputStagingPart", outputStagingPart],
    ["numberToStringPart", numberToStringPart],
    ["intlNumberFormatPart", intlNumberFormatPart],
    ["toInt32FmodPart", toInt32FmodPart],
    ["mathPart", mathPart],
    ["powPart", powPart],
    ["scalarStringsPart", scalarStringsPart],
    ["promiseAwaitedPart", promiseAwaitedPart],
    ["fsPromisesPart", fsPromisesPart],
    ["promiseConstructorPart", promiseConstructorPart],
    ["promiseTypedAdoptPart", promiseTypedAdoptPart],
    ["promiseAllPart", promiseAllPart],
    ["promiseRacePart", promiseRacePart],
    ["promiseThenBridgePart", promiseThenBridgePart],
    ["promiseDynViewPart", promiseDynViewPart],
    ["promiseDynAdoptPart", promiseDynAdoptPart],
    ["promiseDynThenPart", promiseDynThenPart],
    ["promiseSettleCheckPart", promiseSettleCheckPart],
    ["promiseVoidResolvePart", promiseVoidResolvePart],
    ["copyOriginPart", copyOriginPart],
    ["promiseIslandBridgePart", promiseIslandBridgePart],
    ["assertLibCallPart", assertLibCallPart],
    ["assertScalarEqPart", assertScalarEqPart],
    ["assertEqFailPart", assertEqFailPart],
    ["assertDynEqFailPart", assertDynEqFailPart],
    ["assertThrowsPart", assertThrowsPart],
    ["assertShapeEndPart", assertShapeEndPart],
    ["assertIfErrorPart", assertIfErrorPart],
    ["assertDynPart", assertDynPart],
    ["assertRegexPart", assertRegexPart],
    ["assertDeepEqualMemoPart", assertDeepEqualMemoPart],
    ["libcallTailPart", libcallTailPart],
    ["libcallBufferPart", libcallBufferPart],
    ["libcallQuerystringPart", libcallQuerystringPart],
    ["libcallUrlPart", libcallUrlPart],
    ["libcallEventsPart", libcallEventsPart],
    ["libcallEventsMaxListenersPart", libcallEventsMaxListenersPart],
    ["libcallEventsDynPart", libcallEventsDynPart],
    ["libcallStreamPart", libcallStreamPart],
    ["libcallStreamIoPart", libcallStreamIoPart],
    ["libcallStreamFlowPart", libcallStreamFlowPart],
    ["libcallTimersPart", libcallTimersPart],
    ["libcallDiagnosticsChannelPart", libcallDiagnosticsChannelPart],
    ["keysHashEqPart", keysHashEqPart],
    ["keysDynUnionPart", keysDynUnionPart],
    ["keysMapInfoPart", keysMapInfoPart],
    ["opsIntegerPart", opsIntegerPart],
    ["opsBinaryPart", opsBinaryPart],
    ["opsMapSetPart", opsMapSetPart],
    ["opsArrayPart", opsArrayPart],
    ["undefSlotUndefPart", undefSlotUndefPart],
    ["netHostHooksPart", netHostHooksPart],
    ["netListenersPart", netListenersPart],
    ["netLibCallPart", netLibCallPart],
    ["netDynValuesPart", netDynValuesPart],
    ["netDynInvokePart", netDynInvokePart],
    ["netTlsPart", netTlsPart],
    ["netDgramPart", netDgramPart],
    ["httpListenersPart", httpListenersPart],
    ["httpLibCallPart", httpLibCallPart],
    ["httpDynHelpersPart", httpDynHelpersPart],
    ["httpDynHandlePart", httpDynHandlePart],
    ["processOutputStreamsPart", processOutputStreamsPart],
    ["processKillPart", processKillPart],
    ["processEmitWarningPart", processEmitWarningPart],
    ["stringsPooledLiteralsPart", stringsPooledLiteralsPart],
    ["dynWalkerKitPart", dynWalkerKitPart],
    ["dynEnvRecordPart", dynEnvRecordPart],
    ["dynFromPart", dynFromPart],
    ["dynMatchPart", dynMatchPart],
    ["dynFitsPart", dynFitsPart],
    ["dynCheckPart", dynCheckPart],
    ["dynFnBoundaryPart", dynFnBoundaryPart],
    ["viewRequestPart", viewRequestPart],
    ["dynCoercePart", dynCoercePart],
    ["dynPropIcPart", dynPropIcPart],
    ["streamInitDynPart", streamInitDynPart],
    ["errorsSetCellPart", errorsSetCellPart],
    ["errorsFenceFatalPart", errorsFenceFatalPart],
    ["undefReceiverThrowsPart", undefReceiverThrowsPart],
    ["errorsKindPart", errorsKindPart],
    ["errorsUncaughtPart", errorsUncaughtPart],
    ["errorsInspectHeadsPart", errorsInspectHeadsPart],
    ["errorsSysErrorPart", errorsSysErrorPart],
    ["errorsDomexceptionPart", errorsDomexceptionPart],
    ["errorsThrowPart", errorsThrowPart],
    ["errorsThrownLiftPart", errorsThrownLiftPart],
    ["errorsPlainErrorPart", errorsPlainErrorPart],
    ["jsonWritePart", jsonWritePart],
    ["structuredCloneValidatePart", structuredCloneValidatePart],
    ["structuredClonePart", structuredClonePart],
    ["islandShimsPart", islandShimsPart],
    ["islandEnginePart", islandEnginePart],
    ["islandSitesPart", islandSitesPart],
    ["streamReadThunksPart", streamReadThunksPart],
    ["streamDoneClosPart", streamDoneClosPart],
    ["streamWriteThunksPart", streamWriteThunksPart],
    ["opsBigintLibcallPart", opsBigintLibcallPart],
    ["opsDynOperatorsPart", opsDynOperatorsPart],
    ["recordLayoutPart", recordLayoutPart],
    ["tupleOpenPart", tupleOpenPart],
    ["tupleRegionsPart", tupleRegionsPart],
    ["tupleViewsPart", tupleViewsPart],
    ["recordKeyWalkPart", recordKeyWalkPart],
    ["recordKeyedAccessPart", recordKeyedAccessPart],
    ["exprCorePart", exprCorePart],
    ["exprCollectionsPart", exprCollectionsPart],
    ["exprUnionsPart", exprUnionsPart],
    ["exprChainsAsyncPart", exprChainsAsyncPart],
    ["exprCaughtBoundaryPart", exprCaughtBoundaryPart],
    ["exprDynOpsPart", exprDynOpsPart],
    ["exprDynFieldsPart", exprDynFieldsPart],
    ["exprClassesPart", exprClassesPart],
    ["exprBytesPart", exprBytesPart],
    ["exprGeneratorsRegexPart", exprGeneratorsRegexPart],
    ["exprTemplatesMarshalPart", exprTemplatesMarshalPart],
    ["exprJsExitUndefPart", exprJsExitUndefPart],
    ["streamSimplexCtorPart", streamSimplexCtorPart],
    ["streamDuplexCtorPart", streamDuplexCtorPart],
    ["promiseMicrotaskPart", promiseMicrotaskPart],
    ["promisePayloadPart", promisePayloadPart],
    ["processChdirErrorPart", processChdirErrorPart],
    ["processChildAdaptersPart", processChildAdaptersPart],
    ["processHostFuncsPart", processHostFuncsPart],
    ["stringsSubstitutionPart", stringsSubstitutionPart],
    ["stringsRegexPart", stringsRegexPart],
    ["stringsWindowShadowsPart", stringsWindowShadowsPart],
    ["objmodelLibCallPart", objmodelLibCallPart],
    ["objmodelBuiltinValuesPart", objmodelBuiltinValuesPart],
    ["objmodelConstructorReadPart", objmodelConstructorReadPart],
    ["loopCheckpointPart", loopCheckpointPart],
    ["loopExitStatusPart", loopExitStatusPart],
    ["libcallNodePathArgsPart", libcallNodePathArgsPart],
    ["libcallNodeCryptoZlibPart", libcallNodeCryptoZlibPart],
    ["outputConsolePart", outputConsolePart],
    ["fnEvalPatternsPart", fnEvalPatternsPart],
    ["fnEvalValuesPart", fnEvalValuesPart],
    ["dynViewClassPart", dynViewClassPart],
    ["genValuesPart", genValuesPart],
    ["closuresListenerIdentityPart", closuresListenerIdentityPart],
    ["libCallIslandInspectPart", libCallIslandInspectPart],
    ["libCallDynPart", libCallDynPart],
    ["libCallErrorsRegexPart", libCallErrorsRegexPart],
    ["libCallMathStringPart", libCallMathStringPart],
    ["libCallDateBuffersProcessPart", libCallDateBuffersProcessPart],
    ["libCallPathHostPart", libCallPathHostPart],
    ["libCallProcessPart", libCallProcessPart],
    ["libCallFsSyncPart", libCallFsSyncPart],
    ["libCallChildProcessPart", libCallChildProcessPart],
    ["libCallFsStatIoPart", libCallFsStatIoPart],
    ["libCallOsPart", libCallOsPart],
    ["libCallFsPromisesEventsPart", libCallFsPromisesEventsPart],
    ["jsOpValuesPart", jsOpValuesPart],
    ["jsOpCallMethodPart", jsOpCallMethodPart],
    ["jsOpCallsPart", jsOpCallsPart],
    ["typedIntegrityPart", typedIntegrityPart],
    ["typedContainersPart", typedContainersPart],
    ["stmtControlPart", stmtControlPart],
    ["stmtStoresThrowPart", stmtStoresThrowPart],
    ["stmtSeamsPart", stmtSeamsPart],
    ["stmtDispatchPart", stmtDispatchPart],
    ["moduleRunPart", moduleRunPart],
    ["errorsExceptionsPart", errorsExceptionsPart],
    ["stringsValuesPart", stringsValuesPart],
    ["closuresTypesPart", closuresTypesPart],
    ["islandEngineLinkPart", islandEngineLinkPart],
    ["processEnvPerfPart", processEnvPerfPart],
    ["unionsArmsPart", unionsArmsPart],
    ["classesLayoutPart", classesLayoutPart],
    ["typesMapTypePart", typesMapTypePart],
    ["typesContainersPart", typesContainersPart],
    ["walkFunctionPart", walkFunctionPart],
    ["walkControlPart", walkControlPart],
    ["walkBindingsPart", walkBindingsPart],
    ["walkExprEntryPart", walkExprEntryPart],
    ["buildersValuesPart", buildersValuesPart],
    ["buildersAsyncPart", buildersAsyncPart],
    ["buildersDynPart", buildersDynPart],
    ["buildersTextPart", buildersTextPart],
    ["buildersHostPart", buildersHostPart],
    ["buildersNetPart", buildersNetPart],
    ["extrasPart", extrasPart],
    ["recordAttrKeysPart", recordAttrKeysPart],
    ["exprDispatchPart", exprDispatchPart],
  ];

  test("the parts listed here are exactly the parts emitter.ts installs", () => {
    const listed = parts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(Assembler)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on Assembler.prototype, as installed, not enumerable", () => {
    for (const [name, part] of parts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(Assembler.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });
});

describe("an Assembler instance", () => {
  // installPart checks the prototype chain; an instance field is invisible
  // to it, yet a field named like a part method (`helper!: ...` too, under
  // define semantics) is an own property of every instance and hides the
  // method. So construct one exactly as emitWasmModule does, over the
  // smallest real module, and look.
  const emptyAssembler = (extra: Partial<IrModule> = {}): Assembler => {
    const loc: SrcLoc = { file: "shadow.ts", start: 0, end: 0 };
    const mod: IrModule = {
      irVersion: 3,
      sourceFile: "shadow.ts",
      entry: "%main",
      functions: [{ name: "%main", params: [], returnType: VOID, locals: [], body: [], loc }],
      ...extra,
    };
    const refuse = (kind: string): never => {
      throw new Error(`unexpected refusal: ${kind}`);
    };
    return new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse, { bytesDyn: null, marks: null });
  };

  test("has no own property named like a method installPart put on Assembler.prototype", () => {
    const asm = emptyAssembler();
    const names = installedPartMethods(Assembler);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(asm, n))).toEqual([]);
    // Control: the instance does carry the class's fields as own
    // properties, so the check above can see a shadowing one.
    expect(Object.hasOwn(asm, "mb")).toBe(true);
  });

  // initAssembler (assembler/init.ts) sets these; assembler/fields/
  // constructed.ts declares them `!`, as TypeScript cannot follow the
  // assignments there, so this checks what tsc used to.
  test("has every field initAssembler sets set", () => {
    const asm = emptyAssembler();
    expect(ASSEMBLER_INIT_FIELDS.length).toBeGreaterThan(0);
    expect(ASSEMBLER_INIT_FIELDS.filter((f) => !Object.hasOwn(asm, f) || asm[f] === undefined)).toEqual([]);
    // And the list names every field constructed.ts declares (each is an
    // own property of a bare AssemblerConstructed under define semantics),
    // so a new `!` field left out of initAssembler cannot pass unchecked.
    const declared = Object.keys(new AssemblerConstructed());
    expect(declared.length).toBeGreaterThan(0);
    expect(declared.filter((f) => !(ASSEMBLER_INIT_FIELDS as readonly string[]).includes(f))).toEqual([]);
  });

  // GH #1001 (init-gates.ts): what a module decides as a whole is compared
  // between two lowerings, or named with the reason it is not. The types see
  // to the fields of ASSEMBLER_INIT_FIELDS; this to what is set beside them.
  test("compares every gate, and has a reason for all else initAssembler touches", () => {
    const asm = emptyAssembler();
    for (const f of ASSEMBLER_INIT_FIELDS) {
      if (Object.hasOwn(NOT_GATES, f)) continue;
      const probe = Object.create(asm) as Assembler;
      Object.defineProperty(probe, f, { value: f.endsWith("Func") ? 7 : true });
      expect(gatesOf(probe).has(f), f).toBe(true);
    }
    const source = readFileSync(new URL("../src/backend/wasm/assembler/init.ts", import.meta.url), "utf8");
    const body = source.slice(source.indexOf("export function initAssembler(")).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    const touched = new Set([...body.matchAll(/\basm\.(\w+)/g)].map((m) => m[1]!));
    expect(touched.has("mayThrowIndirect") && touched.has("tuplesOpen")).toBe(true);
    const isMethod = (n: string): boolean => typeof Object.getOwnPropertyDescriptor(Assembler.prototype, n)?.value === "function";
    const listed = (n: string): boolean => (ASSEMBLER_INIT_FIELDS as readonly string[]).includes(n);
    const beside = [...touched].filter((n) => !listed(n) && !isMethod(n)).sort();
    expect(beside).toEqual(Object.keys(SET_BESIDE).sort());

    // The state a method called from there sets, itself or through another.
    const writes = (n: string, seen = new Set<string>()): boolean => {
      if (seen.has(n) || !isMethod(n)) return false;
      seen.add(n);
      const text = String((Assembler.prototype as unknown as Record<string, unknown>)[n]);
      return /\bthis\.\w+(\.(set|add|push|delete|clear)\(|\s*(\?\?|\|\||&&|[-+|&])?=(?!=))/.test(text) || [...text.matchAll(/\bthis\.(\w+)\(/g)].some((m) => writes(m[1]!, seen));
    };
    expect(writes("libInit") && !writes("irNodeReachable")).toBe(true);
    expect([...touched].filter((n) => writes(n)).sort()).toEqual(Object.keys(SET_BY_CALL).sort());
    // `asm` itself goes nowhere else, so nothing out of sight sets it.
    expect(body.replace("initAssembler(asm: AssemblerInit", "").match(/\basm\b(?!\.)/g)).toBeNull();
  });

  // GH #1001: a throw the may-throw analysis misses is caught where a call's
  // pending check stands, so with the crossing every function has one after
  // its calls, whatever the analysis says: no list of missed throws to keep.
  test("takes every function to throw in a module with the ambient unions' crossing, and only there", () => {
    const plain = emptyAssembler();
    expect([[...plain.mayThrow], plain.mayThrowIndirect]).toEqual([[], false]);
    const crossed = emptyAssembler({ crossingOnly: [] });
    expect([[...crossed.mayThrow], crossed.mayThrowIndirect]).toEqual([["%main"], true]);
  });
});

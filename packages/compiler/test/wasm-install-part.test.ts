/* installPart (backend/wasm/assembler/install-part.ts): a part's methods
 * land on the prototype exactly as class methods do, and a part can never
 * shadow a member. Plus the Assembler's own parts, as emitter.ts installs
 * them, and a real Assembler instance, whose fields must not hide them;
 * and the same for BytesBuilder (typedarrays.ts, parts under typed/),
 * DynBuilder (dyn.ts, parts under dynb/), VecBuilder (arrays.ts, parts
 * under vec/), MapBuilder (maps.ts, parts under map/), ObjModel
 * (objmodel.ts, parts under om/), StreamBuilder (stream.ts, parts
 * under streamb/), JsonBuilder (json.ts, parts under jsonb/),
 * InspectBuilder (inspect.ts, parts under inspb/), NetBuilder
 * (net.ts, parts under netb/), PathBuilder (path.ts, parts under
 * pathb/), HttpBuilder (http.ts, parts under httpb/),
 * RegexInterpreterBuilder (regex-interpreter.ts, parts under
 * reinterp/), UrlEngine (url-whatwg.ts, parts under urlw/),
 * FunctionLowering (smb/function-lowering.ts, parts under smb/),
 * FsBuilder (fs.ts, parts under fsb/) and RegexCompilerBuilder
 * (regex-compiler.ts, parts under rxc/). */
import { describe, expect, test } from "vitest";
import { installPart, installedPartMethods, type PartAccessors, type PartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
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
import { dynFromPart } from "../src/backend/wasm/assembler/dyn/from.js";
import { dynMatchPart } from "../src/backend/wasm/assembler/dyn/match.js";
import { dynFitsPart } from "../src/backend/wasm/assembler/dyn/fits.js";
import { dynCheckPart } from "../src/backend/wasm/assembler/dyn/check.js";
import { dynFnBoundaryPart } from "../src/backend/wasm/assembler/dyn/fn-boundary.js";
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
import { errorsPlainErrorPart } from "../src/backend/wasm/assembler/errors/plain-error.js";
import { BytesBuilder, type BytesDeps } from "../src/backend/wasm/typedarrays.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { bytesElementPart } from "../src/backend/wasm/typed/element.js";
import { bytesArrayBufferPart } from "../src/backend/wasm/typed/array-buffer.js";
import { bytesConstructPart } from "../src/backend/wasm/typed/construct.js";
import { bytesArrayMethodsPart } from "../src/backend/wasm/typed/array-methods.js";
import { bytesErrorsPart } from "../src/backend/wasm/typed/errors.js";
import { bytesBufferIntPart } from "../src/backend/wasm/typed/buffer-int.js";
import { bytesBufferFloatPart } from "../src/backend/wasm/typed/buffer-float.js";
import { bytesBufferVarPart } from "../src/backend/wasm/typed/buffer-var.js";
import { bytesBufferSearchPart } from "../src/backend/wasm/typed/buffer-search.js";
import { bytesBufferFillPart } from "../src/backend/wasm/typed/buffer-fill.js";
import { bytesBufferCompareCopyPart } from "../src/backend/wasm/typed/buffer-compare-copy.js";
import { bytesEncodingPart } from "../src/backend/wasm/typed/encoding.js";
import { bytesToStringPart } from "../src/backend/wasm/typed/to-string.js";
import { bytesFromStringPart } from "../src/backend/wasm/typed/from-string.js";
import { bytesWriteStringPart } from "../src/backend/wasm/typed/write-string.js";
import { bytesConcatPart } from "../src/backend/wasm/typed/concat.js";
import { bytesDataViewPart } from "../src/backend/wasm/typed/data-view.js";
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
import { DynBuilder } from "../src/backend/wasm/dyn.js";
import { dynBasePart } from "../src/backend/wasm/dynb/base.js";
import { dynObjPart } from "../src/backend/wasm/dynb/obj.js";
import { dynBuiltinMethodsPart } from "../src/backend/wasm/dynb/builtin-methods.js";
import { dynForOfMapsPart } from "../src/backend/wasm/dynb/for-of-maps.js";
import { dynTypedUrlPart } from "../src/backend/wasm/dynb/typed-url.js";
import { dynRegexPart } from "../src/backend/wasm/dynb/regex.js";
import { dynLinkedObjectsPart } from "../src/backend/wasm/dynb/linked-objects.js";
import { dynFuncPart } from "../src/backend/wasm/dynb/func.js";
import { dynReceiverConstsPart } from "../src/backend/wasm/dynb/receiver-consts.js";
import { dynViewsPart } from "../src/backend/wasm/dynb/views.js";
import { dynViewOpsPart } from "../src/backend/wasm/dynb/view-ops.js";
import { dynFrontsPart } from "../src/backend/wasm/dynb/fronts.js";
import { dynEqualityPart } from "../src/backend/wasm/dynb/equality.js";
import { dynDeepEqualPart } from "../src/backend/wasm/dynb/deep-equal.js";
import { dynToStringPart } from "../src/backend/wasm/dynb/to-string.js";
import { dynToStringUserPart } from "../src/backend/wasm/dynb/to-string-user.js";
import { dynErrorStringsPart } from "../src/backend/wasm/dynb/error-strings.js";
import { dynErrorGuardsPart } from "../src/backend/wasm/dynb/error-guards.js";
import { dynKeysOrderPart } from "../src/backend/wasm/dynb/keys-order.js";
import { dynKeyGetPart } from "../src/backend/wasm/dynb/key-get.js";
import { dynKindsPart } from "../src/backend/wasm/dynb/kinds.js";
import { dynKeySetPart } from "../src/backend/wasm/dynb/key-set.js";
import { dynHasKeyPart } from "../src/backend/wasm/dynb/has-key.js";
import { dynErrorUserPart } from "../src/backend/wasm/dynb/error-user.js";
import { dynObjWalkPart } from "../src/backend/wasm/dynb/obj-walk.js";
import { dynAssignPart } from "../src/backend/wasm/dynb/assign.js";
import { dynIterProtocolPart } from "../src/backend/wasm/dynb/iter-protocol.js";
import { dynSpreadPart } from "../src/backend/wasm/dynb/spread.js";
import { dynTypeCheckPart } from "../src/backend/wasm/dynb/type-check.js";
import { dynErrorEncodingPart } from "../src/backend/wasm/dynb/error-encoding.js";
import { dynFnPropsPart } from "../src/backend/wasm/dynb/fn-props.js";
import { dynDispatchPart } from "../src/backend/wasm/dynb/dispatch.js";
import { dynInvokeRawPart } from "../src/backend/wasm/dynb/invoke-raw.js";
import { dynStrReplacePart } from "../src/backend/wasm/dynb/str-replace.js";
import { dynAccessorsPart } from "../src/backend/wasm/dynb/accessors.js";
import { VecBuilder } from "../src/backend/wasm/arrays.js";
import { vecReadPart } from "../src/backend/wasm/vec/read.js";
import { vecWritePart } from "../src/backend/wasm/vec/write.js";
import { vecJoinPart } from "../src/backend/wasm/vec/join.js";
import { vecSearchPart } from "../src/backend/wasm/vec/search.js";
import { vecCopyPart } from "../src/backend/wasm/vec/copy.js";
import { MapBuilder } from "../src/backend/wasm/maps.js";
import { mapHashPart } from "../src/backend/wasm/map/hash.js";
import { mapTablePart } from "../src/backend/wasm/map/table.js";
import { mapInsertPart } from "../src/backend/wasm/map/insert.js";
import { mapOpsPart } from "../src/backend/wasm/map/ops.js";
import { mapIterPart } from "../src/backend/wasm/map/iter.js";
import { mapConvertPart } from "../src/backend/wasm/map/convert.js";
import { ObjModel } from "../src/backend/wasm/objmodel.js";
import { omKitPart } from "../src/backend/wasm/om/kit.js";
import { omEntriesPart } from "../src/backend/wasm/om/entries.js";
import { omCellsPart } from "../src/backend/wasm/om/cells.js";
import { omSetPart } from "../src/backend/wasm/om/set.js";
import { omProtoPart } from "../src/backend/wasm/om/proto.js";
import { omDefinePart } from "../src/backend/wasm/om/define.js";
import { omDescriptorsPart } from "../src/backend/wasm/om/descriptors.js";
import { omKeysPart } from "../src/backend/wasm/om/keys.js";
import { omDeletePart } from "../src/backend/wasm/om/delete.js";
import { omIntegrityPart } from "../src/backend/wasm/om/integrity.js";
import { omConstructPart } from "../src/backend/wasm/om/construct.js";
import { omBindPart } from "../src/backend/wasm/om/bind.js";
import { omDynClassPart } from "../src/backend/wasm/om/dyn-class.js";
import { StreamBuilder } from "../src/backend/wasm/stream.js";
import { sbTypesPart } from "../src/backend/wasm/streamb/types.js";
import { sbTickPart } from "../src/backend/wasm/streamb/tick.js";
import { sbEncodingPart } from "../src/backend/wasm/streamb/encoding.js";
import { sbPushPart } from "../src/backend/wasm/streamb/push.js";
import { sbReadPart } from "../src/backend/wasm/streamb/read.js";
import { sbFlowPart } from "../src/backend/wasm/streamb/flow.js";
import { sbConsumersPart } from "../src/backend/wasm/streamb/consumers.js";
import { sbFromArrayPart } from "../src/backend/wasm/streamb/from-array.js";
import { sbPipePart } from "../src/backend/wasm/streamb/pipe.js";
import { sbDestroyPart } from "../src/backend/wasm/streamb/destroy.js";
import { sbReadableOpsPart } from "../src/backend/wasm/streamb/readable-ops.js";
import { sbFinishedPart } from "../src/backend/wasm/streamb/finished.js";
import { sbPipelinePart } from "../src/backend/wasm/streamb/pipeline.js";
import { sbPropsPart } from "../src/backend/wasm/streamb/props.js";
import { sbWritePart } from "../src/backend/wasm/streamb/write.js";
import { sbAfterWritePart } from "../src/backend/wasm/streamb/after-write.js";
import { sbWriteCompletionPart } from "../src/backend/wasm/streamb/write-completion.js";
import { sbTransformPart } from "../src/backend/wasm/streamb/transform.js";
import { sbWritableOpsPart } from "../src/backend/wasm/streamb/writable-ops.js";
import { sbOverridesPart } from "../src/backend/wasm/streamb/overrides.js";
import { JsonBuilder } from "../src/backend/wasm/json.js";
import { jbCursorPart } from "../src/backend/wasm/jsonb/cursor.js";
import { jbErrorsPart } from "../src/backend/wasm/jsonb/errors.js";
import { jbStringPart } from "../src/backend/wasm/jsonb/string.js";
import { jbNumberPart } from "../src/backend/wasm/jsonb/number.js";
import { jbValuePart } from "../src/backend/wasm/jsonb/value.js";
import { jbSdcShiftPart } from "../src/backend/wasm/jsonb/sdc-shift.js";
import { jbSdcRoundPart } from "../src/backend/wasm/jsonb/sdc-round.js";
import { jbSdcPart } from "../src/backend/wasm/jsonb/sdc.js";
import { jbFixedPart } from "../src/backend/wasm/jsonb/fixed.js";
import { jbPrecisionPart } from "../src/backend/wasm/jsonb/precision.js";
import { jbBufferPart } from "../src/backend/wasm/jsonb/buffer.js";
import { jbIndentPart } from "../src/backend/wasm/jsonb/indent.js";
import { jbCircularPart } from "../src/backend/wasm/jsonb/circular.js";
import { jbDynEntryPart } from "../src/backend/wasm/jsonb/dyn-entry.js";
import { jbPutDynPart } from "../src/backend/wasm/jsonb/put-dyn.js";
import { InspectBuilder } from "../src/backend/wasm/inspect.js";
import { inspBufferPart } from "../src/backend/wasm/inspb/buffer.js";
import { inspWidthPart } from "../src/backend/wasm/inspb/width.js";
import { inspQuotePart } from "../src/backend/wasm/inspb/quote.js";
import { inspLeavesPart } from "../src/backend/wasm/inspb/leaves.js";
import { inspStackPart } from "../src/backend/wasm/inspb/stack.js";
import { inspFramesPart } from "../src/backend/wasm/inspb/frames.js";
import { inspGroupPart } from "../src/backend/wasm/inspb/group.js";
import { inspEndPart } from "../src/backend/wasm/inspb/end.js";
import { inspCircularPart } from "../src/backend/wasm/inspb/circular.js";
import { inspErrorsPart } from "../src/backend/wasm/inspb/errors.js";
import { inspDynPart } from "../src/backend/wasm/inspb/dyn.js";
import { inspDynWalkPart } from "../src/backend/wasm/inspb/dyn-walk.js";
import { inspAssertRenderPart } from "../src/backend/wasm/inspb/assert-render.js";
import { inspCfValuePart } from "../src/backend/wasm/inspb/cf-value.js";
import { inspMyersForwardPart } from "../src/backend/wasm/inspb/myers-forward.js";
import { inspMyersBacktrackPart } from "../src/backend/wasm/inspb/myers-backtrack.js";
import { inspDiffPrintPart } from "../src/backend/wasm/inspb/diff-print.js";
import { NetBuilder } from "../src/backend/wasm/net.js";
import { netbPlumbingPart } from "../src/backend/wasm/netb/plumbing.js";
import { netbTypeAccessorsPart } from "../src/backend/wasm/netb/type-accessors.js";
import { netbTypesPart } from "../src/backend/wasm/netb/types.js";
import { netbFieldsPart } from "../src/backend/wasm/netb/fields.js";
import { netbRecordsPart } from "../src/backend/wasm/netb/records.js";
import { netbListenersPart } from "../src/backend/wasm/netb/listeners.js";
import { netbErrorsPart } from "../src/backend/wasm/netb/errors.js";
import { netbIpPart } from "../src/backend/wasm/netb/ip.js";
import { netbReadablePushPart } from "../src/backend/wasm/netb/readable-push.js";
import { netbReadableReadPart } from "../src/backend/wasm/netb/readable-read.js";
import { netbReadableFlowPart } from "../src/backend/wasm/netb/readable-flow.js";
import { netbWritableWritePart } from "../src/backend/wasm/netb/writable-write.js";
import { netbWritableOnwritePart } from "../src/backend/wasm/netb/writable-onwrite.js";
import { netbHttpSocketPart } from "../src/backend/wasm/netb/http-socket.js";
import { netbFinishPart } from "../src/backend/wasm/netb/finish.js";
import { netbDestroyPart } from "../src/backend/wasm/netb/destroy.js";
import { netbSocketPart } from "../src/backend/wasm/netb/socket.js";
import { netbHostRequestsPart } from "../src/backend/wasm/netb/host-requests.js";
import { netbServerPart } from "../src/backend/wasm/netb/server.js";
import { netbConnectPart } from "../src/backend/wasm/netb/connect.js";
import { netbLookupPart } from "../src/backend/wasm/netb/lookup.js";
import { netbEventsPart } from "../src/backend/wasm/netb/events.js";
import { netbLoopPart } from "../src/backend/wasm/netb/loop.js";
import { PathBuilder } from "../src/backend/wasm/path.js";
import { pathInternalsPart } from "../src/backend/wasm/pathb/internals.js";
import { pathPosixComponentsPart } from "../src/backend/wasm/pathb/posix-components.js";
import { pathPosixNormalizeJoinPart } from "../src/backend/wasm/pathb/posix-normalize-join.js";
import { pathPosixResolvePart } from "../src/backend/wasm/pathb/posix-resolve.js";
import { pathPosixRelativePart } from "../src/backend/wasm/pathb/posix-relative.js";
import { pathWin32PredicatesPart } from "../src/backend/wasm/pathb/win32-predicates.js";
import { pathWin32DirnameExtnamePart } from "../src/backend/wasm/pathb/win32-dirname-extname.js";
import { pathWin32BasenamePart } from "../src/backend/wasm/pathb/win32-basename.js";
import { pathWin32NormalizeRawPart } from "../src/backend/wasm/pathb/win32-normalize-raw.js";
import { pathWin32JoinPart } from "../src/backend/wasm/pathb/win32-join.js";
import { pathWin32ResolvePart } from "../src/backend/wasm/pathb/win32-resolve.js";
import { pathWin32RelativePart } from "../src/backend/wasm/pathb/win32-relative.js";
import { HttpBuilder } from "../src/backend/wasm/http.js";
import { httpbPlumbingPart } from "../src/backend/wasm/httpb/plumbing.js";
import { httpbTypeAccessorsPart } from "../src/backend/wasm/httpb/type-accessors.js";
import { httpbTypesPart } from "../src/backend/wasm/httpb/types.js";
import { httpbListenersPart } from "../src/backend/wasm/httpb/listeners.js";
import { httpbStringsPart } from "../src/backend/wasm/httpb/strings.js";
import { httpbParserCallbacksPart } from "../src/backend/wasm/httpb/parser-callbacks.js";
import { httpbParserPart } from "../src/backend/wasm/httpb/parser.js";
import { httpbCommonPart } from "../src/backend/wasm/httpb/common.js";
import { httpbIncomingReadPart } from "../src/backend/wasm/httpb/incoming-read.js";
import { httpbIncomingEndPart } from "../src/backend/wasm/httpb/incoming-end.js";
import { httpbPipePart } from "../src/backend/wasm/httpb/pipe.js";
import { httpbOutgoingHeadersPart } from "../src/backend/wasm/httpb/outgoing-headers.js";
import { httpbOutgoingWritePart } from "../src/backend/wasm/httpb/outgoing-write.js";
import { httpbOutgoingStoreHeaderPart } from "../src/backend/wasm/httpb/outgoing-store-header.js";
import { httpbOutgoingEndPart } from "../src/backend/wasm/httpb/outgoing-end.js";
import { httpbIncomingHeadersPart } from "../src/backend/wasm/httpb/incoming-headers.js";
import { httpbServerResponsePart } from "../src/backend/wasm/httpb/server-response.js";
import { httpbServerPart } from "../src/backend/wasm/httpb/server.js";
import { httpbServerConnectionPart } from "../src/backend/wasm/httpb/server-connection.js";
import { httpbClientRequestPart } from "../src/backend/wasm/httpb/client-request.js";
import { httpbClientSocketPart } from "../src/backend/wasm/httpb/client-socket.js";
import { httpbAgentPart } from "../src/backend/wasm/httpb/agent.js";
import { httpbAgentSocketsPart } from "../src/backend/wasm/httpb/agent-sockets.js";
import { httpbSurfacePart } from "../src/backend/wasm/httpb/surface.js";
import { RegexInterpreterBuilder } from "../src/backend/wasm/regex-interpreter.js";
import { reInterpSupportPart } from "../src/backend/wasm/reinterp/support.js";
import { reInterpCapturesPart } from "../src/backend/wasm/reinterp/captures.js";
import { reInterpCharsPart } from "../src/backend/wasm/reinterp/chars.js";
import { reInterpBacktrackPart } from "../src/backend/wasm/reinterp/backtrack.js";
import { reInterpBackrefClassesPart } from "../src/backend/wasm/reinterp/backref-classes.js";
import { reInterpDispatchPart } from "../src/backend/wasm/reinterp/dispatch.js";
import { reInterpExecPart } from "../src/backend/wasm/reinterp/exec.js";
import { reInterpExecAtPart } from "../src/backend/wasm/reinterp/exec-at.js";
import { UrlEngine } from "../src/backend/wasm/url-whatwg.js";
import { urlwPlumbingPart } from "../src/backend/wasm/urlw/plumbing.js";
import { urlwTypeAccessorsPart } from "../src/backend/wasm/urlw/type-accessors.js";
import { urlwScanPart } from "../src/backend/wasm/urlw/scan.js";
import { urlwHostPart } from "../src/backend/wasm/urlw/host.js";
import { urlwParserPart } from "../src/backend/wasm/urlw/parser.js";
import { urlwApiPart } from "../src/backend/wasm/urlw/api.js";
import { urlwUtf16Part } from "../src/backend/wasm/urlw/utf16.js";
import { urlwSearchParamsPart } from "../src/backend/wasm/urlw/search-params.js";
import { urlwFileUrlsPart } from "../src/backend/wasm/urlw/file-urls.js";
import { urlwHttpClientPart } from "../src/backend/wasm/urlw/http-client.js";
import { FunctionLowering } from "../src/backend/wasm/smb/function-lowering.js";
import { smbEntryPart } from "../src/backend/wasm/smb/entry.js";
import { smbHoistPart } from "../src/backend/wasm/smb/hoist.js";
import { smbPositionsPart } from "../src/backend/wasm/smb/positions.js";
import { smbFramePart } from "../src/backend/wasm/smb/frame.js";
import { smbCompletionPart } from "../src/backend/wasm/smb/completion.js";
import { smbStatesPart } from "../src/backend/wasm/smb/states.js";
import { smbSuspensionPart } from "../src/backend/wasm/smb/suspension.js";
import { smbControlFlowPart } from "../src/backend/wasm/smb/control-flow.js";
import { smbEmittedPart } from "../src/backend/wasm/smb/emitted.js";
import { FsBuilder } from "../src/backend/wasm/fs.js";
import { fsStagingPart } from "../src/backend/wasm/fsb/staging.js";
import { fsThrowStatusPart } from "../src/backend/wasm/fsb/throw-status.js";
import { fsReadOpsPart } from "../src/backend/wasm/fsb/read-ops.js";
import { fsWatchPart } from "../src/backend/wasm/fsb/watch.js";
import { fsWriteOpsPart } from "../src/backend/wasm/fsb/write-ops.js";
import { fsSimpleOpsPart } from "../src/backend/wasm/fsb/simple-ops.js";
import { fsRmPart } from "../src/backend/wasm/fsb/rm.js";
import { fsAccessModePart } from "../src/backend/wasm/fsb/access-mode.js";
import { fsTwoPathPart } from "../src/backend/wasm/fsb/two-path.js";
import { fsFdSyncPart } from "../src/backend/wasm/fsb/fd-sync.js";
import { fsFileHandlePart } from "../src/backend/wasm/fsb/filehandle.js";
import { fsStatPart } from "../src/backend/wasm/fsb/stat.js";
import { fsRealpathPart } from "../src/backend/wasm/fsb/realpath.js";
import { RegexCompilerBuilder } from "../src/backend/wasm/regex-compiler.js";
import { rxcInlinePart } from "../src/backend/wasm/rxc/inline.js";
import { rxcPatternAccessPart } from "../src/backend/wasm/rxc/pattern-access.js";
import { rxcBytecodePart } from "../src/backend/wasm/rxc/bytecode.js";
import { rxcCharRangesPart } from "../src/backend/wasm/rxc/char-ranges.js";
import { rxcUnicodePropertyPart } from "../src/backend/wasm/rxc/unicode-property.js";
import { rxcEscapesClassesPart } from "../src/backend/wasm/rxc/escapes-classes.js";
import { rxcCapturesPart } from "../src/backend/wasm/rxc/captures.js";
import { rxcQuantifierPart } from "../src/backend/wasm/rxc/quantifier.js";
import { rxcAtomsPart } from "../src/backend/wasm/rxc/atoms.js";
import { rxcGroupsPart } from "../src/backend/wasm/rxc/groups.js";
import { rxcParsePart } from "../src/backend/wasm/rxc/parse.js";
import { rxcAnnexBPart } from "../src/backend/wasm/rxc/annex-b.js";

class Probe {
  base(): number {
    return 1;
  }
  get size(): number {
    return 2;
  }
}

describe("installPart", () => {
  test("defines each method as the class body defines one (writable, configurable, not enumerable), with this the instance", () => {
    class C extends Probe {}
    const part = {
      plusOne(): number {
        return this.base() + 1;
      },
    } satisfies ThisType<C> & PartMethods;
    installPart(C, part);
    const added = Object.getOwnPropertyDescriptor(C.prototype, "plusOne");
    const own = Object.getOwnPropertyDescriptor(Probe.prototype, "base");
    expect(added?.value).toBe(part.plusOne);
    expect({ ...added, value: null }).toEqual({ ...own, value: null });
    expect((new C() as C & typeof part).plusOne()).toBe(2);
    expect(Object.keys(C.prototype)).toEqual([]);
  });

  test("refuses a name the class body defines, a method or an accessor, and installs nothing", () => {
    class C extends Probe {
      own(): number {
        return 3;
      }
    }
    const fresh = (): number => 0;
    expect(() => installPart(C, { fresh, own: () => 4 })).toThrow(/C\.own is already defined/);
    expect(() => installPart(C, { base: () => 4 })).toThrow(/C\.base is already defined/);
    expect(() => installPart(C, { size: () => 4 })).toThrow(/C\.size is already defined/);
    expect(Object.hasOwn(C.prototype, "fresh")).toBe(false);
    expect(new C().own()).toBe(3);
  });

  test("refuses a name an earlier part installed, and a name inherited from Object.prototype", () => {
    class C {}
    installPart(C, { once: () => 1 });
    expect(() => installPart(C, { once: () => 2 })).toThrow(/C\.once is already defined/);
    expect(() => installPart(C, { constructor: () => 2 })).toThrow(/C\.constructor is already defined/);
    expect(() => installPart(C, { toString: () => "x" })).toThrow(/C\.toString is already defined/);
  });

  test("refuses a property that is neither a plain method nor a get-only accessor", () => {
    class C {}
    const both = {
      get g(): number {
        return 1;
      },
      set g(_: number) {},
    };
    const setter = Object.defineProperty({}, "s", { set: () => {}, enumerable: true }) as PartAccessors;
    expect(() => installPart(C, { ok: () => 1, n: 1 } as unknown as PartMethods)).toThrow(/n is neither a plain method nor a get-only accessor/);
    expect(() => installPart(C, both)).toThrow(/g is neither a plain method nor a get-only accessor/);
    expect(() => installPart(C, setter)).toThrow(/s is neither a plain method nor a get-only accessor/);
    expect(Object.getOwnPropertyNames(C.prototype)).toEqual(["constructor"]);
  });

  test("defines each get-only accessor as the class body defines one (configurable, not enumerable, no setter), with this the instance", () => {
    class C extends Probe {}
    const part = {
      get twice(): number {
        return this.size * 2;
      },
    } satisfies ThisType<C> & PartAccessors;
    installPart(C, part);
    const added = Object.getOwnPropertyDescriptor(C.prototype, "twice");
    const own = Object.getOwnPropertyDescriptor(Probe.prototype, "size");
    expect(added?.get).toBe(Object.getOwnPropertyDescriptor(part, "twice")?.get);
    expect({ ...added, get: null }).toEqual({ ...own, get: null });
    expect((new C() as C & typeof part).twice).toBe(4);
    expect(Object.keys(C.prototype)).toEqual([]);
    expect(installedPartMethods(C)).toEqual(["twice"]);
  });

  test("refuses an accessor named like a member, and installs nothing", () => {
    class C extends Probe {}
    installPart(C, { early: () => 0 });
    const clash = (name: string): PartAccessors =>
      Object.defineProperty({ get fresh(): number { return 0; } }, name, { get: () => 1, enumerable: true });
    expect(() => installPart(C, clash("size"))).toThrow(/C\.size is already defined/);
    expect(() => installPart(C, clash("base"))).toThrow(/C\.base is already defined/);
    expect(() => installPart(C, clash("early"))).toThrow(/C\.early is already defined/);
    expect(() => installPart(C, clash("valueOf"))).toThrow(/C\.valueOf is already defined/);
    expect(Object.hasOwn(C.prototype, "fresh")).toBe(false);
    expect(installedPartMethods(C)).toEqual(["early"]);
  });

  test("records what it installed, per class and in order; a refused part records nothing", () => {
    class C {}
    class D {}
    expect(installedPartMethods(C)).toEqual([]);
    installPart(C, { a: () => 1, b: () => 2 });
    installPart(D, { d: () => 4 });
    expect(() => installPart(C, { c: () => 3, a: () => 5 })).toThrow(/C\.a is already defined/);
    installPart(C, { c: () => 3 });
    expect(installedPartMethods(C)).toEqual(["a", "b", "c"]);
    expect(installedPartMethods(D)).toEqual(["d"]);
  });

  test("hands out a frozen copy of the record, which a caller cannot change", () => {
    class C {}
    installPart(C, { a: () => 1 });
    const seen = installedPartMethods(C);
    expect(Object.isFrozen(seen)).toBe(true);
    expect(() => (seen as (string | symbol)[]).push("forged")).toThrow(TypeError);
    installPart(C, { b: () => 2 });
    expect(seen).toEqual(["a"]);
    expect(installedPartMethods(C)).toEqual(["a", "b"]);
  });
});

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
    ["dynFromPart", dynFromPart],
    ["dynMatchPart", dynMatchPart],
    ["dynFitsPart", dynFitsPart],
    ["dynCheckPart", dynCheckPart],
    ["dynFnBoundaryPart", dynFnBoundaryPart],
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
  test("has no own property named like a method installPart put on Assembler.prototype", () => {
    const loc: SrcLoc = { file: "shadow.ts", start: 0, end: 0 };
    const mod: IrModule = {
      irVersion: 3,
      sourceFile: "shadow.ts",
      entry: "%main",
      functions: [{ name: "%main", params: [], returnType: VOID, locals: [], body: [], loc }],
    };
    const refuse = (kind: string): never => {
      throw new Error(`unexpected refusal: ${kind}`);
    };
    const asm = new Assembler(inlineArrayCallbacks(lowerResumableFunctions(mod, refuse)), refuse);
    const names = installedPartMethods(Assembler);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(asm, n))).toEqual([]);
    // Control: the instance does carry the class's fields as own
    // properties, so the check above can see a shadowing one.
    expect(Object.hasOwn(asm, "mb")).toBe(true);
  });
});

describe("the BytesBuilder's parts", () => {
  const bytesParts: [string, object][] = [
    ["bytesElementPart", bytesElementPart],
    ["bytesArrayBufferPart", bytesArrayBufferPart],
    ["bytesConstructPart", bytesConstructPart],
    ["bytesArrayMethodsPart", bytesArrayMethodsPart],
    ["bytesErrorsPart", bytesErrorsPart],
    ["bytesBufferIntPart", bytesBufferIntPart],
    ["bytesBufferFloatPart", bytesBufferFloatPart],
    ["bytesBufferVarPart", bytesBufferVarPart],
    ["bytesBufferSearchPart", bytesBufferSearchPart],
    ["bytesBufferFillPart", bytesBufferFillPart],
    ["bytesBufferCompareCopyPart", bytesBufferCompareCopyPart],
    ["bytesEncodingPart", bytesEncodingPart],
    ["bytesToStringPart", bytesToStringPart],
    ["bytesFromStringPart", bytesFromStringPart],
    ["bytesWriteStringPart", bytesWriteStringPart],
    ["bytesConcatPart", bytesConcatPart],
    ["bytesDataViewPart", bytesDataViewPart],
  ];

  test("the parts listed here are exactly the parts typedarrays.ts installs", () => {
    const listed = bytesParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(BytesBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on BytesBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of bytesParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(BytesBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a BytesBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as BytesDeps; // the constructor only stores it
    const bytes = new BytesBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(BytesBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bytes, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bytes, "fns")).toBe(true);
  });
});

describe("the DynBuilder's parts", () => {
  const dynParts: [string, object][] = [
    ["dynBasePart", dynBasePart],
    ["dynObjPart", dynObjPart],
    ["dynBuiltinMethodsPart", dynBuiltinMethodsPart],
    ["dynForOfMapsPart", dynForOfMapsPart],
    ["dynTypedUrlPart", dynTypedUrlPart],
    ["dynRegexPart", dynRegexPart],
    ["dynLinkedObjectsPart", dynLinkedObjectsPart],
    ["dynFuncPart", dynFuncPart],
    ["dynReceiverConstsPart", dynReceiverConstsPart],
    ["dynViewsPart", dynViewsPart],
    ["dynViewOpsPart", dynViewOpsPart],
    ["dynFrontsPart", dynFrontsPart],
    ["dynEqualityPart", dynEqualityPart],
    ["dynDeepEqualPart", dynDeepEqualPart],
    ["dynToStringPart", dynToStringPart],
    ["dynToStringUserPart", dynToStringUserPart],
    ["dynErrorStringsPart", dynErrorStringsPart],
    ["dynErrorGuardsPart", dynErrorGuardsPart],
    ["dynKeysOrderPart", dynKeysOrderPart],
    ["dynKeyGetPart", dynKeyGetPart],
    ["dynKindsPart", dynKindsPart],
    ["dynKeySetPart", dynKeySetPart],
    ["dynHasKeyPart", dynHasKeyPart],
    ["dynErrorUserPart", dynErrorUserPart],
    ["dynObjWalkPart", dynObjWalkPart],
    ["dynAssignPart", dynAssignPart],
    ["dynIterProtocolPart", dynIterProtocolPart],
    ["dynSpreadPart", dynSpreadPart],
    ["dynTypeCheckPart", dynTypeCheckPart],
    ["dynErrorEncodingPart", dynErrorEncodingPart],
    ["dynFnPropsPart", dynFnPropsPart],
    ["dynDispatchPart", dynDispatchPart],
    ["dynInvokeRawPart", dynInvokeRawPart],
    ["dynStrReplacePart", dynStrReplacePart],
    ["dynAccessorsPart", dynAccessorsPart],
  ];

  test("the parts listed here are exactly the parts dyn.ts installs", () => {
    const listed = dynParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DynBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on DynBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dynParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(DynBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a DynBuilder instance has no own property named like a member installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof DynBuilder>[1]; // the constructor only stores it
    const dyn = new DynBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(DynBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(dyn, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(dyn, "fns")).toBe(true);
  });
});

describe("the VecBuilder's parts", () => {
  const vecParts: [string, object][] = [
    ["vecReadPart", vecReadPart],
    ["vecWritePart", vecWritePart],
    ["vecJoinPart", vecJoinPart],
    ["vecSearchPart", vecSearchPart],
    ["vecCopyPart", vecCopyPart],
  ];

  test("the parts listed here are exactly the parts arrays.ts installs", () => {
    const listed = vecParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(VecBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on VecBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of vecParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(VecBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a VecBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof VecBuilder>[1]; // the constructor only stores it
    const built = new VecBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(VecBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(built, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(built, "fns")).toBe(true);
  });
});

describe("the MapBuilder's parts", () => {
  const mapParts: [string, object][] = [
    ["mapHashPart", mapHashPart],
    ["mapTablePart", mapTablePart],
    ["mapInsertPart", mapInsertPart],
    ["mapOpsPart", mapOpsPart],
    ["mapIterPart", mapIterPart],
    ["mapConvertPart", mapConvertPart],
  ];

  test("the parts listed here are exactly the parts maps.ts installs", () => {
    const listed = mapParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(MapBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on MapBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of mapParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(MapBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a MapBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof MapBuilder>[1]; // the constructor only stores it
    const built = new MapBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(MapBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(built, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(built, "fns")).toBe(true);
  });
});

describe("the ObjModel's parts", () => {
  const omParts: [string, object][] = [
    ["omKitPart", omKitPart],
    ["omEntriesPart", omEntriesPart],
    ["omCellsPart", omCellsPart],
    ["omSetPart", omSetPart],
    ["omProtoPart", omProtoPart],
    ["omDefinePart", omDefinePart],
    ["omDescriptorsPart", omDescriptorsPart],
    ["omKeysPart", omKeysPart],
    ["omDeletePart", omDeletePart],
    ["omIntegrityPart", omIntegrityPart],
    ["omConstructPart", omConstructPart],
    ["omBindPart", omBindPart],
    ["omDynClassPart", omDynClassPart],
  ];

  test("the parts listed here are exactly the parts objmodel.ts installs", () => {
    const listed = omParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ObjModel)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ObjModel.prototype, as installed, not enumerable", () => {
    for (const [name, part] of omParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ObjModel.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an ObjModel instance has no own property named like a method installPart put on its prototype", () => {
    const dyn = {} as ConstructorParameters<typeof ObjModel>[0]; // the constructor only stores it
    const om = new ObjModel(dyn);
    const names = installedPartMethods(ObjModel);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(om, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(om, "d")).toBe(true);
    expect(Object.hasOwn(om, "boundType")).toBe(true);
  });
});

describe("the StreamBuilder's parts", () => {
  const streamParts: [string, object][] = [
    ["sbTypesPart", sbTypesPart],
    ["sbTickPart", sbTickPart],
    ["sbEncodingPart", sbEncodingPart],
    ["sbPushPart", sbPushPart],
    ["sbReadPart", sbReadPart],
    ["sbFlowPart", sbFlowPart],
    ["sbConsumersPart", sbConsumersPart],
    ["sbFromArrayPart", sbFromArrayPart],
    ["sbPipePart", sbPipePart],
    ["sbDestroyPart", sbDestroyPart],
    ["sbReadableOpsPart", sbReadableOpsPart],
    ["sbFinishedPart", sbFinishedPart],
    ["sbPipelinePart", sbPipelinePart],
    ["sbPropsPart", sbPropsPart],
    ["sbWritePart", sbWritePart],
    ["sbAfterWritePart", sbAfterWritePart],
    ["sbWriteCompletionPart", sbWriteCompletionPart],
    ["sbTransformPart", sbTransformPart],
    ["sbWritableOpsPart", sbWritableOpsPart],
    ["sbOverridesPart", sbOverridesPart],
  ];

  test("the parts listed here are exactly the parts stream.ts installs", () => {
    const listed = streamParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(StreamBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on StreamBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of streamParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(StreamBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a StreamBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof StreamBuilder>[0];
    const deps = {} as ConstructorParameters<typeof StreamBuilder>[1];
    const sb = new StreamBuilder(mb, deps);
    const names = installedPartMethods(StreamBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(sb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(sb, "fns")).toBe(true);
    expect(Object.hasOwn(sb, "finCleanupStructField")).toBe(true);
  });
});

describe("the JsonBuilder's parts", () => {
  const jsonParts: [string, object][] = [
    ["jbCursorPart", jbCursorPart],
    ["jbErrorsPart", jbErrorsPart],
    ["jbStringPart", jbStringPart],
    ["jbNumberPart", jbNumberPart],
    ["jbValuePart", jbValuePart],
    ["jbSdcShiftPart", jbSdcShiftPart],
    ["jbSdcRoundPart", jbSdcRoundPart],
    ["jbSdcPart", jbSdcPart],
    ["jbFixedPart", jbFixedPart],
    ["jbPrecisionPart", jbPrecisionPart],
    ["jbBufferPart", jbBufferPart],
    ["jbIndentPart", jbIndentPart],
    ["jbCircularPart", jbCircularPart],
    ["jbDynEntryPart", jbDynEntryPart],
    ["jbPutDynPart", jbPutDynPart],
  ];

  test("the parts listed here are exactly the parts json.ts installs", () => {
    const listed = jsonParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(JsonBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on JsonBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of jsonParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(JsonBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a JsonBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof JsonBuilder>[0];
    const deps = {} as ConstructorParameters<typeof JsonBuilder>[1];
    const jb = new JsonBuilder(mb, deps);
    const names = installedPartMethods(JsonBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(jb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(jb, "fns")).toBe(true);
    expect(Object.hasOwn(jb, "jbDepthG")).toBe(true);
  });
});

describe("the InspectBuilder's parts", () => {
  const inspParts: [string, object][] = [
    ["inspBufferPart", inspBufferPart],
    ["inspWidthPart", inspWidthPart],
    ["inspQuotePart", inspQuotePart],
    ["inspLeavesPart", inspLeavesPart],
    ["inspStackPart", inspStackPart],
    ["inspFramesPart", inspFramesPart],
    ["inspGroupPart", inspGroupPart],
    ["inspEndPart", inspEndPart],
    ["inspCircularPart", inspCircularPart],
    ["inspErrorsPart", inspErrorsPart],
    ["inspDynPart", inspDynPart],
    ["inspDynWalkPart", inspDynWalkPart],
    ["inspAssertRenderPart", inspAssertRenderPart],
    ["inspCfValuePart", inspCfValuePart],
    ["inspMyersForwardPart", inspMyersForwardPart],
    ["inspMyersBacktrackPart", inspMyersBacktrackPart],
    ["inspDiffPrintPart", inspDiffPrintPart],
  ];

  test("the parts listed here are exactly the parts inspect.ts installs", () => {
    const listed = inspParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(InspectBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on InspectBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of inspParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(InspectBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an InspectBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof InspectBuilder>[0];
    const deps = {} as ConstructorParameters<typeof InspectBuilder>[1];
    const ib = new InspectBuilder(mb, deps);
    const names = installedPartMethods(InspectBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ib, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ib, "fns")).toBe(true);
    expect(Object.hasOwn(ib, "ibField")).toBe(true);
  });
});

describe("the NetBuilder's parts", () => {
  const netParts: [string, object][] = [
    ["netbPlumbingPart", netbPlumbingPart],
    ["netbTypeAccessorsPart", netbTypeAccessorsPart],
    ["netbTypesPart", netbTypesPart],
    ["netbFieldsPart", netbFieldsPart],
    ["netbRecordsPart", netbRecordsPart],
    ["netbListenersPart", netbListenersPart],
    ["netbErrorsPart", netbErrorsPart],
    ["netbIpPart", netbIpPart],
    ["netbReadablePushPart", netbReadablePushPart],
    ["netbReadableReadPart", netbReadableReadPart],
    ["netbReadableFlowPart", netbReadableFlowPart],
    ["netbWritableWritePart", netbWritableWritePart],
    ["netbWritableOnwritePart", netbWritableOnwritePart],
    ["netbHttpSocketPart", netbHttpSocketPart],
    ["netbFinishPart", netbFinishPart],
    ["netbDestroyPart", netbDestroyPart],
    ["netbSocketPart", netbSocketPart],
    ["netbHostRequestsPart", netbHostRequestsPart],
    ["netbServerPart", netbServerPart],
    ["netbConnectPart", netbConnectPart],
    ["netbLookupPart", netbLookupPart],
    ["netbEventsPart", netbEventsPart],
    ["netbLoopPart", netbLoopPart],
  ];

  test("the parts listed here are exactly the parts net.ts installs", () => {
    const listed = netParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(NetBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on NetBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of netParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(NetBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a NetBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof NetBuilder>[0];
    const deps = {} as ConstructorParameters<typeof NetBuilder>[1];
    const nb = new NetBuilder(mb, deps);
    const names = installedPartMethods(NetBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(nb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(nb, "fns")).toBe(true);
    expect(Object.hasOwn(nb, "globalsField")).toBe(true);
  });
});

describe("the PathBuilder's parts", () => {
  const pathParts: [string, object][] = [
    ["pathInternalsPart", pathInternalsPart],
    ["pathPosixComponentsPart", pathPosixComponentsPart],
    ["pathPosixNormalizeJoinPart", pathPosixNormalizeJoinPart],
    ["pathPosixResolvePart", pathPosixResolvePart],
    ["pathPosixRelativePart", pathPosixRelativePart],
    ["pathWin32PredicatesPart", pathWin32PredicatesPart],
    ["pathWin32DirnameExtnamePart", pathWin32DirnameExtnamePart],
    ["pathWin32BasenamePart", pathWin32BasenamePart],
    ["pathWin32NormalizeRawPart", pathWin32NormalizeRawPart],
    ["pathWin32JoinPart", pathWin32JoinPart],
    ["pathWin32ResolvePart", pathWin32ResolvePart],
    ["pathWin32RelativePart", pathWin32RelativePart],
  ];

  test("the parts listed here are exactly the parts path.ts installs", () => {
    const listed = pathParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(PathBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on PathBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of pathParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(PathBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a PathBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof PathBuilder>[0];
    const deps = {} as ConstructorParameters<typeof PathBuilder>[1];
    const pb = new PathBuilder(mb, deps);
    const names = installedPartMethods(PathBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(pb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(pb, "fns")).toBe(true);
    expect(Object.hasOwn(pb, "cwdGlobal")).toBe(true);
  });
});

describe("the HttpBuilder's parts", () => {
  const httpParts: [string, object][] = [
    ["httpbPlumbingPart", httpbPlumbingPart],
    ["httpbTypeAccessorsPart", httpbTypeAccessorsPart],
    ["httpbTypesPart", httpbTypesPart],
    ["httpbListenersPart", httpbListenersPart],
    ["httpbStringsPart", httpbStringsPart],
    ["httpbParserCallbacksPart", httpbParserCallbacksPart],
    ["httpbParserPart", httpbParserPart],
    ["httpbCommonPart", httpbCommonPart],
    ["httpbIncomingReadPart", httpbIncomingReadPart],
    ["httpbIncomingEndPart", httpbIncomingEndPart],
    ["httpbPipePart", httpbPipePart],
    ["httpbOutgoingHeadersPart", httpbOutgoingHeadersPart],
    ["httpbOutgoingWritePart", httpbOutgoingWritePart],
    ["httpbOutgoingStoreHeaderPart", httpbOutgoingStoreHeaderPart],
    ["httpbOutgoingEndPart", httpbOutgoingEndPart],
    ["httpbIncomingHeadersPart", httpbIncomingHeadersPart],
    ["httpbServerResponsePart", httpbServerResponsePart],
    ["httpbServerPart", httpbServerPart],
    ["httpbServerConnectionPart", httpbServerConnectionPart],
    ["httpbClientRequestPart", httpbClientRequestPart],
    ["httpbClientSocketPart", httpbClientSocketPart],
    ["httpbAgentPart", httpbAgentPart],
    ["httpbAgentSocketsPart", httpbAgentSocketsPart],
    ["httpbSurfacePart", httpbSurfacePart],
  ];

  test("the parts listed here are exactly the parts http.ts installs", () => {
    const listed = httpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(HttpBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on HttpBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of httpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(HttpBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an HttpBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof HttpBuilder>[0];
    const deps = {} as ConstructorParameters<typeof HttpBuilder>[1];
    const hb = new HttpBuilder(mb, deps);
    const names = installedPartMethods(HttpBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(hb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(hb, "fns")).toBe(true);
    expect(Object.hasOwn(hb, "globalsField")).toBe(true);
  });
});

describe("the RegexInterpreterBuilder's parts", () => {
  const reInterpParts: [string, object][] = [
    ["reInterpSupportPart", reInterpSupportPart],
    ["reInterpCapturesPart", reInterpCapturesPart],
    ["reInterpCharsPart", reInterpCharsPart],
    ["reInterpBacktrackPart", reInterpBacktrackPart],
    ["reInterpBackrefClassesPart", reInterpBackrefClassesPart],
    ["reInterpDispatchPart", reInterpDispatchPart],
    ["reInterpExecPart", reInterpExecPart],
    ["reInterpExecAtPart", reInterpExecAtPart],
  ];

  test("the parts listed here are exactly the parts regex-interpreter.ts installs", () => {
    const listed = reInterpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexInterpreterBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on RegexInterpreterBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of reInterpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(RegexInterpreterBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a RegexInterpreterBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor builds the bytecode and capture array types and the
    // \s / \S tables, so it needs a real ModuleBuilder.
    const mb = new ModuleBuilder();
    const ri = new RegexInterpreterBuilder(mb, mb.arrayType("i16", true));
    const names = installedPartMethods(RegexInterpreterBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ri, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ri, "fns")).toBe(true);
    expect(Object.hasOwn(ri, "scratchGlobals")).toBe(true);
  });
});

describe("the UrlEngine's parts", () => {
  const urlwParts: [string, object][] = [
    ["urlwPlumbingPart", urlwPlumbingPart],
    ["urlwTypeAccessorsPart", urlwTypeAccessorsPart],
    ["urlwScanPart", urlwScanPart],
    ["urlwHostPart", urlwHostPart],
    ["urlwParserPart", urlwParserPart],
    ["urlwApiPart", urlwApiPart],
    ["urlwUtf16Part", urlwUtf16Part],
    ["urlwSearchParamsPart", urlwSearchParamsPart],
    ["urlwFileUrlsPart", urlwFileUrlsPart],
    ["urlwHttpClientPart", urlwHttpClientPart],
  ];

  test("the parts listed here are exactly the parts url-whatwg.ts installs", () => {
    const listed = urlwParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(UrlEngine)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on UrlEngine.prototype, as installed, not enumerable", () => {
    for (const [name, part] of urlwParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(UrlEngine.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a UrlEngine instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof UrlEngine>[0];
    const deps = {} as ConstructorParameters<typeof UrlEngine>[1];
    const ue = new UrlEngine(mb, deps);
    const names = installedPartMethods(UrlEngine);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ue, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ue, "fns")).toBe(true);
    expect(Object.hasOwn(ue, "obT16_")).toBe(true);
  });
});

describe("the FunctionLowering's parts", () => {
  const smbParts: [string, object][] = [
    ["smbEntryPart", smbEntryPart],
    ["smbHoistPart", smbHoistPart],
    ["smbPositionsPart", smbPositionsPart],
    ["smbFramePart", smbFramePart],
    ["smbCompletionPart", smbCompletionPart],
    ["smbStatesPart", smbStatesPart],
    ["smbSuspensionPart", smbSuspensionPart],
    ["smbControlFlowPart", smbControlFlowPart],
    ["smbEmittedPart", smbEmittedPart],
  ];

  test("the parts listed here are exactly the parts function-lowering.ts installs", () => {
    const listed = smbParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FunctionLowering)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FunctionLowering.prototype, as installed, not enumerable", () => {
    for (const [name, part] of smbParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FunctionLowering.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a FunctionLowering instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor reads only the function's loc, name, return type,
    // generator and locals.
    const mod = {} as ConstructorParameters<typeof FunctionLowering>[0];
    const fn = { locals: [] } as unknown as ConstructorParameters<typeof FunctionLowering>[1];
    const fl = new FunctionLowering(mod, fn, () => {});
    const names = installedPartMethods(FunctionLowering);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fl, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fl, "states")).toBe(true);
    expect(Object.hasOwn(fl, "refuse")).toBe(true);
  });
});

describe("the FsBuilder's parts", () => {
  const fsbParts: [string, object][] = [
    ["fsStagingPart", fsStagingPart],
    ["fsThrowStatusPart", fsThrowStatusPart],
    ["fsReadOpsPart", fsReadOpsPart],
    ["fsWatchPart", fsWatchPart],
    ["fsWriteOpsPart", fsWriteOpsPart],
    ["fsSimpleOpsPart", fsSimpleOpsPart],
    ["fsRmPart", fsRmPart],
    ["fsAccessModePart", fsAccessModePart],
    ["fsTwoPathPart", fsTwoPathPart],
    ["fsFdSyncPart", fsFdSyncPart],
    ["fsFileHandlePart", fsFileHandlePart],
    ["fsStatPart", fsStatPart],
    ["fsRealpathPart", fsRealpathPart],
  ];

  test("the parts listed here are exactly the parts fs.ts installs", () => {
    const listed = fsbParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of fsbParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FsBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a FsBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof FsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof FsBuilder>[1];
    const fb = new FsBuilder(mb, deps);
    const names = installedPartMethods(FsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fb, "fns")).toBe(true);
    expect(Object.hasOwn(fb, "deps")).toBe(true);
  });
});

describe("the RegexCompilerBuilder's parts", () => {
  const rxcParts: [string, object][] = [
    ["rxcInlinePart", rxcInlinePart],
    ["rxcPatternAccessPart", rxcPatternAccessPart],
    ["rxcBytecodePart", rxcBytecodePart],
    ["rxcCharRangesPart", rxcCharRangesPart],
    ["rxcUnicodePropertyPart", rxcUnicodePropertyPart],
    ["rxcEscapesClassesPart", rxcEscapesClassesPart],
    ["rxcCapturesPart", rxcCapturesPart],
    ["rxcQuantifierPart", rxcQuantifierPart],
    ["rxcAtomsPart", rxcAtomsPart],
    ["rxcGroupsPart", rxcGroupsPart],
    ["rxcParsePart", rxcParsePart],
    ["rxcAnnexBPart", rxcAnnexBPart],
  ];

  test("the parts listed here are exactly the parts regex-compiler.ts installs", () => {
    const listed = rxcParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexCompilerBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on RegexCompilerBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of rxcParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(RegexCompilerBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a RegexCompilerBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor reads only the bytecode type and makes two array
    // types; the rest it stores.
    const mb = { arrayType: () => 0 } as unknown as ConstructorParameters<typeof RegexCompilerBuilder>[0];
    const re = { bcType: 0 } as unknown as ConstructorParameters<typeof RegexCompilerBuilder>[2];
    const rc = new RegexCompilerBuilder(mb, 0, re, () => 0);
    const names = installedPartMethods(RegexCompilerBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(rc, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(rc, "fns")).toBe(true);
    expect(Object.hasOwn(rc, "g")).toBe(true);
  });
});

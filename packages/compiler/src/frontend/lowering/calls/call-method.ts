/* Method calls `recv.m(...)`: the intrinsic chain and the method fences
 * (lowerCallInner, calls/call-inner.ts, dispatches here). */
import { classUnionReceiver } from "../lower-class-unions.js";
import { lowerFileHandleMethodCall } from "../lower-filehandle.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { lowerIntlDtfCall } from "../lower-intl-dtf.js";
import { lowerWeakRefCall } from "../lower-weakref.js";
import { lowerGenMethodCall } from "../lower-generators.js";
import { IrExpr, JSVAL, isUnitType } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { lowerBigIntMethodCall, lowerBigIntStaticCall } from "../lower-bigint.js";
import { lowerArrayFromCall, lowerTypedArrayFromCall } from "../containers/array-from.js";
import { lowerGroupByStaticCall } from "../containers/group-by.js";
import { lowerIteratorHelperCall } from "../containers/iterator-helpers.js";
import { lowerObjectFromEntriesCall } from "../containers/from-entries.js";
import { lowerTupleReadMethodCall } from "../containers/tuple-receivers.js";
import { lowerChildStreamMethodCall, lowerProcStreamMethodCall } from "../builtins/child-methods.js";
import { lowerDirentMethodCall, lowerWatcherMethodCall } from "../builtins/fs-watch-dirent.js";
import { lowerPerfHooksCall } from "../builtins/fn-values.js";
import { lowerReflectApplyCall } from "../builtins/reflect-apply.js";
import { lowerReflectGetCall } from "../builtins/reflect-get.js";
import { lowerArrayCopyWithin, lowerArrayFill } from "../stdlib-members/array-length-fill.js";
import { lowerArrayMemberExtra } from "../stdlib-members/arrays.js";
import { lowerStringFromCodePoint, lowerStringMemberExtra } from "../stdlib-members/strings.js";
import { lowerPromiseAllTupleCall, lowerPromiseRejectCall } from "../exprs/promise-calls.js";
import { lowerStaticMethodCall } from "../classes/statics.js";
import { lowerStreamStaticCall } from "../stream/module-calls.js";
import { ambientUndefReadType, ambientUndefVarRootOf, contextualUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import {
  lowerSymbolStaticCall,
  lowerSymbolMethodCall,
  lowerIteratorStaticFence,
  lowerRegExpStaticCall,
  lowerIntlNumberFormatCall,
  lowerErrorCaptureStackTrace,
  lowerUrlStaticCall,
} from "./builtin-statics.js";
import { lowerDynReceiverMethodCall } from "./dyn-receiver.js";
import { lowerObjLitGenericMethodCall } from "./generic-fn-bindings.js";
import { lowerRecordHasOwnPropertyCall, lowerClassHasOwnPropertyCall } from "./has-own.js";
import { lowerObjectMethodCall } from "./method-calls.js";
import { lowerObjectStaticCall } from "./object-static.js";
import { lowerNumberToStringCall, lowerUnionToStringCall, lowerDefaultToStringCall, lowerPrimitiveProtoCall } from "./proto-methods.js";
import { lowerArrayIsArrayCall, lowerArrayBufferIsViewCall } from "./type-tests.js";
import type { CallThroughMember } from "./call-callee.js";
import { lowerProtoLiteralCall } from "../proto-literal/calls.js";

/** `recv.m(...)`: the intrinsic chain (builtin namespaces, the stdlib and
 * runtime receivers, class and object methods), then the ambient-root throw,
 * the dynamic union-of-arrays call, and the named fences. Never falls
 * through: a form nothing lowers is refused by name. */
export function lowerMemberMethodCall(L: Lowerer, expr: CallThroughMember): IrExpr {
  const intrinsic =
    // Builtin namespace imports first (`fs.readFileSync(...)` where fs
    // is `import * as fs from "node:fs"`): the same tables and fences
    // as named builtin imports — before anything below tries to lower
    // the namespace object itself as a receiver.
    L.lowerNamespaceBuiltinCall(expr, expr.expression) ??
    // SEMANTICS.md S161: prototype-literal methods and setPrototypeOf
    // (proto-literal/calls.ts), before the Object statics claim theirs.
    lowerProtoLiteralCall(L, expr) ??
    // The node:perf_hooks spoke: performance.now() and its
    // .bind(performance) function value over the runtime's
    // process-start-anchored monotonic clock.
    lowerPerfHooksCall(L, expr, expr.expression) ??
    // The composed crypto pattern (randomBytes(n).toString(enc))
    // — its receiver is a Buffer-typed CALL no other lowering claims.
    L.lowerCryptoComposedCall(expr, expr.expression) ??
    L.lowerProcessMethodCall(expr, expr.expression) ??
    L.lowerJsonMethodCall(expr, expr.expression) ??
    // Reflect.apply of a builtin rest-parameter fn (fixtures.js's
    // fixturesPath idiom) — before the stdlib member fence claims it.
    lowerReflectApplyCall(L, expr, expr.expression) ??
    // Reflect.get(target, key): the keyed read (builtins/reflect-get.ts).
    lowerReflectGetCall(L, expr, expr.expression) ??
    L.lowerNumberStaticCall(expr, expr.expression) ??
    L.lowerDateCall(expr, expr.expression) ??
    L.lowerTextCodecCall(expr, expr.expression) ??
    L.lowerStringStaticCall(expr, expr.expression) ??
    // Step 2B: string and array members with no intrinsic of their
    // own, desugared onto existing ones (stdlib-members/).
    lowerStringFromCodePoint(L, expr, expr.expression) ??
    lowerStringMemberExtra(L, expr, expr.expression) ??
    lowerArrayMemberExtra(L, expr, expr.expression) ??
    lowerArrayFill(L, expr, expr.expression) ??
    lowerArrayCopyWithin(L, expr, expr.expression) ??
    L.lowerStringLastIndexOfCall(expr, expr.expression) ??
    L.lowerPromiseMethodCall(expr, expr.expression) ??
    // Homogeneous promise-tuple literals claim BEFORE the static path
    // (whose array bound would fence them); Promise.reject follows it
    // (the static path leaves resolve/reject for the member fence).
    lowerPromiseAllTupleCall(L, expr, expr.expression) ??
    L.lowerPromiseStaticCall(expr, expr.expression) ??
    lowerPromiseRejectCall(L, expr, expr.expression) ??
    // Before the island path: regex-argument replace/replaceAll/split
    // lower STATICALLY; only the string-pattern overloads are island.
    L.lowerRegexMethodCall(expr, expr.expression) ??
    L.lowerUrlMethodCall(expr, expr.expression) ??
    L.lowerSearchParamsMethodCall(expr, expr.expression) ??
    L.lowerStatsMethodCall(expr, expr.expression) ??
    // fs/promises FileHandle receivers (lower-filehandle.ts).
    (ts.isPropertyAccessExpression(expr.expression) ? lowerFileHandleMethodCall(L, expr, expr.expression) : null) ??
    L.lowerChildMethodCall(expr, expr.expression) ??
    // Piped child-output stream receivers — on/once("data" | "end").
    lowerChildStreamMethodCall(L, expr, expr.expression) ??
    // First-class process-stream receivers — write(data).
    lowerProcStreamMethodCall(L, expr, expr.expression) ??
    // FSWatcher receivers — close() (fs.watch's handle).
    lowerWatcherMethodCall(L, expr, expr.expression) ??
    // Atomics.wait — the synchronous-sleep idiom (no threads exist,
    // so the compare-then-sleep lowering IS the spec's behavior).
    L.lowerAtomicsCall(expr, expr.expression) ??
    // StringDecoder receivers — BEFORE the record method paths (the
    // decoder maps to its one-field pending record).
    L.lowerStringDecoderMethodCall(expr, expr.expression) ??
    // Dirent receivers — same story: the type probes read the record's
    // hidden %dtype field.
    lowerDirentMethodCall(L, expr, expr.expression) ??
    // readline Interface receivers — BEFORE the Timeout path (both
    // map to f64 handles; the checker symbol discriminates).
    L.lowerReadlineMethodCall(expr, expr.expression) ??
    // diagnostics_channel Channel receivers — the same f64-handle
    // story (publish/subscribe/unsubscribe).
    L.lowerDcChannelMethodCall(expr, expr.expression) ??
    // AsyncLocalStorage receivers — run/getStore/exit/enterWith over
    // the f64 store handle.
    L.lowerAlsMethodCall(expr, expr.expression) ??
    // TracingChannel receivers — subscribe/unsubscribe/traceSync/
    // traceCallback over the f64 tracing handle.
    L.lowerDcTracingChannelMethodCall(expr, expr.expression) ??
    L.lowerServerMethodCall(expr, expr.expression) ??
    L.lowerDgramMethodCall(expr, expr.expression) ??
    // node:test — skip/todo/only twins on named import bindings, the
    // TestContext surface (t.test/t.skip/t.diagnostic), t.assert.*.
    L.lowerTestMethodCall(expr, expr.expression) ??
    L.lowerTimeoutMethodCall(expr, expr.expression) ??
    L.lowerStringMethodCall(expr, expr.expression) ??
    // Typed-array/Buffer receivers and the Buffer statics — before the
    // island path (bytes never cross the boundary).
    L.lowerBytesMethodCall(expr, expr.expression) ??
    L.lowerBufferStaticCall(expr, expr.expression) ??
    // URL.revokeObjectURL's zero-argument contract (the one-argument
    // form keeps the fence — createObjectURL does too).
    lowerUrlStaticCall(L, expr, expr.expression) ??
    // Readable.from — the stream classes' one static (before the
    // stdlib chokepoint claims the member).
    lowerStreamStaticCall(L, expr, expr.expression) ??
    // Radix-free n.toString() is the STATIC number formatter (identical
    // to `${n}` / String(n)); the explicit-radix form stays island.
    lowerNumberToStringCall(L, expr, expr.expression) ??
    // Union receivers whose every arm has a text — the ngrok
    // `(chunk: Buffer | string) => chunk.toString()` idiom.
    lowerUnionToStringCall(L, expr, expr.expression) ??
    // Object.prototype.toString's default answer on records and
    // override-free program classes — "[object Object]", folded.
    lowerDefaultToStringCall(L, expr, expr.expression) ??
    // The remaining primitive prototype statics — toExponential(),
    // both toFixed() forms, hasOwnProperty over literal keys. Before
    // the island path. Optional-chain spellings first enter the chain
    // machinery (lowerEarlyCallForms), then re-enter here with a narrowed chainRecv.
    lowerPrimitiveProtoCall(L, expr, expr.expression.expression,
      expr.expression.name.text, L.checker.getSymbolAtLocation(expr.expression.name)) ??
    // hasOwnProperty on a program class CONSTRUCTOR — own statics are
    // compile-time-known, so a literal key folds to a constant.
    lowerClassHasOwnPropertyCall(L, expr, expr.expression) ??
    // hasOwnProperty(k) on a RECORD — Object.hasOwn's own-key walk
    // (n8n's connection maps).
    lowerRecordHasOwnPropertyCall(L, expr, expr.expression) ??
    L.lowerIslandMethodCall(expr, expr.expression) ??
    // Dyn receivers (JSON.parse-derived `unknown`/`any` values) —
    // validated-extract, then the static machinery. After the island
    // path (jsval receivers belong there), before the fences.
    lowerDynReceiverMethodCall(L, expr, expr.expression) ??
    // Narrowing filters (inferred predicates, filter(Boolean)) claim
    // their calls before the generic array HOF path types the result
    // by the receiver's own element.
    L.lowerFilterNarrowCall(expr, expr.expression) ??
    lowerArrayIsArrayCall(L, expr, expr.expression) ??
    lowerArrayBufferIsViewCall(L, expr, expr.expression) ??
    lowerBigIntStaticCall(L, expr, expr.expression) ??
    lowerBigIntMethodCall(L, expr, expr.expression) ??
    lowerSymbolStaticCall(L, expr, expr.expression) ??
    lowerSymbolMethodCall(L, expr, expr.expression) ??
    lowerRegExpStaticCall(L, expr, expr.expression) ??
    // The composed en-US Intl.NumberFormat form — before the member
    // fences (the receiver's Intl.NumberFormat type has no mapping).
    lowerIntlNumberFormatCall(L, expr, expr.expression) ??
    lowerIntlDtfCall(L, expr, expr.expression) ??
    lowerWeakRefCall(L, expr, expr.expression) ??
    lowerGroupByStaticCall(L, expr, expr.expression) ??
    // Iterator-helper chains rooted at arr.values() — before the
    // array method paths (the terminal names collide with array
    // methods, but only iterator-typed receivers reach this).
    lowerIteratorHelperCall(L, expr, expr.expression) ??
    lowerIteratorStaticFence(L, expr, expr.expression) ??
    lowerErrorCaptureStackTrace(L, expr, expr.expression) ??
    lowerObjectStaticCall(L, expr, expr.expression) ??
    lowerObjectFromEntriesCall(L, expr, expr.expression) ??
    lowerArrayFromCall(L, expr, expr.expression) ??
    lowerTypedArrayFromCall(L, expr, expr.expression) ??
    L.lowerArrayMethodCall(expr, expr.expression) ??
    // Read-only array methods (slice/map) on TUPLE receivers — the
    // positions snapshot into a fresh array (the for-of stance).
    lowerTupleReadMethodCall(L, expr, expr.expression) ??
    lowerGenMethodCall(L, expr, expr.expression) ??
    L.lowerMapMethodCall(expr, expr.expression) ??
    L.lowerSetMethodCall(expr, expr.expression) ??
    // Static method calls — on the class name directly (`C.make()`)
    // or through a class VALUE (devirtualized; shadowing fences).
    lowerStaticMethodCall(L, expr, expr.expression) ??
    L.lowerObjectMethodCall(expr, expr.expression) ??
    L.lowerRecordFieldCall(expr, expr.expression) ??
    // Object-literal GENERIC methods (excluded from record shapes) —
    // monomorphized against the defining literal's declaration.
    lowerObjLitGenericMethodCall(L, expr, expr.expression);
  if (intrinsic) return intrinsic;
  // A method call rooted at an initializer-less ambient `declare
  // const/var` whose declared type has no mapping: Node throws the
  // catchable ReferenceError at the ROOT read before the member, the
  // arguments, or the call — the whole call lowers to that throw,
  // typed by the use site (or its context; never observed).
  {
    const ambientRoot = ambientUndefVarRootOf(L, expr.expression);
    if (ambientRoot !== null) {
      const t = ambientUndefReadType(L, expr) ?? contextualUndefReadType(L, expr);
      if (t) return nsUndefRead(L, ambientRoot.text, expr, t);
    }
  }
  // The lib fence's METHOD-CALL chokepoint: a stdlib-declared member
  // that every lowering above declined — an unlowered member
  // (m.keys(), p.then(f), Object.keys(o)) or an unlowered call FORM of
  // a lowered one (Math.min with three arguments, s.padStart(8),
  // x.toFixed()).
  // One world: an array method called on a UNION of arrays (a JSDoc
  // `Command[] | Option[]` parameter) runs as the dynamic call on the
  // union's dynamic value — each arm crosses as its live view, the
  // callbacks as adapters — and its result is dynamic.
  if (L.sharedDynamic && !expr.arguments.some((a) => ts.isSpreadElement(a))) {
    const recvT = L.mapTypeOf(L.typeOf(expr.expression.expression));
    const arms = recvT?.kind === "union" ? (L.unions.get(recvT.unionId)?.arms ?? []) : [];
    if (arms.length > 0 && arms.some((a) => a.kind === "array") && arms.every((a) => a.kind === "array" || isUnitType(a))) {
      const loc = locOf(expr);
      const recv = L.coerceToExpected(L.lowerExpr(expr.expression.expression), JSVAL);
      if (recv.type.kind === "jsval") {
        const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
        return { kind: "jsOp", op: "callMethod", name: expr.expression.name.text, args: [recv, ...args], type: JSVAL, loc };
      }
    }
  }
  L.stdlibMemberFence(expr.expression);
  // The npm METHOD-CALL chokepoint: a call on a package-typed receiver
  // in a static build — attributed to the package.
  L.npmMemberFence(expr.expression);
  // The chalk shape: a FUNCTION carrying properties
  // (`Object.assign(identity, { bold })`, typed `F & { bold: F }`) —
  // a callable-record hybrid this representation doesn't model yet.
  // Name the shape and the working split instead of the generic
  // method fence.
  {
    const recvT = L.typeOf(expr.expression.expression);
    if (recvT.isIntersectionType() && L.checker.getCallSignatures(recvT).length > 0) {
      L.unsupported(
        "SC1090",
        expr,
        `calls through function-with-properties values ('${expr.expression.expression.getText()}' is callable AND carries members — the chalk shape; no hybrid representation exists yet: export the base and the property as separate functions)`,
      );
    }
  }
  // A GENERIC method no lowering above claimed — an ambient `declare
  // class`, an interface-typed receiver, a class whose collection
  // fenced: monomorphization needs a declaration WITH A BODY resolved
  // statically, and this receiver offers none. Name the shape instead
  // of the generic method fence.
  {
    const propSym = L.checker.getPropertyOfType(L.typeOf(expr.expression.expression), expr.expression.name.text);
    if (propSym && isGenericCallableMemberType(L.checker.getTypeOfSymbol(propSym), L.checker)) {
      L.unsupported(
        "SC1090",
        expr,
        `calls of the generic method '${expr.expression.name.text}' through this receiver (no compiled declaration with a body resolves statically here — ambient 'declare class' and interface-only methods are signature-only, and only class, static, and object-literal generic methods with bodies monomorphize)`,
      );
    }
  }
  // GH #171: a class union calls what its common ancestor declares.
  const ancestor = classUnionReceiver(L, expr.expression);
  const onAncestor = ancestor === null ? null : lowerObjectMethodCall(L, expr, expr.expression, ancestor);
  if (onAncestor) return onAncestor;
  L.unsupported("SC1090", expr, `method calls like '${expr.expression.getText()}'`);
}

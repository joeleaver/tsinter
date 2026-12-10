/* lowerCallInner: the call dispatch, one arm per callee form. */
import { classUnionReceiver } from "../lower-class-unions.js";
import { lowerFileHandleMethodCall } from "../lower-filehandle.js";
import * as ts from "../../ts7/adapter.js";
import { usesThis } from "../objmodel/es5-analysis.js";
import type { Lowerer } from "../lowerer.js";
import { lowerIntlDtfCall } from "../lower-intl-dtf.js";
import { lowerWeakRefCall } from "../lower-weakref.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import { lowerGenMethodCall } from "../lower-generators.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrStmt,
  JSVAL,
  STRING,
  SYMBOL_T,
  VOID,
  canBoxFuncIntoDyn,
  canDynCheckTo,
  isUnitType,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { declaredOverDynamic } from "../../declared-dynamic.js";
import { isGenericCallableMemberType } from "../../types/record-type.js";
import { PoisonError, nodeThrowExpr } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { armRooted } from "../dyn-arm-rooted.js";
import { builtinFenceHintOf, builtinModuleFnOf } from "../surfaces/module-lookup.js";
import { requiresDynamicDiag } from "../../../diagnostics/registry/dynamic.js";
import { lowerBigIntGlobalCall, lowerBigIntMethodCall, lowerBigIntStaticCall } from "../lower-bigint.js";
import { lowerArrayFromCall, lowerTypedArrayFromCall } from "../containers/array-from.js";
import { lowerGroupByStaticCall } from "../containers/group-by.js";
import { lowerIteratorHelperCall } from "../containers/iterator-helpers.js";
import { lowerObjectFromEntriesCall } from "../containers/from-entries.js";
import { lowerTupleReadMethodCall } from "../containers/tuple-receivers.js";
import { lowerChildStreamMethodCall, lowerProcStreamMethodCall } from "../builtins/child-methods.js";
import { lowerCreateRequireCall } from "../builtins/create-require.js";
import { lowerDirentMethodCall, lowerWatcherMethodCall } from "../builtins/fs-watch-dirent.js";
import { lowerPerfHooksCall } from "../builtins/fn-values.js";
import { lowerReflectApplyCall } from "../builtins/reflect-apply.js";
import { lowerArrayCopyWithin, lowerArrayFill } from "../stdlib-members/array-length-fill.js";
import { lowerArrayMemberExtra } from "../stdlib-members/arrays.js";
import { lowerStringFromCodePoint, lowerStringMemberExtra } from "../stdlib-members/strings.js";
import { boolCanon, boolToNumber, toNumberCanon, undefinedAsText } from "../exprs/undef-values.js";
import { undefFnParamGuard, undefIterGuard } from "../exprs/undef-guards.js";
import { lowerPromiseAllTupleCall, lowerPromiseRejectCall } from "../exprs/promise-calls.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { httpClientFnBindingOf, lowerHttpClientFnCall } from "../server/client-fn.js";
import { dynArrayTarget, isStdlibArrayCallee, lowerDynArrayNew } from "../dyn-array-make.js";
import { lowerStaticMethodCall } from "../classes/statics.js";
import { lowerConsoleCall } from "../lower-console.js";
import { lowerStreamModuleCall, lowerStreamStaticCall } from "../stream/module-calls.js";
import { ambientNsRootOf, ambientUndefReadType, ambientUndefVarRootOf, ambientUndefinedFnSymbolOf, contextualUndefReadType, nsUndefRead } from "../namespaces/ambient-reads.js";
import { fenceEarlyAliasUse, fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { lowerAmbientGlobalUse } from "../ambient-globals.js";
import { expandoMemberRead } from "../lower-expando.js";
import { fencedValue, liftClassReceiver } from "../class-views.js";
import { widthSpecializedCall } from "../width-instances.js";
import {
  lowerSymbolStaticCall,
  lowerSymbolMethodCall,
  lowerIteratorStaticFence,
  lowerRegExpStaticCall,
  lowerIntlNumberFormatCall,
  lowerErrorCaptureStackTrace,
  lowerUrlStaticCall,
} from "./builtin-statics.js";
import { lowerCall, calleeSpelling, reconcileOverloadReturn } from "./call.js";
import { lowerDynReceiverMethodCall } from "./dyn-receiver.js";
import { lowerObjLitGenericMethodCall } from "./generic-fn-bindings.js";
import { lowerRecordHasOwnPropertyCall, lowerClassHasOwnPropertyCall } from "./has-own.js";
import { lowerObjectMethodCall } from "./method-calls.js";
import { nullishValueUnitOf } from "./nullish-bindings.js";
import { lowerObjectStaticCall } from "./object-static.js";
import { omittedArgFor } from "./params.js";
import {
  lowerNumberToStringCall,
  lowerUnionToStringCall,
  lowerDefaultToStringCall,
  lowerPrimitiveProtoCall,
} from "./proto-methods.js";
import {
  islandPrimitiveExit,
  lowerSpreadArgsCall,
  spreadNeedsRuntimeArity,
  islandMethodSpreadCall,
} from "./spread-args.js";
import { adaptZeroArgTimerCallback, TIMER_MODULE_MEMBERS, lowerTimersMemberCall } from "./timers.js";
import { lowerArrayIsArrayCall, lowerArrayBufferIsViewCall, lowerCaughtPredicateCall } from "./type-tests.js";
import { v8SpreadSpelling, elementCallOf, v8CallSpelling } from "./v8-spelling.js";

/** Calls whose dynamic-arm callback scope is open (lowerCall). */
const armCallScoped = new WeakSet<ts.CallExpression>();

export function lowerCallInner(L: Lowerer, expr: ts.CallExpression): IrExpr {
    // A call through an ambient global, off the global object.
    {
      const amb = lowerAmbientGlobalUse(L, expr);
      if (amb !== null) return amb;
    }
    // `import.meta.resolve(specifier)`: a module's resolution at run time,
    // which a compiled program does not carry (paperclip's `runtime setup`
    // / `import-remote` commands). The arguments evaluate as Node evaluates
    // them, then a named runtime stop -- the build continues and only a
    // run that reaches the call stops (SEMANTICS.md S139's amendment).
    {
      const callee = expr.expression;
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "resolve" && ts.isMetaProperty(callee.expression) &&
          callee.expression.keywordToken === ts.SyntaxKind.ImportKeyword && callee.expression.name.text === "meta") {
        const loc = locOf(expr);
        const line = ts.getLineAndCharacterOfPosition(expr.getSourceFile(), expr.getStart()).line + 1;
        const stmts: IrStmt[] = expr.arguments.map((a) => ({ kind: "exprStmt", expr: L.lowerExpr(a), loc: locOf(a) }) as IrStmt);
        const fenced = fencedValue(L, { kind: "strLit", value: "", type: STRING, loc }, "SC1090",
          `import.meta.resolve(specifier) (a module resolution at run time, which a compiled program does not carry; SEMANTICS.md S139) is not supported yet [SC1090 at ${loc.file}:${line}]`, loc);
        return stmts.length === 0 ? fenced : { kind: "seqExpr", stmts, result: fenced, type: STRING, loc };
      }
    }
    // `Error.captureStackTrace(this, …)` over a statically typed error
    // instance (commander's error constructors) before any receiver path
    // takes `Error` as a value (units U3 + U4's box).
    if (ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === "captureStackTrace") {
      const cst = lowerErrorCaptureStackTrace(L, expr, expr.expression);
      if (cst !== null) return cst;
    }
    // Unit U2a (dyn-arm.ts): a method called on a dynamic-arm receiver hands
    // its callbacks whatever the receiver holds, whatever the receiver's
    // declared type said — an unannotated callback parameter binds that
    // value itself (on the dynamic arm) while the call lowers.
    if (L.dynArmActive && !armCallScoped.has(expr) && ts.isPropertyAccessExpression(expr.expression) && armRooted(L, expr.expression.expression)) {
      const params: ts.ParameterDeclaration[] = [];
      // ...and an unannotated callback's result is the dynamic value its
      // body computes (`(a, b) => a + b` over mistyped elements).
      const rets: ts.Node[] = [];
      for (const a0 of expr.arguments) {
        let a = a0;
        while (ts.isParenthesizedExpression(a)) a = a.expression;
        if (!ts.isArrowFunction(a) && !ts.isFunctionExpression(a)) continue;
        let any = false;
        for (const p of a.parameters) {
          if (!ts.isIdentifier(p.name) || p.type || p.initializer || p.dotDotDotToken) continue;
          const s = L.checker.getSymbolAtLocation(p.name);
          if (s === undefined || L.dynArmSyms.has(s) || L.jsvalParamOverrides.has(p)) continue;
          params.push(p);
          any = true;
        }
        const plain = a.type === undefined && a.asteriskToken === undefined &&
          !(a.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false);
        if (any && plain && !L.lambdaRetOverrides.has(a)) {
          const sig = L.checker.getCallSignatures(L.checker.getTypeAtLocation(a))[0];
          const rt = sig !== undefined ? L.mapTypeOf(L.checker.getReturnTypeOfSignature(sig)) : null;
          if (rt !== null && (rt.kind === "f64" || rt.kind === "string" || rt.kind === "bool")) rets.push(a);
        }
      }
      if (params.length > 0) {
        armCallScoped.add(expr);
        const syms = params.map((p) => L.checker.getSymbolAtLocation(p.name)!);
        for (const p of params) L.jsvalParamOverrides.add(p);
        for (const s of syms) L.dynArmSyms.add(s);
        for (const r of rets) L.lambdaRetOverrides.set(r, JSVAL);
        try {
          return lowerCall(L, expr);
        } finally {
          for (const p of params) L.jsvalParamOverrides.delete(p);
          for (const s of syms) L.dynArmSyms.delete(s);
          for (const r of rets) L.lambdaRetOverrides.delete(r);
          armCallScoped.delete(expr);
        }
      }
    }
    const loc = locOf(expr);

    // A call whose chain ROOTS at an ambient-undefined name (`declare
    // const value: Y | undefined; value?.foo("a")`, `declare function
    // chain...; chain(o).mapValues(f).value()`, a trap binding's read):
    // Node evaluates the root FIRST and throws the catchable
    // ReferenceError before any member, type argument, or argument runs —
    // the whole call IS that throw, typed by the use site (arguments
    // never lower; Node never evaluates them). Claimed before every
    // intrinsic and dispatch path: no lowering can answer differently
    // when the root read itself is the crash.
    {
      const root = ambientUndefVarRootOf(L, expr);
      if (root !== null) {
        const mapped = L.mapTypeOf(L.typeOf(expr));
        const t =
          mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped)
            ? mapped
            : (contextualUndefReadType(L, expr) ?? F64);
        return nsUndefRead(L, root.text, expr, t);
      }
    }
    // A method call through a NULLISH binding (`const i: I<A & B> = null
    // as any; i.fn(...)` — the receiver provably holds null/undefined
    // forever): the member READ throws Node's exact TypeError before any
    // argument evaluates — the whole call lowers to that throw. Claimed
    // when the receiver's type has no mapping (no other story exists) or
    // the member is a generic signature (the alternative is the
    // interface-dispatch fence — the runtime truth is this throw).
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      ts.isIdentifier(expr.expression.expression) &&
      expr.expression.questionDotToken === undefined
    ) {
      const recvSym = L.resolveValueSymbol(expr.expression.expression);
      const unit = nullishValueUnitOf(L, recvSym);
      if (unit !== null) {
        const recvUnmappable =
          recvSym !== null && L.mapTypeOf(L.checker.getTypeOfSymbol(recvSym)) === null;
        const propSym = L.checker.getPropertyOfType(
          L.typeOf(expr.expression.expression),
          expr.expression.name.text,
        );
        const genericMember =
          propSym !== undefined && propSym !== null &&
          isGenericCallableMemberType(L.checker.getTypeOfSymbol(propSym), L.checker);
        if (recvUnmappable || genericMember) {
          const mapped = L.mapTypeOf(L.typeOf(expr));
          const t = mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped) ? mapped : F64;
          return nodeThrowExpr(1, "", `Cannot read properties of ${unit} (reading '${expr.expression.name.text}')`, t, loc);
        }
      }
    }

    // `require("spec")` through a createRequire binding (and the inline
    // `createRequire(import.meta.url)("spec")` spelling — a CallExpression
    // callee no other dispatch path serves): the static erasure —
    // builtins/json/npm per lowerCreateRequireCall's arms.
    {
      const crServed = lowerCreateRequireCall(L, expr, loc);
      if (crServed) return crServed;
    }

    // `process.getuid?.()` — intercepted BEFORE the optional-chain
    // machinery (the member always exists on a POSIX target, so the
    // optional call IS the call; `process.getuid` itself has no value
    // lowering for the chain to guard).
    const processOptional = L.lowerProcessOptionalMethodCall(expr);
    if (processOptional) return processOptional;
    // `t.unref?.()` on a Timeout handle — same story: the method always
    // exists, so the optional call is the call.
    if (expr.questionDotToken && ts.isPropertyAccessExpression(expr.expression)) {
      const timeoutOptional = L.lowerTimeoutMethodCall(expr, expr.expression);
      if (timeoutOptional) return timeoutOptional;
    }
    // `req.stream?.on(...)` — the http2 compatibility request's h2-only
    // stream member, guarded. The allowHTTP1 lowering serves every
    // connection as HTTP/1.1, where Node answers undefined for req.stream:
    // the optional chain short-circuits, the arguments never evaluate, and
    // the whole statement is a no-op — exactly what lowers here (a VOID
    // no-op the emitter drops). The receiver is restricted to an
    // identifier so no evaluation is skipped, and to statement position so
    // no value is consumed (an unguarded or computed use meets the pointed
    // per-member fence in server/property.ts instead).
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      ts.isPropertyAccessExpression(expr.expression.expression) &&
      !expr.expression.expression.questionDotToken &&
      (expr.expression.expression.name.text === "stream" ||
        expr.expression.expression.name.text === "session") &&
      ts.isIdentifier(expr.expression.expression.expression) &&
      L.mapTypeOf(L.typeOf(expr.expression.expression.expression))?.kind === "httpReq" &&
      L.isStdlibMember(expr.expression.expression)
    ) {
      const member = expr.expression.expression.name.text;
      if (!ts.isExpressionStatement(expr.parent) && !ts.isArrowFunction(expr.parent)) {
        L.unsupported(
          "SC1090",
          expr,
          `using the result of the '${member}${expr.expression.questionDotToken ? "?." : "."}${expr.expression.name.text}(...)' call (${member} is always undefined on this HTTP/1.1 lowering — call it as its own statement)`,
        );
      }
      if (!expr.expression.questionDotToken) {
        // The UNGUARDED form: on this lowering (and in Node, on every
        // HTTP/1.1 connection of an allowHTTP1 server) req.stream is
        // undefined — the member read on undefined THROWS Node's exact
        // TypeError, catchably (JS evaluates the receiver, throws reading
        // the method, and never evaluates the arguments — the identifier
        // receiver and unevaluated arguments make that order exact here).
        return {
          kind: "libCall",
          fn: "http2.streamUndefCall",
          args: [{ kind: "strLit", value: expr.expression.name.text, type: STRING, loc }],
          type: VOID,
          loc,
        };
      }
      return { kind: "libCall", fn: "http2.streamNoop", args: [], type: VOID, loc };
    }

    // Optional-chain call forms: `f?.()` (the token on the call) and
    // `a?.m()` (the token on the member access). The handled markers keep
    // the chain lowering's re-entrant dispatch from looping.
    if (
      (expr.questionDotToken && !L.chainHandled.has(expr)) ||
      (ts.isPropertyAccessExpression(expr.expression) &&
        expr.expression.questionDotToken &&
        !L.chainHandled.has(expr.expression))
    ) {
      return L.lowerOptionalChain(expr);
    }

    // super(...) is handled by the derived-constructor lowering as a
    // top-level statement (its field-initializer ordering lives there);
    // any other position would misorder initialization — rejected.
    if (expr.expression.kind === ts.SyntaxKind.SuperKeyword) {
      L.unsupported("SC1090", expr, "super() calls anywhere but as a top-level constructor statement");
    }
    // super.method(...): a DIRECT (never virtual) call of the base chain's
    // implementation over the same `this` — JS's super dispatch exactly.
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      expr.expression.expression.kind === ts.SyntaxKind.SuperKeyword
    ) {
      return L.lowerSuperMethodCall(expr, expr.expression);
    }

    const consoleMember = L.consoleCallMember(expr);
    if (consoleMember !== null) return lowerConsoleCall(L, expr, consoleMember, loc);

    // The timer globals — setTimeout/clearTimeout, setInterval/
    // clearInterval, setImmediate/clearImmediate. Provenance-checked (a
    // user function shadowing the name has a different, non-ambient
    // symbol); the shared member dispatch also serves the node:timers
    // module forms (Node's timers module re-exports the globals).
    if (
      ts.isIdentifier(expr.expression) &&
      TIMER_MODULE_MEMBERS.has(expr.expression.text) &&
      L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined) &&
      // A named/destructured node:timers/promises import shares the
      // spelling but is the PROMISIFIED surface (`await setTimeout(1)`)
      // — its own builtin-module lowering owns it below.
      L.builtinImportOf(expr.expression)?.module !== "timers/promises"
    ) {
      const served = lowerTimersMemberCall(L, expr, expr.expression.text, loc);
      if (served) return served;
    }

    // queueMicrotask: the callback enters the SAME FIFO promise
    // continuations ride (one microtask order), and a throw surfaces as
    // an UNCAUGHT exception, like Node. A checked-dynamic argument (the
    // mustCall wrapper, the suite's invalid-input probes) routes to the
    // runtime form that throws Node's ERR_INVALID_ARG_TYPE synchronously
    // on non-functions; extra arguments are Node-ignored (evaluated
    // nowhere — a documented residue: Node evaluates them). Provenance-
    // checked like setTimeout.
    if (
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === "queueMicrotask" &&
      L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
    ) {
      if (expr.arguments.length === 0) {
        // Node: queueMicrotask() throws ERR_INVALID_ARG_TYPE at runtime
        // (the undefined callback) — the Dyn form delivers exactly that.
        return { kind: "libCall", fn: "timers.queueMicrotaskDyn", args: [dynUndefinedExpr(loc)], type: VOID, loc };
      }
      const raw = expr.arguments[0]!;
      const cb = L.lowerExpr(raw);
      if (cb.type.kind === "dyn") {
        return { kind: "libCall", fn: "timers.queueMicrotaskDyn", args: [cb], type: VOID, loc };
      }
      if (cb.type.kind !== "func" && (cb.kind === "unitLit" || L.dynConvertible(cb.type))) {
        // A statically-typed non-function (the invalid-input probes'
        // scalars and unions): Node's synchronous ERR_INVALID_ARG_TYPE,
        // through the Dyn form.
        return {
          kind: "libCall",
          fn: "timers.queueMicrotaskDyn",
          args: [{ kind: "dynFrom", value: cb, type: DYN, loc }],
          type: VOID,
          loc,
        };
      }
      const adapted = adaptZeroArgTimerCallback(L, undefFnParamGuard(L, cb, "callback", loc), raw, loc);
      if (adapted.type.kind !== "func") {
        L.noLowering(
          `queueMicrotask with a '${L.fmt(cb.type)}' argument`,
          raw,
          "a zero-parameter function is the lowered form",
        );
      }
      return { kind: "libCall", fn: "timers.queueMicrotask", args: [adapted], type: VOID, loc };
    }

    // structuredClone: the JSON-safe + bytes subset over the checked-dynamic tree, deep;
    // %DOMException clones through WebIDL serialization (name/message,
    // the code re-derives). Functions/handles throw the spec's catchable
    // DataCloneError; cycles fence (the checked-dynamic tree cannot represent them — Node
    // clones cycles, a documented divergence). Option validation throws
    // Node's exact errors; the zero-argument call Node's
    // ERR_MISSING_ARGS. Provenance-checked like setTimeout.
    if (
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === "structuredClone" &&
      L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
    ) {
      if (expr.arguments.length === 0) {
        return { kind: "libCall", fn: "dyn.cloneMissing", args: [], type: DYN, loc };
      }
      if (expr.arguments.length > 2) {
        L.noLowering(`structuredClone with ${expr.arguments.length} arguments`, expr);
      }
      const toDynArg = (a: ts.Expression | undefined): IrExpr => {
        if (!a) return dynUndefinedExpr(loc);
        const v = L.lowerExpr(a);
        fenceNodeClassKeyWalk(L, v.type, a, "structuredClone");
        const conv = L.coerceToExpected(v, DYN);
        if (conv.type.kind !== "dyn") {
          L.noLowering(
            `structuredClone with a '${L.fmt(v.type)}' argument`,
            a,
            "JSON-safe data, bytes, and DOMException values are the cloneable subset",
          );
        }
        return conv;
      };
      const valueNode = expr.arguments[0]!;
      // A NON-EMPTY transfer array of static values: nothing static is
      // transferable, so the call is Node's DataCloneError — decided here
      // (the list's values need no dyn representation to fail). An EMPTY
      // literal transfer list is a no-op member and drops.
      // An ArrayBuffer root (WasmGC lanes) clones to a fresh copy of its
      // bytes. With options, a transfer list may name the buffer, which
      // detaches it — no lowering (detached buffers are not modelled).
      if (L.sharedDynamic && L.mapTypeOf(L.typeOf(valueNode))?.kind === "arraybuffer") {
        if (expr.arguments.length > 1) {
          L.noLowering(
            "structuredClone of an ArrayBuffer with options",
            expr.arguments[1]!,
            "a transfer list detaches the buffer, and detached buffers have no lowering — clone without options",
          );
        }
        const ab = L.lowerExpr(valueNode);
        if (ab.type.kind === "arraybuffer") {
          return {
            kind: "libCall",
            fn: "ab.slice",
            args: [ab, { kind: "numLit", value: 0, type: F64, loc }, { kind: "numLit", value: Infinity, type: F64, loc }],
            type: ab.type,
            loc,
          };
        }
      }
      {
        let optNode = expr.arguments[1];
        while (optNode && ts.isParenthesizedExpression(optNode)) optNode = optNode.expression;
        if (optNode && ts.isObjectLiteralExpression(optNode)) {
          const tr = optNode.properties.find(
            (p): p is ts.PropertyAssignment =>
              ts.isPropertyAssignment(p) && p.name !== undefined &&
              (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "transfer",
          );
          if (tr && ts.isArrayLiteralExpression(tr.initializer) && tr.initializer.elements.length > 0) {
            return { kind: "libCall", fn: "dyn.cloneTransferFail", args: [], type: DYN, loc };
          }
        }
      }
      const optsArg = toDynArg(expr.arguments[1]);
      // A DOMException value clones through its own runtime arm — the
      // typed result keeps the class (instanceof, .code, throwability).
      const valueT = L.mapTypeOf(L.typeOf(valueNode));
      if (valueT?.kind === "object" && valueT.className === "%DOMException") {
        const recv = L.lowerExpr(valueNode);
        return {
          kind: "libCall",
          fn: "error.domClone",
          args: [recv, optsArg],
          type: { kind: "object", className: "%DOMException" },
          loc,
        };
      }
      const value = toDynArg(valueNode);
      const cloned: IrExpr = { kind: "libCall", fn: "dyn.structuredClone", args: [value, optsArg], type: DYN, loc };
      // The declared result is the value's own type (the generic's T):
      // validate the dyn copy back into it when the type can be checked;
      // dyn-typed and unmappable results stay dyn values (JS files).
      const resultT = L.mapTypeOf(L.typeOf(expr));
      if (
        resultT !== null && resultT.kind !== "dyn" && resultT.kind !== "void" &&
        canDynCheckTo(resultT, (id) => L.shapes.get(id), (id) => L.unions.get(id))
      ) {
        return { kind: "dynCheck", value: cloned, type: resultT, loc };
      }
      return cloned;
    }

    // comptime: compile-time evaluation. Provenance-checked like setTimeout —
    // a user function named `comptime` has a different, non-ambient symbol
    // and takes the ordinary call paths.
    if (
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === "comptime" &&
      L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
    ) {
      return L.lowerComptime(expr);
    }

    // `Array(...)` is `new Array(...)` (ArrayConstructor ignores
    // NewTarget's absence): into a dynamic array it lowers the same way
    // (GH #214 H3). Typed targets keep the constructor's fence.
    if (isStdlibArrayCallee(L, expr.expression)) {
      const dynTarget = dynArrayTarget(L, expr);
      const made = dynTarget !== null ? lowerDynArrayNew(L, expr, dynTarget) : null;
      if (made) return made;
    }

    // The lib constructors-as-functions with STATIC conversion semantics:
    // String(x) is exactly the template-literal ToString, Boolean(x) is
    // exactly the condition ToBoolean (union arms included), Number(x) is
    // ToNumber where it lowers exactly: numbers pass through, booleans
    // become 1/0, and strings run the runtime's ECMA-exact
    // StringToNumber (num.fromString — the full StringNumericLiteral
    // grammar, scr_string.c). Other argument types (unions included —
    // narrow first) keep the fence.
    // Provenance-checked like setTimeout; zero-arg forms are the JS
    // constants ("", false, 0). `new String(...)` (wrapper objects) stays
    // on the SC2020 fence.
    if (
      ts.isIdentifier(expr.expression) &&
      (expr.expression.text === "String" ||
        expr.expression.text === "Boolean" ||
        expr.expression.text === "Number") &&
      L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
    ) {
      const name = expr.expression.text;
      if (expr.arguments.length > 1) {
        L.noLowering(`${name} with ${expr.arguments.length} arguments`, expr);
      }
      const argNode = expr.arguments[0];
      if (!argNode) {
        if (name === "String") return { kind: "strLit", value: "", type: STRING, loc };
        if (name === "Boolean") return { kind: "boolLit", value: false, type: BOOL, loc };
        return { kind: "numLit", value: 0, type: F64, loc };
      }
      // String(e) on a catch binding: the snapshot's own ToString —
      // intercepted before lowerExpr (caughtRead would fence the raw read).
      if (name === "String") {
        const caught = L.caughtToString(argNode);
        if (caught) return caught;
      }
      // Boolean(x) IS condition position: route through lowerCondition so
      // `&&`/`||` operands descend as ToBoolean'd conditions (JS-exact —
      // `Boolean(a && b)` ≡ `Boolean(a) && Boolean(b)`, short-circuit
      // preserved). This also admits mixed-kind operands with no VALUE
      // representation (`Boolean(rec && list.some(f))` — a record and a
      // bool) that a value lowering of the `&&` would fence on.
      if (name === "Boolean") return boolCanon(L, L.lowerCondition(argNode));
      const arg0 = L.lowerExpr(argNode);
      // One world (U1a): Number(x) of an island value is the dyn ToNumber.
      const arg = name === "Number" && L.sharedDynamic ? asDynOperand(arg0) : arg0;
      if (name === "String") return undefinedAsText(L, L.ensureString(arg, argNode), loc);
      if (arg.type.kind === "f64") return toNumberCanon(L, arg);
      if (arg.type.kind === "bool") return boolToNumber(L, arg, loc);
      // Number(1n): the nearest double (ties to even)
      if (arg.type.kind === "bigint") return { kind: "libCall", fn: "big.toNum", args: [arg], type: F64, loc };
      if (arg.type.kind === "string") {
        return { kind: "libCall", fn: "num.fromString", args: [arg], type: F64, loc };
      }
      // Step 2B: a checked-dynamic value (`unknown`), and a union of
      // primitive and unit arms (`string | undefined`), take the dyn
      // tree's own ToNumber — undefined NaN, null 0, booleans 1/0, strings
      // the StringNumericLiteral grammar, a symbol V8's TypeError.
      if (arg.type.kind === "dyn") {
        return { kind: "libCall", fn: "dyn.toNumber", args: [arg], type: F64, loc };
      }
      if (arg.type.kind === "union") {
        const arms = L.unions.get(arg.type.unionId)?.arms ?? [];
        const primitive = arms.every((a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || a.kind === "undefinedT" || a.kind === "nullT");
        if (primitive && arms.length > 0 && L.dynConvertible(arg.type)) {
          return { kind: "libCall", fn: "dyn.toNumber", args: [{ kind: "dynFrom", value: arg, type: DYN, loc }], type: F64, loc };
        }
      }
      L.noLowering(
        `Number of ${L.fmt(arg.type)} values`,
        argNode,
        arg.type.kind === "union"
          ? "numbers, booleans, and strings lower (the full ToNumber string grammar included) — narrow the union first"
          : undefined,
      );
    }

    // __island_eval: the internal island testing hook (eval in the embedded
    // engine, String(result) back). Provenance-checked like setTimeout.
    // Only meaningful when the engine is linked: without --dynamic it is a
    // clean requires-dynamic diagnostic, never an ICE or a link error.
    if (
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === "__island_eval" &&
      L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
    ) {
      if (!L.engine) {
        L.pushDiag(requiresDynamicDiag("'__island_eval'", loc));
        throw new PoisonError();
      }
      const code = L.lowerExprExpecting(expr.arguments[0]!, STRING);
      return { kind: "libCall", fn: "island.eval", args: [code], type: STRING, loc };
    }

    // Island calls. A property-access callee whose receiver is an 'any'
    // value is an engine method call (this = receiver, JS-exact); any other
    // 'any'-typed callee is an engine function call. Arguments marshal in;
    // results stay island values.
    // A questionDotToken here is always chain-handled (the gate at the top
    // of lowerCall routed unhandled ones to the chain lowering), so
    // `x?.y(...)` re-dispatches into this same method-call form with the
    // receiver reading back as the chain's bound handle.
    // The composed Date forms (`new Date(x).toISOString()/getTime()/
    // getTimezoneOffset()`) before the island dispatch: a Date value is the
    // dynamic value on the one-world lanes (SEMANTICS.md S149), so the
    // receiver would otherwise read as an island value and build a Date.
    if (ts.isPropertyAccessExpression(expr.expression) && ts.isNewExpression(expr.expression.expression)) {
      const composed = L.lowerDateCall(expr, expr.expression);
      if (composed) return composed;
    }
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      L.isIslandExpr(expr.expression.expression)
    ) {
      // The one-world lanes: the island value is the \$dyn value, and the
      // checked-dynamic method machinery (validated receiver, then the
      // static string/regex tables, the runtime's receiver-kind dispatch)
      // answers every method it answered for `unknown` — the island
      // dispatch knows far fewer. Under --dynamic an `any` receiver keeps
      // the island dispatch it always had (main's parity there).
      const recvTs0 = L.typeOf(expr.expression.expression);
      const recvAny = (recvTs0.flags & ts.TypeFlags.Any) !== 0 ||
        (L.checker.isArrayType(recvTs0) && ((L.checker.getTypeArguments(recvTs0 as ts.TypeReference)[0]?.flags ?? 0) & ts.TypeFlags.Any) !== 0);
      // Only the dynamic types themselves route: a library-typed island
      // value (a fetch Response, Headers) keeps the island dispatch that
      // serves its own members.
      // A declared interface over a dynamic implementation (S133 (k)) is
      // that dynamic value too: its methods are the implementation's own.
      const recvDynamic =
        recvAny ||
        (recvTs0.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0 ||
        declaredOverDynamic(L.checker.getNonNullableType(recvTs0), L.typeCtx);
      if (L.sharedDynamic && recvDynamic && !(L.engine && recvAny)) {
        const served = lowerDynReceiverMethodCall(L, expr, expr.expression);
        if (served) return served;
      }
      // A typed class instance behind the checker's `any` (commander's
      // `this.parent?._findCommand(alias)` over a `Command | null` field):
      // its live view, made here while lowering — never the late boundary
      // pass, whose view factories would miss their method bodies.
      const receiver = liftClassReceiver(L, L.lowerExpr(expr.expression.expression));
      // A checker-`any` receiver whose VALUE lives in the checked-dynamic tree (a
      // checked-dynamic local behind the any-typed spelling — the JS
      // WeakSet placeholder, rest-args arrays): the checked-dynamic
      // method machinery owns it — receiver-kind dispatch, stored-member
      // calls, honest fences — never an engine op over a dyn value.
      if (receiver.type.kind === "dyn") {
        const served = lowerDynReceiverMethodCall(L, expr, expr.expression);
        if (served) return served;
        // A JavaScript source (U1b): main's checked-dynamic receiver call —
        // the runtime's receiver-kind dispatch (Object.prototype's own
        // methods included, board #191), as for every dyn receiver there.
        if (isJsSourceFile(expr.getSourceFile()) && !expr.questionDotToken && !expr.expression.questionDotToken &&
            !expr.arguments.some((a) => ts.isSpreadElement(a))) {
          return {
            kind: "dynInvoke",
            recv: receiver,
            method: expr.expression.name.text,
            calleeName: expr.expression.getText(),
            args: expr.arguments.map((a) => L.lowerExprExpecting(a, DYN)),
            type: DYN,
            loc,
          };
        }
        L.unsupported(
          "SC1100",
          expr,
          `'.${expr.expression.name.text}()' calls through 'unknown'-valued receivers in dynamically-executed positions`,
        );
      }
      if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
        return islandMethodSpreadCall(L, expr, receiver, expr.expression.name.text, expr.expression.getText(), loc);
      }
      L.markIslandArrayCallbackParams(expr, expr.expression.expression);
      const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
      const spelling = v8SpreadSpelling(expr.expression.getText());
      const result: IrExpr = {
        kind: "jsOp", op: "callMethod", name: expr.expression.name.text,
        ...(spelling !== "" ? { spelling } : {}),
        args: [receiver, ...args], type: JSVAL, loc,
      };
      return islandPrimitiveExit(L, expr, result);
    }
    // `o["m"](...)` — an ELEMENT-access callee on an island (or checked-
    // dynamic) receiver is a METHOD call too: `this` is the receiver, as in
    // JS (board #243 — it lowered as a plain call of the member read, so
    // `this` was undefined and `a["push"](x)` threw). A literal key is the
    // method name, so the call takes the property-access forms exactly. A
    // COMPUTED key (`o[k](...)`) has no method-call form with a runtime
    // name: it takes the ELEMENT call below (GH #133 — the member read,
    // then the call with `this` bound to the receiver: SEMANTICS.md S043's
    // GH #133 amendment; it was called with `this` undefined).
    //
    // GH #133: an INDEX key (`handlers[0](4)`, `a["0"]()`) names an
    // element, not a method — the method-call forms would look "0" up as a
    // method name (an array has none: "handlers[0] is not a function"). In
    // the one world it takes the element call below too; the
    // checked-dynamic world's dynInvoke/callMethod forms answer it through
    // the invoke ladder's index arm (dyn.ts).
    const elemKeyNode = ts.isElementAccessExpression(expr.expression) ? expr.expression.argumentExpression : null;
    const indexKey = elemKeyNode !== null && L.sharedDynamic &&
      (ts.isNumericLiteral(elemKeyNode) ||
        ((ts.isStringLiteral(elemKeyNode) || ts.isNoSubstitutionTemplateLiteral(elemKeyNode)) && /^(0|[1-9][0-9]*)$/.test(elemKeyNode.text))) &&
      (L.isIslandExpr(expr.expression) || probeLower(L, (expr.expression as ts.ElementAccessExpression).expression)?.type.kind === "dyn");
    if (
      elemKeyNode !== null &&
      !indexKey &&
      (ts.isStringLiteral(elemKeyNode) || ts.isNoSubstitutionTemplateLiteral(elemKeyNode) || ts.isNumericLiteral(elemKeyNode)) &&
      ts.isElementAccessExpression(expr.expression) &&
      !expr.expression.questionDotToken &&
      !expr.questionDotToken &&
      (L.isIslandExpr(expr.expression.expression) ||
        L.isIslandExpr(expr.expression) ||
        probeLower(L, expr.expression.expression)?.type.kind === "dyn")
    ) {
      const keyNode = elemKeyNode;
      const key: string = ts.isNumericLiteral(keyNode) ? String(Number(keyNode.text)) : keyNode.text;
      const recvProbe = probeLower(L, expr.expression.expression);
      if (recvProbe?.type.kind === "jsval") {
        if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
          return islandMethodSpreadCall(L, expr, recvProbe, key, expr.expression.getText(), loc);
        }
        const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
        const spelling = v8SpreadSpelling(expr.expression.getText());
        const result: IrExpr = {
          kind: "jsOp", op: "callMethod", name: key,
          ...(spelling !== "" ? { spelling } : {}),
          args: [recvProbe, ...args], type: JSVAL, loc,
        };
        return islandPrimitiveExit(L, expr, result);
      }
      // (Spread arguments on a checked-dynamic receiver keep the
      // stored-member path below, as for `o.m(...xs)`.)
      if (recvProbe?.type.kind === "dyn" && !expr.arguments.some((a) => ts.isSpreadElement(a))) {
        const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
        return {
          kind: "dynInvoke",
          recv: recvProbe,
          method: key,
          // V8's spelling of the whole callee (`o['f']` reads `o.f`,
          // `o["list"][0]` reads `o.list[0]`); a callee it does not render
          // keeps the receiver's source text and the key's own form.
          calleeName:
            v8SpreadSpelling(expr.expression.getText()) ||
            (ts.isNumericLiteral(keyNode)
              ? `${expr.expression.expression.getText()}[${key}]`
              : `${expr.expression.expression.getText()}.${key}`),
          args,
          type: DYN,
          loc,
        };
      }
    }
    if (L.isIslandExpr(expr.expression)) {
      // `o.m(...)` where o LOWERS checked-dynamic and the checker types
      // `o.m` 'any' (a member read behind an 'object'/'unknown'-typed
      // bag): METHOD-CALL semantics — receiver-kind dispatch (dynInvoke),
      // so `this` binds and a WRAPPED island receiver runs the ENGINE's
      // own method (the routed-ops lane). A stored-member dynCall would
      // call engine prototype methods receiverless — the this-less
      // `list.slice()` ToObject TypeError. Spread arguments keep the
      // stored-member path below (the runtime-arity lane owns them).
      if (
        ts.isPropertyAccessExpression(expr.expression) &&
        !expr.expression.questionDotToken &&
        !expr.questionDotToken &&
        !expr.arguments.some((a) => ts.isSpreadElement(a))
      ) {
        const recvProbe = probeLower(L, expr.expression.expression);
        if (recvProbe?.type.kind === "dyn") {
          const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
          return {
            kind: "dynInvoke",
            recv: recvProbe,
            method: expr.expression.name.text,
            calleeName: expr.expression.getText(),
            args,
            type: DYN,
            loc,
          };
        }
      }
      const callee = L.lowerExpr(expr.expression);
      // GH #133: an ELEMENT callee (`fns[i](2)`, `handlers[0](4)`,
      // `o[k](1)`) is a method call in JavaScript — the keyed read, then
      // the arguments, then the call with `this` bound to the read's
      // receiver (SEMANTICS.md S043's GH #133 amendment). `recvThis` asks
      // the backend for that binding: the receiver evaluates once, inside
      // the read, and the backend keeps it for the call. Only the bare
      // keyed reads carry it (the validator checks the shape); `a?.[k]()`
      // and `a[k]?.()` keep their own lowerings.
      const { recvThis, elemSpelling } = elementCallOf(expr, callee);
      // A checker-`any` callee that LOWERED checked-dynamic (a dyn member
      // chain's stored function): the checked-dynamic tree's own call — dynCall reads and
      // calls the stored member with Node's is-not-a-function TypeError
      // on refusal.
      if (callee.type.kind === "dyn") {
        // One world in JS sources (U1b): an island callee retypes to the
        // checked-dynamic value, so its spread arguments take the JS
        // lane's runtime-arity spread call (V8's spread-call texts, any
        // spread position) exactly as a dyn-typed callee did on main.
        if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
          const spreadServed = lowerSpreadArgsCall(L, expr, callee, loc);
          if (spreadServed) return spreadServed;
        }
        const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
        const calleeName = elemSpelling ?? v8CallSpelling(expr.expression) ?? "value";
        return { kind: "dynCall", callee, calleeName, args, ...(recvThis ? { recvThis: true as const } : {}), type: DYN, loc };
      }
      // `fn(...args)` — a TRAILING spread into an island call: the
      // engine's own spread application (jsOp callSpread — the leading
      // plain arguments, then the spread source through the iterator
      // protocol, with V8's spread-call TypeErrors). It was `fn.apply(
      // undefined, argsArray)`, which is not spread: a string source
      // threw CreateListFromArrayLike's text and a nullish one called
      // with no arguments (unit A1 review). Arguments evaluate in source
      // order. Other spread shapes keep the syntax fence.
      if (
        expr.arguments.length > 0 &&
        ts.isSpreadElement(expr.arguments[expr.arguments.length - 1]!) &&
        expr.arguments.slice(0, -1).every((a) => !ts.isSpreadElement(a))
      ) {
        const spread = expr.arguments[expr.arguments.length - 1] as ts.SpreadElement;
        const leading = expr.arguments.slice(0, -1).map((a) => L.jsvalIn(L.lowerExpr(a), a));
        const spreadV = L.jsvalIn(L.lowerExpr(spread.expression), spread.expression);
        const result: IrExpr = {
          kind: "jsOp",
          op: "callSpread",
          name: v8SpreadSpelling(spread.expression.getText()),
          args: [callee, { kind: "jsOp", op: "arrLit", args: leading, type: JSVAL, loc }, spreadV],
          type: JSVAL,
          loc,
        };
        return islandPrimitiveExit(L, expr, result);
      }
      const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
      // The callee as V8 spells it in "<x> is not a function" (dynCall's
      // calleeName rule, v8CallSpelling).
      const spelling = elemSpelling ?? v8CallSpelling(expr.expression);
      const result: IrExpr = {
        kind: "jsOp", op: "callFn", ...(spelling !== undefined ? { spelling } : {}),
        ...(recvThis ? { recvThis: true as const } : {}),
        args: [callee, ...args], type: JSVAL, loc,
      };
      return islandPrimitiveExit(L, expr, result);
    }

    // Builtin-module functions (fs, path, os, ...): named imports whose
    // binding resolves to a supported builtin specifier lower to `libCall`.
    // A user local shadowing an import has a different symbol and never
    // lands here. The fallback declarations make unsupported call forms
    // type errors; under @types/node the real (much wider) signatures
    // typecheck — options objects, omitted encodings, Buffer data — so the
    // supported form is fenced here per site. Members with no lowering at
    // all (fs.watch, os.cpus, ...) fence with the module-qualified name.
    if (ts.isIdentifier(expr.expression)) {
      // A call through a `const execFileAsync = promisify(execFile)`
      // binding — the one lowered util.promisify shape: the interned
      // async-exec helper (Node's promisified execFile behind an
      // already-settled promise).
      {
        const sym = L.resolveValueSymbol(expr.expression);
        if (sym && L.promisifiedExecFile.has(sym)) {
          return L.lowerExecFileAsyncCall(expr, loc);
        }
        // A call through a `const requestFn = tls ? https.request :
        // http.request` binding (the client-function ternary): the http
        // client lowering with the RUNTIME-secure dial.
        const rf = sym ? httpClientFnBindingOf(L, sym) : undefined;
        if (rf) return lowerHttpClientFnCall(L, expr, rf, loc);
      }
      const bi = L.builtinImportOf(expr.expression);
      if (bi) {
        // The timers spoke: the node:timers module's exports ARE the
        // timer globals (Node re-exports them), so a named/destructured
        // import lands on the same shared lowering. Unknown members fall
        // through to the module-qualified fence below.
        if (bi.module === "timers") {
          const timersServed = lowerTimersMemberCall(L, expr, bi.member, loc);
          if (timersServed) return timersServed;
        }
        // The server-surface spoke (server/net-module.ts) owns the net module
        // wholesale — call shapes there are all special-cased (closures,
        // optional middles), so it never rides the param-table path.
        const served = L.lowerNetModuleCall(expr, bi, loc);
        if (served) return served;
        // The dgram spoke (lower-dgram.ts) owns dgram and dns the same way.
        const dgramServed = L.lowerDgramDnsModuleCall(expr, bi, loc);
        if (dgramServed) return dgramServed;
        // The assert spoke (lower-assert.ts) owns node:assert the same way
        // (`import { strictEqual } from "node:assert"` and the destructured
        // require twin land here).
        const assertServed = L.lowerAssertModuleCall(expr, bi, loc);
        if (assertServed) return assertServed;
        // The node:test spoke (lower-test.ts) owns node:test the same way
        // (`import { test, describe } from "node:test"` and the
        // destructured require twin land here).
        const testServed = L.lowerNodeTestModuleCall(expr, bi, loc);
        if (testServed) return testServed;
        // The util spoke (inspect/) owns inspect/format —
        // `const { inspect } = require('util')` and the named-import
        // twin land here.
        const utilServed = L.lowerUtilModuleCall(expr, bi, loc);
        if (utilServed) return utilServed;
        // The stream spoke owns finished/pipeline (the callback forms)
        // and getDefaultHighWaterMark the same way.
        const streamServed = lowerStreamModuleCall(L, expr, bi, loc);
        if (streamServed) return streamServed;
        const fsTs = L.lowerFsToUnixTimestampCall(expr, bi, loc);
        if (fsTs) return fsTs;
        // The fs validation-ladder spoke (checked-dynamic lane): misuse
        // of implemented-namespace members throws Node's typed errors
        // instead of meeting the table fence.
        const fsLadder = L.lowerFsLadderCall(expr, bi, loc);
        if (fsLadder) return fsLadder;
        // The crypto introspection statics (getFips and the name lists)
        // bake at the call site — no runtime entry exists to table.
        const cryptoServed = L.lowerCryptoModuleCall(expr, bi, loc);
        if (cryptoServed) return cryptoServed;
        const builtinFn = builtinModuleFnOf(L, bi.module, bi.member);
        if (!builtinFn) {
          // Typed by @types/node (the fallback declarations only declare
          // what lowers, so this form is a type error there), no lowering:
          // the module-qualified member names the gap, and the ALIASED
          // symbol (the @types/node declaration) picks the blame wording.
          // Buffer-bound members (zlib, crypto.randomBytes) carry their
          // specific hint.
          L.noLowering(
            `${bi.module}.${bi.member}`,
            expr,
            builtinFenceHintOf(bi.module, bi.member),
            L.resolveValueSymbol(expr.expression),
          );
        }
        return L.lowerBuiltinModuleCall(expr, bi, builtinFn, loc);
      }
      // The assert module binding called DIRECTLY (`assert(x)` — a default
      // import or the CJS `const assert = require("assert")`): Node's
      // module object IS assert.ok; namespace-import bindings fence inside
      // (ES namespace objects are not callable in Node).
      {
        const direct = L.lowerAssertDirectCall(expr, loc);
        if (direct) return direct;
      }
      // The node:test module binding called DIRECTLY (`test(...)` — a
      // default import or the CJS `const test = require('node:test')`):
      // Node's module object IS the test function.
      {
        const direct = L.lowerTestDirectCall(expr, loc);
        if (direct) return direct;
      }
      // `Symbol(desc?)` — the global Symbol factory (provenance like
      // parseInt: a user function shadowing the name has a different,
      // non-stdlib symbol). A fresh runtime-unique identity per call;
      // the optional description must be a string (Node ToStrings other
      // values — no static lowering, fenced with the honest hint).
      // `new Symbol()` throws in Node and is a checker error — the
      // generic new fence keeps it.
      // `BigInt(x)` (lower-bigint.ts): a bigint, number, string or boolean
      // argument; `new BigInt()` is a checker error.
      if (
        expr.expression.text === "BigInt" &&
        L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
      ) {
        return lowerBigIntGlobalCall(L, expr);
      }
      if (
        expr.expression.text === "Symbol" &&
        L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
      ) {
        if (expr.arguments.length > 1) {
          L.noLowering(`Symbol with ${expr.arguments.length} arguments`, expr);
        }
        const argNode = expr.arguments[0];
        // A literal `undefined` argument IS the no-description form
        // (Symbol(undefined).description is undefined, like Symbol()).
        if (
          !argNode ||
          (ts.isIdentifier(argNode) && argNode.text === "undefined")
        ) {
          return { kind: "libCall", fn: "sym.newAnon", args: [], type: SYMBOL_T, loc };
        }
        const desc = L.lowerExpr(argNode);
        if (desc.type.kind !== "string") {
          L.noLowering(
            `Symbol with a '${L.fmt(desc.type)}' description`,
            argNode,
            "only string descriptions lower (Node would ToString the value — convert it explicitly)",
          );
        }
        return { kind: "libCall", fn: "sym.new", args: [desc], type: SYMBOL_T, loc };
      }
      // STATIC parseInt/parseFloat/isNaN/isFinite (num.parseInt /
      // num.parseFloat / num.isNaN / number.isFinite — scr_string.c,
      // scr_lib.c; ECMA-exact, Node is the oracle). Provenance like the
      // island globals: a user function shadowing the name has a
      // different, non-stdlib symbol. parseInt's omitted radix completes
      // to 0 — the spec's "undefined" (base 10 with the 0x hex escape);
      // parseFloat lowers the STRING form only (Node would ToString other
      // values — no static story); isNaN/isFinite's arguments are
      // checker-pinned (or checked) to number, where the global's ToNumber
      // coercion is the identity and the tests are Number.isNaN /
      // Number.isFinite exactly (ms's `isFinite(val)` guard).
      if (
        (expr.expression.text === "parseInt" || expr.expression.text === "isNaN") &&
        L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
      ) {
        const name = expr.expression.text;
        const maxArgs = name === "parseInt" ? 2 : 1;
        if (expr.arguments.length < 1 || expr.arguments.length > maxArgs) {
          L.noLowering(
            `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
            expr,
          );
        }
        // GH #187: in a program that can hold a bigint, an `any` argument
        // takes the global's own coercion: ToNumber (a bigint's
        // TypeError), ToString (a bigint's decimal text).
        const wideArg = L.bigWiden && (L.typeOf(expr.arguments[0]!).flags & ts.TypeFlags.Any) !== 0
          ? L.lowerExpr(expr.arguments[0]!) : null;
        if (wideArg !== null && wideArg.type.kind === "jsval") {
          if (name === "isNaN") {
            const num: IrExpr = { kind: "jsOp", op: "plus", args: [wideArg], type: JSVAL, loc };
            return { kind: "libCall", fn: "num.isNaN", args: [{ kind: "dynCheck", value: asDynOperand(num), type: F64, loc }], type: BOOL, loc };
          }
          const radix: IrExpr = expr.arguments[1]
            ? L.lowerExprExpecting(expr.arguments[1], F64)
            : { kind: "numLit", value: 0, type: F64, loc };
          return { kind: "libCall", fn: "num.parseInt", args: [{ kind: "jsOp", op: "toStr", args: [wideArg], type: STRING, loc }, radix], type: F64, loc };
        }
        if (name === "isNaN") {
          const x = L.lowerExprExpecting(expr.arguments[0]!, F64);
          return { kind: "libCall", fn: "num.isNaN", args: [x], type: BOOL, loc };
        }
        // GH #104 (SEMANTICS.md S119): ToString of a slot holding
        // undefined is the text "undefined" (NaN).
        const s = undefinedAsText(L, L.lowerExprExpecting(expr.arguments[0]!, STRING), loc);
        const radix: IrExpr = expr.arguments[1]
          ? L.lowerExprExpecting(expr.arguments[1], F64)
          : { kind: "numLit", value: 0, type: F64, loc };
        return { kind: "libCall", fn: "num.parseInt", args: [s, radix], type: F64, loc };
      }
      // STATIC parseFloat/isFinite over exactly-typed arguments —
      // parseInt's siblings (num.parseFloat is ECMA 19.2.4's decimal-
      // literal prefix parse in scr_string.c; a number-typed isFinite IS
      // Number.isFinite — the global's ToNumber coercion is the identity
      // there, ms's `isFinite(val)` guard). Other argument types fall
      // through to today's island path (--dynamic) or its SC2012 fence:
      // the ToNumber/ToString coercions on arbitrary values stay engine
      // territory. The probe never emits — lowering is IR construction.
      if (
        (expr.expression.text === "parseFloat" || expr.expression.text === "isFinite") &&
        expr.arguments.length === 1 &&
        L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
      ) {
        const name = expr.expression.text;
        const probed = probeLower(L, expr.arguments[0]!);
        if (name === "parseFloat" && probed?.type.kind === "string") {
          return { kind: "libCall", fn: "num.parseFloat", args: [undefinedAsText(L, probed, loc)], type: F64, loc };
        }
        if (name === "isFinite" && probed?.type.kind === "f64") {
          return { kind: "libCall", fn: "number.isFinite", args: [probed], type: BOOL, loc };
        }
      }
      // STATIC encodeURIComponent/encodeURI/decodeURIComponent
      // (str.encodeUriComponent / str.encodeUri / str.decodeUriComponent —
      // scr_string.c; ECMA-exact over the runtime's UTF-8 strings, Node
      // is the oracle). Provenance like parseInt: a user function
      // shadowing the name has a different, non-stdlib symbol. The
      // ENCODERS accept string | number | boolean — the spec ToStrings
      // first, which ensureString reproduces exactly for these types;
      // they are total (the spec's URIError is the unpaired surrogate,
      // which cannot exist in well-formed UTF-8). decode THROWS the
      // spec's URIError ("URI malformed") catchably and keeps the
      // string-only argument rule.
      if (
        (expr.expression.text === "encodeURIComponent" ||
          expr.expression.text === "encodeURI" ||
          expr.expression.text === "decodeURIComponent") &&
        L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
      ) {
        const name = expr.expression.text;
        if (expr.arguments.length !== 1) {
          L.noLowering(
            `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
            expr,
          );
        }
        const loc = locOf(expr);
        const argNode = expr.arguments[0]!;
        if (name === "decodeURIComponent") {
          const d = L.lowerExpr(argNode);
          if (d.type.kind !== "string") {
            L.noLowering(
              `${name} with a '${L.fmt(d.type)}' argument`,
              argNode,
              "only string arguments lower (Node would ToString the value — convert it explicitly)",
            );
          }
          return { kind: "libCall", fn: "str.decodeUriComponent", args: [L.undefSlots ? undefinedAsText(L, d, loc) : d], type: STRING, loc };
        }
        const raw = L.ensureString(L.lowerExpr(argNode), argNode);
        const s = L.undefSlots ? undefinedAsText(L, raw, loc) : raw;
        return {
          kind: "libCall",
          fn: name === "encodeURIComponent" ? "str.encodeUriComponent" : "str.encodeUri",
          args: [s],
          type: STRING,
          loc,
        };
      }
      // STATIC atob/btoa (str.atob / str.btoa — scr_string.c; WHATWG
      // forgiving-base64, Node is the oracle). The argument crosses as a
      // dyn value: WebIDL ToString runs in the runtime over the dyn kind
      // (Node's atob(null) decodes "null"), a malformed input throws the
      // catchable DOMException InvalidCharacterError, and the
      // zero-argument call throws Node's TypeError [ERR_MISSING_ARGS].
      // Provenance like parseInt: a shadowing user function has a
      // different, non-stdlib symbol.
      if (
        (expr.expression.text === "atob" || expr.expression.text === "btoa") &&
        L.isStdlibSymbol(L.resolveValueSymbol(expr.expression) ?? undefined)
      ) {
        const name = expr.expression.text;
        if (expr.arguments.length === 0) {
          return { kind: "libCall", fn: "str.b64Missing", args: [], type: STRING, loc };
        }
        if (expr.arguments.length > 1) {
          L.noLowering(`${name} with ${expr.arguments.length} arguments`, expr);
        }
        const argNode = expr.arguments[0]!;
        const v = L.lowerExpr(argNode);
        let data: IrExpr;
        if (v.type.kind === "dyn") {
          data = v;
        } else if (v.kind === "unitLit" || (v.type.kind !== "jsval" && L.dynConvertible(v.type))) {
          data = { kind: "dynFrom", value: v, type: DYN, loc };
        } else {
          L.noLowering(
            `${name} with a '${L.fmt(v.type)}' argument`,
            argNode,
            "string-convertible arguments lower (Node ToStrings the value — convert it explicitly)",
          );
        }
        return {
          kind: "libCall",
          fn: name === "atob" ? "str.atob" : "str.btoa",
          args: [data],
          type: STRING,
          loc,
        };
      }
      // Island-backed globals (parseFloat, isFinite): the engine's own
      // global function executes — callFn(globalGet(name)) — and the
      // result exits to the declared static type. A user function
      // shadowing the name has a different, non-stdlib symbol.
      const islFn = L.islandGlobalFnOf(expr.expression);
      if (islFn && expr.arguments.length !== islFn.args.length) {
        const name = expr.expression.text;
        L.noLowering(
          `${name} with ${expr.arguments.length} argument${expr.arguments.length === 1 ? "" : "s"}`,
          expr,
        );
      }
      if (islFn && expr.arguments.length === islFn.args.length) {
        L.requireDynamicApi(`'${expr.expression.text}'`, expr);
        const callee: IrExpr = {
          kind: "jsOp", op: "globalGet", name: expr.expression.text, args: [], type: JSVAL, loc,
        };
        const args = expr.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
        const result: IrExpr = {
          kind: "jsOp", op: "callFn", args: [callee, ...args], type: JSVAL, loc,
        };
        return { kind: "jsExit", value: result, type: islFn.ret, loc };
      }
    }

    // A TYPE-GUARD call on a catch binding (`isErrnoException(err)` —
    // `(x: unknown) => x is T` with a single-return body): the caught
    // snapshot cannot cross a call boundary (KEEP NARROW), so the
    // predicate's return expression inlines HERE with the parameter bound
    // to the caught local — every caught lowering (instanceof, `in`,
    // typeof tests) applies inside it, tsc's call-site narrowing types
    // the guarded branch, and a body construct with no caught lowering
    // fences per site at its own location.
    if (ts.isIdentifier(expr.expression) && expr.arguments.length === 1) {
      const caughtArg = L.caughtLocalOf(expr.arguments[0]!);
      if (caughtArg) {
        const inlined = lowerCaughtPredicateCall(L, expr, caughtArg);
        if (inlined) return inlined;
      }
    }

    // A MIXIN call in value position (`const Thing1 = Tagged(Derived)`,
    // an argument, a log): the value is the per-call-site instantiation's
    // immortal class object — everything downstream (construction,
    // statics, extends, instanceof, identity) rides the classval
    // machinery unchanged (lower-mixins.ts). Non-mixin callees fall
    // through untouched; a recognized mixin with an unsupported argument
    // or position fences by name inside.
    if (ts.isIdentifier(expr.expression)) {
      const mixinInfo = L.mixinCallClassInfoOf(expr);
      if (mixinInfo) return L.classValueRef(mixinInfo, expr);
    }

    // Direct call of a top-level declared function: the fast path (no
    // closure object, plain C call). Generic functions route through
    // monomorphization (the call targets a per-instantiation instance).
    if (ts.isIdentifier(expr.expression) && !L.isSelfReference(expr.expression)) {
      // A JS spread argument the compile-time completion cannot take (a
      // fixed position, a dynamic rest slot) sends the call down the
      // VALUE path — the runtime-arity lane (lowerSpreadArgsCall) boxes
      // the declaration's value and applies through a runtime-built
      // argument list. Typed .ts spreads keep completeArgs' rest packing.
      const jsSpreadArgs =
        expr.arguments.some((a) => ts.isSpreadElement(a)) && isJsSourceFile(expr.getSourceFile());
      if (L.isTopLevelFnSymbol(expr.expression) && !L.peekLocal(expr.expression)) {
        // `import g = N.f; g()` — the alias's own source-order guards
        // (a no-op for every non-import= binding).
        fenceEarlyAliasUse(L, expr.expression, expr);
        const generic = L.genericFnOf(expr.expression);
        // An implicit-any JS function spread-forwarded into: per-site
        // monomorphization has no slot for a runtime-length argument
        // list — the value path's boxed thunk delivers JS arity instead.
        if (generic && !(jsSpreadArgs && generic.implicitParams)) return L.lowerGenericCall(expr, generic);
        const sig = generic ? null : L.fnSigOf(expr.expression);
        if (sig && !(jsSpreadArgs && spreadNeedsRuntimeArity(sig.params, expr.arguments))) {
          // GH #109: a class instance or wider record argument keeps its
          // identity through a per-site instance (widthSpecializedCall).
          const spec = widthSpecializedCall(L, expr, sig, loc);
          if (spec) return reconcileOverloadReturn(L, expr, spec);
          L.noteEdge(sig.name);
          const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
          return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
        }
        // An ambient `declare function` nothing defines: Node evaluates
        // the callee first and throws ReferenceError before any argument
        // runs — undefRead reproduces it exactly (the ambient-namespace
        // callee stance; arguments never lower, Node never evaluates
        // them). The result type is what the use site sees; a VOID,
        // unmappable, or unregistered-class result takes the F64 dummy
        // (the read always throws first, so the dummy is never observed).
        if (ambientUndefinedFnSymbolOf(L, expr.expression)) {
          const mapped = L.mapTypeOf(L.typeOf(expr));
          const t =
            mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped) ? mapped : F64;
          return nsUndefRead(L, expr.expression.text, expr, t);
        }
      }
      // Calls through a generic function value BINDING (`const f = <T>(x:
      // T) => x; f(1)`): the binding provably holds its initializer
      // forever (never-reassigned — bindingGenericFnInfoOf's fences), so
      // the call monomorphizes against it exactly like a generic function
      // declaration and the binding is never read. Symbol identity does
      // the discrimination — a shadowing local has its own symbol, and
      // registered bindings never declare locals or globals. Implicit-any
      // JS bindings spread-forwarded into skip to the value path (the
      // runtime-arity lane), like the declaration form above.
      {
        const generic = L.genericFnOf(expr.expression);
        if (generic && !(jsSpreadArgs && generic.implicitParams)) return L.lowerGenericCall(expr, generic);
      }
    }
    // Expando member calls (`example.isFoo('test')` after `example.isFoo
    // = fn`): read the member's global and call through the value —
    // lower-expando.ts owns the member storage.
    if (
      (ts.isPropertyAccessExpression(expr.expression) || ts.isElementAccessExpression(expr.expression)) &&
      !expr.expression.questionDotToken
    ) {
      const callee = expandoMemberRead(L, expr.expression);
      if (callee) {
        if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
        const params = callee.type.params;
        const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
        for (let i = args.length; i < params.length; i++) {
          const absent = omittedArgFor(L, params[i]!, loc);
          if (!absent) {
            L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
          }
          args.push(absent);
        }
        return { kind: "callValue", callee, args, type: callee.type.ret, loc };
      }
    }
    // Namespace-qualified calls (`N.f(1)`, `A.B.g()`, calls through
    // import= alias chains): the member resolves like a bare identifier —
    // the direct path when a signature exists (generic instantiation
    // included), the ordinary call-through-value otherwise. Guarded by the
    // namespace source-order fences (namespaces/order-fences.ts).
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      !expr.expression.questionDotToken &&
      ts.isIdentifier(expr.expression.name)
    ) {
      const nsMember = nsMemberIdentOf(L, expr.expression);
      if (nsMember) {
        // A builtin RE-EXPORT FACADE member (`import * as assert from
        // "./facade.js"` over `export { ok } from "node:assert"` —
        // a universal re-export facade): builtinMemberOf's alias chase
        // resolves the builtin module/member, and the spokes own the call
        // exactly as a direct builtin import. Ordinary user-module
        // members answer null there and resolve below.
        const facadeServed = L.lowerNamespaceBuiltinCall(expr, expr.expression);
        if (facadeServed) return facadeServed;
        const memberSym = L.checker.getSymbolAtLocation(nsMember);
        if (memberSym) fenceEarlyNsMemberRef(L, expr.expression, memberSym);
        // Node calls `ns.f()` with the namespace object as `this`; the
        // direct call below passes none, so a callee whose own body reads
        // `this` refuses by name (an arrow's `this` is lexical, unaffected).
        {
          const impl = L.resolveValueSymbol(nsMember);
          const d = impl ? L.checker.declarationsOf(impl)[0] : undefined;
          const init = d && ts.isVariableDeclaration(d) && d.initializer ? d.initializer : undefined;
          const fn = d && ts.isFunctionDeclaration(d) ? d : init && ts.isFunctionExpression(init) ? init : undefined;
          if (fn && fn.body && usesThis(fn)) {
            L.unsupported(
              "SC1090",
              expr,
              `calling '${nsMember.text}' through its namespace when its body reads 'this' (Node passes the namespace object as 'this')`,
            );
          }
        }
        const generic = L.genericFnOf(nsMember);
        if (generic) return L.lowerGenericCall(expr, generic);
        const sig = L.fnSigOf(nsMember);
        if (sig) {
          L.noteEdge(sig.name);
          const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
          return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
        }
        let callee = L.lowerExpr(nsMember);
        if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
        if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
        const params = callee.type.params;
        const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
        for (let i = args.length; i < params.length; i++) {
          const absent = omittedArgFor(L, params[i]!, loc);
          if (!absent) {
            L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
          }
          args.push(absent);
        }
        return { kind: "callValue", callee, args, type: callee.type.ret, loc };
      }
      // An AMBIENT namespace callee (`M.f()` where only `declare
      // namespace M` exists): Node evaluates the callee first and throws
      // ReferenceError before any argument runs — undefRead reproduces it
      // exactly (arguments never lower; Node never evaluates them).
      const ambientRoot = ambientNsRootOf(L, expr.expression.expression);
      if (ambientRoot !== null) {
        // The result type is what the use site sees; a VOID, unmappable,
        // or unregistered-class result takes the F64 dummy (the read
        // always throws first, so the dummy is never observed — tsc keeps
        // void results out of value positions).
        const mapped = L.mapTypeOf(L.typeOf(expr));
        const t =
          mapped && mapped.kind !== "void" && !L.typeNamesUnregisteredClass(mapped) ? mapped : F64;
        return nsUndefRead(L, ambientRoot.text, expr, t);
      }
    }
    // CommonJS namespace member calls (`lib.double(5)` where lib is
    // `const lib = require("./lib.js")`): the export table is alias
    // plumbing, so the member call IS a call of the exporter's declaration
    // — the direct path when a signature exists (generic instantiation
    // included), the ordinary call-through-value otherwise (func-typed
    // export globals).
    if (
      ts.isPropertyAccessExpression(expr.expression) &&
      !expr.expression.questionDotToken &&
      L.cjsLocalModuleBindingOf(expr.expression.expression)
    ) {
      // A binding whose dep is a class-expression WHOLE export
      // (`module.exports = class {…}`): `C.describe()` is a STATIC call
      // on that class — the static machinery answers before the member
      // delegation below resolves `describe` as a bare name (which no
      // binding form supports).
      const viaStatic = lowerStaticMethodCall(L, expr, expr.expression);
      if (viaStatic) return viaStatic;
      const nameId = expr.expression.name;
      if (!ts.isIdentifier(nameId)) {
        L.unsupported("SC1090", nameId, "private-named module members");
      }
      const generic = L.genericFnOf(nameId);
      if (generic) return L.lowerGenericCall(expr, generic);
      const sig = L.fnSigOf(nameId);
      if (sig) {
        L.noteEdge(sig.name);
        const args = L.completeArgs(expr.arguments, sig.params, loc, expr);
        return reconcileOverloadReturn(L, expr, { kind: "call", callee: sig.name, args, type: sig.returnType, loc });
      }
      let callee = L.lowerExpr(nameId);
      if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
      if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
      const params = callee.type.params;
      const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
      for (let i = args.length; i < params.length; i++) {
        const absent = omittedArgFor(L, params[i]!, loc);
        if (!absent) {
          L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
        }
        args.push(absent);
      }
      return { kind: "callValue", callee, args, type: callee.type.ret, loc };
    }
    // A member a module added to its computed whole export after the
    // replacement (`pc.createColors(true)` — Lowerer.computedExportExpando):
    // a call through that member's own export storage.
    if (ts.isPropertyAccessExpression(expr.expression) && !expr.questionDotToken && !expr.arguments.some((a) => ts.isSpreadElement(a))) {
      let callee = L.computedExportExpando(expr.expression);
      if (callee !== null) {
        if (callee.type.kind === "dyn") {
          const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
          return { kind: "dynCall", callee, calleeName: expr.expression.getText(), args, type: DYN, loc };
        }
        if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
        if (callee.type.kind !== "func") L.badType(expr.expression, L.typeOf(expr.expression));
        const params = callee.type.params;
        const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
        for (let i = args.length; i < params.length; i++) {
          const absent = omittedArgFor(L, params[i]!, loc);
          if (!absent) L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
          args.push(absent);
        }
        return { kind: "callValue", callee, args, type: callee.type.ret, loc };
      }
    }
    if (ts.isPropertyAccessExpression(expr.expression)) {
      const intrinsic =
        // Builtin namespace imports first (`fs.readFileSync(...)` where fs
        // is `import * as fs from "node:fs"`): the same tables and fences
        // as named builtin imports — before anything below tries to lower
        // the namespace object itself as a receiver.
        L.lowerNamespaceBuiltinCall(expr, expr.expression) ??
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
        // machinery above, then re-enter here with a narrowed chainRecv.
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

    // The ELEMENT spelling of a primitive method call — `x['toString']()`,
    // `s['charAt'](0)`: JS resolves it exactly like the dot form, so the
    // literal-keyed shapes with a static lowering route there before the
    // callee-as-value path could fence on the member read.
    if (
      ts.isElementAccessExpression(expr.expression) &&
      !expr.expression.questionDotToken &&
      !expr.questionDotToken &&
      ts.isStringLiteralLike(expr.expression.argumentExpression)
    ) {
      const memberName = expr.expression.argumentExpression.text;
      // ts7's getSymbolAtLocation does not resolve element accesses; the
      // member symbol comes from the receiver's (apparent) type instead —
      // same provenance answer as the dot spelling's name symbol.
      const recvType = L.typeOf(expr.expression.expression);
      const memberSym = L.checker.getPropertyOfType(recvType, memberName);
      const prim = lowerPrimitiveProtoCall(
        L,
        expr,
        expr.expression.expression,
        memberName,
        memberSym,
      );
      if (prim) return prim;
    }
    // Everything else: evaluate the callee as a value and call through it
    // (func-typed locals/params/captures, self-recursion, IIFEs, results of
    // calls). tsc guarantees the callee is callable; anything that lowers to
    // a non-func IR type was already rejected while lowering the callee.
    // HYBRID (function-with-properties) values call through their %call slot.
    let callee = L.lowerExpr(expr.expression);
    if (callee.type.kind === "record") callee = L.hybridCallUnwrap(callee);
    // A CHECKED-DYNAMIC callee — `fn(a, b)` where fn is an implicit-any
    // JS binding (the mustCall body's `fn(...args)`), a dyn capture, or a
    // keyed read off a dyn value: the dynCall boundary. Arguments convert
    // INTO dyn (typed values through dynFrom — closures box); the boxed
    // thunk validates them against the callee's declared signature and a
    // non-function callee throws Node's catchable "<name> is not a
    // function" TypeError. The result is dyn (checked per use like every
    // any-origin value). Spread arguments keep their fence.
    if (callee.type.kind === "dyn") {
      if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
        // The runtime-arity lane: a dyn callee is already boxed — the
        // spread-marked dynCall applies through a fresh dyn argument
        // array (lowerSpreadArgsCall). Sources outside it keep the fence.
        const spreadServed = lowerSpreadArgsCall(L, expr, callee, loc);
        if (spreadServed) return spreadServed;
        L.unsupported("SC1090", expr, "spread arguments in calls through 'unknown' values");
      }
      const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
      // GH #133: an element callee binds `this` to its receiver.
      const { recvThis, elemSpelling } = elementCallOf(expr, callee);
      const calleeName = elemSpelling ?? v8CallSpelling(expr.expression) ?? "value";
      return { kind: "dynCall", callee, calleeName, args, ...(recvThis ? { recvThis: true as const } : {}), type: DYN, loc };
    }
    if (callee.type.kind !== "func") {
      L.badType(expr.expression, L.typeOf(expr.expression));
    }
    // A SPREAD argument on a func-typed callee — the rest-forwarding
    // idiom (`(...args) => from(...args)`): the runtime-arity lane boxes
    // or marshals the callee and applies through a runtime-built argument
    // list (lowerSpreadArgsCall). Shapes outside its lanes fall through
    // to the historical fences.
    if (expr.arguments.some((a) => ts.isSpreadElement(a))) {
      const spreadServed = lowerSpreadArgsCall(L, expr, callee, loc);
      if (spreadServed) return spreadServed;
    }
    // An ISLAND-REST func value called directly (`f(1, 2)` where f is the
    // --dynamic `(...args) =>` lambda): the type SPELLS its trailing
    // engine-array param — complete the call exactly like completeArgs'
    // island pack (fixed slots positionally, missing ones with the
    // engine's undefined, the surplus marshaled into one fresh engine
    // array). JS arity, no runtime machinery.
    if (
      callee.type.rest === true &&
      callee.type.restAbi === "jsval" &&
      callee.type.params.length >= 1 &&
      callee.type.params[callee.type.params.length - 1]!.kind === "jsval" &&
      !expr.arguments.some((a) => ts.isSpreadElement(a))
    ) {
      const fixed = callee.type.params.slice(0, -1);
      const args: IrExpr[] = fixed.map((p, i) => {
        const a = expr.arguments[i];
        if (a) return L.lowerExprExpecting(a, p);
        const absent = omittedArgFor(L, p, loc);
        if (!absent) {
          L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
        }
        return absent;
      });
      const restArgs = expr.arguments.slice(fixed.length).map((a) => L.lowerExprExpecting(a, JSVAL));
      args.push({ kind: "jsOp", op: "arrLit", args: restArgs, type: JSVAL, loc });
      return { kind: "callValue", callee, args, type: callee.type.ret, loc };
    }
    // A JS call with MORE arguments than the callee's lowered signature
    // (`cb(1, 'x')` where the mustCall wrapper's inferred type declared
    // fewer params — tsc's JS world doesn't police arity): ride the
    // checked-dynamic boundary — box the callee, dynCall — which delivers
    // JS arity exactly (the thunk ignores extras). Result dyn, checked
    // per use like every any-origin value.
    if (
      (expr.arguments.length > callee.type.params.length || callee.type.rest === true) &&
      isJsSourceFile(expr.getSourceFile()) &&
      !expr.arguments.some((a) => ts.isSpreadElement(a)) &&
      canBoxFuncIntoDyn(callee.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
    ) {
      const args = expr.arguments.map((a) => L.lowerExprExpecting(a, DYN));
      const calleeName = v8CallSpelling(expr.expression) ?? "value";
      const boxed: IrExpr = { kind: "dynFrom", value: callee, type: DYN, loc };
      return { kind: "dynCall", callee: boxed, calleeName, args, type: DYN, loc };
    }
    const params = callee.type.params;
    const args = expr.arguments.map((a, i) => L.lowerExprExpecting(a, params[i]));
    // Optional-param func TYPES map their `x?: T` slots as `T | undefined`
    // ABI unions, and tsc admits calls that omit the optional suffix —
    // complete the missing trailing args with the interned undefined arm,
    // exactly what completeArgs does for direct calls (the ABI stays
    // count-exact). A missing arg whose param has no undefined arm means
    // the callee value's type spelled a required param tsc let the caller
    // skip — not a shape this surface models; fence.
    for (let i = args.length; i < params.length; i++) {
      // A missing argument completes with the slot's absent value — the
      // interned undefined arm, the dyn undefined for checked-dynamic
      // slots (a JS-inferred wrapper like mustCall's, called short), or
      // the engine undefined for island slots.
      const absent = omittedArgFor(L, params[i]!, loc);
      if (!absent) {
        L.unsupported("SC1090", expr, "calls omitting a non-optional parameter of the callee's type");
      }
      args.push(absent);
    }
    // Unit U (S119 (a)): a function-typed value holding undefined, called —
    // Node's catchable `TypeError: <f> is not a function` (V8's spelling
    // of a plain callee; anything else meets the named fence).
    const spelled = calleeSpelling(expr.expression);
    const checked = undefIterGuard(L, callee, spelled === null ? null : `${spelled} is not a function`, loc);
    return { kind: "callValue", callee: checked, args, type: callee.type.ret, loc };
  }

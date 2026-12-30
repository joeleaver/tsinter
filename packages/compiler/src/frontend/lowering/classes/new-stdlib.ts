/* `new` of the remaining stdlib classes: AsyncLocalStorage, Promise,
 * crypto's X509Certificate, and the stdlib-constructor fence
 * (classes/new.ts's lowerNew dispatches here). */
import * as ts from "../../ts7/adapter.js";
import { type Lowerer } from "../lowerer.js";
import { withEsFnName } from "../fn-names.js";
import {
  DYN,
  F64,
  bytesOf,
  IrExpr,
  STRING,
  SrcLoc,
} from "../../../ir/nodes.js";
import { afterArgs, evaluateArgsFirst, holdsNarrowing, onlyRunsGetters, pureReemittable } from "../exprs/operands.js";
import { refuseThenableValue } from "../thenables/settle.js";
import type { NewOfIdentifier } from "./new-callee.js";
import { carriesTests, runTests, withTestBehind } from "../exprs/carried-tests.js";

// `new AsyncLocalStorage()` and `new Promise(executor)`. Undefined when the
// callee is neither.
export function lowerAlsOrPromiseNew(
  L: Lowerer,
  expr: NewOfIdentifier,
  symbol: ts.Symbol | null,
  loc: SrcLoc,
): IrExpr | undefined {
  // `new AsyncLocalStorage()` (node:async_hooks): a fresh store id —
  // an f64 handle (types.ts), the Channel story. Construction options
  // ({ defaultValue, name }) have no lowering yet.
  if (symbol?.name === "AsyncLocalStorage" && L.isStdlibSymbol(symbol)) {
    if ((expr.arguments?.length ?? 0) > 0) {
      L.noLowering(
        "new AsyncLocalStorage(options)",
        expr,
        "the zero-argument constructor is the supported form (defaultValue/name options have no lowering yet)",
      );
    }
    return { kind: "libCall", fn: "als.new", args: [], type: F64, loc };
  }
  // `new Promise<T>((resolve) => ...)`: the ambient Promise constructor.
  if (symbol?.name === "Promise" && L.isStdlibSymbol(symbol)) {
    const type = L.irTypeOf(expr);
    if (type.kind !== "promise") L.badType(expr, L.typeOf(expr));
    refuseThenableValue(L, expr, type.inner);
    const args = expr.arguments ?? [];
    if (args.length !== 1) {
      L.unsupported("SC1090", expr, "Promise construction without an executor");
    }
    // `new Promise(setImmediate)` (the Node-suite early-exit shape):
    // the executor IS the stdlib setImmediate, so resolve rides the
    // immediate queue — a dedicated runtime constructor arms an
    // immediate that fulfills with the undefined dyn value.
    {
      const a0 = args[0]!;
      if (ts.isIdentifier(a0) && a0.text === "setImmediate") {
        const sym = L.checker.getSymbolAtLocation(a0);
        const decls = sym ? L.checker.declarationsOf(sym) : [];
        if (decls.length > 0 && decls.every((d) => L.isStdlibFile(d.getSourceFile()))) {
          // The settled value is the undefined dyn value — the result
          // is promise<dyn> whatever T the checker inferred for the
          // unusual executor (Promise<unknown> in the suite's shape).
          return {
            kind: "libCall",
            fn: "timers.immediatePromise",
            args: [],
            type: { kind: "promise", inner: DYN },
            loc,
          };
        }
      }
    }
    // Executors bind resolve alone or (resolve, reject): reject is a
    // real closure rejecting the promise with an Error reason (the
    // ambient override pins `reason: Error` — rejection payloads share
    // the thrown-value representation, and the OBJ kind keeps
    // catch-side instanceof and the uncaught printer working). First
    // settle wins, exactly JS: reject-after-resolve and double-reject
    // are no-ops, and an executor throw after any settle is swallowed.
    const executor = L.lowerExpr(args[0]!);
    if (executor.type.kind !== "func") L.badType(args[0]!, L.typeOf(args[0]!));
    if (executor.type.params.length > 1) {
      const rj = executor.type.params[1]!;
      if (
        executor.type.params.length > 2 ||
        rj.kind !== "func" ||
        rj.ret.kind !== "void" ||
        rj.params.length !== 1 ||
        rj.params[0]!.kind !== "object" ||
        rj.params[0]!.className !== "%Error"
      ) {
        // A non-contextually-typed executor VALUE whose second param
        // isn't the pinned (reason: Error) => void shape.
        L.unsupported(
          "SC1090",
          args[0]!,
          "Promise executors whose reject parameter is not '(reason: Error) => void'",
        );
      }
    }
    return { kind: "newPromise", executor, type, loc };
  }
  return undefined;
}

// Any other stdlib constructor: the deprecated `new Buffer(x, encoding)`
// throwing arm, then the named fence. Undefined when the callee is not a
// stdlib symbol.
export function lowerStdlibCtorFence(
  L: Lowerer,
  expr: NewOfIdentifier,
  symbol: ts.Symbol | null,
  loc: SrcLoc,
): IrExpr | undefined {
  // The lib fence's CONSTRUCTOR chokepoint: `new` of any other
  // stdlib-declared constructor (Date, WeakMap, Proxy,
  // ArrayBuffer, RegExp, ... — and @types/node's URL, AbortController,
  // TextEncoder, ...) typechecks and reports SC2020 here. The named
  // families carry pointed hints: each states WHY no honest static
  // lowering exists (or what to use instead).
  if (L.isStdlibSymbol(symbol ?? undefined)) {
    // The deprecated `new Buffer(string, encoding?)` ctor's string arm
    // with a NON-STRING first argument and a string second: Node
    // throws ERR_INVALID_ARG_TYPE synchronously (after its DEP0005
    // warning, which no lane prints).
    // Every other new Buffer form keeps the fence below — the
    // constructing forms would owe the deprecation warning.
    if (
      expr.expression.text === "Buffer" &&
      expr.arguments?.length === 2 &&
      !expr.arguments.some(ts.isSpreadElement) &&
      L.mapTypeOf(L.typeOf(expr.arguments[0]!))?.kind !== "string" &&
      L.mapTypeOf(L.typeOf(expr.arguments[1]!))?.kind === "string"
    ) {
      const firstNode = expr.arguments[0]!;
      const first = L.lowerExpr(firstNode);
      if (first.kind === "unitLit" || first.type.kind === "dyn" || L.dynConvertible(first.type)) {
        const fail = (value: IrExpr): IrExpr => {
          const got: IrExpr =
            value.type.kind === "dyn" ? value : withEsFnName(L, { kind: "dynFrom", value, type: DYN, loc }, firstNode);
          return { kind: "libCall", fn: "buffer.newStringFail", args: [got], type: bytesOf("u8"), loc };
        };
        // The constructor throws without looking at the encoding, so an
        // effect-free one is dropped; a getter's runs, after the first
        // argument and before the throw; other effects keep the fence.
        const enc = L.lowerExpr(expr.arguments[1]!);
        if (enc.kind === "strLit" || pureReemittable(enc)) return fail(carriesTests(enc) ? withTestBehind(L, first, () => runTests(enc)) : first);
        if (onlyRunsGetters(enc) && !holdsNarrowing([first, enc])) {
          const { stmts, values } = evaluateArgsFirst(L, [first, enc], loc, true);
          return afterArgs(stmts, fail(values[0]!), loc);
        }
      }
    }
    const ctorHints: Record<string, string | undefined> = {
      RegExp: "use a regex literal (/pattern/flags) — constructed regexes have no lowering",
      String: "boxed wrapper objects have no lowering — use the string primitive (the box is only distinguishable via typeof/identity, which nothing here can honor)",
      Number: "boxed wrapper objects have no lowering — use the number primitive",
      Boolean: "boxed wrapper objects have no lowering — use the boolean primitive",
      WeakMap: "weak collections observe garbage collection, which reference counting never exposes — a strong Map behaves identically in-language: use Map",
      WeakSet: "weak collections observe garbage collection, which reference counting never exposes — a strong Set behaves identically in-language: use Set",
      WeakRef: "deref()-after-collect exposes GC timing — genuinely dynamic; hold a strong reference instead",
      FinalizationRegistry: "finalization callbacks expose GC timing — genuinely dynamic; release resources explicitly instead",
      SharedArrayBuffer: "no shared-memory threads exist in a compiled program — Uint8Array is the byte storage",
      ArrayBuffer: "no free-standing ArrayBuffer value exists — typed arrays own their storage: allocate the view directly (new Uint8Array(n)), or erase a fresh buffer into one (new Uint8Array(new ArrayBuffer(n)), new DataView(new ArrayBuffer(n), ...))",
      Proxy: "property-access metaprogramming has no static lowering (every property read must resolve at compile time)",
      Function: "runtime code generation cannot be compiled ahead of time (the eval stance) — write the function",
    };
    L.noLowering(
      `new ${expr.expression.text}`,
      expr,
      ctorHints[expr.expression.text],
      symbol,
    );
  }
  return undefined;
}

// `new crypto.X509Certificate(data)` — the Dirent-style data record:
// the certificate's lowered members (fingerprint — the SHA-1 of the
// DER, uppercase colon-separated — plus the validFrom/validTo
// validity window in Node's ASN1_TIME_print shape) compute AT
// CONSTRUCTION, when Node parses too, so unparseable input throws
// Node's exact PEM error here (ERR_OSSL_PEM_NO_START_LINE) and the
// handle never exists. Both import forms (`crypto.X509Certificate`
// through the namespace, named `X509Certificate`); Buffer input only
// — the readFileSync idiom. mapType interns the matching record, so
// locals and the composed member reads all flow. The data argument
// feeds THREE field computations, so construction goes through an
// interned helper whose parameter evaluates it exactly once.
export function lowerX509CertificateNew(L: Lowerer, expr: ts.NewExpression, loc: SrcLoc): IrExpr | undefined {
  const callee = expr.expression;
  const isX509 =
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "X509Certificate" &&
      L.builtinNamespaceModuleOf(callee.expression) === "crypto") ||
    (ts.isIdentifier(callee) &&
      (() => {
        const bi = L.builtinImportOf(callee);
        return bi?.module === "crypto" && bi.member === "X509Certificate";
      })());
  if (isX509) {
    const args = expr.arguments ?? ([] as unknown as ts.NodeArray<ts.Expression>);
    if (args.length !== 1) {
      L.noLowering(
        "X509Certificate with this argument shape",
        expr,
        "the supported form is new X509Certificate(readFileSync(path))",
      );
    }
    const data = L.lowerExpr(args[0]!);
    const isBytes = data.type.kind === "bytes" && data.type.elem === "u8";
    if (!isBytes && data.type.kind !== "string") {
      L.noLowering(
        `X509Certificate over '${L.fmt(data.type)}' data`,
        args[0]!,
        "pass the certificate Buffer or PEM string (an fs.readFileSync result)",
      );
    }
    const t = L.mapTypeOf(L.typeOf(expr));
    if (t?.kind !== "record") L.badType(expr, L.typeOf(expr));
    const key = `x509.record:${isBytes ? "bytes" : "str"}`;
    let helper = L.widthHelpers.get(key);
    if (!helper) {
      helper = `%x509.record.${L.widthHelpers.size}`;
      L.widthHelpers.set(key, helper);
      const dataT = data.type;
      const dRef: IrExpr = { kind: "varRef", localId: "d.0", type: dataT, loc };
      const field = (
        name: string,
        fn: "crypto.x509Fingerprint" | "crypto.x509FingerprintStr" |
            "crypto.x509ValidFrom" | "crypto.x509ValidFromStr" |
            "crypto.x509ValidTo" | "crypto.x509ValidToStr",
      ): { name: string; value: IrExpr } => ({
        name,
        value: { kind: "libCall", fn, args: [dRef], type: STRING, loc },
      });
      L.liftedFns.push({
        name: helper,
        params: [{ localId: "d.0", name: "d", type: dataT }],
        returnType: t,
        locals: [{ id: "d.0", name: "d", type: dataT, mutable: false }],
        body: [
          {
            kind: "return",
            value: {
              kind: "recordLit",
              fields: [
                field("fingerprint", isBytes ? "crypto.x509Fingerprint" : "crypto.x509FingerprintStr"),
                field("validFrom", isBytes ? "crypto.x509ValidFrom" : "crypto.x509ValidFromStr"),
                field("validTo", isBytes ? "crypto.x509ValidTo" : "crypto.x509ValidToStr"),
              ],
              type: t,
              loc,
            },
            loc,
          },
        ],
        loc,
      });
    }
    return { kind: "call", callee: helper, args: [data], type: t, loc };
  }
  return undefined;
}

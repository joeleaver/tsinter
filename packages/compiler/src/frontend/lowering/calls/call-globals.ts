/* Calls of console and the global functions (timers, queueMicrotask,
 * structuredClone, comptime), `Array(...)` and the static conversions
 * (lowerCallInner, calls/call-inner.ts, dispatches here). */
import { refuseAddedKeysCopy } from "../rest-keys.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  type IrType,
  STRING,
  VOID,
  canDynCheckTo,
  SrcLoc,
} from "../../../ir/nodes.js";
import { PoisonError } from "../lower-errors.js";
import { dynUndefinedExpr } from "../binding-types.js";
import { requiresDynamicDiag } from "../../../diagnostics/registry/dynamic.js";
import { boolCanon, boolToNumber, toNumberCanon, undefinedAsText } from "../exprs/undef-values.js";
import { undefFnParamGuard } from "../exprs/undef-guards.js";
import { afterArgs, evaluateArgsFirst } from "../exprs/operands.js";
import { asDynOperand } from "../exprs/unary.js";
import { ensureStringCall } from "../exprs/to-string.js";
import { dynArrayTarget, isStdlibArrayCallee, lowerDynArrayNew } from "../dyn-array-make.js";
import { lowerConsoleCall } from "../lower-console.js";
import { adaptZeroArgTimerCallback, TIMER_MODULE_MEMBERS, lowerTimersMemberCall } from "./timers.js";

/** Calls of the console methods and the global functions: the timers,
 * queueMicrotask, structuredClone and comptime. Undefined for any other
 * call. */
export function lowerGlobalFnCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | undefined {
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
    // — its own builtin-module lowering owns it (lowerBuiltinBindingCall).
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
    const cloneable = (a: ts.Expression): IrExpr => {
      const v = L.lowerExpr(a);
      fenceNodeClassKeyWalk(L, v.type, a, "structuredClone");
      refuseAddedKeysCopy(L, v.type, a);
      return v;
    };
    const toDyn = (v: IrExpr, a: ts.Expression): IrExpr => {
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
    const optsNode = expr.arguments[1];
    const optsArg = optsNode === undefined ? dynUndefinedExpr(loc) : toDyn(cloneable(optsNode), optsNode);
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
    // The value is copied in the call: the options may still change it.
    const copied = (t: IrType): boolean => t.kind === "record" || t.kind === "array" || t.kind === "union";
    const args = evaluateArgsFirst(L, [cloneable(valueNode), optsArg], loc, false, copied);
    const cloned = afterArgs(args.stmts, { kind: "libCall", fn: "dyn.structuredClone", args: [toDyn(args.values[0]!, valueNode), args.values[1]!], type: DYN, loc }, loc);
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
  return undefined;
}

/** `Array(...)`, the static conversions String(x) / Boolean(x) / Number(x),
 * and the `__island_eval` testing hook. Undefined for any other call. */
export function lowerConversionCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | undefined {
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
  // grammar). Other argument types (unions included —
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
      // String(e) itself: a thrown symbol is its descriptive text.
      if (caught) return caught.kind === "toString" ? { ...caught, stringCall: true } : caught;
    }
    // Boolean(x) IS condition position: route through lowerCondition so
    // `&&`/`||` operands descend as ToBoolean'd conditions (JS-exact —
    // `Boolean(a && b)` ≡ `Boolean(a) && Boolean(b)`, short-circuit
    // preserved). This also admits mixed-kind operands with no VALUE
    // representation (`Boolean(rec && list.some(f))` — a record and a
    // bool) that a value lowering of the `&&` would fence on.
    if (name === "Boolean") return boolCanon(L.lowerCondition(argNode));
    const arg0 = L.lowerExpr(argNode);
    // One world (U1a): Number(x) of an island value is the dyn ToNumber.
    const arg = name === "Number" && L.sharedDynamic ? asDynOperand(arg0) : arg0;
    if (name === "String") return undefinedAsText(ensureStringCall(L, arg, argNode), loc);
    return numberOfValue(L, arg, argNode, loc);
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
  return undefined;
}

/** `Number(arg)` over an already-lowered argument — the ToNumber the call
 * form lowers where it is exact (see lowerGlobalCall's comment above). The
 * array-method callback wrapper (builtins/builtin-callbacks.ts) shares it.
 * `argNode` names the argument in the refusal. */
export function numberOfValue(L: Lowerer, arg: IrExpr, argNode: ts.Node, loc: SrcLoc): IrExpr {
  if (arg.type.kind === "f64") return toNumberCanon(L, arg);
  if (arg.type.kind === "bool") return boolToNumber(L, arg, loc);
  // Number(1n): the nearest double (ties to even)
  if (arg.type.kind === "bigint") return { kind: "libCall", fn: "big.toNum", args: [arg], type: F64, loc };
  if (arg.type.kind === "string") {
    return { kind: "libCall", fn: "num.fromString", args: [arg], type: F64, loc };
  }
  // Step 2B: a checked-dynamic value (`unknown`), and a union of
  // primitive and unit arms (`string | undefined`), take the dyn
  // tree's own Number() — ToNumeric (undefined NaN, null 0, booleans
  // 1/0, strings the StringNumericLiteral grammar, a symbol V8's
  // TypeError), with a BigInt, the value's own or its ToPrimitive answer,
  // converted to its nearest double.
  if (arg.type.kind === "dyn") {
    return { kind: "libCall", fn: "dyn.numberCall", args: [arg], type: F64, loc };
  }
  if (arg.type.kind === "union") {
    const arms = L.unions.get(arg.type.unionId)?.arms ?? [];
    const primitive = arms.every((a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || a.kind === "undefinedT" || a.kind === "nullT");
    if (primitive && arms.length > 0 && L.dynConvertible(arg.type)) {
      return { kind: "libCall", fn: "dyn.numberCall", args: [{ kind: "dynFrom", value: arg, type: DYN, loc }], type: F64, loc };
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

/* Promise.reject and Promise.all over a tuple. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, IrExpr, IrType, VOID, arrayOf, isUnitType, typeEquals } from "../../../ir/nodes.js";
import { unitEffects } from "../unit-values.js";
import { locOf } from "../../program.js";
import { errorRootedObjectOf } from "./typeof.js";

/** `Promise.reject(reason)` on THE Promise global: a pre-rejected
   * promise. The reason is pinned to the Error hierarchy (the executor
   * reject parameter's contract — rejection payloads share the
   * thrown-Error representation, so catch-side instanceof and the
   * uncaught printer keep working) and moves into the rejection slot
   * exactly as an executor's reject() would store it; the result enters
   * the unhandled ledger until something observes it, JS-exact. The
   * checker types the call Promise<never>, so the CONTEXT names the
   * result type (a declared return type, an annotated initializer, an
   * argument slot); without one no representable type exists and the
   * fence says so. Null for other members and non-Promise receivers. */
  export function lowerPromiseRejectCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    if (L.stdlibGlobalMember(access, "Promise") !== "reject") return null;
    const loc = locOf(call);
    if (call.arguments.length !== 1) {
      L.noLowering(
        "Promise.reject with this argument count",
        call,
        "one Error reason is the supported form: Promise.reject(new Error(...))",
      );
    }
    const ctxT = L.checker.getContextualType(call);
    const type = ctxT ? L.mapTypeOf(ctxT) : null;
    const reasonNode = call.arguments[0]!;
    // A CHECKED-DYNAMIC reason (`Promise.reject(value)` where value rode
    // an untyped binding — the tracingChannel suite's shape): the checked-dynamic tree
    // value IS the rejection payload (the thrown-dyn representation, so
    // identity survives to catch/unhandledRejection observers), and the
    // result is promise<dyn> when no context names a concrete one.
    let reason = L.lowerExpr(reasonNode);
    // GH #155: an undefined / null reason rejects with the dynamic
    // undefined / null — what `throw undefined` in an async function
    // settles with (a non-literal operand runs for its effects first).
    if (isUnitType(reason.type)) {
      const unit: IrExpr = { kind: "dynFrom", value: { kind: "unitLit", unit: reason.type.kind === "nullT" ? "null" : "undefined", type: reason.type, loc }, type: DYN, loc };
      const effects = unitEffects(reason, loc);
      reason = effects.length === 0 ? unit : { kind: "seqExpr", stmts: effects, result: unit, type: DYN, loc };
    }
    if (reason.type.kind === "dyn") {
      // The result only ever REJECTS, so the inner type is unobservable:
      // adopt the context's promise type when one names it, else the
      // checker's own Promise<never> reading (promise<void> — exactly the
      // Error-reason form below).
      const resultT: IrType =
        type?.kind === "promise" ? type : { kind: "promise", inner: VOID };
      return { kind: "intrinsic", name: "promise.reject", args: [reason], type: resultT, loc };
    }
    // An Error reason with NO context-named promise type (a bare
    // top-level `Promise.reject(new Error())` — the unhandled-rejection
    // suite's shape): the result only ever rejects, so the checker's own
    // Promise<never> reading (promise<void>) is the honest type.
    const resultType: IrType =
      type?.kind === "promise" ? type : { kind: "promise", inner: VOID };
    if (type?.kind !== "promise" && !errorRootedObjectOf(L, L.typeOf(reasonNode))) {
      L.noLowering(
        "Promise.reject outside a position that names a concrete promise type",
        call,
        "the checker types the call Promise<never> — a declared return type or an " +
          "annotation (const p: Promise<T> = Promise.reject(...)) names the result",
      );
    }
    if (!errorRootedObjectOf(L, L.typeOf(reasonNode))) {
      L.unsupported(
        "SC1090",
        reasonNode,
        `Promise.reject reasons of type '${L.checker.typeToString(L.typeOf(reasonNode))}' ` +
          "(rejection payloads share the thrown-Error representation: pass an Error instance)",
      );
    }
    if (reason.type.kind !== "object") L.badType(reasonNode, L.typeOf(reasonNode));
    return { kind: "intrinsic", name: "promise.reject", args: [reason], type: resultType, loc };
  }

/** `Promise.all([...])` where the literal's every entry is the SAME
   * promise type: the checker's tuple overload types the literal
   * [Promise<T>, Promise<T>] — a tuple RECORD, which the array path
   * rejects — but a homogeneous tuple of promises IS a Promise<T>[] in
   * every observable way, so the entries build the array directly and
   * the runtime's countdown combinator runs (the certs read-both-files
   * shape). Result Promise<T[]>; void inners collapse to Promise<void>
   * exactly like the array path. Null otherwise: heterogeneous literals
   * and non-literal arguments keep the array path and its fences. */
  export function lowerPromiseAllTupleCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    if (L.stdlibGlobalMember(access, "Promise") !== "all") return null;
    const argNode = call.arguments.length === 1 ? call.arguments[0]! : null;
    if (
      !argNode ||
      !ts.isArrayLiteralExpression(argNode) ||
      argNode.elements.some(ts.isSpreadElement) ||
      argNode.elements.length === 0
    ) {
      return null;
    }
    // The claim test runs on checker types only (no side effects): every
    // element the same representable promise type.
    const mapped = argNode.elements.map((el) => L.mapTypeOf(L.typeOf(el)));
    const first = mapped[0];
    if (first?.kind !== "promise") return null;
    // Promises of ISLAND values combine engine-side (the result `any[]` IS
    // the island array — SEMANTICS.md S014's unit-H amendment): the
    // array-path's island route builds it.
    if (first.inner.kind === "jsval") return null;
    if (!mapped.every((m) => m?.kind === "promise" && typeEquals(m.inner, first.inner))) {
      return null;
    }
    const loc = locOf(call);
    const inner = first.inner;
    const entryT: IrType = { kind: "promise", inner };
    const elems = argNode.elements.map((el) => L.lowerExpr(el));
    const entries: IrExpr = { kind: "arrayLit", elems, type: arrayOf(entryT), loc };
    const type: IrType =
      inner.kind === "void"
        ? { kind: "promise", inner: VOID }
        : { kind: "promise", inner: arrayOf(inner) };
    return { kind: "intrinsic", name: "promise.all", args: [entries], type, loc };
  }

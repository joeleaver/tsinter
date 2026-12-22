/* The stream option callbacks: inline callbacks lowered as closures with
 * a leading `this` (lowerStreamCallback), callback values adapted through
 * the checked-dynamic boundary (lowerStreamCallbackValue), the Node
 * parameter tuples both are checked against (cbTuples), and the
 * island-parameter rule (markIslandParamsDyn). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { dynFallbackType } from "../binding-types.js";
import { locOf } from "../../program.js";
import { newFnCtx } from "../fn-ctx.js";
import { appendImplicitUndefinedReturn } from "../calls/signatures.js";
import { asDynOperand } from "../exprs/unary.js";
import {
  DYN,
  F64,
  IrExpr,
  IrFunction,
  IrStmt,
  IrType,
  STRING,
  VOID,
  canBoxFuncIntoDyn,
  funcOf,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";
import { heldArm } from "./held-options.js";
import { BYTES } from "./shared.js";

/* ── option callbacks (the leading-`this` closures) ─────────────────── */

/** Lowers one option callback (method shorthand, function expression, or
 * arrow) into a closure whose lifted function takes the STREAM as a
 * leading `this` parameter. Method/function bodies bind `this` to it
 * (Node calls them stream-bound); arrows keep lexical `this` (the hidden
 * leading param is ABI-only). The declared parameters must be a
 * typeEquals PREFIX of the callback's Node signature. */
export function lowerStreamCallback(
  L: Lowerer,
  which: string,
  node: ts.MethodDeclaration | ts.FunctionExpression | ts.ArrowFunction,
  thisType: IrType,
  fullTuple: IrType[],
): IrExpr {
  const loc = locOf(node);
  markIslandParamsDyn(L, node);
  const { shapes, funcType } = L.lambdaSignature(node);
  if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
    L.unsupported("SC1090", node, `async stream '${which}' callbacks`);
  }
  // A VARIADIC callback (a rest parameter, or a body reading `arguments`
  // — the dyn-rest func ABI): the stream invoke thunk passes declared
  // positions only, so the rest array would come up short of what Node
  // passes — refused by name, never an ill-typed closure (GH #22).
  if (funcType.rest === true) {
    L.unsupported(
      "SC1090",
      node,
      `variadic stream '${which}' callbacks (a rest parameter or 'arguments' — declare the parameters Node passes instead)`,
    );
  }
  if (funcType.params.length > fullTuple.length) {
    L.noLowering(
      `a '${which}' callback declaring ${funcType.params.length} parameters where Node passes ${fullTuple.length}`,
      node,
      "stream option callbacks may declare a prefix of their Node signature",
    );
  }
  for (let i = 0; i < funcType.params.length; i++) {
    // A checked-dynamic parameter (the JS lane's implicitly-any
    // callbacks) takes whatever Node passes — the emitted invoke thunk
    // boxes each position by kind (the completion callback arrives as a
    // callable dyn whose glue dispatches to the runtime's *_done).
    if (funcType.params[i]!.kind === "dyn") continue;
    if (!typeEquals(funcType.params[i]!, fullTuple[i]!)) {
      L.noLowering(
        `a '${which}' callback whose parameter ${i} is '${L.fmt(funcType.params[i]!)}' where Node passes '${L.fmt(fullTuple[i]!)}'`,
        node,
        "annotate the parameter with the Node signature's type (chunks are Buffers here)",
      );
    }
  }
  const fnName = `%fn${L.lambdaCounter++}_${which}cb`;
  const fnCtx = newFnCtx(true, null, funcType, funcType.ret);
  L.fnStack.push(fnCtx);
  try {
    // Method shorthand and function expressions see the stream as `this`
    // (Node binds it); arrows keep lexical `this`, so their slot is a
    // hidden ABI local no body reference can resolve to.
    const thisLocal = ts.isArrowFunction(node)
      ? L.declareHiddenLocal("this", thisType)
      : L.declareThis(thisType);
    const { params, prologue } = L.declareParams(node.parameters, shapes);
    let body: IrStmt[];
    if (node.body !== undefined && ts.isBlock(node.body)) {
      body = L.lowerStmts(node.body.statements);
    } else if (node.body !== undefined) {
      // Bare-expression bodies (`read: () => this.push(null)`): the value
      // is discarded when the signature returns void — Node ignores
      // option-callback results either way.
      const bodyExpr = node.body as ts.Expression;
      if (funcType.ret.kind === "void") {
        body = [{ kind: "exprStmt", expr: L.lowerExpr(bodyExpr), loc: locOf(node.body) }];
      } else {
        const value = L.lowerExpr(bodyExpr);
        body = [{ kind: "return", value: L.coerceInto(bodyExpr, value, funcType.ret), loc: locOf(node.body) }];
      }
    } else {
      body = [];
    }
    body = [...prologue, ...body];
    appendImplicitUndefinedReturn(L, body, funcType.ret, loc);
    const ctx = L.ctx;
    const lifted: IrFunction = {
      name: fnName,
      params: [{ localId: thisLocal.id, name: "this", type: thisType }, ...params],
      returnType: funcType.ret,
      locals: ctx.locals,
      captures: ctx.captures!,
      body,
      loc,
    };
    L.liftedFns.push(lifted);
    return {
      kind: "closure",
      fnName,
      captures: ctx.captureSources,
      type: funcOf([thisType, ...funcType.params], funcType.ret),
      loc,
    };
  } finally {
    L.fnStack.pop();
  }
}

/** The full Node parameter tuples of the option callbacks, given the
 * concrete stream's `this` type. The trailing completion callbacks keep
 * whatever func type the checker contextually gave the user's parameter
 * (the emitted adapter constructs a matching closure), so only their
 * FUNC-ness is checked here. */
export function cbTuples(L: Lowerer): Record<string, (IrType | "fn")[]> {
  return {
    read: [F64],
    write: [BYTES, STRING, "fn"],
    final: ["fn"],
    destroy: [errorOrNull(L), "fn"],
    transform: [BYTES, STRING, "fn"],
    flush: ["fn"],
  };
}

/** Interns a union from unsorted arms (the interner's identity is the
 * typeKey-SORTED arm list — mapType's canonicalization). */
export function unionOf(L: Lowerer, arms: IrType[]): IrType {
  const sorted = [...arms].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  return { kind: "union", unionId: L.unions.intern(sorted) };
}

export function errorOrNull(L: Lowerer): IrType {
  return unionOf(L, [{ kind: "object", className: "%Error" }, { kind: "nullT" }]);
}

/** A callback slot holding a VALUE instead of an inline function (`read:
 * common.mustCall(fn)`, `{ write: myWrite }`): the value adapts through
 * the checked-dynamic function boundary exactly like dyn listeners —
 * boxed to dyn (statically-typed functions via dynFrom, checked-dynamic
 * values as they are), then dynCheck'd into the all-dyn full Node tuple.
 * The emitted option thunk recognizes the THISLESS shape (its first
 * param is not the stream) and boxes each position by kind — the chunk
 * as dyn bytes, the error via the boundary's encoding, the completion
 * callback as a callable dyn whose glue reports to the runtime's *_done.
 * DIVERGENCE (SEMANTICS.md): Node binds `this` to the stream when it
 * calls option callbacks; a value adapted through the dyn boundary is
 * called with `this` undefined (the dyn call ABI carries no receiver) —
 * reference the stream through a lexical binding instead. `held`: the value
 * the program holds where evaluating `node` here would be a second time (an
 * options literal followed through a `const`). */
export function lowerStreamCallbackValue(
  L: Lowerer,
  ctorName: string,
  which: string,
  node: ts.Expression,
  fullLen: number,
  held: (again: IrExpr) => IrExpr = (again) => again,
): IrExpr {
  const loc = locOf(node);
  const getRecord = (id: string) => L.shapes.get(id);
  const getUnion = (id: string) => L.unions.get(id);
  let t: IrType | null;
  try {
    const ct = L.typeOf(node);
    t = L.mapTypeOf(ct) ?? dynFallbackType(L, node, ct);
  } catch {
    t = null;
  }
  const lowered = (): IrExpr => {
    const again = L.lowerExpr(node);
    const e = held(again);
    // An optional member holds the function the literal gave it.
    return e.type.kind === "union" ? heldArm(L, e, again.type) ?? L.coerceInto(node, e, again.type) : e;
  };
  let cbDyn: IrExpr;
  if (t?.kind === "dyn" || (L.sharedDynamic && t?.kind === "jsval")) {
    const v = asDynOperand(lowered());
    cbDyn = v.type.kind === "dyn" ? v : { kind: "dynFrom", value: v, type: DYN, loc };
  } else if (t?.kind === "func") {
    const cb0 = lowered();
    // One world (U1b): a function the checker types but the lowering
    // already holds as a dynamic value (a JS wrapper's boxed closure).
    const cb = L.sharedDynamic ? asDynOperand(cb0) : cb0;
    if (cb.type.kind === "dyn") {
      cbDyn = cb;
      const adapterT0 = funcOf(Array.from({ length: fullLen }, () => DYN), VOID);
      return { kind: "dynCheck", value: cbDyn, type: adapterT0, loc };
    }
    if (cb.type.kind !== "func" || !canBoxFuncIntoDyn(cb.type, getRecord, getUnion)) {
      L.noLowering(
        `the ${ctorName} option '${which}' with a function value of this signature`,
        node,
        "a callback value's own parameters and return must cross the checked-dynamic boundary — write the callback inline to keep it fully static",
      );
    }
    cbDyn = { kind: "dynFrom", value: cb, type: DYN, loc };
  } else {
    L.noLowering(
      `the ${ctorName} option '${which}' with a non-function value`,
      node,
      "the callback slot takes an inline function (fully static) or a function value that crosses the checked-dynamic boundary",
    );
  }
  const adapterT = funcOf(Array.from({ length: fullLen }, () => DYN), VOID);
  return { kind: "dynCheck", value: cbDyn, type: adapterT, loc };
}

/** One world (U1b): an implicit-any parameter of a callback handed to a
 * runtime surface (stream callbacks and options, handler params) maps to
 * the island type; the runtime's invoke thunks box each position as the
 * checked-dynamic value, which IS the island value — so the parameter
 * binds as dyn, the shape those surfaces already take. */
export function markIslandParamsDyn(L: Lowerer, node: ts.SignatureDeclaration): void {
  if (!L.sharedDynamic) return;
  for (const p of node.parameters) {
    if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken) continue;
    if (L.mapTypeOf(L.checker.getTypeAtLocation(p.name))?.kind === "jsval") L.dynParamOverrides.add(p);
  }
}

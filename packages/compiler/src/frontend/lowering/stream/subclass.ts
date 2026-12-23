/* User stream subclasses (`class My extends Readable`, the underscore-
 * override form): the synthesized underscore-method wrapper closures
 * (streamMethodWrapper), super(options) (lowerStreamSuperCall), and the
 * underscore-method assignment surface (lowerStreamUnderscoreAssign). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import type { ClassInfo } from "../classes/class-info.js";
import { locOf } from "../../program.js";
import { newFnCtx } from "../fn-ctx.js";
import { appendImplicitUndefinedReturn } from "../calls/signatures.js";
import { probeLower } from "../exprs/probes.js";
import {
  DYN,
  IrExpr,
  IrLibFn,
  IrStmt,
  IrType,
  JSVAL,
  RUNTIME_STREAM_CLASSES,
  SrcLoc,
  VOID,
  funcOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { lowerStreamCallback, cbTuples, lowerStreamCallbackValue } from "./callbacks.js";
import { dynOptionsValue, streamCtorArgs } from "./construct.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { UNDERSCORE_METHODS, streamCtorShape, strLit, f64Lit } from "./shared.js";

/* ── user subclasses (`extends Readable`, the underscore-override form) ── */

/** The wrapper closure binding one overridden underscore method as the
 * runtime's option callback: a lifted (this, ...prefix) function whose
 * body calls the method — through the vtable when some strict subclass
 * overrides it (the ordinary devirtualization rule), so an inherited
 * constructor still binds the DYNAMIC class's override. The method may
 * declare any PREFIX of its Node signature (the option-callback rule). */
function streamMethodWrapper(L: Lowerer, info: ClassInfo, which: string,
  methodName: string, thisType: IrType, loc: SrcLoc, blame: ts.Node): IrExpr | null {
  const found = L.findMethodOn(info, methodName);
  if (!found) {
    // A DESCENDANT-only declaration (the base chain never declares it):
    // this constructor cannot see it, and silently binding nothing would
    // diverge from Node (which dispatches through the prototype chain).
    if (L.overrideBelow(info, methodName)) {
      L.noLowering(
        `a subclass of ${info.def.name.replace(/^%/, "")} declaring '${methodName}' below a base whose constructor cannot see it`,
        blame,
        `declare '${methodName}' on the class whose constructor calls the stream super(), and override it below`,
      );
    }
    return null;
  }
  // An ABSTRACT underscore declaration with no concrete override the
  // devirtualization can reach: no implementation exists to bind (the
  // class itself is abstract, so this constructor only ever runs under a
  // subclass — which, if concrete, implements the method and flips
  // overrideBelow into the virtual branch below).
  if (found.sig.abstract === true && !L.overrideBelow(info, methodName)) {
    L.noLowering(
      `an abstract '${methodName}' declaration with no concrete implementation below ${info.def.name.replace(/^%/, "")}`,
      blame,
      `implement '${methodName}' on a subclass the program constructs`,
    );
    return null;
  }
  const tuples = cbTuples(L);
  const full = tuples[which]!;
  const declared = found.sig.params;
  if (declared.length > full.length) {
    L.noLowering(
      `a '${methodName}' method declaring ${declared.length} parameters where Node passes ${full.length}`,
      blame,
      "stream underscore methods may declare a prefix of their Node signature",
    );
  }
  const paramTypes: IrType[] = [];
  for (let i = 0; i < declared.length; i++) {
    const want = full[i]!;
    const got = declared[i]!;
    if (got.mode !== "required") {
      L.noLowering(
        `a '${methodName}' method with optional or defaulted parameters`,
        blame,
        "declare the Node signature's parameters plainly (any prefix is fine)",
      );
    }
    // One world (U1a): an `unknown`/`any` parameter is the island value,
    // the same \$dyn the thunk boxes for a dyn position.
    const islandParam = got.type.kind === "jsval" && L.sharedDynamic;
    if (got.type.kind === "dyn" || islandParam) {
      // The JS lane's implicitly-any parameters: the emitted invoke
      // thunk boxes each position by kind.
    } else if (want === "fn") {
      if (got.type.kind !== "func") {
        L.noLowering(
          `a '${methodName}' method whose parameter ${i} is '${L.fmt(got.type)}' where Node passes the completion callback`,
          blame,
        );
      }
    } else if (!typeEquals(got.type, want)) {
      L.noLowering(
        `a '${methodName}' method whose parameter ${i} is '${L.fmt(got.type)}' where Node passes '${L.fmt(want)}'`,
        blame,
        "annotate the parameter with the Node signature's type (chunks are Buffers here)",
      );
    }
    paramTypes.push(islandParam ? DYN : got.type);
  }
  const ret = found.sig.ret;
  const fnName = `%fn${L.lambdaCounter++}_${which}vt`;
  const funcType = funcOf([thisType, ...paramTypes], ret);
  L.fnStack.push(newFnCtx(true, null, funcType, ret));
  try {
    const thisLocal = L.declareThis(thisType);
    const params = [{ localId: thisLocal.id, name: "this", type: thisType }];
    const argRefs: IrExpr[] = [];
    for (let i = 0; i < paramTypes.length; i++) {
      const local = L.declareHiddenLocal(`a${i}`, paramTypes[i]!);
      params.push({ localId: local.id, name: local.name, type: paramTypes[i]! });
      const ref: IrExpr = { kind: "varRef", localId: local.id, type: paramTypes[i]!, loc };
      // An island-typed method parameter takes the dyn position retyped.
      argRefs.push(declared[i]!.type.kind === "jsval" && paramTypes[i]!.kind === "dyn" ? { kind: "jsMarshal", value: ref, type: JSVAL, loc } : ref);
    }
    const thisRef: IrExpr = { kind: "varRef", localId: thisLocal.id, type: thisType, loc };
    let call: IrExpr;
    if (L.overrideBelow(info, methodName)) {
      L.noteVirtualEdge(info, methodName);
      call = { kind: "virtualCall", className: info.def.name, method: methodName, args: [thisRef, ...argRefs], type: ret, loc };
    } else {
      L.noteEdge(`%${found.declarer.def.name}.${methodName}`);
      call = {
        kind: "call",
        callee: `%${found.declarer.def.name}.${methodName}`,
        args: [L.upcastTo(thisRef, found.declarer.def.name), ...argRefs],
        type: ret,
        loc,
      };
    }
    const body: IrStmt[] =
      ret.kind === "void"
        ? [{ kind: "exprStmt", expr: call, loc }]
        : [{ kind: "return", value: call, loc }];
    appendImplicitUndefinedReturn(L, body, ret, loc);
    const ctx = L.ctx;
    L.liftedFns.push({
      name: fnName,
      params,
      returnType: ret,
      locals: ctx.locals,
      captures: ctx.captures!,
      body,
      loc,
    });
    return { kind: "closure", fnName, captures: ctx.captureSources, type: funcType, loc };
  } finally {
    L.fnStack.pop();
  }
}

/** `super(options?)` in a class whose direct base chain lands on a
 * runtime stream class: lowers to the stream.init libCall over `this`
 * (the emitted allocation already stamped the subclass vtable and
 * display name; the runtime builds the state block). Options parse
 * exactly like the construction form; overridden underscore methods on
 * the class chain fill callbacks the options leave unset. */
export function lowerStreamSuperCall(L: Lowerer, info: ClassInfo, base: ClassInfo,
  argNodes: readonly ts.Expression[], thisLocal: { id: string }, loc: SrcLoc, blame: ts.Node): IrStmt[] {
  const cls = base.def.name;
  const thisType: IrType = { kind: "object", className: info.def.name };
  if (argNodes.length > 1) {
    L.noLowering(`super(...) with ${argNodes.length} arguments in a ${cls.slice(1)} subclass`, blame, "the supported form takes one inline options object (or none)");
  }
  const shape = streamCtorShape(cls);
  const fallback = (name: string): IrExpr | null => {
    const methodName = UNDERSCORE_METHODS.get(name);
    return methodName ? streamMethodWrapper(L, info, name, methodName, thisType, loc, blame) : null;
  };
  const thisRef = (): IrExpr => ({ kind: "varRef", localId: thisLocal.id, type: thisType, loc });
  if (argNodes[0] !== undefined) {
    const dynOpts = dynOptionsValue(L, argNodes[0]);
    if (dynOpts !== null) {
      // The dyn-options twin: the runtime walks the record; the class's
      // overridden underscore methods ride as FALLBACK wrappers (an
      // options callback shadows them, Node's instance-property rule).
      let flags = 0;
      const cbs: IrExpr[] = [];
      for (let i = 0; i < shape.accepted.length; i++) {
        const cb = fallback(shape.accepted[i]!);
        if (cb) {
          flags |= 1 << i;
          cbs.push(cb);
        }
      }
      return [{
        kind: "exprStmt",
        expr: {
          kind: "libCall",
          fn: `${shape.fn}.initDyn` as IrLibFn,
          args: [thisRef(), dynOpts, f64Lit(flags, loc), ...cbs],
          type: VOID,
          loc,
        },
        loc,
      }];
    }
  }
  const parsed = streamCtorArgs(L, cls, argNodes[0], thisType, loc, fallback);
  if (parsed.badEncoding !== null) {
    // super(options) with an unknown literal encoding: the state ctor
    // rejects before any initialization, Node's ladder.
    return [{
      kind: "exprStmt",
      expr: nodeThrowExpr(1, "ERR_UNKNOWN_ENCODING", `Unknown encoding: ${parsed.badEncoding}`, VOID, loc),
      loc,
    }];
  }
  // An unproven encoding (lowerStreamNew's order): the options ahead of
  // it and it evaluated (pre), then the rest of the initialization's
  // operands, then its check, before the state initializes.
  const guard = parsed.encGuard && { ...parsed.encGuard, bind: [] };
  const init = guardedOperands(L, guard, parsed.args, [], (initArgs) =>
    ({ kind: "libCall", fn: `${shape.fn}.init` as IrLibFn, args: [thisRef(), ...initArgs], type: VOID, loc }), loc);
  const out: IrStmt[] = [...parsed.pre, { kind: "exprStmt", expr: init, loc }];
  if (parsed.pushEncoding !== null) {
    out.push({
      kind: "exprStmt",
      expr: { kind: "libCall", fn: "readable.pushEncoding", args: [thisRef(), strLit(parsed.pushEncoding, loc)], type: thisType, loc },
      loc,
    });
  }
  if (parsed.encoding !== null) {
    out.push({
      kind: "exprStmt",
      expr: { kind: "libCall", fn: "readable.setEncoding", args: [thisRef(), strLit(parsed.encoding, loc)], type: thisType, loc },
      loc,
    });
  }
  return out;
}

/* ── the underscore-method assignment surface ─────────────────────────── */

/** `r._read = fn` / `w._write = fn` (and _final/_destroy/_transform/
 * _flush) on a stream-rooted receiver AFTER construction — Node assigns
 * an own property that shadows the prototype method and the machinery
 * calls through it from then on. Here the runtime slot the option
 * callbacks fill swaps its closure: the RHS lowers exactly like the
 * matching option callback (inline functions fully static with the
 * stream as `this`; function VALUES — common.mustCall(fn) — through the
 * checked-dynamic boundary with the documented this-undefined
 * divergence), and the next _read/_write/... dispatch uses it, Node's
 * own timing. Null when the LHS is not an underscore-method write on a
 * runtime-stream-rooted receiver (the caller's routes continue);
 * `_writev` and methods outside the receiver's base set keep pointed
 * fences (Node would consume them through unlowered machinery). */
export function lowerStreamUnderscoreAssign(L: Lowerer, expr: ts.BinaryExpression): IrStmt | null {
  if (!ts.isPropertyAccessExpression(expr.left) || expr.left.questionDotToken) return null;
  const methodName = expr.left.name.text;
  if (!methodName.startsWith("_")) return null;
  const optionByMethod = new Map(Array.from(UNDERSCORE_METHODS, ([o, m]) => [m, o] as const));
  if (!optionByMethod.has(methodName) && methodName !== "_writev" && methodName !== "_construct") return null;
  const recv = probeLower(L, expr.left.expression);
  if (!recv || recv.type.kind !== "object") return null;
  const info = L.classes.get(recv.type.className);
  let base: ClassInfo | null = null;
  for (let c: ClassInfo | null = info ?? null; c; c = c.base) {
    if (RUNTIME_STREAM_CLASSES.has(c.def.name)) {
      base = c;
      break;
    }
  }
  if (!base) return null;
  const loc = locOf(expr);
  const cls = base.def.name;
  const clsName = cls.slice(1);
  if (methodName === "_writev" || methodName === "_construct") {
    L.noLowering(
      `assigning '${methodName}' on a ${clsName}`,
      expr.left,
      methodName === "_writev"
        ? "batched writes (_writev) are not lowered yet — writes deliver one chunk at a time"
        : "deferred construction (_construct) is not lowered yet",
    );
  }
  const which = optionByMethod.get(methodName)!;
  const { accepted } = streamCtorShape(cls);
  if (!accepted.includes(which)) {
    L.noLowering(
      `assigning '${methodName}' on a ${clsName}`,
      expr.left,
      `a ${clsName}'s machinery consumes ${accepted.map((a) => `'${UNDERSCORE_METHODS.get(a)}'`).join("/")} — '${methodName}' would ride machinery with no lowering here`,
    );
  }
  const thisType: IrType = recv.type;
  const tuples = cbTuples(L);
  let cb: IrExpr;
  const rhs = expr.right;
  if (ts.isFunctionExpression(rhs) || ts.isArrowFunction(rhs)) {
    const full = tuples[which]!.map((t) => (t === "fn" ? null : t));
    const { funcType } = L.lambdaSignature(rhs);
    const tuple: IrType[] = full.map((t, i) => {
      if (t !== null) return t;
      const declared = funcType.params[i];
      if (declared !== undefined && declared.kind !== "func" && declared.kind !== "dyn") {
        L.noLowering(
          `a '${methodName}' callback whose parameter ${i} is '${L.fmt(declared)}' where Node passes the completion callback`,
          rhs,
        );
      }
      return declared ?? funcOf([], VOID);
    });
    cb = lowerStreamCallback(L, which, rhs, thisType, tuple);
  } else {
    cb = lowerStreamCallbackValue(L, clsName, which, rhs, tuples[which]!.length);
  }
  const SET_FNS: Record<string, IrLibFn> = {
    read: "stream.setRead",
    write: "stream.setWrite",
    final: "stream.setFinal",
    destroy: "stream.setDestroy",
    transform: "stream.setTransform",
    flush: "stream.setFlush",
  };
  return {
    kind: "exprStmt",
    expr: { kind: "libCall", fn: SET_FNS[which]!, args: [recv, cb], type: VOID, loc },
    loc,
  };
}

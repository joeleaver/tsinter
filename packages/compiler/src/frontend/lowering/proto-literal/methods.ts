/* A prototype literal's methods as module functions (SEMANTICS.md S161,
 * frontend/types/proto-literal.ts): `%proto.<id>.<m>`, with the record as
 * an explicit `this` parameter, like a class method's. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { newFnCtx } from "../fn-ctx.js";
import type { IrFunction, IrParam, IrRecordShape, IrType } from "../../../ir/nodes.js";
import { appendImplicitUndefinedReturn } from "../calls/signatures.js";
import { blockBodyOf } from "../calls/fn-decls.js";
import type { FnSig } from "../calls/params.js";
import { locOf } from "../../program.js";
import { lowerBody } from "../close-refusals.js";
import { protoMethodFnName, type ProtoLiteral, type ProtoLiteralIndex } from "../../types/proto-literal.js";

export const protoIndex = (L: Lowerer): ProtoLiteralIndex | undefined => L.typeCtx.protoLiterals;

/** I's data record: the receiver type of every method of `lit`. Null when
 * I has no record form. */
export function protoRecordType(L: Lowerer, lit: ProtoLiteral): (IrType & { kind: "record" }) | null {
  const t = L.mapTypeOf(L.checker.getDeclaredTypeOfSymbol(lit.iface));
  return t !== null && t.kind === "record" ? t : null;
}

interface MethodSig {
  sig: FnSig;
  /** I's signature for the method lowers to another ABI than P's own. */
  mismatch: boolean;
}

const sigMemo = new WeakMap<ProtoLiteral, Map<string, MethodSig>>();

/** P's method `name` as a callee: its parameters and result (the `this`
 * parameter is type-world, like any function's). */
export function protoMethodSig(L: Lowerer, lit: ProtoLiteral, name: string): MethodSig {
  let memo = sigMemo.get(lit);
  if (memo === undefined) sigMemo.set(lit, (memo = new Map()));
  const hit = memo.get(name);
  if (hit !== undefined) return hit;
  const m = lit.methods.get(name)!;
  const s = lit.signatures.get(name)!;
  const sig: FnSig = { name: protoMethodFnName(lit, name), params: L.paramShapes(m.parameters), returnType: L.declaredReturnType(m, m.name) };
  // A call types its arguments and result by I's signature: it must be
  // the one P's body was compiled to.
  const iParams = L.paramShapes(s.parameters);
  const iRet = L.declaredReturnType(s, s.name);
  const abi = (ps: FnSig["params"], r: IrType): string => JSON.stringify([ps.map((p) => [p.type, p.mode]), r]);
  const mismatch = abi(iParams, iRet) !== abi(sig.params, sig.returnType);
  const out = { sig, mismatch };
  memo.set(name, out);
  return out;
}

/** The module function of P's method `name`, or null when its receiver
 * type or signature never lowered (the diagnostic is recorded). */
export function lowerProtoMethod(L: Lowerer, lit: ProtoLiteral, name: string): IrFunction | null {
  const method = lit.methods.get(name)!;
  try {
    const recT = protoRecordType(L, lit);
    if (recT === null) L.unsupported("SC1090", method, `a prototype literal whose interface '${lit.iface.name}' has no record form (SEMANTICS.md S161)`);
    const { sig } = protoMethodSig(L, lit, name);
    const fnCtx = newFnCtx(false, null, null, sig.returnType);
    L.fnStack.push(fnCtx);
    try {
      const thisLocal = L.declareThis(recT);
      const params: IrParam[] = [{ localId: thisLocal.id, name: "this", type: recT }];
      const declared = L.declareParams(method.parameters, sig.params);
      params.push(...declared.params);
      const block = blockBodyOf(method);
      if (!block) L.unsupported("SC1090", method, "methods whose block body the frontend cannot locate");
      const body = [...declared.prologue, ...L.lowerStmts(block.statements)];
      appendImplicitUndefinedReturn(L, body, sig.returnType, locOf(method));
      return { name: sig.name, params, returnType: sig.returnType, locals: L.ctx.locals, body, loc: locOf(method) };
    } finally {
      L.fnStack.pop();
    }
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    return null;
  }
}

/** Every prototype-literal method the program reaches. */
export function lowerProtoMethods(L: Lowerer, want: (name: string) => boolean): IrFunction[] {
  const out: IrFunction[] = [];
  for (const lit of protoIndex(L)?.all ?? []) {
    for (const name of lit.methods.keys()) {
      if (!want(protoMethodFnName(lit, name))) continue;
      const fn = lowerBody(L, protoMethodFnName(lit, name), () => lowerProtoMethod(L, lit, name));
      if (fn !== null) out.push(fn);
    }
  }
  return out;
}

/** Each method as a lowering unit, by its function name (the discovery
 * pass, lowererb/program.ts). */
export function protoMethodUnits(L: Lowerer, units: Map<string, () => IrFunction | null>): void {
  for (const lit of protoIndex(L)?.all ?? []) {
    for (const name of lit.methods.keys()) units.set(protoMethodFnName(lit, name), () => lowerProtoMethod(L, lit, name));
  }
}

/** Is `decl` a prototype literal's declaration (it lowers to nothing: P is
 * never a value)? */
export function isProtoLiteralDecl(L: Lowerer, decl: ts.VariableDeclaration): boolean {
  return protoIndex(L)?.ofDecl(decl) !== undefined;
}

/** The module's record shapes, those prototype literals' records have
 * stamped with the literals' method names (IrRecordShape.protoMethods);
 * the same array where the program has no prototype literal. */
export function stampProtoMethods(L: Lowerer, records: IrRecordShape[]): IrRecordShape[] {
  const byShape = new Map<string, string[]>();
  for (const lit of protoIndex(L)?.all ?? []) {
    const t = protoRecordType(L, lit);
    if (t === null) continue;
    const names = byShape.get(t.shapeId) ?? [];
    for (const name of lit.methods.keys()) if (!names.includes(name)) names.push(name);
    byShape.set(t.shapeId, names);
  }
  if (byShape.size === 0) return records;
  return records.map((r) => {
    const names = byShape.get(r.id);
    return names === undefined ? r : { ...r, protoMethods: names };
  });
}

/* The close of an iterator whose return() is a generic method
 * (`return<T>(v?: T)`), or a JavaScript method with untyped parameters.
 *
 * Such a method has no vtable slot: each call compiles an instance of it
 * for its own types (calls/generic-instances.ts). A close passes nothing,
 * so its instance takes every type parameter as the dynamic type, and each
 * class that redeclares the method below another is a closer of its own. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "./class-info.js";
import type { ParamShape } from "../calls/params.js";
import { DYN, JSVAL, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { fenceGenericSignatureResult } from "../calls/signatures.js";
import { type GenericFnInfo, type GenericInstance, internGenericInstance } from "../calls/generic-instances.js";
import { implicitDefaultInstance } from "../calls/implicit-instances.js";
import { findGenericMethodOn } from "./hierarchy.js";

export interface GenericReturn {
  declarer: ClassInfo;
  generic: GenericFnInfo;
}

/** The generic return() the instances of `info` have. */
export function genericReturnOf(L: Lowerer, info: ClassInfo): GenericReturn | null {
  const found = findGenericMethodOn(L, info, "return");
  // (A generator method called and dropped runs nothing.)
  if (found === null || found.info.decl.body === undefined || found.info.decl.asteriskToken !== undefined) return null;
  return { declarer: found.declarer, generic: found.info };
}

/** The classes below `info` that redeclare its generic return(), each
 * before the ones above it. */
export const redeclaring = (info: ClassInfo): ClassInfo[] =>
  info.subclasses.flatMap((s) => [...redeclaring(s), ...(s.genericMethods?.has("return") === true ? [s] : [])]);

/** The instance a close calls. */
function closingInstance(L: Lowerer, { declarer, generic }: GenericReturn): GenericInstance {
  const { decl } = generic;
  if (generic.implicitParams !== undefined) return implicitDefaultInstance(L, decl, generic);
  const own = new Map<ts.Symbol, IrType>(generic.typeParams.map((tp) => [tp, L.sharedDynamic ? JSVAL : DYN]));
  const before = L.typeParamBindings;
  L.typeParamBindings = new Map([...(declarer.genericInstance?.bindings ?? []), ...own]);
  let params: ParamShape[];
  let returnType: IrType;
  try {
    params = L.paramShapes(decl.parameters);
    const answer = L.checker.getReturnTypeOfSignature(L.checker.getSignatureFromDeclaration(decl)!);
    const mapped = L.mapTypeOf(answer);
    if (mapped === null) {
      fenceGenericSignatureResult(L, decl, answer);
      L.badType(decl, answer);
    }
    returnType = mapped;
  } finally {
    L.typeParamBindings = before;
  }
  return internGenericInstance(L, decl, generic, params, returnType, () => own);
}

/** The call a close of `it` makes, `unpassed` giving what a parameter
 * holds. */
export function genericReturnCall(L: Lowerer, found: GenericReturn, it: IrExpr, unpassed: (p: ParamShape) => IrExpr, loc: SrcLoc): IrExpr & { kind: "call" } {
  const inst = closingInstance(L, found);
  L.noteEdge(inst.name);
  const args = inst.params.map(unpassed);
  return { kind: "call", callee: inst.name, args: [L.upcastTo(it, found.declarer.def.name), ...args], type: inst.returnType, loc };
}

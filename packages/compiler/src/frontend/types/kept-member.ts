/* KEPT members (sole-member.ts, SEMANTICS.md S173): a generic interface
 * member whose one function keeps the interface's type parameters,
 *
 *   interface Save { get<T>(name: string, fallback: T): T }
 *   const save: Save = { get(name, fallback) { ... } };
 *
 * The function has no type parameters of its own, TypeScript gives it the
 * interface's. It is compiled once for each set of types the program calls
 * the member with (lowering/calls/kept-member.ts). */
import * as ts from "../ts7/adapter.js";
import { DYN, JSVAL, type IrType } from "../../ir/nodes.js";
import type { ForwardedFn } from "./forwarded-member.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import type { SoleFn } from "./sole-literal.js";
import { soleName } from "./sole-member.js";

/** The one signature of a generic member, and its type parameters. */
export function keptSignature(checker: ts.TypeChecker, member: ts.Symbol): { readonly decl: ts.SignatureDeclaration; readonly typeParams: ts.Symbol[] } | null {
  const sig = checker.getCallSignatures(checker.getTypeOfSymbol(member))[0];
  const decl = sig === undefined ? undefined : checker.signatureDeclaration(sig);
  const typeParams = (sig?.getTypeParameters() ?? []).map((t) => t.getSymbol());
  if (decl === undefined || typeParams.length === 0 || typeParams.some((s) => s === undefined)) return null;
  return { decl: decl as ts.SignatureDeclaration, typeParams: typeParams as ts.Symbol[] };
}

/** Can a kept member of the generic signature declared at `d` hold `fn`,
 * a function written in an object literal? */
export function keepsTypes(checker: ts.TypeChecker, d: ts.Node, fn: SoleFn): boolean {
  const member = checker.getSymbolAtLocation((d as ts.MethodSignature).name);
  const kept = member === undefined ? null : keptSignature(checker, member);
  if (kept === null || fn.parameters.some((p) => p.dotDotDotToken !== undefined)) return false;
  const own = checker.getCallSignatures(checker.getTypeAtLocation(fn))[0]?.getTypeParameters().map((t) => t.getSymbol()) ?? [];
  return own.length === kept.typeParams.length && own.every((s, i) => s === kept.typeParams[i]);
}

/** The slot of a kept or a forwarded member. No call goes through this type: a typed one
 * takes an instance out of the closure, or names it, and only dynamic code can call the
 * function itself, which ends the program by name. */
export function keptSlot(fn: SoleFn | ForwardedFn, ctx: TypeMapperCtx): IrType & { kind: "func" } {
  const dynamic = ctx.sharedDynamic === true ? JSVAL : DYN;
  return { kind: "func", params: fn.parameters.map(() => dynamic), ret: dynamic, sole: soleName(fn) };
}

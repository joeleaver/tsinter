/* A FORWARDED member (types/forwarded-member.ts, SEMANTICS.md S173): a
 * generic interface member that its one object literal gives by the name of a
 * top-level generic function. A call of the member evaluates the receiver
 * and what it holds, then the arguments, and calls the function's instance,
 * as a call of the function itself would. The closure in the object, the
 * HOLDER, runs only where dynamic code calls the member, whose types no one
 * knows: it ends the program by name. */
import * as ts from "../../ts7/adapter.js";
import { funcOf, typeEquals, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { sameResult } from "../../types/closed-result.js";
import { type ForwardedFn, pairSignatures } from "../../types/forwarded-member.js";
import { keptSignature } from "../../types/kept-member.js";
import { type SoleMember, soleName } from "../../types/sole-member.js";
import type { Lowerer } from "../lowerer.js";
import { emptyLiteralArguments } from "../exprs/empty-keys-loop.js";
import { propNameText } from "../exprs/object-literal-keys.js";
import { importSccs } from "../module-tdz-analysis.js";
import { memberArgs } from "./closed-member.js";
import { bindDefaultTypeParams, type GenericSignature, keyofConstrainedTypeParams, unifySignatureBindings } from "./generic-bindings.js";
import { type GenericFnInfo, instanceParamShapes, internGenericInstance } from "./generic-instances.js";
import { bound } from "./kept-member.js";

type FuncT = IrType & { kind: "func" };
type Forwarded = SoleMember & { form: "forwarded" };

/** Is `fn` there whenever the literal of `prop` is evaluated, and so
 * whenever its getter runs? A declaration always is. A `const` is after its
 * own line, and in the files that import it, unless they are in a cycle. */
function isReady(L: Lowerer, fn: ForwardedFn, prop: ts.Node): boolean {
  if (ts.isFunctionDeclaration(fn)) return true;
  const [of, at] = [fn.getSourceFile(), prop.getSourceFile()];
  if (of !== at) return !(importSccs(L.program, L.moduleOrder).get(at)?.includes(of) ?? false);
  for (let p = prop.parent; p !== undefined; p = p.parent) if (ts.isFunctionLike(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) return false;
  return fn.end <= prop.pos;
}

/** What `prop` puts into the field of type `slot`, or null: no forwarded
 * member's. */
export function forwardedValue(L: Lowerer, prop: ts.ObjectLiteralElementLike, slot: FuncT): IrExpr | null {
  const member = L.typeCtx.soleLiterals?.own.forwardedNamed(slot.sole) ?? null;
  if (member === null) return null;
  const { fn } = member;
  // (Another member's literal may name the same function.)
  if (![...L.typeCtx.soleLiterals!.own.members.values()].some((m) => m.form === "forwarded" && m.prop === prop && m.fn === fn)) {
    L.unsupported("SC1090", prop, "another function than the one object literal's in a generic interface member (its slot takes that literal's function alone)");
  }
  if (!isReady(L, fn, prop)) {
    L.unsupported("SC1090", prop, "a generic interface member that names a 'const' function which may not be initialized yet (declare it with 'function', or above the object literal, outside functions)");
  }
  // (Read out of an `any`, a record's function has the field's name and the
  // number of the slot's parameters: S020.)
  const name = nameOf(fn);
  if (ts.isSpreadAssignment(prop) || propNameText(L, prop.name!) !== name || fn.parameters.some((p) => p.initializer !== undefined)) {
    L.unsupported("SC1090", prop, `a generic interface member that names a function whose 'name' or 'length' could be read wrong ('${name}' under another name, or with a default for a parameter)`);
  }
  // (Two functions of a file may have one `name`: `const other = function pick...`.)
  const fnName = `%forwarded_${L.qualify(fn.getSourceFile(), name)}_${fn.pos}`;
  const loc = locOf(prop);
  if (!L.liftedFns.some((f) => f.name === fnName)) {
    L.liftedFns.push({
      name: fnName,
      sole: slot.sole!,
      params: slot.params.map((type, i) => ({ localId: `a.${i}`, name: `a${i}`, type })),
      returnType: slot.ret,
      locals: slot.params.map((type, i) => ({ id: `a.${i}`, name: `a${i}`, type, mutable: false })),
      body: [{ kind: "runtimeFence", code: "SC1090", message: `'${name}', a generic member of an interface, called from dynamic code, where the types of the call are not known [SC1090 at an interface member]`, loc }],
      loc,
    });
  }
  return { kind: "closure", fnName, captures: [], type: slot, loc };
}

/** The getter `prop` of a forwarded member, of type `getter`, or null. */
export function forwardedGetter(L: Lowerer, prop: ts.ObjectLiteralElementLike, getter: FuncT): IrExpr | null {
  const slot = getter.ret;
  const value = !ts.isGetAccessorDeclaration(prop) || slot.kind !== "func" ? null : forwardedValue(L, prop, slot);
  if (value === null || value.kind !== "closure") return null;
  const { loc } = value;
  const fnName = `${value.fnName}.get`;
  if (!L.liftedFns.some((f) => f.name === fnName)) {
    L.liftedFns.push({ name: fnName, params: [], returnType: slot, locals: [], body: [{ kind: "return", value, loc }], loc });
  }
  return { kind: "closure", fnName, captures: [], type: funcOf([], slot), loc };
}

/** The function's `name`. */
function nameOf(fn: ForwardedFn): string {
  if (!ts.isArrowFunction(fn) && fn.name !== undefined) return fn.name.text;
  let of: ts.Node = fn.parent;
  while (ts.isParenthesizedExpression(of)) of = of.parent;
  return ts.isVariableDeclaration(of) && ts.isIdentifier(of.name) ? of.name.text : "default";
}

/** The function as every other generic one is known. */
function infoOf(L: Lowerer, fn: ForwardedFn): GenericFnInfo | null {
  for (const info of L.genericFnsBySymbol.values()) if (info.decl === fn) return info;
  return null;
}

/** What the function's type parameters stand for in `call`, bound as a call of
 * the function itself binds them (inferTypeParamBindings): first the type
 * arguments the call writes, then what its types say, then the defaults. The
 * type arguments and the defaults are those of the interface's `signature`. */
function bindTypes(L: Lowerer, call: ts.CallExpression, info: GenericFnInfo, signature: GenericSignature, resolved: ts.Signature, pairing: "same" | "differ"): { bindings: Map<ts.Symbol, IrType>; tsBindings: Map<ts.Symbol, ts.Type> } {
  const bindings = new Map<ts.Symbol, IrType>();
  const tsBindings = new Map<ts.Symbol, ts.Type>();
  if (call.typeArguments !== undefined) {
    // Signatures written alike pair their type parameters by position. Else
    // what stands in the interface where the function has its own says it.
    const partners = new Map<ts.Symbol, ts.Type>();
    const asked = L.checker.getSignatureFromDeclaration(signature.decl);
    if (pairing === "differ" && asked !== undefined) unifySignatureBindings(L, info, asked, new Map(), partners);
    for (const [i, own] of info.typeParams.entries()) {
      const partner = partners.get(own)?.getSymbol();
      const at = pairing === "same" ? i : partner === undefined ? -1 : signature.typeParams.indexOf(partner);
      const written = call.typeArguments[at];
      if (written === undefined) continue;
      const type = L.checker.getTypeFromTypeNode(written);
      const mapped = L.mapTypeOf(type);
      if (mapped === null || mapped.kind === "void") continue;
      bindings.set(own, mapped);
      tsBindings.set(own, type);
    }
  }
  unifySignatureBindings(L, info, resolved, bindings, tsBindings);
  if (pairing === "same") bindDefaultTypeParams(L, info.typeParams, signature.decl.typeParameters, bindings, tsBindings);
  return { bindings, tsBindings };
}

/** The call `call` of the member, which `held` reads out of its object. */
export function forwardedCall(L: Lowerer, member: Forwarded, call: ts.CallExpression, held: IrExpr, loc: SrcLoc): IrExpr {
  const refuse = (what: string): never => L.unsupported("SC1090", call, `the call of a generic interface member that names a generic function, ${what}`);
  const access = call.expression;
  if (call.questionDotToken !== undefined || !ts.isPropertyAccessExpression(access)) return refuse("other than as 'object.member(...)'");
  const { checker } = L;
  const symbol = checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(access.expression)), access.name.text);
  const signature = symbol === undefined ? null : keptSignature(checker, symbol);
  const resolved = checker.getResolvedSignature(call);
  const info = infoOf(L, member.fn);
  if (signature === null || resolved === undefined || info === null) return refuse("whose signature is not known");
  const pairing = pairSignatures(checker, signature.decl, member.fn);
  if (pairing === null || keyofConstrainedTypeParams(info).size > 0) {
    return refuse("whose type parameters are not the function's, in the same order and with the same constraints (a 'keyof' one is not supported)");
  }
  const { bindings, tsBindings } = bindTypes(L, call, info, signature, resolved, pairing);
  if (bindings.size !== info.typeParams.length) return refuse("with types that are not known where it is written, or for a type without a value");
  const result = checker.getReturnTypeOfSignature(resolved);
  const want = L.mapTypeOf(result) ?? L.badType(call, result);
  const asked = resolved.getParameters().map((p) => checker.getTypeOfSymbol(p));
  // Where both say the same types, the call's are the function's. Else the
  // function's own are compiled, and have to come out equal.
  const own = checker.getSignatureFromDeclaration(member.fn)!;
  const { params, ret } = pairing === "same"
    ? { params: instanceParamShapes(L, call, info, asked), ret: want }
    : bound(L, bindings, `instantiating '${info.baseName}'`, () => ({
        params: instanceParamShapes(L, call, info, own.getParameters().map((p) => checker.getTypeOfSymbol(p))),
        ret: L.mapTypeOf(checker.getReturnTypeOfSignature(own)),
      }));
  const differs = params.findIndex((p, i) => {
    const t = asked[i] === undefined ? undefined : L.mapTypeOf(asked[i]);
    return t !== undefined && (t === null || !typeEquals(t, p.type));
  });
  if (differs >= 0) return refuse(`whose parameter ${differs + 1} has another compiled type in the function than in the interface`);
  if (ret === null || !typeEquals(ret, want)) return refuse(`whose result is a '${L.fmt(want)}' in the interface and a '${ret === null ? "?" : L.fmt(ret)}' in the function`);
  const instance = internGenericInstance(L, call, info, params, ret, () => bindings, { tsBindings, ...emptyLiteralArguments(L, call, info, params) });
  const args = memberArgs(L, { kind: "func", params: params.map((p) => p.type), ret }, call.arguments, loc, call);
  const out: IrExpr = { kind: "call", callee: instance.name, args, type: ret, loc };
  const read = L.mapTypeOf(L.typeOf(call));
  if (read === null) L.badType(call, L.typeOf(call));
  if (!sameResult(L.unions, ret, read, (call.flags & ts.NodeFlags.OptionalChain) !== 0)) return refuse(`whose result, a '${L.fmt(ret)}', is read as a '${L.fmt(read)}'`);
  const whole: IrExpr = { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: held, loc }], result: out, type: ret, loc };
  return typeEquals(read, ret) ? whole : L.coerceInto(call, whole, read);
}

/** Refuses `fn` read as a value while a member holds it: dynamic code could
 * tell the two apart, which are one function in Node. */
export function refuseForwarded(L: Lowerer, ref: ts.Node, fn: ts.Node): void {
  if (L.typeCtx.soleLiterals !== undefined && L.typeCtx.soleLiterals.own.forwardedNamed(soleName(fn)) !== null) {
    L.unsupported("SC1090", ref, "a generic function as a value, where an interface member names it too");
  }
}

/* Unit U2a's per-call-site arm (dyn-arm.ts, SEMANTICS.md S125 (a)) for a
 * call of a GENERIC module function — a declaration, or a `const` binding
 * of a generic literal (`need = <H extends Handle>(h: H | null | undefined,
 * …): H => {…}`).
 *
 * A generic call names the instance its resolved signature keys
 * (generic-instances.ts genericCallInstance). The checker resolved that
 * signature from the argument's declared type — but an argument on the
 * dynamic arm holds the dynamic value, whose type is `any`, and TypeScript
 * infers a type parameter from an `any` argument as `any`. So where such
 * an argument meets a parameter declared as a type parameter `T` (alone,
 * or with `null`/`undefined`), the call binds `T` to the dynamic value:
 * every parameter and the result the declaration types through `T` are
 * the dynamic value (`jsval`; `dyn` in a JavaScript source), the armed
 * parameter holds the caller's value itself, and inside the body it reads
 * as `any` (Lowerer.typeOf, the per-call-site instance's bound parameter).
 * The other type parameters keep the checker's inference.
 *
 * The instance lowers eagerly at first demand and keys on its signature
 * and type-parameter bindings (width-instances.ts widthInstance); a body
 * that does not lower so leaves the call to the ordinary instance, whose
 * copy the width-copy pass judges. Class methods (their receiver) and
 * keyof-constrained functions (their per-literal instances) keep the
 * ordinary path. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { DYN, JSVAL, type IrExpr, type IrType } from "../../../ir/nodes.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { armRooted } from "../dyn-arm-rooted.js";
import { isDynArmSite, stripParens } from "../dyn-arm.js";
import { type FailureText, noteArmFailure } from "../arm-failures.js";
import { armParamShape, widthInstance } from "../width-instances.js";
import { keyofConstrainedTypeParams } from "./generic-bindings.js";
import { type GenericFnInfo, instanceParamShapes } from "./generic-instances.js";
import { bodyReadsArguments } from "./lambdas.js";
import type { ParamShape } from "./params.js";

/** The type parameter (of `tps`) a parameter is declared as: `T`, or a
 * union of `T` with `null`/`undefined`; else null. */
function declaredTypeParam(L: Lowerer, param: ts.ParameterDeclaration, tps: ReadonlySet<ts.Symbol>): ts.Symbol | null {
  const t = param.type;
  if (t === undefined) return null;
  const refOf = (n: ts.TypeNode): ts.Symbol | null => {
    if (!ts.isTypeReferenceNode(n) || !ts.isIdentifier(n.typeName) || n.typeArguments !== undefined) return null;
    const s = L.checker.getSymbolAtLocation(n.typeName);
    return s !== undefined && tps.has(s) ? s : null;
  };
  if (!ts.isUnionTypeNode(t)) return refOf(t);
  let found: ts.Symbol | null = null;
  for (const m of t.types) {
    const nullish = m.kind === ts.SyntaxKind.UndefinedKeyword ||
      (ts.isLiteralTypeNode(m) && m.literal.kind === ts.SyntaxKind.NullKeyword);
    if (nullish) continue;
    const s = refOf(m);
    if (s === null || found !== null) return null;
    found = s;
  }
  return found;
}

/** A call of the generic module function `info` with an argument on the
 * dynamic arm at a `T`-typed parameter: the call of its arm instance (see
 * the header), or null for the ordinary instance. */
export function armGenericCall(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo): IrExpr | null {
  if (!L.dynArmActive || info.member !== undefined || info.implicitParams !== undefined || info.objectLiteral === true) return null;
  if (expr.arguments.length === 0 || expr.arguments.some((a) => ts.isSpreadElement(a))) return null;
  if (!expr.arguments.some((a) => armRooted(L, a) || isDynArmSite(L, stripParens(a)))) return null;
  const decl = info.decl;
  if (ts.isMethodDeclaration(decl) || decl.body === undefined || decl.asteriskToken !== undefined || bodyReadsArguments(decl)) return null;
  if (keyofConstrainedTypeParams(info).size > 0) return null;
  const rsig = L.checker.getResolvedSignature(expr);
  if (rsig === undefined || rsig.getParameters().length !== decl.parameters.length) return null;
  // (an overload signature: the ordinary instance's fence)
  if (L.checker.signatureDeclaration(rsig) !== decl) return null;
  const declSig = L.checker.getSignatureFromDeclaration(decl);
  if (declSig === undefined) return null;
  const resolved = instanceParamShapes(L, expr, info, rsig.getParameters().map((p) => L.checker.getTypeOfSymbol(p)));
  const js = isJsSourceFile(decl.getSourceFile());
  const dynamic: IrType = js ? DYN : JSVAL;
  const tps = new Set(info.typeParams);
  const armedTps = new Set<ts.Symbol>();
  const armed = new Map<number, { shape: ParamShape; sym: ts.Symbol; arg: ts.Expression }>();
  decl.parameters.forEach((param, i) => {
    const tp = declaredTypeParam(L, param, tps);
    if (tp === null) return;
    const arg = expr.arguments[i];
    const shape = armParamShape(L, arg, param, resolved[i]!, js);
    const sym = ts.isIdentifier(param.name) ? L.checker.getSymbolAtLocation(param.name) : undefined;
    if (shape === null || sym === undefined) return;
    armedTps.add(tp);
    armed.set(i, { shape, sym, arg: arg! });
  });
  if (armed.size === 0) return null;
  const note = (why: FailureText): void => {
    for (const a of armed.values()) noteArmFailure(L, [locOf(a.arg), locOf(stripParens(a.arg))], "arm", why);
  };
  const failed = (text: string): null => {
    note({ text });
    return null;
  };
  // The checker's inference for the other type parameters; the armed ones
  // are the dynamic value. The declared signature maps under them.
  const savedBindings = L.typeParamBindings;
  const savedTsBindings = L.typeParamTsBindings;
  const savedSink = L.diagSink;
  const captured: ScrDiagnostic[] = [];
  L.diagSink = captured;
  let typeBindings: Map<ts.Symbol, IrType>;
  let shapes: ParamShape[];
  let ret: IrType | null;
  try {
    typeBindings = L.inferTypeParamBindings(expr, info, rsig, new Map());
    for (const tp of armedTps) typeBindings.set(tp, dynamic);
    L.typeParamBindings = typeBindings;
    // The instance's body has no checker-level bindings (widthInstance), so
    // its signature maps without them too.
    L.typeParamTsBindings = null;
    // (an armed parameter's own slot is the dynamic value, set below)
    shapes = instanceParamShapes(L, expr, info, declSig.getParameters().map((p, i) => armed.has(i) ? L.checker.getAnyType() : L.checker.getTypeOfSymbol(p)));
    ret = L.mapTypeOf(L.checker.getReturnTypeOfSignature(declSig));
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    return failed("its signature does not map with the argument on the arm");
  } finally {
    L.typeParamBindings = savedBindings;
    L.typeParamTsBindings = savedTsBindings;
    L.diagSink = savedSink;
  }
  if (captured.length > 0 || ret === null) return failed("its signature does not map with the argument on the arm");
  const argTypes = new Map<ts.Symbol, ts.Type>();
  for (const [i, a] of armed) {
    shapes[i] = a.shape;
    argTypes.set(a.sym, L.checker.getAnyType());
    L.widthBoundParams.add(a.sym);
  }
  let armInfo = L.widthSpecInfos.get(decl);
  if (!armInfo) {
    armInfo = {
      decl,
      baseName: info.baseName,
      qualifiedName: `${info.qualifiedName}%a`,
      typeParams: info.typeParams,
      instances: new Map(),
      implicitParams: decl.parameters.map(() => null),
    };
    L.widthSpecInfos.set(decl, armInfo);
  }
  const loc = locOf(expr);
  const inst = widthInstance(L, armInfo, shapes, argTypes, ret, note, typeBindings);
  if (inst === null) return null;
  const args = L.completeArgs(expr.arguments, inst.params, loc, expr);
  return { kind: "call", callee: inst.name, args, type: inst.returnType, loc };
}

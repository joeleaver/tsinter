/* A class instance passed where only its structure is asked for (GH #1137,
 * SEMANTICS.md S125 (a)): `const use = (o: { get(f: string): number }) => …`
 * called as `use(new Host())`.
 *
 * The parameter's record cannot hold the instance, and a copy would lose its
 * methods and its identity. So a direct call names an instance of the called
 * function in which the parameter IS the argument's class, one instance per
 * class: a plain function declaration (width-instances.ts
 * widthSpecializedCall, which also has the older form of this for methods of
 * exactly the structure's signature), a function literal held by a
 * module-scope `const`, and a generic function. structural-fit.ts says which
 * classes and functions qualify; a call of `o`'s method is then an ordinary
 * method call, override and all, whose result structuralResult converts.
 *
 * An instance that does not lower leaves the call its ordinary path, which
 * refuses it (SC2002) and names the reason. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrType } from "../../../ir/nodes.js";
import { isUnitType, typeEquals } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import type { ClassInfo } from "../classes/class-info.js";
import { lateAnswer } from "../classes/late-classes.js";
import { armFailureNote, type FailureText, noteArmFailure } from "../arm-failures.js";
import { stripParens } from "../dyn-arm.js";
import { PoisonError } from "../lower-errors.js";
import { reachesFamily } from "../record-families.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { recordShapeMismatchDiag } from "../../../diagnostics/registry/type-rules.js";
import { widthInstance } from "../width-instances.js";
import { constLiteralOf, moduleScope } from "./arm-binding-calls.js";
import { keyofConstrainedTypeParams } from "./generic-bindings.js";
import { type GenericFnInfo, instanceParamShapes } from "./generic-instances.js";
import { bodyReadsArguments } from "./lambdas.js";
import type { ParamShape } from "./params.js";
import { isMisfit, methodAt, structuralBinding } from "./structural-fit.js";

/** Records why the structural call did not build, at its argument. */
export function noteStructuralFailure(L: Lowerer, arg: ts.Expression, why: FailureText): void {
  noteArmFailure(L, [locOf(arg), locOf(stripParens(arg))], "share", why);
}

/** Marks a parameter bound to its argument's class in the instances of its
 * function. */
export function bindStructuralParam(L: Lowerer, sym: ts.Symbol): void {
  L.widthBoundParams.add(sym);
  L.structuralParams.add(sym);
}

/** The table of `decl`'s instances over classes (`%s`, apart from S125 (a)'s
 * older ones, whose names stay theirs). */
export function structuralInfo(L: Lowerer, decl: GenericFnInfo["decl"], baseName: string, qualifiedName: string, typeParams: readonly ts.Symbol[]): GenericFnInfo {
  let info = L.structuralInfos.get(decl);
  if (info === undefined) {
    info = {
      decl,
      baseName,
      qualifiedName: `${qualifiedName}%s`,
      typeParams: [...typeParams],
      instances: new Map(),
      implicitParams: decl.parameters.map(() => null),
    };
    L.structuralInfos.set(decl, info);
  }
  return info;
}

/** Refuses the program, at its first such call, where any body relies on an
 * answer about subclasses that no longer holds: the function's body is lowered
 * at its first call, so it is a program with such a call that lowers its bodies
 * in another order than one whose parameter is typed by the class. Asked when
 * no body is left to lower: any of them can name a class first. */
export function refuseLateSubclass(L: Lowerer): void {
  if (L.firstStructuralArg === null) return;
  const late = lateAnswer(L);
  if (late === null) return;
  const { arg, cls, shapeId } = L.firstStructuralArg;
  noteStructuralFailure(L, arg, { text: late });
  const loc = locOf(arg);
  L.pushDiag(recordShapeMismatchDiag(L.fmt({ kind: "record", shapeId }), L.fmt({ kind: "object", className: cls.def.name }), loc, armFailureNote(L, loc).trim()));
}

interface Bound {
  shapes: ParamShape[];
  types: Map<ts.Symbol, ts.Type>;
  note: (why: FailureText) => void;
}

/** `shapes` with every parameter that takes a class instance as its structure
 * bound to that class; null where none does, or one that would does not fit. */
function boundParams(L: Lowerer, expr: ts.CallExpression, fn: GenericFnInfo["decl"], shapes: readonly ParamShape[]): Bound | null {
  if (fn.parameters.length !== shapes.length || expr.questionDotToken || expr.arguments.some((a) => ts.isSpreadElement(a))) return null;
  const out = shapes.slice();
  const types = new Map<ts.Symbol, ts.Type>();
  const args: ts.Expression[] = [];
  let fits = true;
  fn.parameters.forEach((param, i) => {
    const arg = expr.arguments[i];
    const b = structuralBinding(L, fn, param, arg, shapes[i]!);
    if (b === null) return;
    if (isMisfit(b)) {
      noteStructuralFailure(L, arg!, b);
      fits = false;
      return;
    }
    types.set(b.sym, b.type);
    out[i] = { type: b.ir, mode: "required" };
    args.push(arg!);
  });
  if (!fits || types.size === 0) return null;
  return { shapes: out, types, note: (why) => args.forEach((a) => noteStructuralFailure(L, a, why)) };
}

/** `read` with no parameter of the instance being lowered bound: what a
 * function declares, asked from inside one of its own instances (recursion). */
function asDeclared<T>(L: Lowerer, read: () => T): T {
  const saved = L.implicitParamTypes;
  L.implicitParamTypes = null;
  try {
    return read();
  } finally {
    L.implicitParamTypes = saved;
  }
}

function instanceCall(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo, bound: Bound, ret: IrType | undefined, typeBindings?: Map<ts.Symbol, IrType>): IrExpr | null {
  for (const sym of bound.types.keys()) bindStructuralParam(L, sym);
  const inst = widthInstance(L, info, bound.shapes, bound.types, ret, bound.note, typeBindings);
  if (inst === null) return null;
  const loc = locOf(expr);
  const args = L.completeArgs(expr.arguments, inst.params, loc, expr);
  return { kind: "call", callee: inst.name, args, type: inst.returnType, loc };
}

/** A direct call of a function literal a module-scope `const` holds, passing
 * a class instance as its structure; null for the ordinary call. */
export function structuralBindingCall(L: Lowerer, expr: ts.CallExpression): IrExpr | null {
  if (!L.refusalLifts.lifted("class instance as its structure") || !ts.isIdentifier(expr.expression)) return null;
  const found = constLiteralOf(L, expr.expression);
  if (found === null || !moduleScope(found.decl)) return null;
  const { decl, fn } = found;
  // (A binding with a type of its own is called by that type.)
  const rsig = L.checker.getResolvedSignature(expr);
  if (decl.type !== undefined || rsig === undefined || L.checker.signatureDeclaration(rsig) !== fn) return null;
  const bound = boundParams(L, expr, fn, asDeclared(L, () => L.paramShapes(fn.parameters)));
  if (bound === null) return null;
  const name = expr.expression.text;
  const info = structuralInfo(L, fn, name, L.qualify(decl.getSourceFile(), (decl.name as ts.Identifier).text), []);
  // (The check of the binding's temporal dead zone, ahead of the arguments,
  // is module-tdz.ts's: it owes one to every read of the name in the source.)
  return instanceCall(L, expr, info, bound, undefined);
}

/** A call of the generic module function `info` passing a class instance as
 * its structure; null for the ordinary instance. */
export function structuralGenericCall(L: Lowerer, expr: ts.CallExpression, info: GenericFnInfo): IrExpr | null {
  if (!L.refusalLifts.lifted("class instance as its structure") || info.member !== undefined || info.implicitParams !== undefined || info.objectLiteral === true) return null;
  const decl = info.decl;
  if (ts.isMethodDeclaration(decl) || decl.body === undefined || decl.asteriskToken !== undefined || bodyReadsArguments(decl)) return null;
  if (keyofConstrainedTypeParams(info).size > 0) return null;
  const rsig = L.checker.getResolvedSignature(expr);
  if (rsig === undefined || rsig.getParameters().length !== decl.parameters.length || L.checker.signatureDeclaration(rsig) !== decl) return null;
  const savedSink = L.diagSink;
  const captured: ScrDiagnostic[] = [];
  L.diagSink = captured;
  let shapes: ParamShape[];
  let ret: IrType | null;
  let typeBindings: Map<ts.Symbol, IrType>;
  try {
    shapes = asDeclared(L, () => instanceParamShapes(L, expr, info, rsig.getParameters().map((p) => L.checker.getTypeOfSymbol(p))));
    ret = L.mapTypeOf(L.checker.getReturnTypeOfSignature(rsig));
    typeBindings = L.inferTypeParamBindings(expr, info, rsig, new Map());
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    // (The ordinary call maps the same types, and says why they do not.)
    return null;
  } finally {
    L.diagSink = savedSink;
  }
  if (captured.length > 0 || ret === null) return null;
  // (Instances over classes are told apart by the layouts alone. Two types of
  // one record family share theirs, and one body reads a field as required, the
  // other not: familyInstanceKey, record-families.ts.)
  if (info.typeParams.some((tp) => reachesFamily(L, typeBindings.get(tp) ?? ret))) return null;
  const bound = boundParams(L, expr, decl, shapes);
  if (bound === null) return null;
  return instanceCall(L, expr, structuralInfo(L, decl, info.baseName, info.qualifiedName, info.typeParams), bound, ret, typeBindings);
}

/** The class this instance binds `e` to, where `e` is such a parameter; null
 * for any other expression. */
function structuralReceiver(L: Lowerer, e: ts.Expression): ClassInfo | null {
  const a = stripParens(e);
  if (L.structuralParams.size === 0 || !ts.isIdentifier(a)) return null;
  const sym = L.checker.getSymbolAtLocation(a);
  const bound = sym === undefined || !L.structuralParams.has(sym) ? undefined : L.implicitParamTypes?.get(sym);
  const ir = bound === undefined ? null : L.mapTypeOf(bound);
  return ir?.kind === "object" ? L.classes.get(ir.className) ?? null : null;
}

/** `o.get?.(f)` on such a parameter, where `get` is a method of the class: it
 * is there, whatever the structure says, so the call is the plain one (a
 * method has no value the chain could test). Null for other calls, one of a
 * field that holds a function or nothing included: that is an ordinary chain. */
export function structuralOptionalCall(L: Lowerer, expr: ts.CallExpression): IrExpr | null {
  if (!expr.questionDotToken || L.chainHandled.has(expr)) return null;
  const callee = expr.expression;
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const cls = structuralReceiver(L, callee.expression);
  if (cls === null || methodAt(cls, callee.name.text) === null) return null;
  L.chainHandled.add(expr);
  try {
    return L.lowerExpr(expr);
  } finally {
    L.chainHandled.delete(expr);
  }
}

/** The result of `call`, the class's method called through a structure (`expr`
 * is `o.get(f)`): the value as the structure's signature types it. The checker
 * holds the method to one of its overloads at most, and no overload to the
 * implementation's body, so a result of a wider type is checked, and stops the
 * program by name where it is not what was promised (S122). A result with no
 * such conversion is refused. Null for any other call. */
export function structuralResult(L: Lowerer, expr: ts.CallExpression | ts.TaggedTemplateExpression, call: IrExpr): IrExpr | null {
  if (!ts.isCallExpression(expr) || !ts.isPropertyAccessExpression(expr.expression) || structuralReceiver(L, expr.expression.expression) === null) return null;
  const rsig = L.checker.getResolvedSignature(expr);
  const rdecl = rsig === undefined ? undefined : L.checker.signatureDeclaration(rsig);
  const refuse = (what: string): never =>
    L.unsupported("SC1090", expr, `'${expr.expression.getText()}(…)' through the parameter's type (${what})`);
  if (rsig === undefined || rdecl === undefined || (rdecl as { typeParameters?: unknown }).typeParameters !== undefined) return refuse("its signature there is generic or unknown");
  const promised = L.mapTypeOf(L.checker.getReturnTypeOfSignature(rsig));
  if (promised === null) return refuse("the result it has there has no static type");
  // (A result nobody was promised keeps its own type, as Node prints it.)
  if (promised.kind === "void" || typeEquals(promised, call.type)) return call;
  const out = converted(L, expr, call, promised);
  if (out === null || !typeEquals(out.type, promised)) {
    return refuse(`the method returns '${L.fmt(call.type)}', which has no conversion to the '${L.fmt(promised)}' promised there`);
  }
  return out;
}

/** `call` converted to `to`, or null where it is neither one of `to`'s own
 * values nor a union that can be checked for one. */
function converted(L: Lowerer, expr: ts.CallExpression, call: IrExpr, to: IrType): IrExpr | null {
  const from = call.type;
  const through = (helper: string | null): IrExpr | null =>
    helper === null ? null : { kind: "call", callee: helper, args: [call], type: to, loc: call.loc };
  if (from.kind === "union") {
    if (to.kind !== "union") return isUnitType(to) ? null : through(L.narrowedArmHelper(from.unionId, to, call.loc));
    const has = L.unions.get(from.unionId)?.arms ?? [];
    const wants = L.unions.get(to.unionId)?.arms ?? [];
    if (has.every((a) => wants.some((w) => typeEquals(a, w)))) return through(L.unionRetagHelper(from.unionId, to.unionId, call.loc));
    if (!wants.every((w) => has.some((a) => typeEquals(a, w)))) return null;
    return through(L.narrowedRetagHelper(expr, from.unionId, to.unionId, call.loc));
  }
  if (to.kind === "union" ? L.armTag(to.unionId, from) >= 0
    : (from.kind === "object" && to.kind === "object" && L.isSubclassOf(from.className, to.className)) || (from.kind === "record" && to.kind === "record")) {
    return L.coerceInto(expr, call, to);
  }
  return null;
}

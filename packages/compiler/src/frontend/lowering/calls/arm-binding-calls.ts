/* Unit U2a's per-call-site arm (dyn-arm.ts, SEMANTICS.md S125 (a)) for a
 * function held by a `const` binding.
 *
 * A direct call of a plain function declaration whose argument is on the
 * dynamic arm names an instance with that parameter on the arm
 * (width-instances.ts widthSpecializedCall). A function literal bound to a
 * `const` is called the same way, and its call takes the same arm:
 *
 * - at module scope (`const refuseWrite = (f: Handle, …): void => {…}`),
 *   the literal captures nothing, so the call names a per-call-site
 *   instance of it — a module function lowered from the literal with the
 *   armed parameters holding the dynamic value itself, exactly the
 *   declaration's instance;
 * - inside a function (`const set = (plants: readonly number[], …) => {…}`
 *   capturing the enclosing frame), the call builds a second closure from
 *   the same literal at the call site, its armed parameters on the arm.
 *   It captures the same bindings the literal's own closure does — the
 *   call site lies inside the binding's scope, so every binding the
 *   literal names resolves to the same variable there (by symbol, past
 *   any shadowing) — and a direct call cannot observe which closure ran.
 *
 * Either way the callee binding is read first, as Node reads it (its
 * temporal-dead-zone check included), and the call then runs the armed
 * function. The binding must provably hold the literal: a `const` with one
 * declaration. The literal must not read `this` (an arrow's is the
 * creator's, which a closure built elsewhere would not share), `arguments`,
 * or its own name (a named function expression's self-reference is that
 * closure's identity); it is not generic (arm-generic-calls.ts) and not a
 * generator. A call with no argument on the arm, or whose armed function
 * does not lower, takes the ordinary call through the binding. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt, SrcLoc } from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { armRooted } from "../dyn-arm-rooted.js";
import { dynArmResultType, isDynArmSite, stripParens } from "../dyn-arm.js";
import { describeDiag, type FailureText, noteArmFailure } from "../arm-failures.js";
import { PoisonError } from "../lower-errors.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import { armParamShape, widthInstance } from "../width-instances.js";
import { nsPathPrefix } from "../namespaces/collect.js";
import type { GenericFnInfo } from "./generic-instances.js";
import { arrowReadsThis, bodyReadsArguments } from "./lambdas.js";
import type { ParamShape } from "./params.js";

type Literal = ts.ArrowFunction | ts.FunctionExpression;

/** The function literal a `const` binding named by `callee` provably
 * holds, with its declaration, or null. */
export function constLiteralOf(L: Lowerer, callee: ts.Identifier): { decl: ts.VariableDeclaration; fn: Literal } | null {
  const sym = L.resolveValueSymbol(callee);
  const decls = sym ? L.checker.declarationsOf(sym) : [];
  if (decls.length !== 1) return null;
  const decl = decls[0]!;
  if (!ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return null;
  if (!ts.isVariableDeclarationList(decl.parent) || (decl.parent.flags & ts.NodeFlags.Const) === 0) return null;
  if (decl.getSourceFile().isDeclarationFile) return null;
  const fn = stripParens(decl.initializer);
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return null;
  if (fn.typeParameters !== undefined || fn.asteriskToken !== undefined || fn.body === undefined) return null;
  if (ts.isFunctionExpression(fn) && (fn.name !== undefined || readsThis(fn.body))) return null;
  if (ts.isArrowFunction(fn) && arrowReadsThis(fn)) return null;
  if (bodyReadsArguments(fn) || readsNewTarget(fn.body)) return null;
  return { decl, fn };
}

/** Does a function expression's own body read `this` (arrows inside see
 * it; nested plain functions and classes have their own)? */
function readsThis(body: ts.Node): boolean {
  let found = false;
  ts.walkPreorder(body, (n) => {
    if (n.kind === ts.SyntaxKind.ThisKeyword || n.kind === ts.SyntaxKind.SuperKeyword) {
      found = true;
      return "stop";
    }
    if (ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isAccessor(n) ||
        ts.isClassDeclaration(n) || ts.isClassExpression(n)) return "skip";
    return undefined;
  });
  return found;
}

function readsNewTarget(body: ts.Node): boolean {
  let found = false;
  ts.walkPreorder(body, (n) => {
    if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.NewKeyword) {
      found = true;
      return "stop";
    }
    return undefined;
  });
  return found;
}

/** Is the binding's statement at its module's top level? */
export function moduleScope(decl: ts.VariableDeclaration): boolean {
  const stmt = decl.parent.parent;
  return ts.isVariableStatement(stmt) && stmt.parent === decl.getSourceFile();
}

/** The armed shapes of `fn`'s parameters for this call (armParamShape),
 * with the armed parameters' symbols, or null when no argument is on the
 * arm. */
function armedShapes(L: Lowerer, expr: ts.CallExpression, fn: Literal, shapes: readonly ParamShape[]): { shapes: ParamShape[]; params: ts.ParameterDeclaration[]; args: ts.Expression[] } | null {
  if (fn.parameters.length !== shapes.length) return null;
  const js = isJsSourceFile(fn.getSourceFile());
  const out = shapes.slice();
  const params: ts.ParameterDeclaration[] = [];
  const args: ts.Expression[] = [];
  fn.parameters.forEach((param, i) => {
    const arg = expr.arguments[i];
    const armed = armParamShape(L, arg, param, shapes[i]!, js);
    if (armed === null || L.checker.getSymbolAtLocation(param.name) === undefined) return;
    out[i] = armed;
    params.push(param);
    args.push(arg!);
  });
  return params.length === 0 ? null : { shapes: out, params, args };
}

/** A direct call `f(…)` of a `const`-bound function literal with an
 * argument on the dynamic arm: the call of the armed function (see the
 * header), or null for the ordinary call. */
export function armBindingCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr | null {
  if (!L.dynArmActive || !ts.isIdentifier(expr.expression)) return null;
  if (expr.arguments.length === 0 || expr.arguments.some((a) => ts.isSpreadElement(a))) return null;
  if (!expr.arguments.some((a) => armRooted(L, a) || isDynArmSite(L, stripParens(a)))) return null;
  const found = constLiteralOf(L, expr.expression);
  if (found === null) return null;
  const call = moduleScope(found.decl)
    ? moduleLiteralCall(L, expr, found.decl, found.fn, loc)
    : localLiteralCall(L, expr, found.fn, loc);
  if (call === null) return null;
  // Node reads the callee binding before the arguments (its TDZ check).
  const read: IrStmt = { kind: "exprStmt", expr: L.lowerExpr(expr.expression), loc: locOf(expr.expression) };
  return { kind: "seqExpr", stmts: [read], result: call, type: call.type, loc };
}

/** A module-scope literal: the call of its per-call-site instance. */
function moduleLiteralCall(L: Lowerer, expr: ts.CallExpression, decl: ts.VariableDeclaration, fn: Literal, loc: SrcLoc): IrExpr | null {
  const armed = armedShapes(L, expr, fn, L.paramShapes(fn.parameters));
  if (armed === null) return null;
  const bindings = new Map<ts.Symbol, ts.Type>();
  for (const p of armed.params) bindings.set(L.checker.getSymbolAtLocation(p.name)!, L.checker.getAnyType());
  let info = L.widthSpecInfos.get(fn);
  if (!info) {
    const name = (decl.name as ts.Identifier).text;
    info = {
      decl: fn,
      baseName: name,
      qualifiedName: `${L.qualify(decl.getSourceFile(), nsPathPrefix(decl.parent.parent, decl) + name)}%w`,
      typeParams: [],
      instances: new Map(),
      implicitParams: fn.parameters.map(() => null),
    } satisfies GenericFnInfo;
    L.widthSpecInfos.set(fn, info);
  }
  for (const b of bindings.keys()) L.widthBoundParams.add(b);
  // A literal whose own result is on the arm returns the dynamic value, as
  // its closure does (dyn-arm.ts dynArmResultType).
  const ret = dynArmResultType(L, fn) ?? undefined;
  const inst = widthInstance(L, info, armed.shapes, bindings, ret, (why) => noteFailures(L, armed.args, why));
  if (inst === null) return null;
  const args = L.completeArgs(expr.arguments, inst.params, loc, expr);
  return { kind: "call", callee: inst.name, args, type: inst.returnType, loc };
}

/** A literal inside a function: the call of a second closure built from
 * it at the call site, its armed parameters on the arm. */
function localLiteralCall(L: Lowerer, expr: ts.CallExpression, fn: Literal, loc: SrcLoc): IrExpr | null {
  const plain = L.lambdaSignature(fn);
  if (plain.funcType.rest === true || plain.shapes.some((s) => s.mode === "dynRest" || s.mode === "islandRest")) return null;
  const armed = armedShapes(L, expr, fn, plain.shapes);
  if (armed === null) return null;
  const syms = armed.params.map((p) => L.checker.getSymbolAtLocation(p.name)!);
  const added = syms.filter((s) => !L.dynArmSyms.has(s));
  // Only what this call added is taken back: a recursive call re-enters
  // here while the outer lowering still needs its parameters armed.
  const addedParams = armed.params.filter((p) => !L.scopedArmParams.has(p));
  for (const p of addedParams) L.scopedArmParams.add(p);
  for (const s of added) L.dynArmSyms.add(s);
  // The literal's own closure stays the one its binding crosses as
  // (Lowerer.constLambdaClosure).
  const own = L.lambdaClosures.get(fn);
  const savedSink = L.diagSink;
  const captured: ScrDiagnostic[] = [];
  L.diagSink = captured;
  let closure: IrExpr | null = null;
  let shapes: ParamShape[] = [];
  try {
    shapes = L.lambdaSignature(fn).shapes;
    closure = L.lowerLambda(fn);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
  } finally {
    L.diagSink = savedSink;
    for (const p of addedParams) L.scopedArmParams.delete(p);
    for (const s of added) L.dynArmSyms.delete(s);
    if (own !== undefined) L.lambdaClosures.set(fn, own);
    else L.lambdaClosures.delete(fn);
  }
  if (closure === null || captured.length > 0 || closure.type.kind !== "func") {
    noteFailures(L, armed.args, captured.length > 0 ? describeDiag(L, captured[0]!) : { text: "its body did not lower with the argument on the arm" });
    return null;
  }
  const args = L.completeArgs(expr.arguments, shapes, loc, expr);
  return { kind: "callValue", callee: closure, args, type: closure.type.ret, loc };
}

/** M0 (arm-failures.ts): why the armed call did not build, at each armed
 * argument. */
function noteFailures(L: Lowerer, args: readonly ts.Expression[], why: FailureText): void {
  for (const a of args) noteArmFailure(L, [locOf(a), locOf(stripParens(a))], "arm", why);
}

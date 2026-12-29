/* `for (const k of Object.keys(p)) … p[k] …` in a generic function, where the
 * call wrote a literal `{}` for the parameter `p` (GH #1168).
 *
 * Nothing but this one invocation has seen the object when the loop starts, so
 * it has no key of its own, the loop's body never runs, and no read in it needs
 * an answer. Two things say so, and nothing else in the program matters:
 *
 *  - the CALL: one that writes `{}` has an instance of its own, keyed by the
 *    parameter (emptyLiteralArguments), and only the code that emits a direct
 *    call with that very literal asks for it. A function value, an adapter, a
 *    library export and every other call have the ordinary instance, where the
 *    read stays refused: an object of type `{}` may have keys, or may have
 *    lost them in a conversion;
 *  - the BODY: the loop runs at most once, and until then the function does
 *    nothing with `p` that could add a key or hand it on (findEmptyKeysLoops).
 *    What is not known to be harmless counts as such a use. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile } from "../../program.js";
import { currentInstance, type GenericFnInfo, type GenericInstance } from "../calls/generic-instances.js";
import type { ParamShape } from "../calls/params.js";

/** Only parentheses: a cast or `satisfies` may give the literal another type. */
function unparen(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

function inside(n: ts.Node, of: ts.Node): boolean {
  for (let p: ts.Node | undefined = n; p !== undefined; p = p.parent) if (p === of) return true;
  return false;
}

/** The parameters `call` writes `{}` for and whose function has a loop as
 * above, as what sets the call's instance apart (internGenericInstance). Only
 * for a caller that emits the direct call of that instance with the literal. */
export function emptyLiteralArguments(L: Lowerer, call: ts.CallExpression, info: GenericFnInfo, params: readonly ParamShape[]): Pick<GenericInstance, "emptyLiterals"> & { extraKey?: string } {
  if (isJsSourceFile(info.decl.getSourceFile())) return {};
  const at: number[] = [];
  for (const [i, arg] of call.arguments.entries()) {
    if (ts.isSpreadElement(arg)) break; // the positions after it are not known
    const given = unparen(arg);
    if (!ts.isObjectLiteralExpression(given) || given.properties.length > 0) continue;
    const type = params[i]?.type;
    const shape = type?.kind === "record" ? L.shapes.get(type.shapeId) : undefined;
    if (shape === undefined || shape.fields.length > 0 || shape.indexValue || shape.tuple) continue;
    if (emptyKeysLoops(L, info.decl, i).length > 0) at.push(i);
  }
  return at.length === 0 ? {} : { extraKey: `!{}${at.join()}`, emptyLiterals: at };
}

/** Is `read` (`p[k]`) in the body of such a loop, in an instance whose calls
 * all write `{}` for `p`? Then it never runs. */
export function neverRead(L: Lowerer, read: ts.ElementAccessExpression): boolean {
  const now = currentInstance();
  const of = unparen(read.expression);
  if (now === null || !ts.isIdentifier(of)) return false;
  const symbol = L.checker.getSymbolAtLocation(of);
  const { decl } = now.info;
  return (now.inst.emptyLiterals ?? []).some((i) =>
    L.checker.getSymbolAtLocation(decl.parameters[i]!.name) === symbol &&
    emptyKeysLoops(L, decl, i).some((loop) => inside(read, loop.statement)));
}

/** What findEmptyKeysLoops answered in this pass. It asks the syntax and the
 * checker's symbols alone, and walks the whole function: once per parameter,
 * not once per call and read. */
const emptyKeysLoopsOf = new WeakMap<Lowerer, Map<ts.ParameterDeclaration, readonly ts.ForOfStatement[]>>();

function emptyKeysLoops(L: Lowerer, fn: GenericFnInfo["decl"], i: number): readonly ts.ForOfStatement[] {
  const param = fn.parameters[i];
  if (param === undefined) return [];
  let known = emptyKeysLoopsOf.get(L);
  if (known === undefined) emptyKeysLoopsOf.set(L, (known = new Map()));
  let loops = known.get(param);
  if (loops === undefined) known.set(param, (loops = findEmptyKeysLoops(L, fn, param)));
  return loops;
}

/** The loops over `Object.keys(p)` with a read `p[k]` in them that find the
 * argument for `p`, the parameter `param`, as the call gave it. (A loop without
 * such a read compiles in the ordinary instance.) */
function findEmptyKeysLoops(L: Lowerer, fn: GenericFnInfo["decl"], param: ts.ParameterDeclaration): ts.ForOfStatement[] {
  const { body } = fn;
  if (body === undefined || !ts.isBlock(body) || !ts.isIdentifier(param.name)) return [];
  if (param.initializer !== undefined || param.dotDotDotToken !== undefined || param.questionToken !== undefined) return [];
  const { name } = param;
  const symbol = L.checker.getSymbolAtLocation(name);
  const isParam = (e: ts.Node): boolean => ts.isIdentifier(e) && e.text === name.text && L.checker.getSymbolAtLocation(e) === symbol;
  const loops: ts.ForOfStatement[] = [];
  const reads: ts.Node[] = [];
  const uses: ts.Node[] = []; // by name: a use of another `p` only refuses more
  let anytime = false; // a use that may run before the loop wherever it stands
  const visit = (n: ts.Node, early: boolean): void => {
    // (The class of an `extends` is a type node too, and runs.)
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return;
    if (ts.isIdentifier(n)) {
      if (n.text === "arguments") anytime = true;
      if (n.text !== name.text || n === name) return;
      if (early) anytime = true;
      else if (!isHarmless(L, n)) uses.push(n);
      return;
    }
    if (ts.isElementAccessExpression(n) && isParam(unparen(n.expression))) reads.push(n);
    if (ts.isForOfStatement(n) && n.awaitModifier === undefined && runsOnce(n, body)) {
      const over = unparen(n.expression);
      if (ts.isCallExpression(over) && isObjectKeys(L, over) && isParam(unparen(over.arguments[0]!))) loops.push(n);
    }
    // A function declaration can be called above the place where it stands.
    ts.forEachChild(n, (c) => visit(c, early || ts.isFunctionDeclaration(n)));
  };
  for (const p of fn.parameters) visit(p, true);
  visit(body, false);
  if (anytime) return [];
  return loops.filter((loop) =>
    uses.every((use) => use.pos >= loop.end || inside(use, loop.statement)) &&
    reads.some((read) => inside(read, loop.statement)));
}

/** Are there only blocks, `if` and `try` between `body` and the loop? Then the
 * function gets to it at most once, and only from what stands above it. */
function runsOnce(loop: ts.Node, body: ts.Node): boolean {
  let p = loop.parent;
  while (p !== body && (ts.isBlock(p) || ts.isIfStatement(p) || ts.isTryStatement(p) || ts.isCatchClause(p))) p = p.parent;
  return p === body;
}

/** `Object.keys(x)` of the global `Object`, which its symbol says. */
function isObjectKeys(L: Lowerer, call: ts.CallExpression): boolean {
  const { expression: callee } = call;
  return call.questionDotToken === undefined && call.arguments.length === 1 &&
    ts.isPropertyAccessExpression(callee) && callee.name.text === "keys" && L.isStdlibGlobal(callee.expression, "Object");
}

/** `typeof p`, `p === x`, `Object.keys(p)`: these add no key and keep no
 * reference. Or the name of another object's member. */
function isHarmless(L: Lowerer, id: ts.Identifier): boolean {
  let n: ts.Node = id;
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const p = n.parent;
  if ((ts.isPropertyAccessExpression(p) || ts.isPropertyAssignment(p)) && p.name === id) return true;
  if (ts.isTypeOfExpression(p)) return true;
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind;
    return op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
  }
  return ts.isCallExpression(p) && p.arguments[0] === n && isObjectKeys(L, p);
}

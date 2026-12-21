/* A program's void mode: whether a `() => void` call's value is used as a
 * value anywhere (SEMANTICS.md S083).
 *
 * TypeScript lets `() => Promise<number>` into `() => void`, and the call's
 * value is the promise all the same. In void mode that value is kept: a
 * used void call's value, and a variable or parameter of type `void`, have
 * the frontend-only IR kind voidResult (the given union's layout,
 * given-value.ts), and every conversion out of it is checked
 * (void-narrow.ts). A program whose void calls are all discarded or
 * adopted on the spot (`g();`, `await g()`, `return g()` in a void or async
 * function, a concise arrow body) keeps void mode off and compiles as it
 * did before void mode existed, byte for byte.
 *
 * Found by a scan over the AST before anything maps a type. Void mode is on
 * when both of these hold:
 *
 *   (a) a call whose type is `void` or `undefined` (after generic
 *       instantiation: a call whose IR result is void) is
 *       used: it is in no discard context (the closed
 *       list in `voidCallUsed`); a context not on the list counts as used,
 *       so a missed one costs size, never correctness;
 *   (b) some function-like in the program returns something other than
 *       undefined (its own return type is not `void`, `undefined` or
 *       `never`): only such a function can give a void call a value. */
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";

const UNIT = ts.TypeFlags.Void | ts.TypeFlags.Undefined;
const parts = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
/** A type of only `void` and `undefined` (a cast's target that reads a
 * void value as undefined). */
export const isUnitOnly = (t: ts.Type): boolean => parts(t).every((p) => (p.flags & UNIT) !== 0);

/** A unit-only type with a `void` part: what a call TypeScript lets hide
 * any value is typed (a call typed `undefined` alone hides one only through
 * a cast of the function). */
export const hasVoidPart = (t: ts.Type): boolean => parts(t).some((p) => (p.flags & ts.TypeFlags.Void) !== 0);

const isAsync = (fn: ts.SignatureDeclaration): boolean => (ts.getCombinedModifierFlags(fn as ts.Declaration) & ts.ModifierFlags.Async) !== 0;

/** Whether a `return` of a void call's value in `fn` (or `fn`'s concise
 * body) is one the register already serves (void-results.ts): `fn` returns
 * `void`, or is async and returns `Promise<void>`. (An `any` or `unknown`
 * result is a dynamic value, which keeps it: a use.) */
function returnAdopts(checker: ts.TypeChecker, fn: ts.SignatureDeclaration): boolean {
  if ((fn as { asteriskToken?: ts.Node }).asteriskToken !== undefined) return false;
  const sig = checker.getSignatureFromDeclaration(fn);
  if (sig === undefined) return false;
  const ret = checker.getReturnTypeOfSignature(sig);
  if (!isAsync(fn)) return (ret.flags & ts.TypeFlags.Void) !== 0 && !ret.isUnionType();
  if (ret.getSymbol()?.name !== "Promise") return false;
  const args = checker.getTypeArguments(ret as ts.TypeReference);
  return args.length === 1 && (args[0]!.flags & ts.TypeFlags.Void) !== 0 && !args[0]!.isUnionType();
}

function enclosingFunction(n: ts.Node): ts.SignatureDeclaration | undefined {
  for (let p = n.parent; p !== undefined; p = p.parent) if (ts.isFunctionLike(p)) return p;
  return undefined;
}

/** Whether the value of the call `call` is used. Its value is NOT used
 * where it is:
 *
 *   an expression statement, the operand of `void`, the left of a comma,
 *   a `for` initializer or incrementor;
 *   an adoption the register already serves: the operand of `await`, the
 *   value of a `return` or a concise arrow body of a function that
 *   `returnAdopts`;
 *   and, passed down from such a parent, a branch of `?:`, the right of
 *   `&&`, `||`, `??` and of a comma, under parentheses.
 *
 * Everything else uses it. */
export function voidCallUsed(checker: ts.TypeChecker, call: ts.Expression): boolean {
  let e: ts.Node = call;
  for (;;) {
    const p = e.parent;
    if (ts.isParenthesizedExpression(p)) {
      e = p;
      continue;
    }
    if (ts.isExpressionStatement(p) || ts.isVoidExpression(p) || ts.isAwaitExpression(p)) return false;
    if (ts.isForStatement(p)) return p.condition === e;
    if (ts.isBinaryExpression(p)) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.CommaToken && p.left === e) return false;
      const passes = op === ts.SyntaxKind.CommaToken || op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken;
      if (passes && p.right === e) {
        e = p;
        continue;
      }
      return true;
    }
    if (ts.isConditionalExpression(p) && p.condition !== e) {
      e = p;
      continue;
    }
    if (ts.isReturnStatement(p)) {
      const fn = enclosingFunction(p);
      return fn === undefined || !returnAdopts(checker, fn);
    }
    if (ts.isArrowFunction(p) && p.body === e) return !returnAdopts(checker, p);
    return true;
  }
}

/** Whether some function-like in `files` returns something other than
 * undefined (gate (b)). */
function someFunctionGives(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  let gives = false;
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      // (A signature with no body runs nothing; a constructor or a setter
      // gives its caller nothing.)
      if (!ts.isFunctionLike(n) || (n as { body?: ts.Node }).body === undefined || ts.isConstructorDeclaration(n) || ts.isSetAccessorDeclaration(n)) return;
      const sig = checker.getSignatureFromDeclaration(n);
      const ret = sig === undefined ? undefined : checker.getReturnTypeOfSignature(sig);
      if (ret !== undefined && !parts(ret).every((p) => (p.flags & (UNIT | ts.TypeFlags.Never)) !== 0)) {
        gives = true;
        return "stop";
      }
    });
    if (gives) return true;
  }
  return false;
}

/** Whether a used void call (typed `void` or `undefined`) is written in
 * `files` (gate (a)). */
function someVoidCallUsed(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  let used = false;
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (!ts.isCallExpression(n) || !isUnitOnly(checker.getTypeAtLocation(n)) || !voidCallUsed(checker, n)) return;
      used = true;
      return "stop";
    });
    if (used) return true;
  }
  return false;
}

/** A part of a function's return type that the given union has no place
 * for: not a unit, `never` or a thenable (a promise, or an object with a
 * `then`). `any`, `unknown` and a type parameter may be anything. */
function hidesPart(checker: ts.TypeChecker, p: ts.Type): boolean {
  if ((p.flags & (UNIT | ts.TypeFlags.Never)) !== 0) return false;
  if ((p.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) !== 0) return true;
  if ((p.flags & ts.TypeFlags.Object) === 0) return true;
  const then = checker.getPropertyOfType(p, "then");
  return then === undefined;
}

/** Whether `fn` is a function expression passed straight to a library
 * function (one declared in a declaration file) for a parameter whose
 * declared type is a function type (`setTimeout(() => …)`, a promise's
 * executor, `forEach`'s callback): the library calls it and keeps it to
 * itself. A parameter of a type parameter's type (`push(item: T)`,
 * `Map.set`) may hand it back, so does not count. */
function libraryCallback(checker: ts.TypeChecker, fn: ts.Node): boolean {
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  let arg: ts.Node = fn;
  while (ts.isParenthesizedExpression(arg.parent)) arg = arg.parent;
  const call = arg.parent;
  if (!ts.isCallExpression(call) && !ts.isNewExpression(call)) return false;
  const index = ((call.arguments ?? []) as readonly ts.Node[]).indexOf(arg);
  if (index < 0) return false;
  const sig = checker.getResolvedSignature(call);
  const decl = sig === undefined ? undefined : checker.signatureDeclaration(sig);
  if (decl === undefined || !ts.isFunctionLike(decl) || !decl.getSourceFile().isDeclarationFile) return false;
  const params = (decl as ts.SignatureDeclaration).parameters;
  const param = params[index] ?? (params.at(-1)?.dotDotDotToken !== undefined ? params.at(-1) : undefined);
  if (param?.type === undefined || param.dotDotDotToken !== undefined) return false;
  return functionTyped(checker, param.type);
}

/** Whether the type node `t` is a function type, or a union with one, and
 * names no type parameter. */
function functionTyped(checker: ts.TypeChecker, t: ts.TypeNode): boolean {
  if (ts.isParenthesizedTypeNode(t)) return functionTyped(checker, t.type);
  if (ts.isFunctionTypeNode(t)) return true;
  if (ts.isUnionTypeNode(t)) return t.types.some((p) => functionTyped(checker, p));
  if (!ts.isTypeReferenceNode(t)) return false;
  const named = checker.getSymbolAtLocation(t.typeName);
  if (named === undefined || (named.flags & ts.SymbolFlags.TypeParameter) !== 0) return false;
  return checker.getCallSignatures(checker.getTypeFromTypeNode(t)).length > 0;
}

/** Whether some function-like in `files` (gate (b)'s) returns something
 * the given union has no place for (`hidesPart`): through a `() => void`
 * it would reach a void call as a value that call cannot keep (#686). In
 * such a program a void call's value read on the spot as a value, where
 * the program was refused before void mode, stays refused
 * (void-narrow.ts `observed`). Which functions flow into a `() => void`
 * is not followed, so any counts, but for a callback the library itself
 * calls (`libraryCallback`): what it returns reaches no call in the
 * program. */
export function buildVoidHides(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  let hides = false;
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (!ts.isFunctionLike(n) || (n as { body?: ts.Node }).body === undefined || ts.isConstructorDeclaration(n) || ts.isSetAccessorDeclaration(n)) return;
      if (libraryCallback(checker, n)) return;
      const sig = checker.getSignatureFromDeclaration(n);
      const ret = sig === undefined ? undefined : checker.getReturnTypeOfSignature(sig);
      if (ret === undefined) return;
      if (parts(ret).some((p) => hidesPart(checker, p))) {
        hides = true;
        return "stop";
      }
    });
    if (hides) return true;
  }
  return false;
}

/** The program's void mode (both gates). */
export function buildVoidMode(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  return someVoidCallUsed(checker, files) && someFunctionGives(checker, files);
}

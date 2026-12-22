/* A program's void mode: whether a `() => void` call's value is used as a
 * value anywhere (SEMANTICS.md S083).
 *
 * TypeScript lets `() => Promise<number>` into `() => void`, and the call's
 * value is the promise all the same. In void mode that value is kept: a
 * used void call's value, and a variable or parameter of type `void`, have
 * the frontend-only IR kind voidResult (what the function returned,
 * void-kept.ts), and every conversion out of it is one void-narrow.ts
 * knows. A program whose void calls are all discarded or
 * adopted on the spot (`g();`, `await g()`, `return g()` in a void or async
 * function, a concise arrow body) keeps void mode off and compiles as it
 * did before void mode existed, byte for byte.
 *
 * Found by a scan over the AST before anything maps a type. Void mode is on
 * when both of these hold:
 *
 *   (a) a call whose type is `void` or `undefined` (after generic
 *       instantiation: a call whose IR result is void), or `never` where a
 *       cast lets such a function return (`someNeverReturns`), is
 *       used: it is in no discard context (the closed
 *       list in `voidCallUsed`); a context not on the list counts as used,
 *       so a missed one costs size, never correctness;
 *   (b) some function in the program can return something other than
 *       undefined (`givesValue`): only such a function can give a void call
 *       a value. */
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

const isNever = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Never) !== 0;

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

const gives = (t: ts.Type): boolean => !parts(t).every((p) => (p.flags & (UNIT | ts.TypeFlags.Never)) !== 0);

/** Whether `n` can give a void call a value: a function-like whose own
 * return type says so; a `return x` or a concise body with such an `x`,
 * which a function declared `void` may have (`x` is `any`, or a function's
 * result typed so); or a function TypeScript only declares (`Math.random`),
 * used as a value. */
function givesValue(checker: ts.TypeChecker, n: ts.Node): boolean {
  if (ts.isReturnStatement(n)) return n.expression !== undefined && gives(checker.getTypeAtLocation(n.expression));
  if (ts.isFunctionLike(n)) {
    // (A signature with no body runs nothing; a constructor or a setter
    // gives its caller nothing.)
    const body = (n as { body?: ts.Node }).body;
    if (body === undefined || ts.isConstructorDeclaration(n) || ts.isSetAccessorDeclaration(n)) return false;
    const sig = checker.getSignatureFromDeclaration(n);
    if (sig !== undefined && gives(checker.getReturnTypeOfSignature(sig))) return true;
    return ts.isArrowFunction(n) && !ts.isBlock(n.body) && gives(checker.getTypeAtLocation(n.body));
  }
  if (!ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n)) return false;
  const p = n.parent;
  if ((ts.isCallExpression(p) && p.expression === n) || (ts.isPropertyAccessExpression(p) && p.name === n)) return false;
  return checker.getCallSignatures(checker.getTypeAtLocation(n)).some((sig) => {
    const decl = checker.signatureDeclaration(sig);
    return (decl === undefined || decl.getSourceFile().isDeclarationFile) && gives(checker.getReturnTypeOfSignature(sig));
  });
}

/** Whether something in `files` can give a void call a value (gate (b)). */
function someFunctionGives(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  let found = false;
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (!givesValue(checker, n)) return;
      found = true;
      return "stop";
    });
    if (found) return true;
  }
  return false;
}

/** Whether a used void call (typed `void` or `undefined`, or `never` where
 * such a function can return) is written in `files` (gate (a)). */
function someVoidCallUsed(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  const nevers = someNeverReturns(checker, files);
  let used = false;
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (!ts.isCallExpression(n)) return;
      const type = checker.getTypeAtLocation(n);
      if (!isUnitOnly(type) && !(nevers && isNever(type))) return;
      if (!voidCallUsed(checker, n)) return;
      used = true;
      return "stop";
    });
    if (used) return true;
  }
  return false;
}

/** Whether a cast in `files` lets a function typed `never` return: one of a
 * void call's value to `never` (`return g() as never`), or of a function to
 * a type that returns it (`g as () => never`). Without one, such a function
 * only throws or runs forever. */
export function someNeverReturns(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  let found = false;
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (!ts.isAsExpression(n) && !ts.isTypeAssertion(n)) return;
      const to = checker.getTypeFromTypeNode(n.type);
      if (isNever(to)) {
        let of: ts.Expression = n.expression;
        while (ts.isParenthesizedExpression(of) || ts.isAsExpression(of) || ts.isTypeAssertion(of)) of = of.expression;
        if (!hasVoidPart(checker.getTypeAtLocation(of)) && !isUnitOnly(checker.getTypeAtLocation(of))) return;
      } else if (!checker.getCallSignatures(to).some((sig) => isNever(checker.getReturnTypeOfSignature(sig)))) return;
      found = true;
      return "stop";
    });
    if (found) return true;
  }
  return false;
}

/** The program's void mode (both gates). */
export function buildVoidMode(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): boolean {
  return someVoidCallUsed(checker, files) && someFunctionGives(checker, files);
}

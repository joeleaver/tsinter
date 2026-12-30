/* Void parameters of function types (SEMANTICS.md S172, V1). The type
 * mapping drops one (types/map-type-callable.ts): a caller through such a
 * type passes nothing on, and a value JavaScript would pass is lost. So a
 * lowering with closed slots is not taken where the mapping dropped one,
 * whatever functions enter the type. The mapping is the only place that
 * drops them, and tells `VoidParameters` of each.
 *
 * Two types keep theirs:
 *   - the `resolve` of a promise. The compiled one asks its caller when the
 *     program runs (backend/wasm/assembler/promise/void-resolve.ts);
 *   - the callback a thenable's `then` takes. The compiler's own asks too,
 *     and one of the program's is let in only where it is seen to take
 *     nothing. A real promise's `then` takes any.
 * Which types these are, their declarations say, not their names: the
 * standard library's, and the `then` of a literal written as a PromiseLike.
 * It holds for the parameter itself, not for its type elsewhere: a place
 * that borrows the type (`typeof resolve`, `Parameters<...>`) could hold any
 * function. The mapping says whether it met the type in its parameter, and
 * `misplaced` looks at every expression that has the type or goes into it.
 *
 * Two ways past this are known, and lose the value without closed slots too:
 * destructuring that writes a function into `resolve` (GH #767), and a real
 * `Promise<void>` that holds a value (GH #1091, `ofPromise`). */
import * as ts from "../../ts7/adapter.js";
import { isOpen, isVoidish } from "./void-types.js";

type Lose = (node: ts.Node, reason: string) => void;
/** What the program means by a name: its types, and which files are the
 * standard library's. */
interface World {
  readonly checker: ts.TypeChecker;
  readonly isLibrary: (file: ts.SourceFile) => boolean;
}

const BORROWED = "a place takes its type from a promise's 'resolve' or a callback of 'then', and a value given to a function in it would be lost; write the type out, as in 'const f: () => void = resolve'";
const UNSEEN = "a value given to this function could be lost, since it goes where a promise's 'resolve' or a callback of 'then' is expected; use a function without parameters, written here, declared by name or bound to a 'const'";

const skipOut = (n: ts.Node): ts.Node => (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) ? skipOut(n.expression) : n);

const isLibrarySymbol = ({ checker, isLibrary }: World, symbol: ts.Symbol | undefined, name: string): boolean =>
  symbol?.name === name && checker.declarationsOf(symbol).some((d) => isLibrary(d.getSourceFile()));

/** Is `host` the `then` of the library's promises, or of a literal written
 * as a PromiseLike? */
function isThen(world: World, host: ts.Node): boolean {
  const named = ts.isMethodSignatureDeclaration(host) || ts.isMethodDeclaration(host) ? host : host.parent;
  if (!("name" in named) || named.name === undefined || !ts.isIdentifier(named.name as ts.Node) || (named.name as ts.Identifier).text !== "then") return false;
  if (!ts.isObjectLiteralExpression(named.parent)) return inLibrary(world, named, "PromiseLike") || inLibrary(world, named, "Promise");
  const context = world.checker.getContextualType(named.parent);
  return (context?.isUnionType() === true ? context.getTypes() : [context]).some((t) => isLibrarySymbol(world, t?.getSymbol(), "PromiseLike"));
}

function inLibrary(world: World, n: ts.Node, name: string): boolean {
  let up: ts.Node = n;
  while (up.parent !== undefined && !ts.isInterfaceDeclaration(up)) up = up.parent;
  return ts.isInterfaceDeclaration(up) && up.name.text === name && world.isLibrary(up.getSourceFile());
}

/** The parameter or property whose written type is the function type that
 * declares `voidParameter`, if it is one that keeps it. */
function ownerOf(world: World, voidParameter: ts.Node | undefined): ts.Node | null {
  if (voidParameter === undefined || !ts.isFunctionTypeNode(voidParameter.parent)) return null;
  let up: ts.Node = voidParameter.parent.parent;
  while (ts.isParenthesizedTypeNode(up) || ts.isUnionTypeNode(up)) up = up.parent;
  if (ts.isPropertySignatureDeclaration(up)) return inLibrary(world, up, "PromiseWithResolvers") ? up : null;
  if (!ts.isParameter(up) || !("parameters" in up.parent) || (up.parent.parameters as readonly ts.Node[])[0] !== up) return null;
  return isThen(world, up.parent) || inLibrary(world, up, "PromiseConstructor") ? up : null;
}

export class VoidParameters {
  private readonly dropped = new Map<ts.Symbol, { fn: ts.Type; borrowed: boolean }>();
  private world: World | null = null;

  /** The lowering whose mapping tells `drop`. */
  startIn(world: World): void {
    this.world = world;
  }

  /** The mapping dropped `parameter` of the function type `fn`. `inside` is
   * the parameter whose type it was mapping, if any; `alone`: was `fn` itself
   * asked for, and not a type that holds it? */
  drop(parameter: ts.Symbol, fn: ts.Type, inside: ts.Symbol | undefined, alone: boolean): void {
    const { world } = this;
    if (world === null) return;
    const owner = ownerOf(world, world.checker.valueDeclarationOf(parameter));
    if (owner !== null && (alone || (inside !== undefined && world.checker.valueDeclarationOf(inside) === owner))) return;
    if (!this.dropped.has(parameter)) this.dropped.set(parameter, { fn, borrowed: owner !== null });
  }

  /** The parameters dropped so far, as plain data (../pass-check.ts). */
  get found(): unknown {
    return this.dropped;
  }

  /** Every type that lost a void parameter, and every misplaced function. */
  losses(files: readonly ts.SourceFile[], lose: Lose): void {
    const { world } = this;
    if (world === null) return;
    const { checker } = world;
    for (const [parameter, { fn, borrowed }] of this.dropped) {
      const decl = checker.valueDeclarationOf(parameter);
      const written = decl !== undefined && files.includes(decl.getSourceFile());
      const at = written ? decl.parent : (firstUse(files, checker, parameter) ?? files[0]!);
      if (borrowed) lose(at, BORROWED);
      else if (written && "body" in decl.parent && decl.parent.body !== undefined) lose(at, dropIt(decl as ts.ParameterDeclaration, checker));
      else {
        const { text, same } = without(checker, fn);
        const advice = written ? `; write '${text}' instead` : ` (the type comes from a library's declarations and can't be changed in the program${same ? `; '${text}' is the same type without the parameter` : ""})`;
        lose(at, `a value given to a function of type '${checker.typeToString(fn)}' would be lost, since '${parameter.name}' is void${advice}`);
      }
    }
    misplaced(files, world, lose);
  }
}

/** Does the parameter get nothing but undefined? */
function takesVoid(checker: ts.TypeChecker, p: ts.ParameterDeclaration): boolean {
  const type = checker.getTypeAtLocation(p.name);
  if (p.dotDotDotToken === undefined) return isVoidish(type);
  const given = checker.getTypeArguments(type as ts.TypeReference);
  return given.length > 0 && given.every(isVoidish);
}

/** What to do about a function's own parameter that gets nothing. One before another
 * parameter has to stay, for the other's place. */
function dropIt(p: ts.ParameterDeclaration, checker: ts.TypeChecker): string {
  const all = (p.parent as ts.SignatureDeclaration).parameters;
  const last = all.slice(all.indexOf(p) + 1).every((after) => takesVoid(checker, after));
  return `this function has a parameter '${p.name.getText()}'${takesVoid(checker, p) ? " of type void" : ""}, and a value given for it would be lost; ${last ? "drop the parameter" : "declare it as 'unknown'"}`;
}

/** `fn` as text, with no void parameter: those at the end are left out
 * (`same`: these were all), one before another parameter is unknown. */
function without(checker: ts.TypeChecker, fn: ts.Type): { text: string; same: boolean } {
  const sig = checker.getCallSignatures(fn)[0]!;
  const params = sig.getParameters().map((p) => ({ p, type: checker.getTypeOfSymbol(p), decl: checker.valueDeclarationOf(p) }));
  while (params.length > 0 && isVoidish(params.at(-1)!.type)) params.pop();
  const texts = params.map(({ p, type, decl }) => {
    const [rest, optional] = decl !== undefined && ts.isParameter(decl) ? [decl.dotDotDotToken !== undefined, decl.questionToken !== undefined] : [false, false];
    return `${rest ? "..." : ""}${p.name}${optional ? "?" : ""}: ${isVoidish(type) ? "unknown" : checker.typeToString(type)}`;
  });
  return { text: `(${texts.join(", ")}) => ${checker.typeToString(checker.getReturnTypeOfSignature(sig))}`, same: !params.some(({ type }) => isVoidish(type)) };
}

function everyExpression(files: readonly ts.SourceFile[], visit: (e: ts.Expression) => void): void {
  for (const file of files) ts.walkPreorder(file, (n) => {
    if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return "skip";
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return "skip";
    const memberName = n.parent !== undefined && (ts.isPropertyAccessExpression(n.parent) || ts.isPropertyAssignment(n.parent)) && n.parent.name === n;
    if (ts.isExpression(n) && !memberName) visit(n);
    return undefined;
  });
}

/** The parameters `takes` says yes to, of the functions `t` stands for. */
const parametersOf = (checker: ts.TypeChecker, t: ts.Type | undefined, takes: (t: ts.Type) => boolean): ts.Symbol[] =>
  t === undefined ? [] : (t.isUnionType() ? t.getTypes() : [t]).flatMap((p) => checker.getCallSignatures(p).flatMap((s) => s.getParameters().filter((v) => takes(checker.getTypeOfSymbol(v)))));

function firstUse(files: readonly ts.SourceFile[], checker: ts.TypeChecker, parameter: ts.Symbol): ts.Node | null {
  const decl = checker.valueDeclarationOf(parameter);
  let found: ts.Node | null = null;
  everyExpression(files, (e) => {
    if (found === null && [checker.getContextualType(e), checker.getTypeAtLocation(e)].some((t) => parametersOf(checker, t, isVoidish).some((p) => p === parameter || (decl !== undefined && checker.valueDeclarationOf(p) === decl)))) found = e;
  });
  return found;
}

/** The first function literal with a void parameter: other rules refuse it
 * too, and do not say why. */
export function voidLiteral(files: readonly ts.SourceFile[], checker: ts.TypeChecker, lose: Lose): void {
  everyExpression(files, (e) => {
    if (!ts.isArrowFunction(e) && !ts.isFunctionExpression(e)) return;
    const lost = e.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text !== "this" && takesVoid(checker, p));
    if (lost !== undefined) lose(e, dropIt(lost, checker));
  });
}

/** Expressions of a type that keeps its void parameter which are not its
 * parameter, and functions that go into one unseen. */
function misplaced(files: readonly ts.SourceFile[], world: World, lose: Lose): void {
  const { checker } = world;
  // (`T` may be void in some use, and `void | PromiseLike<void>` is what the
  // library says a `resolve` takes.)
  const mayBeVoid = (t: ts.Type): boolean => isVoidish(t) || (t.isUnionType() ? t.getTypes() : [t]).every((p) => isVoidish(p) || isOpen(p) || isLibrarySymbol(world, p.getSymbol(), "PromiseLike"));
  const excepted = (t: ts.Type | undefined): boolean => parametersOf(checker, t, mayBeVoid).some((p) => ownerOf(world, checker.valueDeclarationOf(p)) !== null);
  const symbolOf = (e: ts.Expression): ts.Symbol | undefined => (ts.isShorthandPropertyAssignment(e.parent) ? checker.getShorthandAssignmentValueSymbol(e.parent) : checker.getSymbolAtLocation(e));

  /** What a `const` holds, if that shows. */
  const boundTo = (d: ts.Node): ts.Node | null =>
    ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.initializer !== undefined && ts.isVariableDeclarationList(d.parent) && (d.parent.flags & ts.NodeFlags.Const) !== 0 ? skipOut(d.initializer) : null;
  /** Is `e` the first parameter of a `then` or of an executor written in
   * `new Promise(...)`, a `const` bound to one, or the `resolve` that
   * `Promise.withResolvers` gives? */
  const isParameter = (e: ts.Node): boolean => {
    const symbol = ts.isIdentifier(e) ? symbolOf(e) : ts.isPropertyAccessExpression(e) ? checker.getSymbolAtLocation(e.name) : undefined;
    const decl = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
    if (decl === undefined) return false;
    if (ts.isPropertyAccessExpression(e)) return inLibrary(world, decl, "PromiseWithResolvers");
    const bound = boundTo(decl);
    if (bound !== null) return isParameter(bound);
    if (!ts.isParameter(decl) || (decl.parent as ts.SignatureDeclaration).parameters[0] !== decl) return false;
    const call = decl.parent.parent;
    return isThen(world, decl.parent) || (ts.isNewExpression(call) && call.arguments?.[0] === decl.parent && isLibrarySymbol(world, checker.getSymbolAtLocation(call.expression), "Promise"));
  };
  // (One that reads `arguments` can't be a callback at all.)
  const seenToTakeNothing = (e: ts.Expression): boolean => {
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return e.parameters.length === 0;
    const symbol = ts.isIdentifier(e) ? symbolOf(e) : undefined;
    const decls = symbol === undefined ? [] : checker.declarationsOf(symbol);
    return decls.length > 0 && decls.every((d) => {
      const fn = ts.isFunctionDeclaration(d) ? d : boundTo(d);
      return fn !== null && (ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && fn.parameters.length === 0;
    });
  };
  /** The callback of a real promise's `then`: it gets what the promise
   * holds. That can be a value: `n.then(undefined, f)` passes on what the
   * `Promise<number>` `n` holds, and may be typed Promise<void> (GH #1091).
   * The callback loses it as it does without closed slots. */
  const ofPromise = (e: ts.Expression): boolean => {
    let arg: ts.Node = e;
    while (ts.isParenthesizedExpression(arg.parent) || ts.isNonNullExpression(arg.parent) || ts.isSatisfiesExpression(arg.parent) || ts.isConditionalExpression(arg.parent) || ts.isBinaryExpression(arg.parent)) arg = arg.parent;
    const call = arg.parent;
    if (!ts.isCallExpression(call) || call.arguments[0] !== arg || !ts.isPropertyAccessExpression(call.expression)) return false;
    return isLibrarySymbol(world, checker.getNonNullableType(checker.getTypeAtLocation(call.expression.expression)).getSymbol(), "Promise");
  };
  everyExpression(files, (e) => {
    // (What these give, their parts do, and each part is looked at.)
    if (skipOut(e) !== e || ts.isConditionalExpression(e) || (ts.isBinaryExpression(e) && excepted(checker.getTypeAtLocation(e)))) return;
    const written = ts.isForOfStatement(e.parent) && e.parent.initializer === e;
    if (isParameter(e) && !written) return;
    if (excepted(checker.getTypeAtLocation(e))) return lose(e, BORROWED);
    if (!excepted(checker.getContextualType(e)) || e.kind === ts.SyntaxKind.NullKeyword || ofPromise(e)) return;
    if (ts.isIdentifier(e) && e.text === "undefined") return;
    if (!seenToTakeNothing(e)) lose(e, (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) && e.parameters.length > 0 ? dropIt(e.parameters[0]!, checker) : UNSEEN);
  });
}

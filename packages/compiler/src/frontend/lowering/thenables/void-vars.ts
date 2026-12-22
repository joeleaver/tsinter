/* A variable that holds what a `() => void` function gave.
 *
 * A variable of type void (`const r = f()`) holds undefined as far as the
 * types say, and takes the unit-only union, unless a promise may adopt it
 * (`await r`, `return r`): then it holds what the void function really
 * gave (void-results.ts), the given type.
 *
 * So does a variable of a union with undefined in it (`const r: void |
 * Promise<void> = f()`) that a void value is stored in and a promise may
 * adopt: its own type has no place for an object, which would be asked for
 * its `then` when it was stored, not when the promise adopts it. A union
 * the given type holds becomes the given type (void-places.ts maps such
 * unions so in a program that stores a void value in one). Any other
 * (`void | number`, `void | Promise<number>`) has no place for both a
 * promise and such an object beside its own arms, and is refused by name. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrType, typeEquals, VOID, VOID_RESULT } from "../../../ir/nodes.js";
import { isUnitOnlyTsType, unitOnlyUnion } from "../../types/type-queries.js";
import { givenType } from "./given-value.js";
import { storedInGiven } from "./void-places.js";
import { voidModeOn } from "./void-kept.js";

type UnionT = IrType & { kind: "union" };

/** The slot of the binding `name`, whose type is `type`. */
export function voidVarType(L: Lowerer, name: ts.Node, type: IrType): IrType {
  const own = L.typeOf(name);
  // In void mode a variable a void call's value is stored in keeps what
  // the function gave (void-narrow.ts): one of type `void`, or `undefined`
  // that a call typed so is stored in (`const x = h()`, `h` a cast
  // `() => void`). One that only ever holds other values (`const v: void =
  // JSON.parse(s)`) keeps the unit-only union below, its null included.
  if (type.kind === "void" && voidModeOn(L) && !own.isUnionType() && (own.flags & UNIT_PART) !== 0) {
    // (A destructured `void` binding holds a void element's value.)
    const declared = ts.isIdentifier(name) && ts.isVariableDeclaration(name.parent);
    const keeps = declared ? takesVoidCall(L, name) : (own.flags & ts.TypeFlags.Void) !== 0;
    if (keeps) return VOID_RESULT;
  }
  return plainVarType(L, name, own, type);
}

/** The slot of `name` with void mode off. */
function plainVarType(L: Lowerer, name: ts.Node, own: ts.Type, type: IrType): IrType {
  if (type.kind === "union") return ts.isIdentifier(name) ? unionPlace(L, name, own, type) : type;
  if (type.kind !== "void" || !isUnitOnlyTsType(own)) return type;
  return (own.flags & ts.TypeFlags.Void) !== 0 && ts.isIdentifier(name) && isAdopted(L, name) ? givenType(L) : unitOnlyUnion(L.unions);
}

/** The type that `read`, whose value void mode keeps, had with void mode
 * off: a variable's slot, else a void call's plain void. */
export function typeBeforeVoidMode(L: Lowerer, read: ts.Expression): IrType {
  if (!ts.isIdentifier(read)) return VOID;
  let sym = ts.isShorthandPropertyAssignment(read.parent) ? L.checker.getShorthandAssignmentValueSymbol(read.parent) : L.checker.getSymbolAtLocation(read);
  if (sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = L.checker.getAliasedSymbol(sym);
  for (const decl of sym === undefined ? [] : L.checker.declarationsOf(sym)) {
    if (ts.isVariableDeclaration(decl) || ts.isBindingElement(decl)) return plainVarType(L, decl.name!, L.typeOf(decl.name!), VOID);
  }
  return VOID;
}

const UNIT_PART = ts.TypeFlags.Void | ts.TypeFlags.Undefined;

/** `type`, or the given type where a void value stored in `name` would have
 * no place in it. */
function unionPlace(L: Lowerer, name: ts.Identifier, own: ts.Type, type: UnionT): IrType {
  if (!own.isUnionType() || !own.getTypes().some((p) => (p.flags & UNIT_PART) !== 0)) return type;
  const given = givenType(L);
  if (typeEquals(type, given)) return type;
  const sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined || !takersOfVoid(L).has(sym) || !isAdopted(L, name)) return type;
  const held = L.unions.get(given.unionId)!.arms;
  if (L.unions.get(type.unionId)!.arms.every((a) => held.some((g) => typeEquals(a, g)))) return given;
  return L.unsupported(
    "SC1090",
    name,
    `'() => void' function results kept in a '${L.fmt(type)}' that a promise may adopt (awaited, returned, or kept in a place a promise adopts from; it has no place for a promise or an object such a function returns; type it 'void | Promise<void>')`,
  );
}

const takers = new WeakMap<Lowerer, Set<ts.Symbol>>();
const callTakers = new WeakMap<Lowerer, Set<ts.Symbol>>();

/** The variables a void value is stored in: a declaration's initializer or
 * an assignment's right side typed void (under parentheses, `as`, `<T>`,
 * `!` or `satisfies`), and with `calls` a call typed `undefined` or a
 * `??=` too. Found once
 * per program. */
function takersOfVoid(L: Lowerer): Set<ts.Symbol> {
  return storers(L, takers, false);
}

/** Whether the variable `name` is one a void value or the value of a call
 * typed `undefined` is stored in (void mode's voidResult variables). */
function takesVoidCall(L: Lowerer, name: ts.Identifier): boolean {
  const sym = L.checker.getSymbolAtLocation(name);
  return sym !== undefined && storers(L, callTakers, true).has(sym);
}

function storers(L: Lowerer, cache: WeakMap<Lowerer, Set<ts.Symbol>>, calls: boolean): Set<ts.Symbol> {
  const known = cache.get(L);
  if (known !== undefined) return known;
  const found = new Set<ts.Symbol>();
  cache.set(L, found);
  const isVoidValue = (e: ts.Expression): boolean => {
    const assigns = (x: ts.Expression): x is ts.BinaryExpression => calls && ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    for (;;) {
      if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isTypeAssertion(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
      else if (assigns(e)) e = e.right;
      else break;
    }
    const t = L.typeOf(e);
    const ps = t.isUnionType() ? t.getTypes() : [t];
    if (ps.some((p) => (p.flags & ts.TypeFlags.Void) !== 0)) return true;
    return calls && ts.isCallExpression(e) && ps.every((p) => (p.flags & UNIT_PART) !== 0);
  };
  const note = (to: ts.Node, value: ts.Expression | undefined): void => {
    if (value === undefined || !ts.isIdentifier(to) || !isVoidValue(value)) return;
    const sym = L.checker.getSymbolAtLocation(to);
    if (sym !== undefined) found.add(sym);
  };
  const stores = new Set([ts.SyntaxKind.EqualsToken, ...(calls ? [ts.SyntaxKind.QuestionQuestionEqualsToken] : [])]);
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n)) note(n.name, n.initializer);
    else if (ts.isBinaryExpression(n) && stores.has(n.operatorToken.kind)) note(n.left, n.right);
    ts.forEachChild(n, visit);
  };
  for (const sf of L.program.getSourceFiles()) if (!sf.isDeclarationFile) visit(sf);
  return found;
}

/** Whether a promise may adopt what `name` holds, or a variable it is
 * copied to. */
function isAdopted(L: Lowerer, name: ts.Identifier, seen = new Set<ts.Symbol>()): boolean {
  const sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined || seen.has(sym)) return false;
  seen.add(sym);
  const copiedOn = (p: ts.Node, at: ts.Node): boolean => {
    const to = ts.isVariableDeclaration(p) && p.initializer === at ? p.name
      : ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === at ? p.left : undefined;
    return to !== undefined && ts.isIdentifier(to) && isAdopted(L, to, seen);
  };
  // (Into a place of the given type: a field, element or union the program
  // keeps void values in for a promise, void-places.ts.)
  const kept = (n: ts.Identifier): boolean => storedInGiven(L.checker, L.typeCtx.voidPlaces, n);
  const symbolAt = (n: ts.Identifier): ts.Symbol | undefined =>
    ts.isShorthandPropertyAssignment(n.parent) ? L.checker.getShorthandAssignmentValueSymbol(n.parent) : L.checker.getSymbolAtLocation(n);
  const visit = (n: ts.Node): boolean => {
    if (ts.isIdentifier(n) && n.text === name.text && n !== name) {
      let at: ts.Node = n;
      while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
      const p = at.parent;
      if (symbolAt(n) === sym && (ts.isAwaitExpression(p) || ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === at) || copiedOn(p, at) || kept(n))) return true;
    }
    return ts.forEachChild(n, (c) => visit(c) || undefined) === true;
  };
  return visit(name.getSourceFile());
}

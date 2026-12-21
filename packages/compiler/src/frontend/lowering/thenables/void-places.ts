/* Places that hold what a `() => void` function gave (void-results.ts),
 * found before anything maps a type.
 *
 * A promise that adopts the value asks the object in it for a `then` when
 * it adopts it, so the place has to hold the object until then, and a
 * promise too: it needs the given type's arms (undefined, Promise<void>,
 * a void thenable). Two kinds of place lack them, and get them only where a
 * program needs them, so no other place changes:
 *
 *   unions   `void | Promise<void>` (and `undefined | Promise<void>`) has
 *            no arm for the object. A program that stores a void value in
 *            one, wherever it is written (an initializer, an argument, a
 *            branch of `c ? f() : p`, an element or a property of a literal),
 *            maps every such union to the given type, the slot of
 *            `void | PromiseLike<void>`.
 *   slots    a field or an element of type void (`{ r: f() }`, `[f()]`)
 *            holds the unit-only union. One a promise may adopt a value from
 *            takes the given type: the value of an `await`, a `return` or a
 *            concise arrow body is followed back through branches, the
 *            variables and parameters it was stored in and the slots it was
 *            read from, to the void fields (by name), tuple elements (by
 *            position) and array elements it may have been kept in. Fields
 *            of other names, and elements no adoption reads, keep the
 *            unit-only union, which every consumer of a void value takes.
 *
 * A variable of type void takes the given type on its own (void-vars.ts). */
import * as ts from "../../ts7/adapter.js";
import { walkPreorder } from "../../ts7/ast.js";
import { slotHoldsGiven, type VoidPlaces, type VoidSlot } from "../../types/thenable-slot.js";

const parts = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]);
const isVoid = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Void) !== 0;
const UNIT = ts.TypeFlags.Void | ts.TypeFlags.Undefined;
const hasUnit = (t: ts.Type): boolean => parts(t).some((p) => (p.flags & UNIT) !== 0);

/** `e` under parentheses, `as`, `!` and `satisfies`. */
function inner(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
}

/** The outermost of the parentheses, `as`, `!` and `satisfies` around `e`. */
function outer(e: ts.Expression): ts.Expression {
  for (let p = e.parent; ts.isParenthesizedExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || ts.isSatisfiesExpression(p); p = p.parent) e = p;
  return e;
}

/** `void | Promise<void>` or `undefined | Promise<void>`. */
export function isVoidPromiseUnion(checker: ts.TypeChecker, t: ts.Type | undefined): boolean {
  if (t === undefined || !t.isUnionType()) return false;
  let promise = false;
  for (const p of t.getTypes()) {
    if ((p.flags & UNIT) !== 0) continue;
    if (p.getSymbol()?.name !== "Promise") return false;
    const args = checker.getTypeArguments(p as ts.TypeReference);
    if (args.length !== 1 || !isVoid(args[0]!)) return false;
    promise = true;
  }
  return promise;
}

/** The type of the place the value `e` is stored in (its contextual type;
 * for `{ r }` the contextual object's `r`), or undefined. */
export function placeTypeOf(checker: ts.TypeChecker, e: ts.Expression): ts.Type | undefined {
  const p = e.parent;
  if (ts.isShorthandPropertyAssignment(p) && p.name === e) {
    const lit = checker.getContextualType(p.parent as ts.ObjectLiteralExpression);
    const prop = lit === undefined ? undefined : checker.getPropertyOfType(checker.getNonNullableType(lit), p.name.text);
    return prop === undefined ? undefined : checker.getTypeOfSymbol(prop);
  }
  return checker.getContextualType(outer(e));
}

/** Whether `n` is a value read: an expression a void value can be, not a
 * name being declared or a member's name. */
function isValueRead(n: ts.Node): n is ts.Expression {
  if (ts.isCallExpression(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) return true;
  if (!ts.isIdentifier(n)) return false;
  const p = n.parent as ts.Node & { name?: ts.Node };
  return p.name !== n || ts.isShorthandPropertyAssignment(p);
}

/** The expressions whose value a promise may adopt, as void-vars.ts counts
 * them: an await's, a return's, a concise arrow body. */
function adoptedValue(n: ts.Node): ts.Expression | undefined {
  if (ts.isAwaitExpression(n) || ts.isReturnStatement(n)) return n.expression;
  if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) return n.body;
  return undefined;
}

/** The name a literal key or member name spells, or undefined. */
function keyText(n: ts.Node | undefined): string | undefined {
  return n !== undefined && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : undefined;
}

/** The void slot of the object or array of type `of` under `key` (a tuple's
 * every position, "*", where the key is not a literal). */
function slotIn(checker: ts.TypeChecker, of: ts.Type, key: ts.Node | string | undefined): VoidSlot | undefined {
  const t = checker.getNonNullableType(of);
  const name = typeof key === "string" ? key : keyText(key);
  if (checker.isTupleType(t)) return { tuple: name ?? "*" };
  if (checker.isArrayType(t)) return "element";
  return name === undefined ? undefined : { field: name };
}

/** The type of what the read `e` reads where it is kept: a variable's or a
 * field's declared type, an array's or a tuple's element type. Not the type
 * flow narrowing gives the read: inside `if (o.r !== undefined)`
 * TypeScript reads a void field as `never`, and the field still holds what
 * the function returned. Any other expression: its own type. */
export function keptTypeOf(checker: ts.TypeChecker, e: ts.Expression): ts.Type {
  const n = inner(e);
  if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) {
    let sym = checker.getSymbolAtLocation(ts.isIdentifier(n) ? n : n.name);
    if (sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = checker.getAliasedSymbol(sym);
    if (sym !== undefined && (sym.flags & (ts.SymbolFlags.Variable | ts.SymbolFlags.Property)) !== 0) return checker.getTypeOfSymbol(sym);
  }
  if (ts.isElementAccessExpression(n)) {
    const of = checker.getNonNullableType(checker.getTypeAtLocation(n.expression));
    const tuple = checker.isTupleType(of);
    if (tuple || checker.isArrayType(of)) {
      const args = checker.getTypeArguments(of as ts.TypeReference);
      const key = keyText(n.argumentExpression);
      const at = !tuple ? args[0] : key === undefined ? undefined : args[Number(key)];
      if (at !== undefined) return at;
    }
  }
  return checker.getTypeAtLocation(n);
}

const slotKey = (s: VoidSlot): string => (s === "element" ? "[]" : "field" in s ? `.${s.field}` : `#${s.tuple}`);

/** The slot the value `at` is stored into: a literal's property or element,
 * an assignment to a member, or a `push`/`unshift` argument. */
export function storedSlotOf(checker: ts.TypeChecker, at: ts.Expression): VoidSlot | undefined {
  const p = at.parent;
  if (ts.isShorthandPropertyAssignment(p)) return p.name === at ? { field: p.name.text } : undefined;
  const e = outer(at);
  const q = e.parent;
  if (ts.isPropertyAssignment(q)) {
    const name = q.initializer === e ? keyText(q.name) : undefined;
    return name === undefined ? undefined : { field: name };
  }
  if (ts.isArrayLiteralExpression(q)) return slotIn(checker, checker.getTypeAtLocation(q), String(q.elements.indexOf(e)));
  if (ts.isBinaryExpression(q) && q.operatorToken.kind === ts.SyntaxKind.EqualsToken && q.right === e) {
    const to = inner(q.left);
    if (ts.isPropertyAccessExpression(to)) return { field: to.name.text };
    if (ts.isElementAccessExpression(to)) return slotIn(checker, checker.getTypeAtLocation(to.expression), to.argumentExpression);
  }
  if (ts.isCallExpression(q) && q.arguments.includes(e) && ts.isPropertyAccessExpression(q.expression) && (q.expression.name.text === "push" || q.expression.name.text === "unshift")) {
    return checker.isArrayType(checker.getNonNullableType(checker.getTypeAtLocation(q.expression.expression))) ? "element" : undefined;
  }
  return undefined;
}

/** The array methods that give one of the array's elements. */
const ELEMENT_METHODS = new Set(["pop", "shift", "at", "find", "findLast"]);

/** Where a value comes from: an expression, or every value stored in a slot. */
type Source = ts.Expression | { readonly slot: VoidSlot };

export function buildVoidPlaces(checker: ts.TypeChecker, files: readonly ts.SourceFile[]): VoidPlaces {
  let unions = false;
  const typeOf = (e: ts.Node): ts.Type => checker.getTypeAtLocation(e);
  const queue: Source[] = [];
  const varStores = new Map<ts.Symbol, Source[]>();
  const slotStores = new Map<string, ts.Expression[]>();
  const add = <K, V>(m: Map<K, V[]>, k: K | undefined, v: V): void => {
    if (k !== undefined) m.set(k, [...(m.get(k) ?? []), v]);
  };
  /** The bindings of `name`, each from its slot of the value it destructures. */
  const bind = (name: ts.BindingName, from: Source): void => {
    if (ts.isIdentifier(name)) return add(varStores, checker.getSymbolAtLocation(name), from);
    name.elements.forEach((el, i) => {
      if (ts.isOmittedExpression(el) || el.dotDotDotToken !== undefined) return;
      const key = ts.isObjectBindingPattern(name) ? keyText(el.propertyName ?? el.name) : String(i);
      const slot = key === undefined ? undefined : ts.isObjectBindingPattern(name) ? { field: key } : slotIn(checker, typeOf(name), key);
      if (slot !== undefined && el.name !== undefined) bind(el.name, { slot });
    });
  };
  for (const sf of files) {
    if (sf.isDeclarationFile) continue;
    walkPreorder(sf, (n) => {
      if (!isValueRead(n)) {
        const adopted = adoptedValue(n);
        if (adopted !== undefined) queue.push(adopted);
        if (ts.isVariableDeclaration(n) && n.initializer !== undefined) bind(n.name, n.initializer);
        if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer)) {
          const slot = slotIn(checker, typeOf(n.expression), undefined);
          if (slot !== undefined) n.initializer.declarations.forEach((d) => bind(d.name, { slot }));
        }
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(inner(n.left))) bind(inner(n.left) as ts.Identifier, n.right);
        if (ts.isNewExpression(n)) bindArguments(n);
        return;
      }
      // A void value stored in a `void | Promise<void>`, wherever it is written.
      const t = keptTypeOf(checker, n);
      if (!unions && parts(t).some(isVoid) && parts(t).every((p) => (p.flags & UNIT) !== 0)) unions = isVoidPromiseUnion(checker, placeTypeOf(checker, n));
      if (ts.isCallExpression(n)) bindArguments(n);
      const slot = storedSlotOf(checker, n);
      if (slot !== undefined) add(slotStores, slotKey(slot), n);
    });
  }
  /** A call's arguments, stored in the parameters of the function it calls. */
  function bindArguments(n: ts.CallExpression | ts.NewExpression): void {
    const args = n.arguments ?? [];
    if (!args.some((a) => hasUnit(typeOf(a)))) return;
    const sig = checker.getResolvedSignature(n);
    const decl = sig === undefined ? undefined : checker.signatureDeclaration(sig);
    const params = decl !== undefined && ts.isFunctionLike(decl) ? decl.parameters : undefined;
    args.forEach((a, i) => {
      const p = params?.[i];
      if (p !== undefined && p.dotDotDotToken === undefined) bind(p.name, a);
    });
  }
  // Follow each adopted value back to the slots it may have been kept in.
  const fields = new Set<string>();
  const tupleElements = new Set<string>();
  let elements = false;
  const seenVars = new Set<ts.Symbol>();
  const seenSlots = new Set<string>();
  const reach = (slot: VoidSlot): void => {
    const key = slotKey(slot);
    if (seenSlots.has(key)) return;
    seenSlots.add(key);
    if (slot === "element") elements = true;
    else if ("field" in slot) fields.add(slot.field);
    else tupleElements.add(slot.tuple);
    const any = slot !== "element" && "tuple" in slot && slot.tuple === "*";
    queue.push(...(any ? [...slotStores].filter(([k]) => k.startsWith("#")).flatMap(([, v]) => v) : slotStores.get(key) ?? []));
  };
  while (queue.length > 0) {
    const s = queue.pop()!;
    if ("slot" in s) {
      reach(s.slot);
      continue;
    }
    const e = inner(s);
    // (A branch of a void value refuses by name where it is lowered today;
    // followed all the same, so the slot is right the day it lowers.)
    if (ts.isConditionalExpression(e)) queue.push(e.whenTrue, e.whenFalse);
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) queue.push(e.left, e.right);
      if (op === ts.SyntaxKind.CommaToken || op === ts.SyntaxKind.EqualsToken) queue.push(e.right);
    }
    // (The kept type: a read narrowed to `never` still holds the value.)
    const kept = keptTypeOf(checker, e);
    if (!hasUnit(kept)) continue;
    if (ts.isIdentifier(e)) {
      const sym = ts.isShorthandPropertyAssignment(e.parent) && e.parent.name === e ? checker.getShorthandAssignmentValueSymbol(e.parent) : checker.getSymbolAtLocation(e);
      if (sym === undefined || seenVars.has(sym)) continue;
      seenVars.add(sym);
      queue.push(...(varStores.get(sym) ?? []));
      continue;
    }
    // An element an array method gives (`arr.pop()`, `arr.at(-1)`).
    if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) && ELEMENT_METHODS.has(e.expression.name.text)) {
      const slot = slotIn(checker, typeOf(e.expression.expression), undefined);
      if (slot !== undefined) reach(slot);
      continue;
    }
    // (Only a slot of type void holds the unit-only union.)
    if (!parts(kept).every(isVoid)) continue;
    const slot = ts.isPropertyAccessExpression(e) ? { field: e.name.text }
      : ts.isElementAccessExpression(e) ? slotIn(checker, typeOf(e.expression), e.argumentExpression) : undefined;
    if (slot !== undefined) reach(slot);
  }
  return { unions, fields, tupleElements, elements };
}

/** Whether the value `at` is stored into a place of the given type: a
 * `void | Promise<void>` the program maps so, or a void slot a promise may
 * adopt a value from. */
export function storedInGiven(checker: ts.TypeChecker, places: VoidPlaces | undefined, at: ts.Expression): boolean {
  if (places === undefined) return false;
  if (places.unions && isVoidPromiseUnion(checker, placeTypeOf(checker, at))) return true;
  const slot = storedSlotOf(checker, at);
  return slot !== undefined && slotHoldsGiven(places, slot) && parts(placeTypeOf(checker, at) ?? checker.getTypeAtLocation(at)).every(isVoid);
}

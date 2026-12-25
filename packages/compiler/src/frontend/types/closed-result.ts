/* WHAT A CLOSED SLOT'S RESULT KEEPS (SEMANTICS.md S173).
 *
 * One function gives the result of every call of a generic interface member,
 * and each call reads it at its own type argument. On the way a value may
 * sit in a type that lacks a field it has; read by a type that has the field
 * again, it answers `undefined`, silently. That is the one way to lose
 * something, and `keepsAll` is the one proof that a conversion does not.
 *
 * The proof goes over the two compiled types, and answers no for every pair
 * it has no rule for. A field that only the target has must be SHOWN not to
 * exist: by the syntax of what the function returns (`Given`), never by a
 * type, for a value may hold more than its type says. */
import * as ts from "../ts7/adapter.js";
import { walkPreorder } from "../ts7/ast.js";
import { typeEquals, typeKey, type IrType } from "../../ir/nodes.js";
import type { ShapeRegistry, UnionRegistry } from "./registries.js";

/** What the program's text shows of a value: every form it can have, or
 * null, nothing. A primitive is no form: it has no fields to lose. */
export type Given = readonly GivenForm[] | null;
type GivenForm =
  /** An object with these fields and no other. */
  | { readonly fields: ReadonlyMap<string, Given> }
  /** An array of these elements. */
  | { readonly elems: readonly Given[] };

/** A function whose returns are read: not async, not a generator. */
type AnyFn = ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression;

const HOLDS_NO_FIELD =
  ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
const holdsNoField = (t: ts.Type): boolean =>
  (t.isUnionType() ? t.getTypes() : [t]).every((p) => (p.flags & HOLDS_NO_FIELD) !== 0 && (p.flags & ts.TypeFlags.Any) === 0);

/** An expression with what stands around it and leaves its value alone
 * (parentheses, a cast, `!`), or null. */
function bare(e: ts.Node): ts.Expression | null {
  return ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) ? e.expression : null;
}

/** What the text of `e`, which `fn` returns or puts into what it returns,
 * shows of its value. */
function givenBy(checker: ts.TypeChecker, e: ts.Expression, fn: AnyFn): Given {
  const inner = bare(e);
  if (inner !== null) return givenBy(checker, inner, fn);
  if (ts.isConditionalExpression(e)) return either([givenBy(checker, e.whenTrue, fn), givenBy(checker, e.whenFalse, fn)]);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    return either([givenBy(checker, e.left, fn), givenBy(checker, e.right, fn)]);
  }
  if (ts.isArrayLiteralExpression(e)) {
    if (e.elements.some((x) => ts.isSpreadElement(x) || ts.isOmittedExpression(x))) return null;
    return [{ elems: e.elements.map((x) => givenBy(checker, x, fn)) }];
  }
  if (ts.isObjectLiteralExpression(e)) {
    const fields = new Map<string, Given>();
    for (const p of e.properties) {
      const n = ts.isSpreadAssignment(p) ? undefined : p.name;
      if (n === undefined || !(ts.isIdentifier(n) || ts.isStringLiteral(n))) return null;
      if (n.text === "__proto__") return null;
      fields.set(n.text, ts.isPropertyAssignment(p) ? givenBy(checker, p.initializer, fn) : null);
    }
    return [{ fields }];
  }
  if (holdsNoField(checker.getTypeAtLocation(e))) return [];
  if (ts.isIdentifier(e)) return givenByConst(checker, e, fn);
  return ts.isCallExpression(e) ? givenByCall(checker, e, fn) : null;
}

/** `const o = { ... }`, only returned and asked for its fields by name:
 * nothing else has the object, so it has the literal's fields. (What those
 * hold may have changed.) */
function givenByConst(checker: ts.TypeChecker, name: ts.Identifier, fn: AnyFn): Given {
  const symbol = checker.getSymbolAtLocation(name);
  const decl = symbol === undefined ? undefined : checker.valueDeclarationOf(symbol);
  if (decl === undefined || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name) || decl.initializer === undefined) return null;
  if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return null;
  let own = false;
  for (let p: ts.Node | undefined = decl.parent; p !== undefined && !own; p = p.parent) {
    if (ts.isFunctionLike(p) && p !== fn) return null;
    own = p === fn;
  }
  if (!own || !ts.isObjectLiteralExpression(decl.initializer)) return null;
  let kept = false;
  walkPreorder(fn, (n) => {
    if (!ts.isIdentifier(n) || n === decl.name || n.text !== name.text) return;
    const at = n.parent;
    // (The symbol at `{ o }` is the new object's property.)
    if (ts.isShorthandPropertyAssignment(at)) kept = true;
    if (checker.getSymbolAtLocation(n) !== symbol) return;
    if (ts.isPropertyAccessExpression(at) && at.expression === n) {
      // (`o.f()` hands the object to `f`.)
      if (ts.isCallExpression(at.parent) && at.parent.expression === at) kept = true;
      return;
    }
    let up: ts.Node = at;
    while (bare(up) !== null || ts.isConditionalExpression(up)) up = up.parent;
    if (!ts.isReturnStatement(up)) kept = true;
  });
  const given = kept ? null : givenBy(checker, decl.initializer, fn);
  return given?.map((f) => ("fields" in f ? { fields: new Map([...f.fields.keys()].map((k) => [k, null])) } : f)) ?? null;
}

/** A call of `fn` by its own name gives what its other returns do; the
 * `map` of an array gives what the function written there does. */
function givenByCall(checker: ts.TypeChecker, call: ts.CallExpression, fn: AnyFn): Given {
  const f = call.expression;
  if (ts.isIdentifier(f)) {
    const symbol = checker.getSymbolAtLocation(f);
    return ts.isFunctionExpression(fn) && symbol !== undefined && checker.valueDeclarationOf(symbol) === fn ? [] : null;
  }
  const arg = call.arguments[0];
  if (!ts.isPropertyAccessExpression(f) || f.name.text !== "map" || !checker.isArrayType(checker.getTypeAtLocation(f.expression))) return null;
  if (arg === undefined || !(ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) || arg.asteriskToken !== undefined) return null;
  if ((arg.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  return [{ elems: [givenByFunction(checker, arg)] }];
}

function either(all: readonly Given[]): Given {
  const forms: GivenForm[] = [];
  for (const g of all) {
    if (g === null) return null;
    forms.push(...g);
  }
  return forms;
}

/** What the text of `fn` shows of the values it returns. */
export function givenByFunction(checker: ts.TypeChecker, fn: AnyFn): Given {
  const body = fn.body;
  if (body === undefined) return null;
  if (!ts.isBlock(body)) return givenBy(checker, body, fn);
  const all: Given[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    if (ts.isReturnStatement(n) && n.expression !== undefined) all.push(givenBy(checker, n.expression, fn));
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(body, visit);
  return either(all);
}

export interface Registries {
  readonly shapes: ShapeRegistry;
  readonly unions: UnionRegistry;
}

const PRIMITIVES: ReadonlySet<IrType["kind"]> = new Set(["f64", "string", "bool", "bigint", "symbol", "undefinedT", "nullT", "void"]);
const isPrimitive = (t: IrType): boolean => PRIMITIVES.has(t.kind);
const isDynamic = (t: IrType): boolean => t.kind === "dyn" || t.kind === "jsval";

const fieldOf = (g: Given, name: string): Given =>
  g === null ? null : either(g.map((f) => ("fields" in f ? (f.fields.has(name) ? f.fields.get(name)! : []) : null)));
const elemsOf = (g: Given): Given => (g === null ? null : either(g.flatMap((f) => ("elems" in f ? f.elems : [null]))));
const elemAt = (g: Given, i: number): Given => (g === null ? null : either(g.map((f) => ("elems" in f ? (f.elems[i] ?? null) : null))));
/** Is it shown that the value has no field `name`? (Every object inherits
 * some; a compiler's own `%` slot is no field of the program's.) */
const lacks = (g: Given, name: string): boolean =>
  g !== null && !(name in Object.prototype) && !name.startsWith("%") && g.every((f) => "fields" in f && !f.fields.has(name));

/** Whether a `from` turned into a `to` keeps everything the program can read
 * of it as a `to`. Where the program names `to`, that leaves out the fields
 * only `from` has, and S125 and S128 judge the copy; where the compiler
 * chose it (`chosen`), there may be none. */
export function keepsAll(R: Registries, from: IrType, to: IrType, given: Given, chosen = false): boolean {
  const open = new Set<string>();
  // (A recursive union still being mapped has no arms yet: no answer.)
  const armsOf = (t: IrType & { kind: "union" }): readonly IrType[] => R.unions.get(t.unionId)?.arms ?? [];
  /** `asParam`: the value goes into a function's parameter, whose own type
   * says what is read of it; a dynamic one asks for no more than it had. */
  const go = (a: IrType, b: IrType, g: Given, asParam: boolean): boolean => {
    if (typeEquals(a, b)) return true;
    // Checked against the whole of `to` when the program runs.
    if (isDynamic(a)) return true;
    // Nothing is given at all, or nothing with fields.
    if (isPrimitive(a) || g?.length === 0) return true;
    if (a.kind === "union") return armsOf(a).length > 0 && armsOf(a).every((x) => go(x, b, g, asParam));
    if (isDynamic(b)) return asParam || intoDynamic(a, b, g);
    if (b.kind === "union") {
      const arms = armsOf(b);
      if (arms.some((x) => typeEquals(a, x))) return true;
      const fit = arms.filter((x) => x.kind === a.kind || isDynamic(x) || (a.kind === "record" && x.kind === "array"));
      return fit.length === 1 && go(a, fit[0]!, g, asParam);
    }
    if (a.kind === "record") {
      if (b.kind !== "record" && b.kind !== "array") return false;
      const key = `${typeKey(a)}>${typeKey(b)}>${asParam}`;
      if (g === null && open.has(key)) return true;
      if (g === null) open.add(key);
      return b.kind === "array" ? tupleIntoArray(a, b, g, asParam) : records(a, b, g, asParam);
    }
    if (a.kind === "array" && b.kind === "array") return go(a.elem, b.elem, elemsOf(g), asParam);
    if (a.kind === "set" && b.kind === "set") return a.weak === b.weak && go(a.elem, b.elem, null, asParam);
    if (a.kind === "map" && b.kind === "map") {
      return a.weak === b.weak && go(a.key, b.key, null, asParam) && go(a.value, b.value, null, asParam);
    }
    if (a.kind === "promise" && b.kind === "promise") return go(a.inner, b.inner, null, asParam);
    if (a.kind === "func" && b.kind === "func") {
      if (a.rest === true || b.rest === true || a.sole !== undefined || b.sole !== undefined) return false;
      return go(a.ret, b.ret, null, asParam) && a.params.every((p, i) => b.params[i] === undefined || go(b.params[i], p, null, !asParam));
    }
    return false;
  };
  /** A dynamic value can be read at any type later, so it must be shown that
   * the value has no more than `a` says. */
  const intoDynamic = (a: IrType, b: IrType, g: Given): boolean => {
    if (a.kind === "array") return go(a.elem, b, elemsOf(g), false);
    if (a.kind !== "record" || g === null) return false;
    const shape = R.shapes.settled(a.shapeId);
    if (shape === undefined || shape.indexValue !== undefined) return false;
    return shape.tuple === true
      ? shape.fields.every((f, i) => go(f.type, b, elemAt(g, i), false))
      : g.every((f) => "fields" in f && [...f.fields.keys()].every((k) => shape.fields.some((x) => x.name === k))) &&
          shape.fields.every((f) => go(f.type, b, fieldOf(g, f.name), false));
  };
  const tupleIntoArray = (a: IrType & { kind: "record" }, b: IrType & { kind: "array" }, g: Given, asParam: boolean): boolean => {
    const shape = R.shapes.settled(a.shapeId);
    return shape?.tuple === true && shape.fields.every((f, i) => go(f.type, b.elem, elemAt(g, i), asParam));
  };
  const records = (a: IrType & { kind: "record" }, b: IrType & { kind: "record" }, g: Given, asParam: boolean): boolean => {
    const [x, y] = [R.shapes.settled(a.shapeId), R.shapes.settled(b.shapeId)];
    if (x === undefined || y === undefined || x.tuple !== y.tuple) return false;
    if (x.tuple === true) {
      return x.fields.length === y.fields.length && y.fields.every((f, i) => go(x.fields[i]!.type, f.type, elemAt(g, i), asParam));
    }
    if (x.indexValue !== undefined || y.indexValue !== undefined) {
      if (x.indexValue === undefined || y.indexValue === undefined || x.fields.length !== y.fields.length) return false;
      if (!go(x.indexValue, y.indexValue, null, asParam)) return false;
    }
    if (chosen && !asParam && x.fields.some((f) => !y.fields.some((h) => h.name === f.name))) return false;
    return y.fields.every((f) => {
      const own = x.fields.find((h) => h.name === f.name);
      return own === undefined ? lacks(g, f.name) : go(own.type, f.type, fieldOf(g, f.name), asParam);
    });
  };
  return go(from, to, given, false);
}

/** Whether `own`, turned into `declared`, puts a dynamic value into a type
 * with fields that depends on the type parameters: there each call should
 * check the value against its own type instead. `open` is `declared` with
 * the type parameters dynamic; where the two are equal, nothing depends on
 * them. Asks what is better, not what is safe: unknown means yes. */
export function fixesDynamic(R: Registries, own: IrType, declared: IrType, open: IrType | undefined): boolean {
  const seen = new Set<string>();
  const noFields = (t: IrType): boolean =>
    isPrimitive(t) || isDynamic(t) || (t.kind === "union" && R.unions.get(t.unionId)?.arms.every(noFields) === true) || (t.kind === "array" && noFields(t.elem));
  const go = (a: IrType, b: IrType, o: IrType | undefined): boolean => {
    if (typeEquals(a, b) || noFields(b) || (o !== undefined && typeEquals(b, o))) return false;
    if (isDynamic(a)) return true;
    if (isPrimitive(a)) return false;
    const key = `${typeKey(a)}>${typeKey(b)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (a.kind === "record" && b.kind === "record") {
      const [x, y] = [R.shapes.settled(a.shapeId), R.shapes.settled(b.shapeId)];
      if (x === undefined || y === undefined) return true;
      const z = o?.kind === "record" ? R.shapes.settled(o.shapeId) : undefined;
      return x.fields.some((f) => {
        const g = y.fields.find((h) => h.name === f.name);
        return g !== undefined && go(f.type, g.type, z?.fields.find((h) => h.name === f.name)?.type);
      });
    }
    if (a.kind === "array" && b.kind === "array") return go(a.elem, b.elem, o?.kind === "array" ? o.elem : undefined);
    return holdsDynamic(a, new Set());
  };
  /** Any dynamic part, in a pair of types not looked into above. */
  const holdsDynamic = (t: IrType, had: Set<string>): boolean => {
    if (isDynamic(t)) return true;
    if (had.has(typeKey(t))) return false;
    had.add(typeKey(t));
    switch (t.kind) {
      case "array": case "set": return holdsDynamic(t.elem, had);
      case "map": return holdsDynamic(t.key, had) || holdsDynamic(t.value, had);
      case "promise": return holdsDynamic(t.inner, had);
      case "func": return holdsDynamic(t.ret, had) || t.params.some((p) => holdsDynamic(p, had));
      case "union": return R.unions.get(t.unionId)?.arms.some((x) => holdsDynamic(x, had)) !== false;
      case "record": return R.shapes.settled(t.shapeId)?.fields.some((f) => holdsDynamic(f.type, had)) !== false;
      default: return false;
    }
  };
  return go(own, declared, open);
}

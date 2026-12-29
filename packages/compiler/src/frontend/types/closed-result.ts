/* WHAT A CALL THROUGH A CLOSED SLOT MAY READ (SEMANTICS.md S173).
 *
 * One function gives the result of every call of a generic interface member,
 * and each call reads it at its own type argument. A value that sat in a type
 * without one of its fields would answer `undefined` there, silently. So a
 * call may read only
 *
 *   the very type the function gives (sameResult), or
 *   what the function's text shows: every return is an object literal, and
 *   each type the literal passes through takes all of it (ReturnedLiterals).
 *
 * The second goes by the text alone. A value the text does not spell out has
 * to go in at its own type, and is no proof that there is nothing: TypeScript
 * may have narrowed it to `undefined`, not seeing a write in a callback. */
import * as ts from "../ts7/adapter.js";
import { BOOL, F64, STRING, isUnitType, typeEquals, type IrType } from "../../ir/nodes.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import type { UnionRegistry } from "./registries.js";
import { noteContextRead } from "./remembered-types.js";

/** What the text shows of a value. */
type Shown =
  /** An object with these fields and no other. */
  | { readonly fields: ReadonlyMap<string, Shown> }
  /** An array of these elements. */
  | { readonly elems: readonly Shown[] }
  /** A primitive of this type. */
  | { readonly primitive: IrType }
  /** Only the expression's type, which may be a narrowed one. */
  | { readonly other: ts.Node };

const armsOf = (unions: UnionRegistry, t: IrType): readonly IrType[] => (t.kind === "union" ? (unions.get(t.unionId)?.arms ?? []) : [t]);

/** The mapping of a type that a closed slot's own type depends on. Without one
 * the slot is left out, or gives less, and the record it is in maps all the
 * same: an answer that a class registered later would change, so it is not
 * remembered (remembered-types.ts), as no "unmappable" is. */
export function slotPartType(t: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const mapped = mapType(t, ctx);
  if (mapped === null) noteContextRead();
  return mapped;
}

/** Is `want`, the type a call reads, the type `gives` of the function's
 * result? `chain`: the call is in an optional chain, whose type has the
 * chain's own undefined too. */
export function sameResult(unions: UnionRegistry, gives: IrType, want: IrType, chain: boolean): boolean {
  if (typeEquals(gives, want)) return true;
  if (!chain || want.kind !== "union") return false;
  const [own, read] = [armsOf(unions, gives), armsOf(unions, want).filter((t) => t.kind !== "undefinedT")];
  return own.length === read.length && read.every((t) => own.some((o) => typeEquals(o, t)));
}

/** The object literals a function returns, where it returns nothing else. */
export class ReturnedLiterals {
  private constructor(private readonly ctx: TypeMapperCtx, private readonly all: readonly Shown[]) {}

  /** Null where a return of `fn` is no object literal that spells out its
   * fields, or where its end can be reached. */
  static of(fn: ts.MethodDeclaration | ts.ArrowFunction | ts.FunctionExpression, ctx: TypeMapperCtx): ReturnedLiterals | null {
    const body = fn.body;
    if (body === undefined) return null;
    const returned: (ts.Expression | undefined)[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if (ts.isReturnStatement(n)) returned.push(n.expression);
      ts.forEachChild(n, visit);
    };
    if (!ts.isBlock(body)) returned.push(body);
    else if (leaves(body)) ts.forEachChild(body, visit);
    const all: Shown[] = [];
    for (const e of returned) {
      const literal = e === undefined ? null : unwrapped(e);
      const shown = literal !== null && ts.isObjectLiteralExpression(literal) ? objectShown(ctx.checker, literal) : null;
      if (shown === null) return null;
      all.push(shown);
    }
    return all.length === 0 ? null : new ReturnedLiterals(ctx, all);
  }

  /** Does a slot of type `t` take each of the literals whole, and does
   * nothing read of it as a `t` say more than the literal? */
  fit(t: IrType): boolean {
    return this.all.every((s) => this.fits(s, t));
  }

  /** The fields of a `t` that `fit` takes, in it and in all it holds, which
   * one of the literals does not write. */
  lacked(t: IrType): readonly { readonly type: IrType & { kind: "record" }; readonly field: string }[] {
    const lacked: { type: IrType & { kind: "record" }; field: string }[] = [];
    for (const s of this.all) this.fits(s, t, lacked);
    return lacked;
  }

  private fits(s: Shown, t: IrType, lacked: { type: IrType & { kind: "record" }; field: string }[] = []): boolean {
    const { shapes, unions } = this.ctx;
    if ("primitive" in s) return armsOf(unions, t).some((a) => typeEquals(a, s.primitive));
    if ("other" in s) {
      const own = slotPartType(this.ctx.checker.getTypeAtLocation(s.other), this.ctx);
      return own !== null && !isUnitType(own) && own.kind !== "void" && typeEquals(own, t);
    }
    const [into, ...more] = armsOf(unions, t).filter((a) => !isUnitType(a));
    if (into === undefined || more.length > 0) return false;
    if ("elems" in s) {
      if (into.kind === "array") return s.elems.every((e) => this.fits(e, into.elem, lacked));
      const tuple = into.kind === "record" ? shapes.settled(into.shapeId) : undefined;
      return tuple?.tuple === true && tuple.fields.length === s.elems.length && tuple.fields.every((f, i) => this.fits(s.elems[i]!, f.type, lacked));
    }
    const shape = into.kind === "record" ? shapes.settled(into.shapeId) : undefined;
    if (shape === undefined || shape.tuple === true || shape.indexValue !== undefined) return false;
    if ([...s.fields.keys()].some((name) => !shape.fields.some((f) => f.name === name))) return false;
    return shape.fields.every((f) => {
      const own = s.fields.get(f.name);
      if (own !== undefined) return this.fits(own, f.type, lacked);
      lacked.push({ type: into as IrType & { kind: "record" }, field: f.name });
      return this.mayLack(f);
    });
  }

  /** May an object that spells out its fields lack `f`? Every object
   * inherits some names; a compiler's own `%` slot is no field of the
   * program's. */
  private mayLack(f: { readonly name: string; readonly type: IrType }): boolean {
    if (f.name in Object.prototype || f.name.startsWith("%")) return false;
    return armsOf(this.ctx.unions, f.type).some((a) => a.kind === "undefinedT" || a.kind === "dyn" || a.kind === "jsval");
  }
}

function unwrapped(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** Does `s` surely not run to its end, by its last statement? */
function leaves(s: ts.Statement): boolean {
  if (ts.isReturnStatement(s) || ts.isThrowStatement(s)) return true;
  if (ts.isBlock(s)) return s.statements.length > 0 && leaves(s.statements.at(-1)!);
  return ts.isIfStatement(s) && s.elseStatement !== undefined && leaves(s.thenStatement) && leaves(s.elseStatement);
}

/** Null where the text does not spell out every field, or has a method or an
 * accessor. */
function objectShown(checker: ts.TypeChecker, e: ts.ObjectLiteralExpression): Shown | null {
  const fields = new Map<string, Shown>();
  for (const p of e.properties) {
    if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) return null;
    const n = p.name;
    if (!(ts.isIdentifier(n) || ts.isStringLiteral(n)) || n.text === "__proto__" || fields.has(n.text)) return null;
    const value = ts.isPropertyAssignment(p) ? valueShown(checker, p.initializer) : { other: n };
    if (value === null) return null;
    fields.set(n.text, value);
  }
  return { fields };
}

function valueShown(checker: ts.TypeChecker, value: ts.Expression): Shown | null {
  const e = unwrapped(value);
  if (ts.isObjectLiteralExpression(e)) return objectShown(checker, e);
  if (ts.isArrayLiteralExpression(e)) {
    const elems: Shown[] = [];
    for (const x of e.elements) {
      const shown = ts.isSpreadElement(x) || ts.isOmittedExpression(x) ? null : valueShown(checker, x);
      if (shown === null) return null;
      elems.push(shown);
    }
    return { elems };
  }
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) return { primitive: STRING };
  if (ts.isNumericLiteral(e)) return { primitive: F64 };
  if (e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword) return { primitive: BOOL };
  if (e.kind === ts.SyntaxKind.NullKeyword) return { primitive: { kind: "nullT" } };
  // (The global: nothing in the program declares it.)
  if (ts.isIdentifier(e) && e.text === "undefined") {
    const symbol = checker.getSymbolAtLocation(e);
    if (symbol === undefined || checker.declarationsOf(symbol).length === 0) return { primitive: { kind: "undefinedT" } };
  }
  return { other: e };
}

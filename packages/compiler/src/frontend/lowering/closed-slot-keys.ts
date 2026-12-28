/* Keys that a call through a closed slot would add to an object (SEMANTICS.md
 * S173).
 *
 * TypeScript checks such a call against the interface. The one function that
 * runs may require a key the interface does not name, where its type takes
 * undefined (`o: string | undefined`): method parameters are bivariant. Node's
 * object has no such key. Here the object enters the function's record type,
 * which has a slot for it, and an own-key listing would show it. A `?` in the
 * function's type is no matter: such a key is one only while it holds a value or
 * was written (S091). So the program is refused where something could see the key.
 *
 * WHICH VALUES LACK IT. Those whose own type does not name the key, and those
 * whose type has it with a `?`: a copy into a type that requires the key does not
 * ask whether this object has it. So an object that does have it is refused too,
 * unless its type says so, or it is a literal that stands in the argument and
 * writes the key (LITERALS below).
 *
 * WHERE THEY COME FROM. A value enters or leaves a closed slot in three ways,
 * and each is noted where every call passes:
 *
 *   conversion   the one step that turns an argument into the parameter's type
 *                (Lowerer.coerceInto, of a node that `argument` named), or the
 *                slot itself, read as a value, into another function type. What
 *                it can add follows from the two types alone, with all they hold
 *   literal      an object literal in an argument, built as the function's
 *                parameter at once, or one the function returns, built as the
 *                slot's result (exprs/object-literal.ts, where it fills in the
 *                fields the literal does not write)
 *   result       an object literal the function returns, which a call reads as
 *                a type with more fields (types/closed-result.ts lacked)
 *
 * Nothing is noted for any other call or conversion: what a cast or a plain
 * function's parameter adds is not asked about here (S125).
 *
 * WHEN IT COUNTS. Only at the end of the pass: a type met later may give the
 * field its `?`, in the function's type or in the value's. The key is seen where
 * the program prints a value of the type, lists its keys, or lets it go to where
 * that can happen (width-reach.ts), and so is that of any copy made of such a
 * value. By type, so a program can be refused whose own object is never listed. */
import * as ts from "../ts7/adapter.js";
import { type IrType, type SrcLoc, typeEquals } from "../../ir/nodes.js";
import { isCopyHelper, tkey } from "./width-copy-tables.js";
import type { Lowerer } from "./lowerer.js";
import type { WidthCx } from "./width-cx.js";
import { pairsOf } from "./width-reach.js";

/** A field of `type` that an object may not have which becomes one. */
export interface LackedKey {
  readonly type: IrType & { kind: "record" };
  readonly field: string;
  /** The shapes that name the field and that the object is made of: it has the
   * key if one of them requires it. None: it has no such key. */
  readonly from?: readonly string[];
}

/** The keys one lowering would add at its closed slots. */
export class ClosedSlotKeys {
  /** The nodes whose value is, or is in, an argument of such a call, or what
   * a closed slot's own function returns. */
  private readonly args = new Set<ts.Node>();
  private readonly noted: (LackedKey & { readonly loc: SrcLoc })[] = [];
  /** The first one the program could see. Set by judgeClosedSlotKeys. */
  seen: (LackedKey & { readonly loc: SrcLoc }) | null = null;

  get any(): boolean {
    return this.noted.length > 0;
  }

  get all(): readonly (LackedKey & { readonly loc: SrcLoc })[] {
    return this.noted;
  }

  /** `node` is an argument of a call through a closed slot (or the slot's own
   * function: a function counts for what it returns). */
  argument(node: ts.Node): void {
    this.args.add(node);
    for (const part of partsOf(node)) this.argument(part);
  }

  /** The value of `node` is converted from `from` into `to`. (A closed slot
   * read as a value takes its arguments and gives its result through this.) */
  conversion(L: Lowerer, node: ts.Node, from: IrType, to: IrType, loc: SrcLoc): void {
    if (this.args.has(node) || (from.kind === "func" && from.sole !== undefined)) this.note(addedKeys(L, from, to, valuesOf(node)), loc);
  }

  /** The object literal `node` is built as a `type`, whose `field` it does
   * not write. */
  filled(node: ts.Node, type: IrType, field: string, loc: SrcLoc): void {
    if (type.kind === "record" && this.args.has(node)) this.note([{ type, field }], loc);
  }

  note(keys: readonly LackedKey[], loc: SrcLoc): void {
    for (const k of keys) this.noted.push({ ...k, loc });
  }
}

/** The nodes one of which gives the value of `e`, or a part of it, and which
 * can be compiled for the place `e` goes to: also a property of a literal (a
 * method or a shorthand is converted as such), and what a function returns. */
function partsOf(e: ts.Node): readonly ts.Node[] {
  if (ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e) || ts.isSpreadElement(e)) return [e.expression];
  if (ts.isConditionalExpression(e)) return [e.whenTrue, e.whenFalse];
  if (ts.isBinaryExpression(e)) return [e.left, e.right];
  if (ts.isArrayLiteralExpression(e)) return e.elements;
  if (ts.isObjectLiteralExpression(e)) return e.properties;
  if (ts.isPropertyAssignment(e)) return [e.initializer];
  if (ts.isShorthandPropertyAssignment(e)) return [e.name];
  if (ts.isSpreadAssignment(e)) return [e.expression];
  return ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isMethodDeclaration(e) || ts.isGetAccessorDeclaration(e) ? returnedBy(e) : [];
}

function returnedBy(fn: ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration | ts.GetAccessorDeclaration): readonly ts.Node[] {
  if (fn.body === undefined) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out: ts.Node[] = [];
  const walk = (n: ts.Node): void => {
    if (ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n) && n.expression !== undefined) out.push(n.expression);
    ts.forEachChild(n, walk);
  };
  walk(fn.body);
  return out;
}

/* LITERALS. A literal that is converted where it stands has the type its place
 * gives it, with a `?` for a key it does write. So a conversion is followed
 * through the source too, as far as that is literals; `null` below is "not known",
 * and then the types alone decide. */
type Values = readonly ts.Expression[] | null;

/** The literals (and functions) one of which is the value of `e`. */
function valuesOf(e: ts.Node | undefined): Values {
  if (e === undefined) return null;
  if (ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e)) return valuesOf(e.expression);
  if (ts.isConditionalExpression(e)) return allOf([e.whenTrue, e.whenFalse]);
  if (e.kind === ts.SyntaxKind.NullKeyword) return [];
  return ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) || ts.isArrowFunction(e) || ts.isFunctionExpression(e) ? [e] : null;
}

function allOf(nodes: readonly (ts.Node | undefined)[]): Values {
  const all = nodes.map(valuesOf);
  return all.includes(null) ? null : all.flatMap((v) => v!);
}

const nameOf = (p: ts.ObjectLiteralElementLike): string | null =>
  p.name !== undefined && (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) ? p.name.text : null;

/** What the functions `of` return. */
function returnValues(of: Values): Values {
  return of === null ? null : allOf(of.flatMap((f) => (ts.isArrowFunction(f) || ts.isFunctionExpression(f) ? returnedBy(f) : [undefined])));
}

/** What the literals `of` hold as `name`, or as each element (null). */
function heldValues(of: Values, name: string | null): Values {
  return of === null ? null : allOf(of.flatMap((e): readonly (ts.Node | undefined)[] => {
    if (ts.isArrayLiteralExpression(e)) return e.elements.some(ts.isSpreadElement) ? [undefined] : name === null ? e.elements : [e.elements[Number(name)]];
    if (!ts.isObjectLiteralExpression(e) || e.properties.some(ts.isSpreadAssignment)) return [undefined];
    const p = e.properties.find((x) => nameOf(x) === name);
    return [p !== undefined && ts.isPropertyAssignment(p) ? p.initializer : undefined];
  }));
}

/** For each of the literals `of` that does not write `field` itself: the shapes
 * of the records it spreads. */
function spreadInto(L: Lowerer, of: readonly ts.Expression[], field: string): string[][] {
  return of.flatMap((e) => {
    if (!ts.isObjectLiteralExpression(e)) return [[]];
    if (e.properties.some((p) => nameOf(p) === field)) return [];
    return [e.properties.flatMap((p) => {
      // (A union may be undefined, or an arm without the key.)
      const t = ts.isSpreadAssignment(p) ? L.mapTypeOf(L.typeOf(p.expression)) : null;
      return t?.kind === "record" ? [t.shapeId] : [];
    })];
  });
}

/** The keys that converting a `from` into a `to` adds, in it and in all it
 * holds; `value`: what is converted, where that is known. The conversions are those of the width family (lowererb/width.ts), of
 * a union into another, and of a function's parameters and result. */
function addedKeys(L: Lowerer, from: IrType, to: IrType, value: Values): LackedKey[] {
  const out: LackedKey[] = [];
  const done = new Set<string>();
  const armsOf = (t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);
  const visit = (a: IrType, b: IrType, of: Values = null): void => {
    if (typeEquals(a, b)) return;
    const key = `${tkey(a)}=>${tkey(b)}`;
    if (done.has(key)) return;
    if (of === null) done.add(key);
    if (a.kind === "union" || b.kind === "union") {
      const into = armsOf(b);
      for (const x of armsOf(a)) {
        if (into.some((y) => typeEquals(x, y))) continue;
        for (const y of into) if (L.widthLiftPlan(x, y) !== null) visit(x, y, of);
      }
      return;
    }
    if (a.kind === "func" && b.kind === "func") {
      // (Where a parameter or the result does not convert, a call of it ends
      // the program by name, and nothing is converted. funcReturnWidthAdapter
      // converts the one result coercibleValue says no to.)
      const rest = a.restAbi === "array" ? a.params.at(-1) : undefined;
      const takes = (i: number): IrType | undefined => (rest?.kind === "array" && i >= a.params.length - 1 ? rest.elem : a.params[i]);
      const given = b.params.flatMap((p, i) => (takes(i) === undefined ? [] : [[p, takes(i)!] as const]));
      if (!given.every(([x, y]) => L.coercibleValue(x, y))) return;
      for (const [x, y] of given) visit(x, y);
      const lists = a.params.length + b.params.length === 0 && a.ret.kind === "array" && b.ret.kind === "array";
      if (b.ret.kind !== "void" && (lists || L.coercibleValue(a.ret, b.ret))) visit(a.ret, b.ret, returnValues(of));
      return;
    }
    if (b.kind === "array") {
      if (a.kind === "array") visit(a.elem, b.elem, heldValues(of, null));
      else if (a.kind === "record") for (const f of L.shapes.get(a.shapeId)?.fields ?? []) visit(f.type, b.elem);
      return;
    }
    // (A class instance that becomes a record is S125's to refuse, whatever
    // sees it: its class would show too.)
    const [has, wants] = [a, b].map((t) => (t.kind === "record" ? L.shapes.get(t.shapeId) : undefined));
    if (has === undefined || wants === undefined || b.kind !== "record") return;
    for (const { name, type } of wants.fields) {
      const own = has.fields.find((f) => f.name === name);
      if (own !== undefined) visit(own.type, type, heldValues(of, name));
      if (name.startsWith("%") || (own !== undefined && !mayHoldUndefined(L, own.type))) continue;
      if (own === undefined) out.push({ type: b, field: name });
      else for (const spread of of === null ? [[]] : spreadInto(L, of, name)) out.push({ type: b, field: name, from: [has.id, ...spread] });
    }
    if (has.indexValue && wants.indexValue) visit(has.indexValue, wants.indexValue);
  };
  visit(from, to, value);
  return out;
}

/** May a field of this type ever have a `?`? */
function mayHoldUndefined(L: Lowerer, t: IrType): boolean {
  return t.kind === "dyn" || (t.kind === "union" && L.unions.get(t.unionId)?.arms.some((a) => a.kind === "undefinedT" || a.kind === "dyn") === true);
}

/** Is the field one that a value of the shape may lack without showing it? */
function mayBeAbsent(L: Lowerer, shapeId: string, field: string): boolean {
  const f = L.shapes.get(shapeId)?.fields.find((x) => x.name === field);
  return f === undefined || f.optional === true || f.added === true;
}

/** Finds the first noted key that the finished program could see. */
export function judgeClosedSlotKeys(cx: WidthCx): void {
  const { closedSlotKeys } = cx.L;
  const left = closedSlotKeys.all.filter((k) =>
    !mayBeAbsent(cx.L, k.type.shapeId, k.field) && (k.from ?? []).every((id) => mayBeAbsent(cx.L, id, k.field)));
  if (left.length === 0) return;
  const copies = new Map<string, { from: IrType; to: IrType }>();
  for (const name of cx.byName.keys()) if (isCopyHelper(name)) pairsOf(cx, name, copies);
  const listed = (k: string): boolean => cx.reach.has(k) || cx.foldedKeys.has(k);
  /** Is a value of the type listed, or a copy of one? */
  const shown = (type: IrType): boolean => {
    const types = new Set([tkey(type)]);
    for (const k of types) {
      if (listed(k)) return true;
      for (const { from, to } of copies.values()) if (tkey(from) === k) types.add(tkey(to));
    }
    return false;
  };
  closedSlotKeys.seen = left.find((k) => shown(k.type)) ?? null;
}

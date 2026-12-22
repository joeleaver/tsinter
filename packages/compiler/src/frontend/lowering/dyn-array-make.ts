/* The producers that make HOLES in a DYNAMIC array at construction (GH
 * #214 H3, docs/design/dynamic-array-holes.md §6): `new Array(...)` and
 * `Array(...)`, the mapper-less `Array.from({ length: n })` (which makes
 * none), and the elisions of an island (`any[]`) array literal, when the
 * array they make is a dynamic one — an `any[]` or `unknown[]` slot in
 * TypeScript, or a JavaScript binding with no static element type. (The
 * `unknown[]` literal's elisions are in exprs/array-literal.ts's dynArrLit build.)
 *
 * The dynamic array keeps real holes (a null slot), so each lowers to
 * what the spec does, over the dyn paths H2 built:
 *
 *   new Array(len)      a fresh empty array whose `length` is set to len —
 *                       ArrayConstructor's one-number form. `length =`
 *                       throws V8's `RangeError: Invalid array length`
 *                       for a len that is not a valid array length, makes
 *                       every new slot a hole, and stops by name above the
 *                       dense limit (SEMANTICS.md S152).
 *   new Array(x)        any other single argument: the one-element array
 *                       [x]. An argument that may hold a number but is not
 *                       one statically (a dynamic value, `number |
 *                       undefined`, an optional parameter) is told apart
 *                       at run time, as the spec does.
 *   new Array(a, b...)  the elements, like a literal.
 *   Array.from({ length: n })
 *                       ToLength(n) undefined ELEMENTS, not holes (Array.from
 *                       Sets every index): the length is set, then every
 *                       slot filled with `undefined`.
 *
 * Typed targets (`number[]`, unions, records) keep their own lowerings and
 * S119's hole representation; these functions answer null for them. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { dynUndefinedExpr } from "./binding-types.js";
import { isJsSourceFile, locOf } from "../program.js";
import { BOOL, DYN, F64, JSVAL, STRING, VOID } from "../../ir/nodes.js";
import type { IrExpr, IrStmt, IrType, SrcLoc } from "../../ir/nodes.js";
import { litHolesOf } from "../../ir/lit-holes.js";
import { dynToNumber } from "./dyn-to-number.js";
import { flagProvableBuffer } from "./bytes-view-mark.js";

/** The dynamic representation `expr` (a `new Array`/`Array()`/`Array.from`
 * site) builds into, or null when it builds a typed array (or the lane
 * keeps no holes in a dynamic array). The contextual type decides first —
 * the annotation (`const a: unknown[] = new Array(3)`) — then the
 * expression's own type; a JavaScript site with no static element type
 * takes the checked-dynamic storage, as its binding does. */
export function dynArrayTarget(L: Lowerer, expr: ts.Expression): IrType | null {
  const ctx = L.checker.getContextualType(expr);
  const fromCtx = ctx ? L.mapTypeOf(ctx) : null;
  const own = L.mapTypeOf(L.typeOf(expr));
  const pick = fromCtx !== null && fromCtx.kind !== "jsval" && fromCtx.kind !== "dyn" ? fromCtx : (fromCtx ?? own);
  if (pick === null) return isJsSourceFile(expr.getSourceFile()) ? DYN : null;
  if (pick.kind === "dyn") return DYN;
  // An island (`any[]`) value is the same dyn payload on the one-world
  // lanes (SEMANTICS.md S014's unit-H amendment); with an engine it is not.
  if (pick.kind === "jsval") return L.sharedDynamic && !L.engine ? DYN : null;
  return null;
}

/** `new Array(...args)` / `Array(...args)` into the dynamic array `target`
 * names (dynArrayTarget). Null when an argument is a spread (the caller
 * keeps its fence). */
export function lowerDynArrayNew(L: Lowerer, site: ts.NewExpression | ts.CallExpression, target: IrType): IrExpr | null {
  const args = site.arguments ?? [];
  if (args.some(ts.isSpreadElement)) return null;
  const loc = locOf(site);
  let made: IrExpr;
  if (args.length === 1) {
    const arg = args[0]!;
    const v = L.lowerExpr(arg);
    if (v.type.kind === "f64") {
      made = withLength(L, { kind: "dynFrom", value: v, type: DYN, loc: locOf(arg) }, loc);
    } else if (mayHoldNumber(L, v.type)) {
      // Told apart at run time: a number is the length, anything else
      // the one element.
      const d = L.declareHiddenLocal("%newarr", DYN);
      const ref: IrExpr = { kind: "varRef", localId: d.id, type: DYN, loc };
      made = {
        kind: "seqExpr",
        stmts: [{ kind: "varDecl", localId: d.id, init: elementOf(L, arg, v), loc }],
        result: {
          kind: "ternary",
          cond: { kind: "dynTest", test: "number", value: ref, type: BOOL, loc },
          then: withLength(L, ref, loc),
          else_: { kind: "dynArrLit", elems: [ref], type: DYN, loc },
          type: DYN,
          loc,
        },
        type: DYN,
        loc,
      };
    } else {
      made = { kind: "dynArrLit", elems: [elementOf(L, arg, v)], type: DYN, loc };
    }
  } else {
    made = { kind: "dynArrLit", elems: args.map((a) => elementOf(L, a, L.lowerExpr(a))), type: DYN, loc };
  }
  return L.coerceToExpected(made, target);
}

/** Mapper-less `Array.from({ length: n })` into the dynamic array `target`
 * names: `n` is the length as lowered with no expectation (the caller does
 * not force it to a number) from the `length` property `prop`, so a value
 * that is not statically a number (an `any` holding "2", a JavaScript
 * string) is converted by ToNumber, as the spec's ToLength does — the real
 * ToNumber (dyn-to-number.ts: a BigInt is V8's TypeError), not Number()'s;
 * null when it cannot be a dynamic value (the caller's fence names it). ToLength clamps a negative or NaN length to 0
 * and truncates a fraction; a length past 2^32 - 1 is V8's `RangeError:
 * Invalid array length` (the array is created with it). Each slot is then
 * `undefined`, never a hole. */
export function lowerDynArrayFromLength(L: Lowerer, n: IrExpr, prop: ts.Node, target: IrType, loc: SrcLoc): IrExpr | null {
  let num: IrExpr = n;
  if (n.type.kind !== "f64") {
    const d = L.coerceToExpected(n, DYN);
    if (d.type.kind !== "dyn") return null;
    num = dynToNumber(L, d, prop, loc);
  }
  const x = L.declareHiddenLocal("%fromlen", F64);
  const xr: IrExpr = { kind: "varRef", localId: x.id, type: F64, loc };
  const len: IrExpr = {
    kind: "ternary",
    cond: { kind: "bin", op: ">", left: xr, right: { kind: "numLit", value: 0, type: F64, loc }, type: BOOL, loc },
    then: { kind: "libCall", fn: "math.trunc", args: [xr], type: F64, loc },
    else_: { kind: "numLit", value: 0, type: F64, loc },
    type: F64,
    loc,
  };
  const a = L.declareHiddenLocal("%fromarr", DYN);
  const ar: IrExpr = { kind: "varRef", localId: a.id, type: DYN, loc };
  const stmts: IrStmt[] = [
    { kind: "varDecl", localId: x.id, init: num, loc },
    { kind: "varDecl", localId: a.id, init: withLength(L, { kind: "dynFrom", value: len, type: DYN, loc }, loc), loc },
    {
      kind: "exprStmt",
      expr: { kind: "dynInvoke", recv: ar, method: "fill", calleeName: "Array.prototype.fill", args: [dynUndefinedExpr(loc)], type: DYN, loc },
      loc,
    },
  ];
  return L.coerceToExpected({ kind: "seqExpr", stmts, result: ar, type: DYN, loc }, target);
}

/** Can a value of the lowered type `t` be a number at run time without
 * being statically one (f64)? A dynamic value, a caught exception, what a
 * `() => void` function returned (thenables/void-mode.ts), or a
 * union with a number arm (`number | undefined`, an optional `n?: number`,
 * `number | string`, a numeric enum mixed with strings): the ARGUMENT of
 * `new Array(x)` is then the length or the one element by its run-time
 * value. Every other kind provably is not a number. */
export function mayHoldNumber(L: Lowerer, t: IrType, seen: Set<string> = new Set()): boolean {
  switch (t.kind) {
    case "f64":
    case "dyn":
    case "jsval":
    case "caught":
    case "voidResult":
    case "voidValue":
      return true;
    case "union": {
      if (seen.has(t.unionId)) return false;
      seen.add(t.unionId);
      return (L.unions.get(t.unionId)?.arms ?? []).some((a) => mayHoldNumber(L, a, seen));
    }
    default:
      return false;
  }
}

/** A fresh empty dynamic array whose `length` is then set to the dyn
 * number `len` (H2's `length =`: the RangeError, the holes, S152's stop). */
function withLength(L: Lowerer, len: IrExpr, loc: SrcLoc): IrExpr {
  const a = L.declareHiddenLocal("%lenarr", DYN);
  const ar: IrExpr = { kind: "varRef", localId: a.id, type: DYN, loc };
  return {
    kind: "seqExpr",
    stmts: [
      { kind: "varDecl", localId: a.id, init: { kind: "dynArrLit", elems: [], type: DYN, loc }, loc },
      {
        kind: "exprStmt",
        expr: { kind: "libCall", fn: "dyn.keySet", args: [ar, { kind: "strLit", value: "length", type: STRING, loc }, len], type: VOID, loc },
        loc,
      },
    ],
    result: ar,
    type: DYN,
    loc,
  };
}

/** One element of the elements form, converted into the dynamic array as
 * a literal's element is (exprs/array-literal.ts's dyn literal). */
function elementOf(L: Lowerer, node: ts.Expression, v: IrExpr): IrExpr {
  const d = L.coerceToExpected(v, DYN);
  if (d.type.kind !== "dyn") {
    L.unsupported("SC1101", node, `holding '${L.fmt(v.type)}' values in a dynamic array made by 'new Array'`);
  }
  return d;
}

/** Is `callee` the stdlib `Array` global (the call form `Array(...)`)? */
export function isStdlibArrayCallee(L: Lowerer, callee: ts.Expression): boolean {
  return ts.isIdentifier(callee) && callee.text === "Array" && L.isStdlibGlobal(callee, "Array");
}

/** An island (`any[]`) array literal's elements as `jsOp arrLit` takes
 * them: the present elements, and the positions of its elisions as HOLES
 * on the lanes whose dynamic array keeps them. Elsewhere an elision
 * reaches lowerExpr's syntax fence, as before. */
export function islandLitElems(L: Lowerer, elements: readonly ts.Expression[]): { args: IrExpr[]; holes?: readonly number[] } {
  const holes = litHolesOf(elements, ts.isOmittedExpression);
  const present = holes === undefined ? elements : elements.filter((el) => !ts.isOmittedExpression(el));
  const args = present.map((el) => L.jsvalIn(L.lowerExpr(el), el));
  return holes === undefined ? { args } : { args, holes };
}

/** An elision AFTER a spread in an island array literal (`[...xs, , 1]`):
 * `acc.length = acc.length + 1` — the slot is a hole, the next element
 * lands past it, and a trailing one leaves the length counting it, as the
 * literal's evaluation does in Node. */
export function islandHoleStep(acc: IrExpr, loc: SrcLoc): IrStmt {
  const one: IrExpr = { kind: "jsMarshal", value: { kind: "numLit", value: 1, type: F64, loc }, type: JSVAL, loc };
  const len: IrExpr = { kind: "jsOp", op: "getProp", name: "length", args: [acc], type: JSVAL, loc };
  return {
    kind: "exprStmt",
    expr: { kind: "jsOp", op: "setProp", name: "length", args: [acc, { kind: "jsOp", op: "add", args: [len, one], type: JSVAL, loc }], type: VOID, loc },
    loc,
  };
}

/** A literal that builds as a dynamic array (exprs/array-literal.ts's
 * lowerArrayLiteral): JavaScript's fallback for an element type with no
 * static home, or an `unknown[]` slot. Each element converts through the
 * usual boundary; an element that cannot is refused by name. Elisions are
 * HOLES on the lanes whose dynamic array keeps them (GH #214 H3);
 * elsewhere one reaches lowerExpr's syntax fence. */
export function lowerDynArrLit(L: Lowerer, expr: ts.ArrayLiteralExpression): IrExpr {
  const holes = litHolesOf(expr.elements, ts.isOmittedExpression);
  const present = holes === undefined ? expr.elements : expr.elements.filter((el) => !ts.isOmittedExpression(el));
  const elems = present.map((el): IrExpr => {
    if (ts.isSpreadElement(el)) {
      L.unsupported("SC1090", el, "spread elements in a dynamic (unknown[]) array literal");
    }
    // An element that provably makes a Buffer crosses as one (GH #138).
    const v = flagProvableBuffer(L, el, L.coerceToExpected(L.lowerExpr(el), DYN));
    if (v.type.kind !== "dyn") {
      L.unsupported("SC1101", el, `holding '${L.fmt(v.type)}' values in a dynamic (unknown[]) array literal`);
    }
    return v;
  });
  return { kind: "dynArrLit", elems, ...(holes ? { holes } : {}), type: DYN, loc: locOf(expr) };
}

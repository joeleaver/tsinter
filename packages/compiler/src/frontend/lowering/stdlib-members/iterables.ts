/* Iterable sources (Step 2B): the values `[...x]` takes from x
 * (iterableArray), `new Set(iterable)` (lowerSetFromIterable) and
 * `Array.from(iterable[, mapFn])` (lowerArrayFromIterable). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import {
  BOOL,
  DYN,
  F64,
  JSVAL,
  STRING,
  VOID,
  arrayOf,
  typeEquals,
  typeKey,
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
} from "../../../ir/nodes.js";
import { bindOnce } from "../exprs/operands.js";
import { presentIterable } from "../exprs/present.js";
import { mayHoldSlotUndef, undefinedAsAbsent } from "../exprs/undef-values.js";
import { isArrayNarrowed } from "../isarray-narrowing.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { mapPairs } from "../containers/map.js";
import { strCharsCall } from "../containers/array-from.js";
import { arrayFromUnion } from "./array-from-union.js";
import { num, ref, bin, arrLen, decl, assign, ret, exprStmt, whileLoop, internHelper } from "./shared.js";

/* ── iterables: new Set(iterable), Array.from(iterable[, mapFn]) ──────── */

/** The values `[...x]` takes from x, as an array of `elem` (or of x's own
 * element type when elem is null): a Set drains in insertion order, a
 * class iterable through its own protocol, a string by code points, a
 * typed array by element, a tuple field by field, and an array is itself
 * (`fresh` false: the caller copies where the result must be new). Null
 * for every other source. A source slot holding undefined is tested first,
 * whatever its kind: `undefIter` is V8's not-iterable TypeError text to
 * throw, or null for no values at all (`new Set(u)` is empty). */
export function iterableArray(
  L: Lowerer,
  node: ts.Expression,
  elem: IrType | null,
  loc: SrcLoc,
  undefIter: string | null,
): { arr: IrExpr; fresh: boolean } | null {
  if (ts.isSpreadElement(node)) return null;
  return iterableValues(L, L.lowerExpr(node), elem, loc, undefIter);
}

/** iterableArray over the lowered source. */
function iterableValues(
  L: Lowerer, src: IrExpr, elem: IrType | null, loc: SrcLoc, undefIter: string | null,
): { arr: IrExpr; fresh: boolean } | null {
  if (!mayHoldSlotUndef(src)) return convertIterable(L, src, elem, loc);
  let converted: { arr: IrExpr; fresh: boolean } | null = null;
  const arr = bindOnce(L, src, loc, (x) => {
    converted = convertIterable(L, x.kind === "varRef" && x.type.kind === "bytes" ? { ...x, known: true } : x, elem, loc);
    if (converted === null) return x;
    const t = converted.arr.type;
    return {
      kind: "ternary",
      cond: { kind: "isUndef", operand: x, type: BOOL, loc },
      then: undefIter !== null ? nodeThrowExpr(1, "", undefIter, t, loc) : { kind: "arrayLit", elems: [], type: t, loc },
      else_: converted.arr,
      type: t,
      loc,
    };
  });
  const c = converted as { arr: IrExpr; fresh: boolean } | null;
  return c === null ? null : { arr, fresh: c.fresh };
}

/** iterableArray's conversion of a source known to hold a value. */
function convertIterable(L: Lowerer, src: IrExpr, elem: IrType | null, loc: SrcLoc): { arr: IrExpr; fresh: boolean } | null {
  const want = (t: IrType): boolean => elem === null || typeEquals(t, elem);
  switch (src.type.kind) {
    case "set":
      if (!want(src.type.elem)) return null;
      return { arr: { kind: "setIntrinsic", method: "toArray", receiver: src, args: [], type: arrayOf(src.type.elem), loc }, fresh: true };
    case "object": {
      const drained = L.classIteratorDrainCall(src, loc, elem ?? undefined);
      if (!drained || drained.type.kind !== "array" || !want(drained.type.elem)) return null;
      return { arr: drained, fresh: true };
    }
    case "string":
      if (!want(STRING)) return null;
      return { arr: strCharsCall(L, src, loc), fresh: true };
    case "bytes":
      if (!want(F64)) return null;
      return { arr: { kind: "bytesIntrinsic", method: "toArray", receiver: src, args: [], type: arrayOf(F64), loc }, fresh: true };
    case "array": {
      if (want(src.type.elem)) return { arr: src, fresh: false };
      const w = L.widthCoerce(src, arrayOf(elem!));
      return w ? { arr: w, fresh: true } : null;
    }
    case "record": {
      const shape = L.shapes.get(src.type.shapeId);
      if (!shape?.tuple) return null;
      const fields = [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name));
      if (fields.some((f, i) => f.name !== String(i))) return null;
      const target = elem ?? fields[0]?.type ?? null;
      if (target === null) return null;
      const recT = src.type;
      const plan: ((r: IrExpr) => IrExpr)[] = [];
      for (const f of fields) {
        const get = (r: IrExpr): IrExpr => ({ kind: "recordGet", obj: r, shapeId: recT.shapeId, field: f.name, type: f.type, loc });
        if (typeEquals(f.type, target)) plan.push(get);
        else if (target.kind === "union" && f.type.kind !== "union" && L.armTag(target.unionId, f.type) >= 0) {
          const tag = L.armTag(target.unionId, f.type);
          plan.push((r) => ({ kind: "unionWrap", unionId: target.unionId, tag, value: get(r), type: target, loc }));
        } else return null;
      }
      return {
        arr: bindOnce(L, src, loc, (r) => ({ kind: "arrayLit", elems: plan.map((p) => p(r)), type: arrayOf(target), loc })),
        fresh: true,
      };
    }
    case "dyn":
    case "jsval": {
      // One world (U1b): a dynamic array of SCALARS (`Object.keys(obj)`
      // over a dynamic object) seeds through the checked conversion — a
      // scalar copy is unobservable; an element of another kind throws
      // the catchable TypeError, never a silent answer.
      if (!L.sharedDynamic || elem === null || (elem.kind !== "string" && elem.kind !== "f64" && elem.kind !== "bool")) return null;
      const d: IrExpr = src.type.kind === "jsval" ? { kind: "dynFromJsval", value: src, type: DYN, loc } : src;
      return { arr: { kind: "dynCheck", value: d, type: arrayOf(elem), loc }, fresh: true };
    }
    default:
      return null;
  }
}

/** `new Set(iterable)` beyond the array seed: any source iterableArray
 * reads, its values added in order (a source slot holding undefined is no
 * seed — `new Set(u)` is empty). Null when the source has no such form. */
export function lowerSetFromIterable(L: Lowerer, argNode: ts.Expression, setT: IrType & { kind: "set" }, loc: SrcLoc): IrExpr | null {
  const r = iterableArray(L, argNode, setT.elem, loc, null);
  if (!r) return null;
  const seed = r.fresh ? r.arr : undefinedAsAbsent(L, r.arr, { kind: "arrayLit", elems: [], type: r.arr.type, loc });
  return { kind: "setNew", seed, type: setT, loc };
}

export const NOT_ITERABLE = "undefined is not iterable (cannot read property Symbol(Symbol.iterator))";

/** The array Array.from makes of a mapper's answers: a dynamic one
 * (`any[]`) where they are dynamic. */
export const mappedType = (ret: IrType): IrType & { kind: "array" | "jsval" } => (ret.kind === "jsval" ? { kind: "jsval" } : { kind: "array", elem: ret });

/** A new empty array of such a type. */
export const emptyList = (type: IrType & { kind: "array" | "jsval" }, loc: SrcLoc): IrExpr =>
  type.kind === "array" ? { kind: "arrayLit", elems: [], type, loc } : { kind: "jsOp", op: "arrLit", args: [], type, loc };

/** `%arr.map.<n>(a, f)` (named as the HOF loop it is): Array.from's mapping
 * loop over an array or a typed array — the array iterator's walk (the
 * length and the element re-read at every step, so an element the mapper
 * appends or writes is seen, as in Node), each value and its index handed
 * to the mapper. `lift` makes a value the mapper's parameter type. Where
 * `to` is an array type there is no mapper: `%arr.map.<n>(a)` gives the
 * values lifted to its elements. */
export function fromMapHelper(
  L: Lowerer, srcT: IrType & { kind: "array" | "bytes" }, to: IrType & { kind: "func" | "array" }, loc: SrcLoc,
  lift: (value: IrExpr) => IrExpr = (value) => value,
): string {
  const outT = to.kind === "array" ? to : mappedType(to.ret);
  return internHelper(
    L,
    `arr.fromMap:${typeKey(srcT)}:${typeKey(to)}`,
    "arr.map", // width-copies.ts: a HOF loop (reads the spine, hands elements to the callback)
    [{ id: "a.0", type: srcT }, ...(to.kind === "func" ? [{ id: "f.0", type: to }] : [])],
    [{ id: "o.0", type: outT }, { id: "i.0", type: F64 }],
    outT,
    loc,
    () => {
      const a = ref("a.0", srcT, loc);
      const i = ref("i.0", F64, loc);
      const o = ref("o.0", outT, loc);
      const length: IrExpr = srcT.kind === "array" ? arrLen(a, loc) : { kind: "bytesIntrinsic", method: "length", receiver: a, args: [], type: F64, loc };
      const value = (): IrExpr => srcT.kind === "array"
        ? { kind: "arrayGet", arr: a, index: i, type: srcT.elem, loc }
        : { kind: "bytesIntrinsic", method: "get", receiver: a, args: [i], type: F64, loc };
      const answer: IrExpr = to.kind === "array"
        ? lift(value())
        : { kind: "callValue", callee: ref("f.0", to, loc), args: to.params.length === 0 ? [] : [lift(value()), i].slice(0, to.params.length), type: to.ret, loc };
      return [
        decl("o.0", emptyList(outT, loc), loc),
        decl("i.0", num(0, loc), loc),
        whileLoop(bin("<", i, length, loc), [
          exprStmt(
            outT.kind === "array"
              ? { kind: "arrIntrinsic", method: "push", receiver: o, args: [answer], type: F64, loc }
              : { kind: "jsOp", op: "callMethod", name: "push", args: [o, answer], type: JSVAL, loc },
            loc,
          ),
          assign("i.0", bin("+", i, num(1, loc), loc), loc),
        ], loc),
        ret(o, loc),
      ];
    },
  );
}

/** `Array.from(iterable)` and `Array.from(iterable, mapFn)` over the
 * sources iterableArray reads. With a mapper the source must be one the
 * mapper cannot change behind the walk, or one whose live walk the loop
 * reproduces: a string, an array (walked live, as the array iterator
 * does), or a fresh `new Set(...)`. A union of arrays and typed arrays
 * goes by the arm it holds (array-from-union.ts). Null otherwise. */
export function lowerArrayFromIterable(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  const args = call.arguments;
  if (args.length < 1 || args.length > 2 || args.some((a) => ts.isSpreadElement(a))) return null;
  const loc = locOf(call);
  const resT = L.mapTypeOf(L.typeOf(call));
  // A name an array predicate narrowed to `any[]`: the call's type says no
  // more, but the value may still be a union the program declared.
  const narrowed = L.sharedDynamic && isArrayNarrowed(L, args[0]!);
  if (resT?.kind !== "array" && !(resT?.kind === "jsval" && narrowed)) return null;
  if (args.length === 1) {
    const src = L.lowerExpr(args[0]!);
    if (src.type.kind === "union") return arrayFromUnion(L, args[0]!, src, null, resT, loc);
    if (resT.kind !== "array") return null;
    // A Map gives its `[key, value]` pairs. (Here and not in convertIterable:
    // `new Set(map)` keeps its refusal.)
    if (src.type.kind === "map") {
      return mapPairs(L, presentIterable(L, src, NOT_ITERABLE) as IrExpr & { type: IrType & { kind: "map" } }, resT.elem, loc);
    }
    const r = iterableValues(L, src, resT.elem, loc, NOT_ITERABLE);
    if (!r) return null;
    return r.fresh ? r.arr : { kind: "arrIntrinsic", method: "slice", receiver: r.arr, args: [], type: r.arr.type, loc };
  }
  let srcNode: ts.Expression = args[0]!;
  while (ts.isParenthesizedExpression(srcNode)) srcNode = srcNode.expression;
  const srcT = L.mapTypeOf(L.typeOf(srcNode));
  if (srcT?.kind === "map" && resT.kind === "array") return arrayFromMapMapped(L, call, srcNode, srcT, resT, loc);
  // (A union the checker narrowed by a guard may have no type of its own.)
  if (srcT === null || srcT.kind === "union" || (srcT.kind === "jsval" && narrowed)) return arrayFromUnion(L, srcNode, L.lowerExpr(srcNode), args[1]!, resT, loc);
  if (resT.kind !== "array") return null;
  const freshSet = ts.isNewExpression(srcNode) && srcT?.kind === "set";
  if (srcT?.kind !== "string" && srcT?.kind !== "array" && !freshSet) return null;
  const r = iterableArray(L, srcNode, null, loc, NOT_ITERABLE);
  if (!r || r.arr.type.kind !== "array") return null;
  const f = L.lowerExpr(args[1]!);
  if (f.type.kind !== "func" || f.type.params.length > 2) return null;
  if (f.type.params.length >= 1 && !typeEquals(f.type.params[0]!, r.arr.type.elem)) return null;
  if (f.type.params.length === 2 && f.type.params[1]!.kind !== "f64") return null;
  if (!typeEquals(arrayOf(f.type.ret), resT)) return null;
  const helper = fromMapHelper(L, r.arr.type, f.type, loc);
  return { kind: "call", callee: helper, args: [r.arr, f], type: resT, loc };
}

/** `Array.from(map, (entry, i) => …)` (paperclip's env-file writer): Node's
 * walk of the map's LIVE entry iterator — each entry a fresh `[key, value]`
 * array, the mapper called on it as the walk reaches it (an entry the
 * mapper deletes ahead is skipped, one it adds is visited: the forEach
 * desugar's iteration primitives), the results pushed in order. The
 * mapper's first parameter takes the `[K, V]` tuple. Null otherwise. */
function arrayFromMapMapped(L: Lowerer, call: ts.CallExpression, srcNode: ts.Expression,
  mapT: IrType & { kind: "map" }, resT: IrType & { kind: "array" }, loc: SrcLoc): IrExpr | null {
  // Node's order: the source, then the mapper
  const m = presentIterable(L, L.lowerExpr(srcNode), NOT_ITERABLE);
  if (m.type.kind !== "map") return null;
  const f = L.lowerExpr(call.arguments[1]!);
  if (f.type.kind !== "func" || f.type.params.length > 2 || f.type.rest === true) return null;
  const entT = f.type.params[0];
  if (entT !== undefined) {
    const sh = entT.kind === "record" ? L.shapes.get(entT.shapeId) : undefined;
    if (!sh?.tuple || sh.fields.length !== 2 ||
        !typeEquals(sh.fields.find((x) => x.name === "0")!.type, mapT.key) ||
        !typeEquals(sh.fields.find((x) => x.name === "1")!.type, mapT.value)) return null;
  }
  if (f.type.params.length === 2 && f.type.params[1]!.kind !== "f64") return null;
  if (!typeEquals(arrayOf(f.type.ret), resT)) return null;
  const fnT = f.type;
  const name = `%arr.fromMap.${typeKey(mapT)}.${typeKey(fnT)}`;
  if (!L.liftedFns.some((x) => x.name === name)) {
    const r = (id: string, t: IrType): IrExpr => ({ kind: "varRef", localId: id, type: t, loc });
    const num = (v: number): IrExpr => ({ kind: "numLit", value: v, type: F64, loc });
    const iter = (method: "iterCount" | "iterLive" | "iterKey" | "iterValue" | "iterEnter" | "iterExit", a: IrExpr[], type: IrType): IrExpr =>
      ({ kind: "mapIntrinsic", method, receiver: r("m.0", mapT), args: a, type, loc });
    const callArgs: IrExpr[] = [];
    if (entT !== undefined && entT.kind === "record") {
      callArgs.push({
        kind: "recordLit",
        fields: [
          { name: "0", value: iter("iterKey", [r("i.0", F64)], mapT.key) },
          { name: "1", value: iter("iterValue", [r("i.0", F64)], mapT.value) },
        ],
        type: entT,
        loc,
      });
    }
    if (fnT.params.length === 2) callArgs.push(r("n.0", F64));
    const visit: IrStmt[] = [
      { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: r("out.0", resT), args: [{ kind: "callValue", callee: r("f.0", fnT), args: callArgs, type: fnT.ret, loc }], type: F64, loc }, loc },
      { kind: "assign", localId: "n.0", value: { kind: "bin", op: "+", left: r("n.0", F64), right: num(1), type: F64, loc }, loc },
    ];
    L.liftedFns.push({
      name,
      params: [{ localId: "m.0", name: "m", type: mapT }, { localId: "f.0", name: "f", type: fnT }],
      returnType: resT,
      locals: [
        { id: "m.0", name: "m", type: mapT, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "n.0", name: "n", type: F64, mutable: true },
        { id: "out.0", name: "out", type: resT, mutable: false },
      ],
      body: [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: resT, loc }, loc },
        { kind: "varDecl", localId: "n.0", init: num(0), loc },
        { kind: "exprStmt", expr: iter("iterEnter", [], VOID), loc },
        {
          kind: "tryCatch",
          tryBody: [{
            kind: "for",
            init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
            cond: { kind: "bin", op: "<", left: r("i.0", F64), right: iter("iterCount", [], F64), type: BOOL, loc },
            update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: r("i.0", F64), right: num(1), type: F64, loc }, loc },
            body: [{ kind: "if", cond: iter("iterLive", [r("i.0", F64)], BOOL), then: visit, else_: null, loc }],
            loc,
          }],
          catchBody: null,
          catchLocalId: null,
          finallyBody: [{ kind: "exprStmt", expr: iter("iterExit", [], VOID), loc }],
          loc,
        },
        { kind: "return", value: r("out.0", resT), loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [m, f], type: resT, loc };
}

/* Array.from and the typed arrays' from: iterables, strings (by code point)
 * and `{ length }` objects. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  BYTES_ELEMS,
  bytesElemCtorName,
  DYN,
  F64,
  IrExpr,
  IrFunction,
  IrStmt,
  IrType,
  JSVAL,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  arrayOf,
  bytesOf,
  funcOf,
  isRefCounted,
  typeEquals,
} from "../../../ir/nodes.js";
import { lowerArrayFromIterable } from "../stdlib-members/iterables.js";
import { present } from "../exprs/present.js";
import { undefIterGuard } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { dynArrayTarget, lowerDynArrayFromLength } from "../dyn-array-make.js";
import { bytesCtorElem } from "./bytes-new.js";
import { isLibArrayLikeType } from "../../types/array-like.js";

/** `Uint8Array.from(src, mapfn?)` (and the other typed-array classes,
 * stdlib provenance): %TypedArray%.from collects the source's values
 * first, then maps and stores them — so the source is snapshotted (a
 * number[] or a string's code points; a typed array of the same kind
 * copies) and the mapper `(v, k) => number` runs over the snapshot,
 * each result stored with the element kind's coercion. Other sources keep
 * the fence. Null when the callee isn't a typed-array `from`. */
export function lowerTypedArrayFromCall(L: Lowerer, call: ts.CallExpression, access: ts.PropertyAccessExpression): IrExpr | null {
  if (call.questionDotToken || access.questionDotToken || access.name.text !== "from") return null;
  const elem = BYTES_ELEMS.find((e) => bytesCtorElem(L, bytesElemCtorName(e)) !== undefined &&
    L.isStdlibGlobal(access.expression, bytesElemCtorName(e)));
  if (!elem) return null;
  const ctor = bytesElemCtorName(elem);
  const type = bytesOf(elem);
  const loc = locOf(call);
  const args = call.arguments;
  if (args.length < 1 || args.length > 2 || args.some(ts.isSpreadElement)) {
    L.noLowering(`${ctor}.from with ${args.length} arguments`, call, `${ctor}.from(source) and ${ctor}.from(source, (v, k) => n) are the lowered forms`);
  }
  const srcNode = args[0]!;
  const lowered = L.lowerExpr(srcNode);
  const src = lowered.type.kind === "array" || lowered.type.kind === "bytes"
    ? present(L, lowered, { text: "undefined is not iterable (cannot read property Symbol(Symbol.iterator))" }) : lowered;
  if (args.length === 1) {
    if (src.type.kind === "array" && src.type.elem.kind === "f64") return { kind: "bytesNew", source: src, bytesKind: "Uint8Array", type, loc };
    if (typeEquals(src.type, type)) return { kind: "bytesNew", source: src, bytesKind: "Uint8Array", type, loc };
    L.noLowering(
      `${ctor}.from over '${L.fmt(src.type)}' values`,
      srcNode,
      `a number[] or a ${ctor} source is the lowered form (with a mapper, a string or any array)`,
    );
  }
  const arr: IrExpr = src.type.kind === "string" ? strCharsCall(L, src, loc)
    : src.type.kind === "array" ? { kind: "arrIntrinsic", method: "slice", receiver: src, args: [], type: src.type, loc }
    : L.noLowering(`${ctor}.from over '${L.fmt(src.type)}' values with a mapper`, srcNode, "an array or a string source is the lowered form");
  const fn = L.lowerExpr(args[1]!);
  if (fn.type.kind !== "func" || fn.type.params.length > 2 || fn.type.ret.kind !== "f64" || fn.type.rest === true ||
      (fn.type.params.length === 2 && fn.type.params[1]!.kind !== "f64")) {
    L.noLowering(`${ctor}.from with this mapper`, args[1]!, "a mapper (v, k) => number is the lowered form");
  }
  const arrT = arr.type as IrType & { kind: "array" };
  const fnT = fn.type;
  if (fnT.params.length >= 1 && !typeEquals(fnT.params[0]!, arrT.elem)) {
    L.noLowering(`${ctor}.from with a mapper over '${L.fmt(fnT.params[0]!)}' values`, args[1]!, "the mapper's first parameter takes the source's elements");
  }
  const key = `typedFrom:${elem}:${typeKey(arrT)}:${typeKey(fnT)}`;
  let helper = L.arrHofHelpers.get(key);
  if (!helper) {
    helper = `%typed.from.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, helper);
    const ref = (id: string, t: IrType): IrExpr => ({ kind: "varRef", localId: id, type: t, loc });
    const a = ref("a.0", arrT), f = ref("f.0", fnT), r = ref("r.0", type), n = ref("n.0", F64), i = ref("i.0", F64);
    const callArgs: IrExpr[] = [];
    if (fnT.params.length >= 1) callArgs.push({ kind: "arrayGet", arr: a, index: i, type: arrT.elem, loc });
    if (fnT.params.length >= 2) callArgs.push(i);
    L.liftedFns.push({
      name: helper,
      params: [{ localId: "a.0", name: "a", type: arrT }, { localId: "f.0", name: "f", type: fnT }],
      returnType: type,
      locals: [
        { id: "a.0", name: "a", type: arrT, mutable: false },
        { id: "f.0", name: "f", type: fnT, mutable: false },
        { id: "n.0", name: "n", type: F64, mutable: false },
        { id: "r.0", name: "r", type, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      ],
      body: [
        { kind: "varDecl", localId: "n.0", init: { kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc }, loc },
        { kind: "varDecl", localId: "r.0", init: { kind: "bytesNew", source: n, bytesKind: "Uint8Array", type, loc }, loc },
        {
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: { kind: "numLit", value: 0, type: F64, loc }, loc },
          cond: { kind: "bin", op: "<", left: i, right: n, type: BOOL, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i, right: { kind: "numLit", value: 1, type: F64, loc }, type: F64, loc }, loc },
          body: [{ kind: "bytesSet", arr: r, index: i, value: { kind: "callValue", callee: f, args: callArgs, type: F64, loc }, loc }],
          loc,
        },
        { kind: "return", value: r, loc },
      ],
      loc,
    });
  }
  return { kind: "call", callee: helper, args: [arr, fn], type, loc };
}

/** `Array.from({ length: n }, mapfn)` — the counted-generation idiom — on
   * THE stdlib Array global. The source must be an OBJECT LITERAL whose
   * single property is `length` (the shape the idiom always spells; the
   * ArrayLike record never exists as a value). Desugars to an interned
   * synthetic loop calling the mapper with (undefined, i) exactly like JS —
   * the first argument is the dyn undefined singleton, matching the
   * checker's own `unknown` for it — and pushing each result. The loop
   * bound is `i <= n - 1`, which IS ToLength for the finite lengths that
   * terminate (fractional lengths truncate, negative/NaN produce an empty
   * array — Node-exact). Every other Array.from shape (arrays, iterables,
   * no mapper) keeps the fence. Null when the callee isn't an
   * Array-static access. */
  export function lowerArrayFromCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibGlobal(access.expression, "Array")) return null;
    if (access.name.text !== "from") return null;
    // An `ArrayLike<T>` source (types/array-like.ts) holds an array, a
    // typed array, a string or a `{ length }` object: Node's Array.from
    // iterates the first three and indexes the last. A dynamic typed array
    // is not iterable here yet, and the array path's checked copy would
    // stop on one, so the form refuses by name.
    if (call.arguments.length >= 1 && !ts.isSpreadElement(call.arguments[0]!) &&
        isLibArrayLikeType(L.checker.getNonNullableType(L.typeOf(call.arguments[0]!)), L.typeCtx)) {
      L.unsupported(
        "SC1090",
        call.arguments[0]!,
        "Array.from over an 'ArrayLike' value (read it by index, or build a typed array with new Float32Array(xs))",
      );
    }
    // Step 2B: iterable sources, with or without a mapper (stdlib-members/iterables.ts).
    if (call.arguments.length >= 1 && !ts.isObjectLiteralExpression(call.arguments[0]!)) {
      const fromIter = lowerArrayFromIterable(L, call);
      if (fromIter) return fromIter;
    }
    const loc = locOf(call);
    const args = call.arguments;
    // MAPPER-LESS `Array.from({ length: n })` (usually with an explicit
    // type argument — the pMap results-array idiom): a length-n array of
    // ABSENT slots, filled by index before any read. Union elements with
    // an undefined arm hold the interned undefined (JS-exact); other
    // refcounted elements hold NULL and must be assigned before they are
    // read (SEMANTICS.md 46). Scalar elements have no absent value that
    // isn't a LIE on read (0 where Node says undefined) — fenced.
    if (args.length === 1 && ts.isObjectLiteralExpression(args[0]!) && args[0]!.properties.length === 1) {
      // GH #214 H3: into a dynamic array, `undefined` elements (never holes
      // — Array.from writes every index), the length taken by ToNumber.
      const dynTarget = dynArrayTarget(L, call);
      const n = lowerLengthProp(L, args[0]!.properties[0]!, dynTarget === null ? F64 : undefined);
      if (n) {
        const made = dynTarget !== null ? lowerDynArrayFromLength(L, n, args[0]!.properties[0]!, dynTarget, loc) : null;
        if (made) return made;
        if (n.type.kind !== "f64") L.badType(args[0]!, L.typeOf(args[0]!));
        const arrT = L.mapTypeOf(L.typeOf(call));
        if (arrT?.kind !== "array") L.badType(call, L.typeOf(call));
        const elem = arrT.elem;
        const absent =
          elem.kind === "union" ? L.wrappedUndefined(elem, loc) !== null : isRefCounted(elem);
        if (!absent) {
          L.noLowering(
            `mapper-less Array.from({ length: n }) with '${L.fmt(elem)}' elements`,
            call,
            "scalar slots would read 0/false/\"\" where Node reads undefined — " +
              "pass a mapper (Array.from({ length: n }, () => init)) instead",
          );
        }
        return { kind: "arrayNewLen", length: n, type: arrT, loc };
      }
    }
    // `Array.from(s)` on a STRING: the string iterator's code-point walk
    // into a fresh string[] (astral characters stay whole, where a
    // charAt/index walk would truncate the surrogate halves) — the same
    // interned helper `[...s]` lowers through.
    if (args.length === 1 && !ts.isObjectLiteralExpression(args[0]!)) {
      const src = L.lowerExpr(args[0]!);
      if (src.type.kind === "string") return strCharsCall(L, src, loc);
      // An ISLAND source (`Array.from(x)`, `x: any`): the engine's own
      // Array.from — a fresh island array (unit H: it then enters a typed
      // slot as a fresh, element-checked copy, SEMANTICS.md S115 (d)).
      if (src.type.kind === "jsval" && L.dynamic) {
        return {
          kind: "jsOp", op: "callMethod", name: "from",
          args: [{ kind: "jsOp", op: "globalGet", name: "Array", args: [], type: JSVAL, loc }, src],
          type: JSVAL, loc,
        };
      }
      L.noLowering(
        "Array.from with this argument shape",
        call,
        "Array.from({ length: n }, (v, i) => ...) and Array.from(aString) are the lowered " +
          "forms — copy arrays with [...a] and drain Map/Set iterators where they are made",
      );
    }
    const n =
      args.length === 2 && ts.isObjectLiteralExpression(args[0]!) && args[0]!.properties.length === 1
        ? lowerLengthProp(L, args[0]!.properties[0]!, F64)
        : null;
    if (!n) {
      L.noLowering(
        "Array.from with this argument shape",
        call,
        "Array.from({ length: n }, (v, i) => ...) is the lowered form — copy arrays " +
          "with [...a] and drain Map/Set iterators where they are made",
      );
    }
    if (n.type.kind !== "f64") L.badType(args[0]!, L.typeOf(args[0]!));
    const fnArg = L.lowerExpr(args[1]!);
    // The mapper may declare any prefix of (v, i): v is the checker's own
    // `unknown` (Node passes undefined there — the dyn undefined singleton
    // here), i the index. The result type must be a legal array element.
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 2 ||
      // (an island `v` on the one-world lanes: the same undefined value)
      (fnArg.type.params.length >= 1 && fnArg.type.params[0]!.kind !== "dyn" && fnArg.type.params[0]!.kind !== "jsval") ||
      (fnArg.type.params.length === 2 && fnArg.type.params[1]!.kind !== "f64")
    ) {
      L.badType(args[1]!, L.typeOf(args[1]!));
    }
    const fnT = fnArg.type as IrType & { kind: "func" };
    const fnRet = fnT.ret;
    if (fnRet.kind === "void" || fnRet.kind === "func") L.badType(call, L.typeOf(call));
    const arity = fnT.params.length;
    const v0: IrType = fnT.params[0]?.kind === "jsval" ? JSVAL : DYN;
    const key = `fromLen:${typeKey(fnRet)}:${arity}:${v0.kind}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%arr.fromLen.${L.arrHofHelpers.size}`;
      L.arrHofHelpers.set(key, helper);
      L.liftedFns.push(buildArrayFromLenFn(helper, fnRet, arity, loc, v0));
    }
    return { kind: "call", callee: helper, args: [n, fnArg], type: arrayOf(fnRet), loc };
  }

/** `Array.from(s)` / `[...s]` on a STRING: the code-point split into a
   * fresh string[], through one interned helper per module. */
  export function strCharsCall(L: Lowerer, src: IrExpr, loc: SrcLoc): IrExpr {
    const key = "strChars";
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = "%str.chars";
      L.arrHofHelpers.set(key, helper);
      L.liftedFns.push(buildStrCharsFn(helper, loc));
    }
    // Unit U (S119 (a)): a source holding undefined is not iterable —
    // Array.from and destructuring answer V8's generic text; `[...s]`
    // checks first with its own spelling.
    const guarded = src.kind === "call" && src.callee.startsWith("%undef.iter.") ? src : undefIterGuard(L, src, "undefined is not iterable (cannot read property Symbol(Symbol.iterator))", loc);
    return { kind: "call", callee: helper, args: [guarded], type: arrayOf(STRING), loc };
  }

/** The code-point split, from existing IR nodes — the string for-of
   * desugar's UTF-16 cursor as a function:
   *
   *   out = [];
   *   i = 0;
   *   while (i < s.length) { ch = cpAt(s, i); i += ch.length; out.push(ch); }
   *   return out;
   */
  function buildStrCharsFn(name: string, loc: SrcLoc): IrFunction {
    const outT = arrayOf(STRING);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const sLen = (recv: IrExpr): IrExpr => ({ kind: "strIntrinsic", method: "length", receiver: recv, args: [], type: F64, loc });
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
      { kind: "varDecl", localId: "i.0", init: { kind: "numLit", value: 0, type: F64, loc }, loc },
      {
        kind: "while",
        cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: sLen(ref("s.0", STRING)), type: BOOL, loc },
        body: [
          { kind: "varDecl", localId: "ch.0", init: { kind: "strIntrinsic", method: "cpAt", receiver: ref("s.0", STRING), args: [ref("i.0", F64)], type: STRING, loc }, loc },
          { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: ref("i.0", F64), right: sLen(ref("ch.0", STRING)), type: F64, loc }, loc },
          { kind: "exprStmt", expr: { kind: "arrIntrinsic", method: "push", receiver: ref("out.0", outT), args: [ref("ch.0", STRING)], type: F64, loc }, loc },
        ],
        loc,
      },
      { kind: "return", value: ref("out.0", outT), loc },
    ];
    return {
      name,
      params: [{ localId: "s.0", name: "s", type: STRING }],
      returnType: outT,
      locals: [
        { id: "s.0", name: "s", type: STRING, mutable: true },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
        { id: "ch.0", name: "ch", type: STRING, mutable: false },
      ],
      body,
      loc,
    };
  }

/** The lowered `length` value of the one-property source literal, or null
   * (shorthand `{ length }` counts — resolved through the shorthand VALUE
   * symbol like any object literal; spreads/accessors/computed names do
   * not). */
  function lowerLengthProp(L: Lowerer, prop: ts.ObjectLiteralElementLike, expected: IrType | undefined): IrExpr | null {
    if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === "length") {
      return L.lowerExprExpecting(prop.initializer, expected);
    }
    if (ts.isShorthandPropertyAssignment(prop) && (prop.name as ts.Identifier).text === "length") {
      return L.lowerShorthandValue(prop);
    }
    return null;
  }

/** The generation loop, from existing IR nodes:
   *
   *   out = [];
   *   for (i = 0; i <= n - 1; i++) out.push(f(undefined, i));
   *   return out;
   */
  function buildArrayFromLenFn(name: string, fnRet: IrType, arity: number, loc: SrcLoc, v0: IrType = DYN): IrFunction {
    const outT = arrayOf(fnRet);
    const fnT = funcOf([v0, F64].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const undefDyn: IrExpr = {
      kind: "dynFrom",
      value: { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc },
      type: DYN,
      loc,
    };
    const undef: IrExpr = v0.kind === "jsval" ? { kind: "jsMarshal", value: undefDyn, type: JSVAL, loc } : undefDyn;
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
      {
        kind: "for",
        init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
        cond: {
          kind: "bin",
          op: "<=",
          left: ref("i.0", F64),
          right: { kind: "bin", op: "-", left: ref("n.0", F64), right: num(1), type: F64, loc },
          type: BOOL,
          loc,
        },
        update: {
          kind: "assign",
          localId: "i.0",
          value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
          loc,
        },
        body: [
          {
            kind: "exprStmt",
            expr: {
              kind: "arrIntrinsic",
              method: "push",
              receiver: ref("out.0", outT),
              args: [
                {
                  kind: "callValue",
                  callee: ref("f.0", fnT),
                  args: [undef, ref("i.0", F64)].slice(0, arity),
                  type: fnRet,
                  loc,
                },
              ],
              type: F64,
              loc,
            },
            loc,
          },
        ],
        loc,
      },
      { kind: "return", value: ref("out.0", outT), loc },
    ];
    return {
      name,
      params: [
        { localId: "n.0", name: "n", type: F64 },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: outT,
      locals: [
        { id: "n.0", name: "n", type: F64, mutable: true },
        { id: "f.0", name: "f", type: fnT, mutable: true },
        { id: "out.0", name: "out", type: outT, mutable: false },
        { id: "i.0", name: "i", type: F64, mutable: true },
      ],
      body,
      loc,
    };
  }

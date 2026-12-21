/* The TYPED-REST pack adapter (GH #725): a function value with a typed rest
 * parameter (restAbi "array" — its last parameter is the rest array or
 * tuple) flowing into a FIXED-ARITY function slot. The slot's callers pass
 * its parameters positionally; the adapter takes them and calls the
 * function exactly as a direct call with those arguments would: leading
 * parameters bind positionally (an omitted optional one takes its absent
 * value), and every slot parameter past them is packed into one fresh rest
 * array, each element converted as a direct call's argument would be.
 *
 * The rest array's LENGTH is observable, and a func-typed slot spells one
 * completed signature (fn-value-arity.ts): a caller that omits a trailing
 * optional argument passes the absent value, exactly what a caller passing
 * `undefined` explicitly passes. For a packed position the two differ in
 * Node (`cb("hi")` packs one element, `cb("hi", undefined)` two), and the
 * adapter cannot tell them apart. So a packed slot parameter that can take
 * the absent value (an optional or undefined-armed one, or a dynamic one)
 * refuses — unless the caller is a builtin that always passes every
 * parameter (`allPassed`, containers/hof.ts). Leading parameters bind
 * positionally, where omitted and `undefined` are the same in JS too. */
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, typeEquals, typeKey } from "../../ir/nodes.js";
import { absentArg, slotTakesAbsent } from "./fn-value-arity.js";
import type { Lowerer } from "./lowerer.js";

type FuncT = IrType & { kind: "func" };

/** The index of the first slot parameter that a typed-rest `fromT` would
 * pack into its rest array and that a caller may omit (it takes the
 * absent value), or null when there is none. Such a slot cannot pack
 * exactly: see the file comment. */
export function omittablePackedParam(L: Lowerer, fromT: FuncT, toT: FuncT): number | null {
  if (fromT.restAbi !== "array" || toT.rest === true) return null;
  for (let i = fromT.params.length - 1; i < toT.params.length; i++) {
    if (slotTakesAbsent(L, toT.params[i]!)) return i;
  }
  return null;
}

/** Interned `%fn.adapt.<n>(f)` for a typed-rest `fromT` into the non-rest
 * `toT`; null when a piece cannot convert exactly (the caller's fence
 * stands): a packed slot parameter that a caller may omit (unless
 * `allPassed`: every call passes all of `toT`'s parameters), a slot
 * parameter that does not coerce into its position, a
 * missing leading parameter that cannot take the absent value, a tuple
 * rest whose arity the slot does not supply, or a result that does not
 * convert back. */
export function restPackAdapter(
  L: Lowerer,
  fromT: FuncT,
  toT: FuncT,
  loc: SrcLoc,
  allPassed: boolean,
): string | null {
  if (fromT.restAbi !== "array" || toT.rest === true) return null;
  const lead = fromT.params.length - 1;
  const restT = fromT.params[lead]!;
  // Before the intern lookup: a builtin's (allPassed) adapter of the same
  // two types must not serve a slot whose callers may omit arguments.
  if (!allPassed && omittablePackedParam(L, fromT, toT) !== null) return null;
  const key = `fnpack:${typeKey(fromT)}:${typeKey(toT)}`;
  const existing = L.retagHelpers.get(key);
  if (existing) return existing;
  const slotArg = (i: number, want: IrType): IrExpr | null => {
    if (!L.coercibleValue(toT.params[i]!, want)) return null;
    const converted = L.coerceToExpected({ kind: "varRef", localId: `a.${i}`, type: toT.params[i]!, loc }, want);
    return typeEquals(converted.type, want) ? converted : null;
  };
  const args: IrExpr[] = [];
  for (let i = 0; i < lead; i++) {
    const want = fromT.params[i]!;
    if (i >= toT.params.length) {
      if (!slotTakesAbsent(L, want)) return null;
      args.push(absentArg(L, want, loc));
      continue;
    }
    const a = slotArg(i, want);
    if (a === null) return null;
    args.push(a);
  }
  const surplus: number[] = [];
  for (let i = lead; i < toT.params.length; i++) surplus.push(i);
  if (restT.kind === "array") {
    const elems: IrExpr[] = [];
    for (const i of surplus) {
      const a = slotArg(i, restT.elem);
      if (a === null) return null;
      elems.push(a);
    }
    args.push({ kind: "arrayLit", elems, type: restT, loc });
  } else if (restT.kind === "record") {
    const shape = L.shapes.get(restT.shapeId);
    if (shape?.tuple !== true || shape.fields.length !== surplus.length) return null;
    const fields: { name: string; value: IrExpr }[] = [];
    for (const [k, i] of surplus.entries()) {
      const f = shape.fields.find((x) => x.name === String(k));
      if (f === undefined) return null;
      const a = slotArg(i, f.type);
      if (a === null) return null;
      fields.push({ name: f.name, value: a });
    }
    args.push({ kind: "recordLit", fields, type: restT, loc });
  } else {
    return null;
  }
  // A transparent adapter: the wrapped function runs with the adapter's
  // own receiver, as funcCoerceAdapter's does.
  const call: IrExpr = {
    kind: "callValue",
    callee: { kind: "varRef", localId: "f.0", type: fromT, loc },
    args,
    type: fromT.ret,
    keepThis: true,
    loc,
  };
  let body: IrStmt[];
  if (toT.ret.kind === "void") {
    // (In void mode, what the function returned is what the adapter gives,
    // as fn-adapters.ts marks it: thenables/void-hides.ts asks whether the
    // given union has a place for it.)
    const gives = L.typeCtx.voidMode === true && fromT.ret.kind !== "void";
    body = [
      { kind: "exprStmt", expr: call, ...(gives ? { gives } : {}), loc },
      { kind: "return", value: null, loc },
    ];
  } else {
    if (fromT.ret.kind === "void" || !L.coercibleValue(fromT.ret, toT.ret)) return null;
    const result = L.coerceToExpected(call, toT.ret);
    if (!typeEquals(result.type, toT.ret)) return null;
    body = [{ kind: "return", value: result, loc }];
  }
  const name = `%fn.adapt.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const impl = `${name}.impl`;
  L.liftedFns.push({
    name: impl,
    params: toT.params.map((t, i) => ({ localId: `a.${i}`, name: `a${i}`, type: t })),
    returnType: toT.ret,
    captures: [{ localId: "f.0", name: "f", type: fromT }],
    adapterOf: "f.0",
    locals: [
      { id: "f.0", name: "f", type: fromT, mutable: false, boxed: true },
      ...toT.params.map((t, i) => ({ id: `a.${i}`, name: `a${i}`, type: t, mutable: false })),
    ],
    body,
    loc,
  });
  L.liftedFns.push({
    name,
    params: [{ localId: "f.0", name: "f", type: fromT }],
    returnType: toT,
    locals: [{ id: "f.0", name: "f", type: fromT, mutable: false, boxed: true }],
    body: [
      {
        kind: "return",
        // The adapter function carries `adapterOf: "f.0"`, so identity sites
        // answer for the wrapped original.
        value: { kind: "closure", fnName: impl, captures: ["f.0"], type: toT, loc },
        loc,
      },
    ],
    loc,
  });
  return name;
}

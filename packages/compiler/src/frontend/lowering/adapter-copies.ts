/* GH #1055: a function whose parameter or result type differs from its
 * slot's by a COPY (`(names: (string | Kind)[]) => void` behind
 * `(names: string[]) => void`; a union of records behind a record of the
 * field they share).
 *
 * A plain call converts such a value with the width family's copy, and
 * SEMANTICS.md S125 refuses the build when the program could tell the copy
 * from the object JavaScript shares. An adapter (lowererb/fn-adapters.ts)
 * cannot refuse the build: a program that never calls the slot runs. So the
 * adapter is lowered with both bodies, `if (false) { converting } else {
 * stop }`, every pass sees both, and adapter-copy-judge.ts keeps one of
 * them once the whole program is known: the converting one only where S125
 * finds nothing that could tell, else the stop by name.
 *
 * This file is the lowering half: which conversions qualify, and the
 * converting body. */
import { type IrExpr, type IrFunction, type IrLocal, type IrStmt, type IrType, type SrcLoc, BOOL, isUnitType, shapeHasReservedFields, typeEquals, typeKey } from "../../ir/nodes.js";
import type { Lowerer } from "./lowerer.js";

type FuncT = IrType & { kind: "func" };

/** An adapter lowered with both bodies. */
export interface AdapterCopy {
  /** The adapter's function (`%fn.adapt.N.impl`) and its factory. */
  impl: string;
  factory: string;
  /** The functions first lifted for the converting body. */
  helpers: Set<string>;
}

const noted = new WeakMap<Lowerer, AdapterCopy[]>();

/** The adapters this lowering pass made with both bodies. */
export function adapterCopies(L: Lowerer): readonly AdapterCopy[] {
  return noted.get(L) ?? [];
}

/** Does `src` become `dst` by data copies alone (widthLiftPlan's record,
 * array and tuple steps, over parts that move as they are)? No class,
 * function or dynamic part converts, no check can fail, and no field is
 * completed: the object may hold one its type does not name. */
export function copyConverts(L: Lowerer, src: IrType, dst: IrType, seen: Set<string> = new Set()): boolean {
  if (typeEquals(src, dst)) return true;
  const key = `${typeKey(src)}>${typeKey(dst)}`;
  if (seen.has(key)) return true;
  seen.add(key);
  const lift = L.widthLiftPlan(src, dst);
  switch (lift?.how) {
    case "wrap":
      return true;
    case "liftWrap":
      return copyConverts(L, src, lift.arm, seen);
    case "retag":
      return L.unions.get((src as IrType & { kind: "union" }).unionId)!.arms.every((arm) =>
        isUnitType(arm) ? L.armTag((dst as IrType & { kind: "union" }).unionId, arm) >= 0 : copyConverts(L, arm, dst, seen));
    case "arr":
      return copyConverts(L, (src as IrType & { kind: "array" }).elem, (dst as IrType & { kind: "array" }).elem, seen);
    case "tupleArr":
      return L.shapes.get((src as IrType & { kind: "record" }).shapeId)!.fields.every((f) => copyConverts(L, f.type, (dst as IrType & { kind: "array" }).elem, seen));
    case "width": {
      const from = L.shapes.get((src as IrType & { kind: "record" }).shapeId)!;
      const to = L.shapes.get((dst as IrType & { kind: "record" }).shapeId)!;
      if (from.indexValue !== undefined || shapeHasReservedFields(from) || shapeHasReservedFields(to)) return false;
      return to.fields.every((tf) => {
        const ff = from.fields.find((f) => f.name === tf.name);
        return ff !== undefined && copyConverts(L, ff.type, tf.type, seen);
      });
    }
    default:
      return false;
  }
}

/** A union of records, every one of which copies into the record `dst`. */
function armsConvert(L: Lowerer, src: IrType, dst: IrType): boolean {
  if (src.kind !== "union" || dst.kind !== "record") return false;
  return L.unions.get(src.unionId)!.arms.every((arm) => arm.kind === "record" && copyConverts(L, arm, dst));
}

/** Which of the pieces an adapter's plain conversions leave over copy. */
export interface Pieces {
  /** The parameters no conversion takes, by index. */
  stuck: number[];
  /** Some parameter is only convertible by a copy. */
  copied: boolean;
  /** The result: as the plain conversions, a copy, or neither. */
  ret: "plain" | "copy" | "stuck";
}

export function adapterPieces(L: Lowerer, fromT: FuncT, toT: FuncT): Pieces {
  const out: Pieces = { stuck: [], copied: false, ret: "plain" };
  for (let i = 0; i < fromT.params.length && i < toT.params.length; i++) {
    const [src, dst] = [toT.params[i]!, fromT.params[i]!];
    if (L.coercibleValue(src, dst)) continue;
    if (copyConverts(L, src, dst)) out.copied = true;
    else out.stuck.push(i);
  }
  const givesNothing = fromT.ret.kind === "void" && (toT.ret.kind === "dyn" || toT.ret.kind === "jsval");
  if (toT.ret.kind !== "void" && !givesNothing && !L.coercibleValue(fromT.ret, toT.ret)) {
    const copies = fromT.ret.kind !== "void" && (copyConverts(L, fromT.ret, toT.ret) || armsConvert(L, fromT.ret, toT.ret));
    out.ret = copies ? "copy" : "stuck";
  }
  return out;
}

/** `value` (a pure read, for a union of records) as a `dst`. */
function returned(L: Lowerer, value: IrExpr, dst: IrType, loc: SrcLoc): IrStmt[] {
  const src = value.type;
  if (src.kind !== "union" || !armsConvert(L, src, dst)) return [{ kind: "return", value: copied(L, value, dst, loc), loc }];
  const arms = L.unions.get(src.unionId)!.arms;
  return arms.flatMap((arm, tag): IrStmt[] => {
    const ret: IrStmt = { kind: "return", value: copied(L, { kind: "unionNarrow", unionId: src.unionId, tag, value, type: arm, loc }, dst, loc), loc };
    return [{ kind: "if", cond: { kind: "unionIsTag", unionId: src.unionId, tag, negated: false, value, type: BOOL, loc }, then: [ret], else_: null, loc }];
  }).concat({ kind: "return", value: { kind: "slotUndef", type: dst, loc }, loc });
}

/** One value converted: as a plain call converts it. */
function copied(L: Lowerer, value: IrExpr, dst: IrType, loc: SrcLoc): IrExpr {
  if (L.coercibleValue(value.type, dst)) return L.coerceToExpected(value, dst);
  return L.applyWidthLift(L.widthLiftPlan(value.type, dst)!, value, dst, loc);
}

/** The adapter's body with its pieces converted by copy, `if (false) {
 * converting } else { stop }` until settled, and the local it adds.
 * `call` builds the wrapped function's call from its arguments, `given` one
 * the slot's callers do not pass, `undef` what a void result is in a slot
 * that takes any value. */
export function bothBodies(
  L: Lowerer,
  name: string,
  fromT: FuncT,
  toT: FuncT,
  pieces: { given: (i: number) => IrExpr | null; call: (args: IrExpr[]) => IrExpr; undef: IrExpr | null },
  stop: IrStmt[],
  loc: SrcLoc,
): { body: IrStmt[]; locals: IrLocal[] } {
  const before = L.liftedFns.length;
  const args = fromT.params.map((pt, i) => pieces.given(i) ?? copied(L, { kind: "varRef", localId: `a.${i}`, type: toT.params[i]!, loc }, pt, loc));
  const call = pieces.call(args);
  const locals: IrLocal[] = [];
  let wide: IrStmt[];
  if (toT.ret.kind === "void" || pieces.undef !== null) {
    wide = [{ kind: "exprStmt", expr: call, gives: true, loc }, { kind: "return", value: pieces.undef, loc }];
  } else if (armsConvert(L, fromT.ret, toT.ret)) {
    locals.push({ id: "r.0", name: "r", type: fromT.ret, mutable: false });
    wide = [{ kind: "varDecl", localId: "r.0", init: call, loc }, ...returned(L, { kind: "varRef", localId: "r.0", type: fromT.ret, loc }, toT.ret, loc)];
  } else {
    wide = returned(L, call, toT.ret, loc);
  }
  let list = noted.get(L);
  if (list === undefined) noted.set(L, (list = []));
  list.push({ impl: `${name}.impl`, factory: name, helpers: new Set(L.liftedFns.slice(before).map((f) => f.name)) });
  return { body: [{ kind: "if", cond: { kind: "boolLit", value: false, type: BOOL, loc }, then: wide, else_: stop, loc }], locals };
}

/** The two bodies of the adapter `f`, as the passes since left them. */
export function choiceOf(f: IrFunction): { wide: IrStmt[]; stop: IrStmt[] } {
  const choice = f.body.find((s): s is IrStmt & { kind: "if" } => s.kind === "if" && s.cond.kind === "boolLit" && !s.cond.value);
  if (choice === undefined || choice.else_ === null) throw new Error(`lowerer bug: ${f.name} lost its two bodies`);
  return { wide: choice.then, stop: choice.else_ };
}

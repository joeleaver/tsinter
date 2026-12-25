/* GH #1055: a function whose parameter or result type differs from its
 * slot's by a COPY (`(names: (string | Kind)[]) => void` behind
 * `(names: string[]) => void`; a union of records behind a record of the
 * field they share).
 *
 * The adapter between them (lowererb/fn-adapters.ts) is lowered with the
 * body that stops by name, and its converting body is only PLANNED here: a
 * plan is this list's entry and nothing else. No helper is made, no shape is
 * marked and no note is taken for it, so a plan that is not kept leaves the
 * program what it is without one. Once every function is lowered,
 * adapter-copy-judge.ts builds the converting bodies of the plans nothing in
 * the program could tell from JavaScript's sharing (SEMANTICS.md S125 (Q)).
 *
 * This file says which conversions qualify, and builds them. A converting
 * body's copies are functions of its own (`%fn.adapt.N.copy.K`), not the
 * width family's: the passes that read those (tuple-open-pass.ts, S125's
 * judgement) answer for plain copies, and this one is already judged. */
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, BOOL, F64, isUnitType, pureArityDrop, shapeHasReservedFields, typeEquals, typeKey } from "../../ir/nodes.js";
import { orderNoteCopy } from "./record-order/copies.js";
import type { Lowerer } from "./lowerer.js";
import { isScalar } from "./width-copy-tables.js";

type FuncT = IrType & { kind: "func" };

/** One value rebuilt by a copy, itself or inside another. */
export interface CopiedPart {
  from: IrType;
  to: IrType;
}

/** An adapter that could convert by copying. */
export interface AdapterPlan {
  /** The adapter's function (`%fn.adapt.N.impl`) and its factory. */
  impl: string;
  factory: string;
  fromT: FuncT;
  toT: FuncT;
  /** The converting body. */
  build: () => IrStmt[];
}

const planned = new WeakMap<Lowerer, AdapterPlan[]>();

/** The plans this lowering made. */
export function adapterPlans(L: Lowerer): readonly AdapterPlan[] {
  return planned.get(L) ?? [];
}

export function planAdapter(L: Lowerer, plan: AdapterPlan): void {
  const list = planned.get(L);
  if (list === undefined) planned.set(L, [plan]);
  else list.push(plan);
}

/** Does `src` become `dst` by data copies alone (widthLiftPlan's record,
 * array and tuple steps, over parts that move as they are)? No class,
 * function or dynamic part converts, no check can fail, and no field is
 * completed: the object may hold one its type does not name. A type that
 * contains itself does not: its value may, and the copy would not end.
 * `parts` takes what is copied. */
export function copyConverts(L: Lowerer, src: IrType, dst: IrType, parts: Map<string, CopiedPart> = new Map(), open: Set<string> = new Set()): boolean {
  if (typeEquals(src, dst)) return true;
  const key = `${typeKey(src)}>${typeKey(dst)}`;
  if (open.has(key)) return false;
  if (parts.has(key)) return true;
  open.add(key);
  const inner = (a: IrType, b: IrType): boolean => copyConverts(L, a, b, parts, open);
  const converts = ((): boolean => {
    const lift = L.widthLiftPlan(src, dst);
    switch (lift?.how) {
      case "wrap":
        return true;
      case "liftWrap":
        return inner(src, lift.arm);
      case "retag":
        return armsOf(L, src).every((arm) => (isUnitType(arm) ? armOf(L, dst, arm) !== null : armTarget(L, arm, dst, parts, open) !== null));
      case "arr":
        return inner((src as IrType & { kind: "array" }).elem, (dst as IrType & { kind: "array" }).elem);
      case "tupleArr":
        return L.shapes.get((src as IrType & { kind: "record" }).shapeId)!.fields.every((f) => inner(f.type, (dst as IrType & { kind: "array" }).elem));
      case "width": {
        const from = L.shapes.get((src as IrType & { kind: "record" }).shapeId)!;
        const to = L.shapes.get((dst as IrType & { kind: "record" }).shapeId)!;
        if (from.indexValue !== undefined || to.indexValue !== undefined || shapeHasReservedFields(from) || shapeHasReservedFields(to)) return false;
        return to.fields.every((tf) => {
          const ff = from.fields.find((f) => f.name === tf.name);
          return ff !== undefined && inner(ff.type, tf.type);
        });
      }
      default:
        // A union of records, every one of which copies into the record.
        return src.kind === "union" && dst.kind === "record" && armsOf(L, src).every((arm) => arm.kind === "record" && inner(arm, dst));
    }
  })();
  open.delete(key);
  if (converts && src.kind !== "union" && (dst.kind === "record" || dst.kind === "array")) parts.set(key, { from: src, to: dst });
  return converts;
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** `arm` where it is one of `dst`'s own. */
const armOf = (L: Lowerer, dst: IrType, arm: IrType): IrType | null => armsOf(L, dst).find((a) => typeEquals(a, arm)) ?? null;

/** The arm of the union `dst` a value of type `arm` lands in, or null. */
function armTarget(L: Lowerer, arm: IrType, dst: IrType, parts?: Map<string, CopiedPart>, open?: Set<string>): IrType | null {
  const own = armOf(L, dst, arm);
  if (own !== null) return own;
  const lift = L.widthLiftPlan(arm, dst);
  if (lift?.how !== "liftWrap") return null;
  return copyConverts(L, arm, lift.arm, parts, open) ? lift.arm : null;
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

const givesNothing = (fromT: FuncT, toT: FuncT): boolean => fromT.ret.kind === "void" && (toT.ret.kind === "dyn" || toT.ret.kind === "jsval");

export function adapterPieces(L: Lowerer, fromT: FuncT, toT: FuncT): Pieces {
  const out: Pieces = { stuck: [], copied: false, ret: "plain" };
  for (let i = 0; i < fromT.params.length && i < toT.params.length; i++) {
    const [src, dst] = [toT.params[i]!, fromT.params[i]!];
    if (L.coercibleValue(src, dst)) continue;
    if (copyConverts(L, src, dst)) out.copied = true;
    else out.stuck.push(i);
  }
  if (toT.ret.kind !== "void" && !givesNothing(fromT, toT) && !L.coercibleValue(fromT.ret, toT.ret)) {
    out.ret = fromT.ret.kind !== "void" && copyConverts(L, fromT.ret, toT.ret) ? "copy" : "stuck";
  }
  return out;
}

/** What a kept plan's body copies: by parameter, and in the result. Null
 * where a piece needs a conversion beyond a copy that could itself be told
 * apart, or that leaves something behind in the program. */
export function copiedParts(L: Lowerer, { fromT, toT }: AdapterPlan): { params: ReadonlyMap<number, CopiedPart[]>; ret: CopiedPart[] } | null {
  const params = new Map<number, CopiedPart[]>();
  const partsOf = (src: IrType, dst: IrType): CopiedPart[] | null => {
    if (movesAsItIs(L, src, dst)) return [];
    const parts = new Map<string, CopiedPart>();
    return copyConverts(L, src, dst, parts) ? [...parts.values()] : null;
  };
  for (let i = 0; i < fromT.params.length && i < toT.params.length; i++) {
    const parts = partsOf(toT.params[i]!, fromT.params[i]!);
    if (parts === null) return null;
    if (parts.length > 0) params.set(i, parts);
  }
  if (givesNothing(fromT, toT) || (toT.ret.kind === "void" && (fromT.ret.kind === "void" || isScalar(fromT.ret)))) return { params, ret: [] };
  if (toT.ret.kind === "void" || fromT.ret.kind === "void") return null;
  const ret = partsOf(fromT.ret, toT.ret);
  return ret === null ? null : { params, ret };
}

/** Is a `src` value the same object (or the same primitive) as a `dst`,
 * converted by a node alone? */
function movesAsItIs(L: Lowerer, src: IrType, dst: IrType): boolean {
  if (typeEquals(src, dst)) return true;
  if (src.kind === "func" && dst.kind === "func") return pureArityDrop(src, dst);
  if (src.kind === "object" && dst.kind === "object") return L.isSubclassOf(src.className, dst.className);
  return isScalar(src) && !isUnitType(src) && (dst.kind === "dyn" || (dst.kind === "union" && armOf(L, dst, src) !== null));
}

/** Builds one plan's copies: each pair of types gets one function. */
export class AdapterCopier {
  private readonly made = new Map<string, string>();

  constructor(private readonly L: Lowerer, private readonly factory: string, private readonly loc: SrcLoc) {}

  /** `value` as a `dst`: moved where it can be, else copied. */
  convert(value: IrExpr, dst: IrType): IrExpr {
    if (movesAsItIs(this.L, value.type, dst)) return this.L.coerceToExpected(value, dst);
    return { kind: "call", callee: this.copyFn(value.type, dst), args: [value], type: dst, loc: this.loc };
  }

  /** The function that copies a `src` into a `dst`. A slot of either type
   * may hold undefined (SEMANTICS.md S119), which stays undefined. */
  private copyFn(src: IrType, dst: IrType): string {
    const { L, loc } = this;
    const key = `${typeKey(src)}>${typeKey(dst)}`;
    const had = this.made.get(key);
    if (had !== undefined) return had;
    const name = `${this.factory}.copy.${this.made.size}`;
    this.made.set(key, name);
    const v: IrExpr = { kind: "varRef", localId: "v.0", type: src, loc };
    const locals = [{ id: "v.0", name: "v", type: src, mutable: false }];
    const body: IrStmt[] = [{
      kind: "if",
      cond: { kind: "isUndef", operand: v, type: BOOL, loc },
      then: [{ kind: "return", value: { kind: "slotUndef", type: dst, loc }, loc }],
      else_: null,
      loc,
    }];
    const give = (value: IrExpr): IrStmt => ({ kind: "return", value, loc });
    if (src.kind === "union") {
      armsOf(L, src).forEach((arm, tag) => {
        const isArm: IrExpr = { kind: "unionIsTag", unionId: src.unionId, tag, negated: false, value: v, type: BOOL, loc };
        const held: IrExpr = isUnitType(arm)
          ? { kind: "unitLit", unit: arm.kind === "nullT" ? "null" : "undefined", type: arm, loc }
          : { kind: "unionNarrow", unionId: src.unionId, tag, value: v, type: arm, loc };
        body.push({ kind: "if", cond: isArm, then: [give(dst.kind === "union" ? this.intoArm(held, dst) : this.convert(held, dst))], else_: null, loc });
      });
      body.push(give({ kind: "slotUndef", type: dst, loc }));
    } else if (dst.kind === "union") {
      body.push(give(this.intoArm(v, dst)));
    } else if (dst.kind === "array") {
      const out: IrExpr = { kind: "varRef", localId: "out.0", type: dst, loc };
      const push = (value: IrExpr): IrStmt => ({
        kind: "exprStmt",
        expr: { kind: "arrIntrinsic", method: "push", receiver: out, args: [this.convert(value, dst.elem)], type: F64, loc },
        loc,
      });
      locals.push({ id: "out.0", name: "out", type: dst, mutable: false });
      body.push({ kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: dst, loc }, loc });
      if (src.kind === "record") {
        for (const f of L.shapes.get(src.shapeId)!.fields) body.push(push({ kind: "recordGet", obj: v, shapeId: src.shapeId, field: f.name, type: f.type, loc }));
      } else {
        const elem = (src as IrType & { kind: "array" }).elem;
        locals.push({ id: "i.0", name: "i", type: F64, mutable: true });
        const i: IrExpr = { kind: "varRef", localId: "i.0", type: F64, loc };
        const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
        body.push({
          kind: "for",
          init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
          cond: { kind: "bin", op: "<", left: i, right: { kind: "arrIntrinsic", method: "length", receiver: v, args: [], type: F64, loc }, type: BOOL, loc },
          update: { kind: "assign", localId: "i.0", value: { kind: "bin", op: "+", left: i, right: num(1), type: F64, loc }, loc },
          body: [push({ kind: "arrayGet", arr: v, index: i, type: elem, loc })],
          loc,
        });
      }
      body.push(give(out));
    } else {
      const [from, to] = [(src as IrType & { kind: "record" }).shapeId, (dst as IrType & { kind: "record" }).shapeId];
      const lit: IrExpr = {
        kind: "recordLit",
        fields: L.shapes.get(to)!.fields.map((f) => {
          const had = L.shapes.get(from)!.fields.find((g) => g.name === f.name)!;
          return { name: f.name, value: this.convert({ kind: "recordGet", obj: v, shapeId: from, field: f.name, spreadCopy: true, type: had.type, loc }, f.type) };
        }),
        type: dst,
        loc,
      };
      body.push(give(orderNoteCopy(L, lit, to, v, from, loc))); // GH #132
    }
    L.liftedFns.push({ name, params: [{ localId: "v.0", name: "v", type: src }], returnType: dst, locals, body, loc });
    return name;
  }

  /** `value` in the arm of the union `dst` it lands in. */
  private intoArm(value: IrExpr, dst: IrType & { kind: "union" }): IrExpr {
    const arm = armTarget(this.L, value.type, dst)!;
    return { kind: "unionWrap", unionId: dst.unionId, tag: this.L.armTag(dst.unionId, arm), value: this.convert(value, arm), type: dst, loc: this.loc };
  }
}

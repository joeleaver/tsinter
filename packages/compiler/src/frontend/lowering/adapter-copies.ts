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
import { holeFenceStmt } from "./exprs/holes.js";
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
export function copyConverts(L: Lowerer, src: IrType, dst: IrType, parts: Map<string, CopiedPart> = new Map()): boolean {
  if (endless(L, src, dst)) return false;
  return L.widthPlanning.once(() => converts(L, src, dst, parts, new Set()));
}

/** The pairs that must convert for `src` to become `dst` by a copy, as far as
 * the types say it at a glance: in a union, only where one arm can be meant. */
function needed(L: Lowerer, src: IrType, dst: IrType): [IrType, IrType][] {
  if (typeEquals(src, dst)) return [];
  if (src.kind === "union" || dst.kind === "union") {
    const into = armsOf(L, dst).filter((b) => b.kind === "record" || b.kind === "array" || b.kind === "object");
    return into.length === 1 ? armsOf(L, src).filter((a) => !isScalar(a) && armOf(L, dst, a) === null).map((a) => [a, into[0]!]) : [];
  }
  if (src.kind === "array" && dst.kind === "array") return [[src.elem, dst.elem]];
  if (src.kind !== "record") return [];
  const from = L.shapes.get(src.shapeId)?.fields ?? [];
  if (dst.kind === "array") return from.map((f) => [f.type, dst.elem]);
  if (dst.kind !== "record") return [];
  return (L.shapes.get(dst.shapeId)?.fields ?? []).flatMap((t) => from.filter((f) => f.name === t.name).map((f): [IrType, IrType] => [f.type, t.type]));
}

/** Does a pair that must convert need itself? Then the answer is no
 * (`converts` would come to it again), found without asking widthLiftPlan,
 * which goes every way through types that contain one another. */
function endless(L: Lowerer, src: IrType, dst: IrType, done: Set<string> = new Set(), open: Set<string> = new Set()): boolean {
  const key = `${typeKey(src)}>${typeKey(dst)}`;
  if (open.has(key)) return true;
  if (done.has(key)) return false;
  open.add(key);
  const is = needed(L, src, dst).some(([a, b]) => endless(L, a, b, done, open));
  open.delete(key);
  done.add(key);
  return is;
}

/** `open`: the pairs being asked about. */
function converts(L: Lowerer, src: IrType, dst: IrType, parts: Map<string, CopiedPart>, open: Set<string>): boolean {
  if (typeEquals(src, dst)) return true;
  const key = `${typeKey(src)}>${typeKey(dst)}`;
  if (open.has(key)) return false;
  if (parts.has(key)) return true;
  open.add(key);
  const inner = (a: IrType, b: IrType): boolean => converts(L, a, b, parts, open);
  const does = ((): boolean => {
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
  if (does && src.kind !== "union" && (dst.kind === "record" || dst.kind === "array")) parts.set(key, { from: src, to: dst });
  return does;
}

const armsOf = (L: Lowerer, t: IrType): readonly IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? []) : [t]);

/** `arm` where it is one of `dst`'s own. */
const armOf = (L: Lowerer, dst: IrType, arm: IrType): IrType | null => armsOf(L, dst).find((a) => typeEquals(a, arm)) ?? null;

/** The arm of the union `dst` a value of type `arm` lands in, or null. */
function armTarget(L: Lowerer, arm: IrType, dst: IrType, parts: Map<string, CopiedPart> = new Map(), open: Set<string> = new Set()): IrType | null {
  const own = armOf(L, dst, arm);
  if (own !== null) return own;
  const lift = L.widthLiftPlan(arm, dst);
  if (lift?.how !== "liftWrap") return null;
  return converts(L, arm, lift.arm, parts, open) ? lift.arm : null;
}

/** How a value that is copied may be read (source-reads.ts): an array whose
 * elements move as they are, or a record by its fields, each with what is
 * copied inside it, or null where the field moves as it is. */
export type Copied = { kind: "array" } | { kind: "record"; fields: ReadonlyMap<string, Copied | null> };

type Answer = Copied | null | "other";

/** What copiedOf has worked out for one question: each pair of types, and
 * each two parts merged, once, so that a part two fields lead to is one
 * object. (Nothing writes to a `Copied`.) */
interface Known {
  /** What is copied anywhere in it (copyConverts's `parts`). */
  parts: Map<string, CopiedPart>;
  of: Map<string, Answer>;
  both: Map<Copied, Map<Copied, Copied | "other">>;
}

/** What is copied of a `src` that becomes a `dst`: null when it moves as it
 * is, and "other" for what source-reads.ts does not follow (an array of
 * copies, a union with an array beside a record). Only asked of types that
 * convert. */
export function copiedOf(L: Lowerer, src: IrType, dst: IrType): Answer {
  const parts = new Map<string, CopiedPart>();
  if (!copyConverts(L, src, dst, parts)) return "other";
  return L.widthPlanning.once(() => partOf(L, src, dst, { parts, of: new Map(), both: new Map() }));
}

/** copiedOf for a pair that converts, and with it every pair inside, each
 * worked out once. None is asked about while it is worked out: a type that
 * contains itself does not convert. */
function partOf(L: Lowerer, src: IrType, dst: IrType, known: Known): Answer {
  const key = `${typeKey(src)}>${typeKey(dst)}`;
  let part = known.of.get(key);
  if (part === undefined) known.of.set(key, (part = workOutPart(L, src, dst, known)));
  return part;
}

function workOutPart(L: Lowerer, src: IrType, dst: IrType, known: Known): Answer {
  if (armsOf(L, src).every((arm) => isUnitType(arm) || armOf(L, dst, arm) !== null)) return null;
  if (src.kind === "union") {
    let all: Copied | null = null;
    for (const arm of armsOf(L, src)) {
      if (isUnitType(arm)) continue;
      const to = dst.kind === "union" ? armTarget(L, arm, dst, known.parts) : dst;
      const one = to === null ? "other" : partOf(L, arm, to, known);
      if (one === null || one === "other" || (all !== null && all.kind !== one.kind)) return "other";
      const both: Copied | "other" = all === null ? one : bothOf(all, one, known);
      if (both === "other") return both;
      all = both;
    }
    return all ?? "other";
  }
  if (dst.kind === "union") {
    const to = armTarget(L, src, dst, known.parts);
    return to === null ? "other" : partOf(L, src, to, known);
  }
  if (dst.kind === "array") {
    const elems = src.kind === "array" ? [src.elem] : L.shapes.get((src as IrType & { kind: "record" }).shapeId)!.fields.map((f) => f.type);
    return elems.every((e) => partOf(L, e, dst.elem, known) === null) ? { kind: "array" } : "other";
  }
  if (src.kind !== "record" || dst.kind !== "record") return "other";
  const from = L.shapes.get(src.shapeId)!;
  const fields = new Map<string, Copied | null>();
  for (const f of L.shapes.get(dst.shapeId)!.fields) {
    const one = partOf(L, from.fields.find((g) => g.name === f.name)!.type, f.type, known);
    if (one === "other") return one;
    fields.set(f.name, one);
  }
  return { kind: "record", fields };
}

/** What may be copied where either of two values of one type stands. */
function bothOf(a: Copied, b: Copied, known: Known): Copied | "other" {
  if (a === b || a.kind === "array" || b.kind === "array") return a;
  let had = known.both.get(a);
  if (had === undefined) known.both.set(a, (had = new Map()));
  let both = had.get(b);
  if (both === undefined) had.set(b, (both = mergeFields(a.fields, b.fields, known)));
  return both;
}

function mergeFields(a: ReadonlyMap<string, Copied | null>, b: ReadonlyMap<string, Copied | null>, known: Known): Copied | "other" {
  const fields = new Map<string, Copied | null>();
  for (const [name, x] of a) {
    const y = b.get(name) ?? null;
    if (x !== null && y !== null && x.kind !== y.kind) return "other";
    const one = x === null ? y : y === null ? x : bothOf(x, y, known);
    if (one === "other") return one;
    fields.set(name, one);
  }
  return { kind: "record", fields };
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
  /** What is known to convert (copyConverts's `parts`). */
  private readonly parts = new Map<string, CopiedPart>();

  constructor(private readonly L: Lowerer, private readonly factory: string, private readonly loc: SrcLoc) {}

  /** `value` as a `dst`: moved where it can be, else copied. */
  convert(value: IrExpr, dst: IrType): IrExpr {
    if (movesAsItIs(this.L, value.type, dst)) return this.L.coerceToExpected(value, dst);
    const callee = this.L.widthPlanning.once(() => this.copyFn(value.type, dst));
    return { kind: "call", callee, args: [value], type: dst, loc: this.loc };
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
        // A loop over the original would skip a hole; the copy has none.
        body.push(holeFenceStmt(v, "a copy for a method's argument or result", loc));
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
      // (Its own-key order is no matter: nothing lists a copy.)
      body.push(give(lit));
    }
    L.liftedFns.push({ name, params: [{ localId: "v.0", name: "v", type: src }], returnType: dst, locals, body, loc });
    return name;
  }

  /** `value` in the arm of the union `dst` it lands in. */
  private intoArm(value: IrExpr, dst: IrType & { kind: "union" }): IrExpr {
    const arm = armTarget(this.L, value.type, dst, this.parts)!;
    return { kind: "unionWrap", unionId: dst.unionId, tag: this.L.armTag(dst.unionId, arm), value: this.convert(value, arm), type: dst, loc: this.loc };
  }
}

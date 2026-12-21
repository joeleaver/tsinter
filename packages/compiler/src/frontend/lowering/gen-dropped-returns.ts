/* GH #677: a generator whose return channel carries no value (VOID) can
 * still `return v` — `Generator<number>` is Generator<number, any, any>,
 * whose defaulted TReturn has no channel representation beside a concrete
 * yield channel (genChannels), and a `return anyValue` passes tsc under a
 * void TReturn. The value is CARRIED per object, not per type:
 *
 * - The body parks it on its own generator object as it returns (the
 *   `return` statement's `park`, written by the backend into the
 *   generator's `retPark` slot, which a VOID channel never uses for
 *   anything else): the value itself when the result record's value type
 *   has an arm for it (`return 7` beside number yields) or it is dynamic,
 *   else the "self" mark. A union value some of whose arms fit decides
 *   by its run-time arm (parkByArm): `return s` with `s: string | null`
 *   beside string yields parks the string, or the mark for null. Every other `return` of that body clears the
 *   slot, so the last `return` that ran decides — a `finally`'s `return;`
 *   overrides, as in Node.
 * - for-of, spread, `yield*` and the dynamic walks never look at the
 *   slot: they drop a done result's value, as Node's do.
 * - A `.next()`, `.return()` or `.throw()` the program wrote answers a
 *   resume that finishes the generator with the parked value
 *   (genResume `dropRead`): a typed value as it is, a dynamic one checked
 *   into the value type (S009's checked boundary, SC1100 when it does not
 *   fit), and the "self" mark stops by name (SC1071) — the one value
 *   with no representation in the record.
 *
 * A generator value only flows into a slot of its own IR type (there is no
 * generator coercion), so a resume on a type none of whose bodies parks
 * can never see a parked value: finishDroppedReturns drops its
 * `dropRead`, and such programs pay nothing. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, isUnitType, typeEquals, typeKey, BOOL, DYN, VOID } from "../../ir/nodes.js";
import { genResultRecord } from "../types/generators.js";
import { unitEffects } from "./unit-values.js";

type GenType = IrType & { kind: "generator" };
type ReturnStmt = IrStmt & { kind: "return" };

/** Does `return e` in a generator body return a value its VOID return
 * channel cannot carry? (A value undefined by type is what the done
 * result holds anyway.) */
export function dropsGeneratorReturnValue(L: Lowerer, stmt: ts.ReturnStatement & { expression: ts.Expression }): boolean {
  if (!L.ctx.generator || L.ctx.returnType.kind !== "void") return false;
  const UNDEFINED_BY_TYPE = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
  return (L.typeOf(stmt.expression).flags & UNDEFINED_BY_TYPE) === 0;
}

/** The value type of the result record of a generator with these
 * channels and a VOID return channel. */
export function droppedValueType(L: Lowerer, yieldT: IrType): IrType {
  const rec = genResultRecord(yieldT, VOID, L.shapes, L.unions);
  if (!rec) throw new Error("lowerer bug: a mapped generator without a result record");
  return L.shapes.get(rec.shapeId)!.fields.find((f) => f.name === "value")!.type;
}

/** The arms of the record's value union (empty when it is none). */
function valueArms(L: Lowerer, valueT: IrType): readonly IrType[] {
  return valueT.kind === "union" ? (L.unions.get(valueT.unionId)?.arms ?? []) : [];
}

/** How a value of the (non-union) type `a` takes an arm of the record's
 * value union: its own arm as it is, else the one class arm it upcasts
 * into (SEMANTICS.md S163: a `Derived` beside `Base` yields is a `Base`,
 * the same object; the upcast is a pointer reinterpret, no copy) — or
 * null when it has none (or several: ambiguous, as for coerceToExpected's
 * liftWrap). A record with fields beyond a record arm's takes none: the
 * arm holds it only as a width COPY, which a generator's channel refuses
 * by name for a yielded value (S125) — parked, it would refuse programs
 * that never read it, so it keeps the mark and stops only where read. A
 * unit takes only its own arm. */
function armFor(L: Lowerer, valueT: IrType, a: IrType): ((v: IrExpr) => IrExpr) | null {
  const arms = valueArms(L, valueT);
  if (arms.some((b) => typeEquals(a, b))) return (v) => v;
  if (isUnitType(a)) return null;
  const lifts = arms.flatMap((b) => {
    if (isUnitType(b)) return [];
    const lift = L.widthLiftPlan(a, b);
    return lift?.how === "upcast" ? [{ b, lift }] : [];
  });
  if (lifts.length !== 1) return null;
  const { b, lift } = lifts[0]!;
  return (v) => L.applyWidthLift(lift, v, b, v.loc);
}

/** Which values of type `t` take an arm of the record's value union
 * (armFor): "all" (or `t` is dyn), "some" (a union with arms of both
 * kinds) or "none". */
function fit(L: Lowerer, valueT: IrType, t: IrType): "all" | "some" | "none" {
  if (t.kind === "dyn") return "all";
  const has = (a: IrType): boolean => armFor(L, valueT, a) !== null;
  if (t.kind !== "union") return has(t) ? "all" : "none";
  const own = L.unions.get(t.unionId)?.arms ?? [];
  return own.every(has) ? "all" : own.some(has) ? "some" : "none";
}

/** S163 is about the VALUE: for a union `t` some of whose arms take an
 * arm of the record's value union and some not (`string | null` beside
 * string yields, `null | undefined`), the returns that test the value's
 * run-time arm and park the value on an arm that fits, else the "self"
 * mark. */
function parkByArm(L: Lowerer, valueT: IrType, t: IrType & { kind: "union" }, read: () => IrExpr, loc: SrcLoc): IrStmt[] {
  const unionId = t.unionId;
  const out: IrStmt[] = [];
  (L.unions.get(unionId)?.arms ?? []).forEach((a, tag) => {
    const into = armFor(L, valueT, a);
    if (into === null) return;
    // A unit arm parks its unit (V's own unit arm; nothing to read).
    const value: IrExpr = isUnitType(a)
      ? { kind: "unitLit", unit: a.kind === "nullT" ? "null" : "undefined", type: a, loc }
      : into({ kind: "unionNarrow", unionId, tag, value: read(), type: a, loc });
    out.push({
      kind: "if",
      cond: { kind: "unionIsTag", unionId, tag, negated: false, value: read(), type: BOOL, loc },
      then: [{ kind: "return", value: null, park: value, loc }],
      else_: null,
      loc,
    });
  });
  out.push({ kind: "return", value: null, park: "self", loc });
  return out;
}

/** `return e` whose value a VOID channel drops (dropsGeneratorReturnValue):
 * evaluate e once and park it (see the header). */
export function lowerDroppingReturn(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrStmt {
  const lowered = L.lowerExpr(expr);
  // An 'any' value held as an engine value parks as the dyn it wraps to.
  const e: IrExpr = lowered.type.kind === "jsval" ? { kind: "dynFromJsval", value: lowered, type: DYN, loc } : lowered;
  const valueT = droppedValueType(L, L.ctx.generator!.yieldT);
  const t = e.type;
  const fits = t.kind === "void" ? "none" : fit(L, valueT, t);
  if (isUnitType(t)) {
    // A unit (`null`, or `(f(), null)`, GH #163) has no standalone
    // value to hold in a local: its effects run, then the return parks
    // the unit itself (V's own arm) or the mark.
    const unit: IrExpr = { kind: "unitLit", unit: t.kind === "nullT" ? "null" : "undefined", type: t, loc };
    return { kind: "block", body: [...unitEffects(e, loc), { kind: "return", value: null, park: fits === "none" ? "self" : unit, loc }], loc };
  }
  if (fits !== "none") {
    const tmp = L.declareHiddenLocal("%genret", t);
    const read = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: t, loc });
    const decl: IrStmt = { kind: "varDecl", localId: tmp.id, init: e, loc };
    // A union all of whose arms are arms of the record's parks as it is
    // (emitGenOutValue retags it); one whose arms need lifts parks by arm.
    const arms = valueArms(L, valueT);
    const exact = (a: IrType): boolean => arms.some((b) => typeEquals(a, b));
    if (t.kind === "union" && fits === "all" && (L.unions.get(t.unionId)?.arms ?? []).every(exact)) {
      return { kind: "block", body: [decl, { kind: "return", value: null, park: read(), loc }], loc };
    }
    if (t.kind !== "union") {
      const park = t.kind === "dyn" ? read() : armFor(L, valueT, t)!(read());
      return { kind: "block", body: [decl, { kind: "return", value: null, park, loc }], loc };
    }
    return { kind: "block", body: [decl, ...parkByArm(L, valueT, t, read, loc)], loc };
  }
  const effect: IrStmt = { kind: "exprStmt", expr: e, gives: true, loc };
  return { kind: "block", body: [effect, { kind: "return", value: null, park: "self", loc }], loc };
}

/** genResume's `dropRead` for a written resume of `genT` (null when its
 * return channel carries values itself). */
export function dropReadOf(genT: GenType, valueT: IrType, mode: string, loc: SrcLoc): NonNullable<(IrExpr & { kind: "genResume" })["dropRead"]> | null {
  if (genT.retT.kind !== "void") return null;
  return {
    valueT,
    fence: {
      kind: "runtimeFence",
      code: "SC1071",
      message:
        `reading the result of '.${mode}()' on a generator whose body returned a value its type cannot carry ` +
        `(Generator<T> defaults TReturn to any: declare it, as in Generator<T, R>, or yield the value)`,
      loc,
    },
  };
}

/** The key of a generator type whose return channel is VOID. */
const channelKey = (yieldT: IrType, nextT: IrType): string => `${typeKey(yieldT)}|${typeKey(nextT)}`;

/** Once the whole program is lowered (`functions` is every function the
 * build emits): in each body that parks, every other `return` clears the
 * slot and the body ends in one; every `dropRead` on a generator type no
 * body parks for is dropped. */
export function finishDroppedReturns(functions: readonly IrFunction[]): void {
  const parking = new Set<string>();
  const resumes: { key: string; node: IrExpr & { kind: "genResume" } }[] = [];
  for (const f of functions) {
    const returns: ReturnStmt[] = [];
    walk(f.body, (n) => {
      if (n.kind === "return") returns.push(n as ReturnStmt);
      else if (n.kind === "genResume" && (n as IrExpr & { kind: "genResume" }).dropRead !== undefined) {
        const node = n as IrExpr & { kind: "genResume" };
        const genT = node.gen.type as GenType;
        resumes.push({ key: channelKey(genT.yieldT, genT.nextT), node });
      }
    });
    if (!f.generator || f.returnType.kind !== "void" || !returns.some((r) => r.park !== undefined)) continue;
    parking.add(channelKey(f.generator.yieldT, f.generator.nextT));
    for (const r of returns) if (r.park === undefined) r.park = null;
    if (f.body.at(-1)?.kind !== "return") f.body.push({ kind: "return", value: null, park: null, loc: f.loc });
  }
  for (const { key, node } of resumes) if (!parking.has(key)) delete node.dropRead;
}

/** Every IR node under `root` with a kind (functions are separate
 * IrFunctions: no body nests another's). */
function walk(root: unknown, visit: (n: { kind: string }) => void): void {
  const seen = new Set<object>();
  const go = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      n.forEach(go);
      return;
    }
    const r = n as { kind?: unknown; [k: string]: unknown };
    if (typeof r.kind === "string") visit(r as { kind: string });
    for (const [k, v] of Object.entries(r)) if (k !== "type" && k !== "loc") go(v);
  };
  go(root);
}

/* Generator types: the normalized yield/return/next channels, and the
 * shared IteratorResult record (its arms, interned the same way by the
 * frontend and the backend). */
import * as ts from "../ts7/adapter.js";
import { type IrType, BOOL, DYN, isUnitType, typeKey, UNDEFINED_T, VOID } from "../../ir/nodes.js";
import { mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { ShapeRegistry, UnionRegistry } from "./registries.js";
import { unitOnlyUnion } from "./type-queries.js";

/** A generator type's normalized value channels (Generator<T, TReturn,
 * TNext> and the IteratorResult alias share this):
 * - yield: `never` (a generator that never yields) rides the VOID
 *   sentinel; any/unknown ride dyn; undefined-only yields have no C value
 *   form (null); else the mapped type.
 * - return: beside a dyn yield channel (`Generator<any>`,
 *   `Generator<unknown, unknown>`, `Generator<any, void>`) every
 *   any/unknown/void/undefined/never TReturn rides dyn — ONE representation,
 *   so a generator inferred `Generator<any, void>` still flows into a
 *   `Generator<any>` slot, and a returned value reaches the consumer as the
 *   final `{ value, done: true }` (GH #677; the result record's value slot
 *   is dyn either way). Elsewhere void/undefined/never carry no value
 *   (VOID — the done-value is the undefined arm), and any/unknown are
 *   DEFAULTS (`Generator<number>` is Generator<number, any, any>) that mean
 *   "no modeled return value" — VOID too, not dyn (a dyn return channel
 *   would force the yield channel dyn); a body that `return v`s there
 *   evaluates v and drops it, as for-of and spread do in Node, and a
 *   written `.next()`/`.return()`/`.throw()` on that generator type stops
 *   by name (gen-dropped-returns.ts).
 * - next: void/undefined/never mean valueless resumes (the undefined
 *   unit); any/unknown ride dyn; else the mapped type (`.next(v)` then
 *   requires its argument — fenced at the call site).
 * Mixed dyn/concrete value channels stay unmapped (the shared result
 * record's value slot is one representation). */
export function genChannels(
  yieldTs: ts.Type | undefined,
  retTs: ts.Type | undefined,
  nextTs: ts.Type | undefined,
  ctx: TypeMapperCtx,
): { yieldT: IrType; retT: IrType; nextT: IrType } | null {
  if (!yieldTs) return null;
  const UNITISH = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
  const ANYISH = ts.TypeFlags.Any | ts.TypeFlags.Unknown;
  let yieldT: IrType | null;
  if (yieldTs.flags & ts.TypeFlags.Never) yieldT = VOID;
  else if (yieldTs.flags & ANYISH) yieldT = DYN;
  else {
    yieldT = mapType(yieldTs, ctx);
    if (yieldT?.kind === "void" || (yieldT && isUnitType(yieldT))) yieldT = null;
  }
  if (!yieldT) return null;
  const retT = retTs === undefined || retTs.flags & (UNITISH | ANYISH)
    ? yieldT.kind === "dyn" ? DYN : VOID
    : mapType(retTs, ctx);
  if (!retT || (retT.kind !== "void" && isUnitType(retT))) return null;
  const nextT = nextTs === undefined || nextTs.flags & UNITISH
    ? UNDEFINED_T
    : nextTs.flags & ANYISH ? DYN : mapType(nextTs, ctx);
  if (!nextT || nextT.kind === "void" || nextT.kind === "nullT") return null;
  const dynMix =
    (yieldT.kind === "dyn" && retT.kind !== "dyn" && retT.kind !== "void") ||
    (retT.kind === "dyn" && yieldT.kind !== "dyn" && yieldT.kind !== "void");
  if (dynMix) return null;
  return { yieldT, retT, nextT };
}

/** What `genResultRecord`'s `value` field should be, computed but not yet
 * MINTED (no `unions.intern`/`unions.get` — `getUnionArms` is the one
 * seam, satisfied equally by a live `UnionRegistry` or a compiled
 * module's own `unionDef` lookup). Factored out so the wasm backend can
 * compute the SAME arm list `genResultRecord` interns — never a second,
 * independently-maintained copy of this algorithm (the vecKeyFor/
 * mapTypeSoft lockstep hazard, increments 6/7/10's lesson, in a new
 * costume: two implementations of a TAG NUMBERING scheme that must agree
 * forever, where disagreement is a SILENT miscompile, not a validation
 * failure — strictly worse than the hazard's original shape). `"dyn"` and
 * `"degenerate"` are the two cases with no real arm list of their own
 * (dyn needs none; the no-value generator's `unitOnlyUnion` is minted by
 * the same content-addressed `unions.intern` any other caller of it
 * uses — a consumer that only needs ARMS, never a minted id, can still
 * use `[NULL_T, UNDEFINED_T]` sorted the identical way). */
export type GenResultArms = { kind: "dyn" } | { kind: "degenerate" } | { kind: "arms"; arms: IrType[] };

export function computeGenResultArms(
  yieldT: IrType,
  retT: IrType,
  getUnionArms: (unionId: string) => readonly IrType[],
): GenResultArms | null {
  if (yieldT.kind === "dyn" || retT.kind === "dyn") return { kind: "dyn" };
  const byKey = new Map<string, IrType>();
  const add = (t: IrType): boolean => {
    if (t.kind === "void") return true; // no value on this channel
    if (t.kind === "union") {
      for (const a of getUnionArms(t.unionId)) byKey.set(typeKey(a), a);
      return true;
    }
    if (t.kind === "regex" || t.kind === "jsval" || t.kind === "generator") {
      return false; // no legal union arm exists for these kinds
    }
    byKey.set(typeKey(t), t);
    return true;
  };
  if (!add(yieldT) || !add(retT)) return null;
  byKey.set(typeKey(UNDEFINED_T), UNDEFINED_T);
  const arms = [...byKey.values()];
  // func/set arms are legal only beside unit arms (no narrowing test
  // against data siblings — the union rule).
  if (arms.some((a) => (a.kind === "func" || a.kind === "set" || a.kind === "map") && !arms.every((b) => b === a || isUnitType(b)))) {
    return null;
  }
  if (arms.every(isUnitType) && arms.length < 2) {
    // The degenerate no-value generator (never yields, void return): the
    // slot still needs a readable undefined — the unit-only union.
    return { kind: "degenerate" };
  }
  arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  return { kind: "arms", arms };
}

/** The IteratorResult record of a generator's value channels: `{ done:
 * boolean, value: V }` where V is dyn (an any/unknown channel) or the
 * canonical union of the yield arms, the return arms (when the return
 * channel carries a value), and `undefined` (an exhausted `.next()`
 * answers undefined). ONE shape per channel pair — `g.next()`'s lowering,
 * `.return()`, `.throw()`, the for-of desugar, and mapType's
 * IteratorResult alias mapping all intern through here, so reads agree.
 * Null when the combined union would be illegal (a func/set arm beside
 * data arms, a map/regex arm — kinds with no narrowing test): such
 * generators stay unmapped. */
export function genResultRecord(
  yieldT: IrType,
  retT: IrType,
  shapes: ShapeRegistry,
  unions: UnionRegistry,
): (IrType & { kind: "record" }) | null {
  const result = computeGenResultArms(yieldT, retT, (id) => unions.get(id)?.arms ?? []);
  if (result === null) return null;
  const valueT: IrType =
    result.kind === "dyn"
      ? DYN
      : result.kind === "degenerate"
        ? unitOnlyUnion(unions)
        : { kind: "union", unionId: unions.intern(result.arms) };
  return {
    kind: "record",
    // Storage order stays canonical (done < value, so the array below IS
    // already sorted — validate.ts:1298-1301 enforces this for EVERY
    // record, unconditionally; reordering the array itself would fail
    // validation the moment any generator-bearing module validates).
    // Node's CreateIterResultObject builds {value, done} — this is the
    // declaredOrder lever every render path (JSON, inspect/console.log,
    // Object.keys/for-in) already prefers over raw field order, the SAME
    // mechanism hybrid records use for their own declared-vs-overflow
    // split (S031). declaredOrder is metadata, not identity (excluded
    // from ShapeRegistry.intern's key), so this is a free, non-breaking
    // addition. SEMANTICS.md S041: this PINS INTENT — the actual render
    // order a given module observes still depends on which structurally-
    // identical shape interned FIRST (first-seen-wins, S041's subject).
    shapeId: shapes.intern(
      [
        { name: "done", type: BOOL },
        { name: "value", type: valueT },
      ],
      false,
      undefined,
      ["value", "done"],
    ),
  };
}

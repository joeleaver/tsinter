/* `left ?? d` where the left's tuple type hides its undefined behind a cast
 * (`(list[0] as T | undefined) ?? d`, GH #1026). The cast is erased, so the
 * left has type T, and the `??` lowers to the left alone (exprs/nullish.ts):
 * an undefined one goes on as undefined and `d` is lost.
 *
 * Where such a value enters a slot (coerceInto), the slot's type is known,
 * and the default can be kept: the left's value enters as it always did, and
 * an undefined one is the default itself, read only then.
 *
 * But that read is a new use of `d`, and a program that is right today can be
 * refused for it (S125 counts the uses of a variable it lets a slot copy). So
 * the program is lowered as before first. Where that dropped a default this
 * file could keep, it is lowered once more with the defaults kept and all else
 * the same: the crossing of its ambient unions (ambient-union-rounds.ts) and
 * the generic functions in its `any` slots (GH #870), or neither.
 * The second one is used only if it is as whole as the first on every count of
 * ambient-union-rounds.ts, its code is the same but for those `??`s and the
 * variables they read (keep-default-agreement.ts), and the emitter makes the
 * same of that code (driver/kept-defaults-build.ts emittedAlike).
 * A failure after the lowering goes back to the first too
 * (driver/kept-defaults-build.ts). A program without such a `??` is lowered as
 * before.
 *
 * The second one was compared with the first, and with no other. Where the
 * build would go on to a different module should the first one fail
 * (hasFallback), it could otherwise take the place of a module it was never
 * compared with. So it carries the first one (withoutKeptDefaults), and the
 * driver builds that one before it (GH #1387).
 *
 * A left that is no tuple needs none of this: nullish-default.ts. */
import * as ts from "../ts7/adapter.js";
import { type IrExpr, type IrType, typeEquals } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { AmbientUnions, keptIfWhole } from "./ambient-union-rounds.js";
import { bindOnce } from "./exprs/operands.js";
import { sameBesideDefaults } from "./keep-default-agreement.js";
import { isUndefExpr, mayHoldSlotUndef } from "./exprs/undef-values.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";
import type { LowerSettings } from "./lowering-choice.js";
import { defaultInSlot, noteDropped } from "./nullish-default.js";
import { MissingTests } from "./missing-tests.js";
import { passValidBeside } from "./pass-valid.js";
import { TupleArms } from "./tuple-arms.js";
import { tupleOverArray } from "./tuple-pairs.js";

/** Whether one lowering keeps such defaults (LowererMode.keptDefaults). */
export class KeptDefaults {
  /** Did a lowering drop a default it could have tried to keep? */
  found = false;
  /** `on`: are they kept, or only found? */
  constructor(readonly on: boolean) {}
}

/** The settings of one lowering, this one among them. */
export type KeepingSettings = LowerSettings & { readonly keptDefaults: KeptDefaults };

/** `node`, a `??`, lowers to its `left` alone. */
export function noteLostDefault(L: Lowerer, node: ts.BinaryExpression, left: IrExpr): void {
  // Of `(x ?? d) ?? e`, both answered by x's value, neither default alone is
  // the answer.
  L.lostDefaults.set(left, L.lostDefaults.has(left) ? null : node);
  if (!L.droppedDefaults.has(left)) noteDropped(L, node, left);
}

/** `expr`, lowered from `node`, as a value of the type `slot` with the default
 * a `??` in it dropped. Null where there is none to keep: then `expr` enters
 * the slot as it is. */
export function keepDefault(L: Lowerer, node: ts.Node, expr: IrExpr, slot: IrType): IrExpr | null {
  const lost = L.lostDefaults.get(expr);
  if (lost === undefined || lost === null || L.tupleArms.share) return null;
  if (!isTuple(L, expr.type)) return defaultInSlot(L, node, expr, slot, lost);
  if (!mayHoldSlotUndef(expr) || !takesTuple(L, expr.type, slot)) return null;
  const right = plainDefault(L, lost.right);
  if (right === null) return null;
  L.keptDefaults.found = true;
  if (!L.keptDefaults.on) return null;
  const value = L.lowerExpr(right);
  if (!isBare(value) || !entersUnconverted(L, value.type, slot)) return null;
  const loc = locOf(lost);
  // The left's value enters as it does without a default. Its read can be
  // `expr` itself, which must not come here again.
  L.lostDefaults.delete(expr);
  try {
    const kept = bindOnce(L, expr, loc, (read) => ({
      kind: "ternary",
      cond: isUndefExpr(read, false, loc),
      then: L.coerceInto(right, value, slot),
      else_: L.coerceInto(node, read, slot),
      type: slot,
      loc,
    }));
    L.keepsDefault = true;
    L.droppedDefaults.delete(expr);
    return kept;
  } finally {
    L.lostDefaults.set(expr, lost);
  }
}

/** Does a tuple of type `t` enter `slot` as the object it is: the array it can
 * be, or a union with that very tuple in it? */
function takesTuple(L: Lowerer, t: IrType, slot: IrType): boolean {
  if (!isTuple(L, t)) return false;
  if (slot.kind === "array") {
    const tuple = tupleOverArray(L, t);
    return tuple !== null && typeEquals(tuple.elem, slot.elem);
  }
  return slot.kind === "union" && armOf(L, t, slot);
}

const isTuple = (L: Lowerer, t: IrType): boolean => t.kind === "record" && L.shapes.get(t.shapeId)?.tuple === true;

const armOf = (L: Lowerer, t: IrType, union: IrType & { kind: "union" }): boolean =>
  L.unions.get(union.unionId)?.arms.some((a) => typeEquals(a, t)) ?? false;

/** Is a value of type `t` one of `slot` with no copy and no check? */
export const entersUnconverted = (L: Lowerer, t: IrType, slot: IrType): boolean =>
  typeEquals(t, slot) || (slot.kind === "union" && armOf(L, t, slot));

/** Is `e` a literal, or a variable's value just as it is stored? The read of a
 * narrowed variable is neither: its check could stop the program. */
const isBare = (e: IrExpr): boolean =>
  e.kind === "varRef" || e.kind === "numLit" || e.kind === "strLit" || e.kind === "boolLit" || e.kind === "unitLit";

/** The default `e` where it is `null`, another literal, or the name of a
 * variable or parameter of the program; else null. It asks the checker only. */
function plainDefault(L: Lowerer, e: ts.Expression): ts.Expression | null {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  if (ts.isNumericLiteral(x) || ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return x;
  if (x.kind === ts.SyntaxKind.NullKeyword || x.kind === ts.SyntaxKind.TrueKeyword || x.kind === ts.SyntaxKind.FalseKeyword) return x;
  if (!ts.isIdentifier(x)) return null;
  const symbol = L.peekValueSymbol(x);
  const [decl, ...others] = symbol === null ? [] : L.checker.declarationsOf(symbol);
  if (decl === undefined || others.length > 0) return null;
  if (!(ts.isVariableDeclaration(decl) || ts.isParameter(decl)) || !ts.isIdentifier(decl.name)) return null;
  const ambient = decl.getSourceFile().isDeclarationFile || (ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Ambient) !== 0;
  return ambient ? null : x;
}

/** Does the build go on to a different module should that of `r` fail after
 * the lowering? With the crossing, it starts again without it
 * (driver/ambient-union-build.ts); with generic functions in `any` slots
 * (GH #870), it takes the program without them. Each of those is asked for its
 * lost defaults anew. Most such failures cannot be seen from here. */
export const hasFallback = (r: LowerResult): boolean => r.ambientUnions === true || r.withoutGenericValues !== undefined;

/** Do both have generic functions in `any` slots, or neither? */
const sameGenericValues = (a: LowerResult, b: LowerResult): boolean =>
  (a.withoutGenericValues !== undefined) === (b.withoutGenericValues !== undefined);

/** The lowering `choose` makes, or the same one with its lost defaults kept,
 * where that is as whole. `lower` lowers the program afresh. */
export function chooseKeepingDefaults(
  options: LowerOptions,
  choose: (lower: (settings: LowerSettings) => LowerResult) => LowerResult,
  lower: (settings: KeepingSettings) => LowerResult,
): LowerResult {
  const lost = new KeptDefaults(false);
  const chosen = choose((settings) => lower({ ...settings, keptDefaults: lost }));
  // (Coverage only reports what is refused, and no refusal is new here.)
  if (!lost.found || options.keptDefaults === false || options.coverage === true) return chosen;
  // (Shared tuples are left out: a tuple enters its slot another way there, and
  // tuple-arms.ts refuseLostDefault refuses such a `??`.)
  if (chosen.module === null || chosen.refusedAs !== undefined) return chosen;
  const crossing = chosen.ambientUnions === true;
  const { crossingOnly } = chosen.module;
  // No code but the `??`s may differ, in the lowering or in what the emitter
  // makes of it. (`[]`: no gate is the kept defaults' own.)
  const emitted = options.emittedAlike ?? ((): boolean => true);
  const alike: LowerOptions = { ...options, emitterGrowth: (a, b) => (sameBesideDefaults(a, b) && emitted(a, b, options.libRoots !== undefined) ? [] : null) };
  // `crossingOnly` tells the emitter where to keep to the program without the
  // crossing. That is the crossing's, not the defaults': every lowering made
  // here has that of `chosen`.
  const withCrossingOnly = (r: LowerResult): LowerResult => {
    if (r.module === null) return r;
    const module = { ...r.module };
    delete module.crossingOnly;
    if (crossingOnly !== undefined) module.crossingOnly = crossingOnly;
    return { ...r, module };
  };
  const lowerWith = (keep: boolean, untested: boolean): LowerResult =>
    withCrossingOnly(lower({ ambientUnions: new AmbientUnions(crossing), tupleArms: new TupleArms(false), keptDefaults: new KeptDefaults(keep), missingTests: new MissingTests(!untested) }));
  const kept = keptIfWhole(alike, chosen, {
    baseline: (untested) => lowerWith(false, untested),
    crossed: (untested, baseline) => {
      const again = lowerWith(true, untested);
      return again.keptDefaults === true && again.module !== null && sameGenericValues(again, chosen) && passValidBeside(again, baseline) ? again : null;
    },
  });
  const losing: LowerResult = { ...chosen, lostDefaults: true };
  if (kept === null || kept.module === null) return losing;
  // (keptIfWhole set a crossingOnly of its own, the `[]` above.)
  const result: LowerResult = { ...withCrossingOnly(kept), withoutKeptDefaults: losing, ...(crossing ? { ambientUnions: true } : {}) };
  // Should this one fail, the next is `chosen`, not the program without them.
  delete result.withoutGenericValues;
  return result;
}

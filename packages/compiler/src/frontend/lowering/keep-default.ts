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
 * file could keep, and its module is the only one the build could end in
 * (onlyModule), it is lowered that way once more with the defaults kept, and
 * the second one is used only if it is as whole as the first on every count of
 * ambient-union-rounds.ts, its code is the same but for those `??`s and the
 * variables they read (keep-default-agreement.ts), and the emitter makes the
 * same of that code (driver/kept-defaults-build.ts emittedAlike).
 * A failure after the lowering goes back to the first too
 * (driver/kept-defaults-build.ts). A program without such a `??` is lowered
 * once, as before.
 *
 * The build with the variables typed by their writes (GH #1047,
 * driver/written-types-build.ts) is for a program the build before refused, so
 * no program is right without the default there. It keeps the default on the
 * same terms or is refused: it never drops one this file could keep. */
import * as ts from "../ts7/adapter.js";
import { type ScrDiagnostic } from "../../diagnostics/registry/diagnostic.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { type IrExpr, type IrType, typeEquals } from "../../ir/nodes.js";
import { locOf } from "../program.js";
import { AmbientUnions, keptIfWhole } from "./ambient-union-rounds.js";
import { bindOnce } from "./exprs/operands.js";
import { sameBesideDefaults } from "./keep-default-agreement.js";
import { isUndefExpr, mayHoldSlotUndef } from "./exprs/undef-values.js";
import type { LowerOptions, LowerResult } from "./lower-api.js";
import type { Lowerer } from "./lowerer.js";
import type { LowerSettings } from "./lowering-choice.js";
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
}

/** `expr`, lowered from `node`, as a value of the type `slot` with the default
 * a `??` in it dropped. Null where there is none to keep: then `expr` enters
 * the slot as it is. */
export function keepDefault(L: Lowerer, node: ts.Node, expr: IrExpr, slot: IrType): IrExpr | null {
  const lost = L.lostDefaults.get(expr);
  if (lost === undefined || lost === null || L.tupleArms.share) return null;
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
    return kept;
  } finally {
    L.lostDefaults.set(expr, lost);
  }
}

/** Does a tuple of type `t` enter `slot` as the object it is: the array it can
 * be, or a union with that very tuple in it? */
function takesTuple(L: Lowerer, t: IrType, slot: IrType): boolean {
  if (t.kind !== "record" || L.shapes.get(t.shapeId)?.tuple !== true) return false;
  if (slot.kind === "array") {
    const tuple = tupleOverArray(L, t);
    return tuple !== null && typeEquals(tuple.elem, slot.elem);
  }
  return slot.kind === "union" && armOf(L, t, slot);
}

const armOf = (L: Lowerer, t: IrType, union: IrType & { kind: "union" }): boolean =>
  L.unions.get(union.unionId)?.arms.some((a) => typeEquals(a, t)) ?? false;

/** Is a value of type `t` one of `slot` with no copy and no check? */
const entersUnconverted = (L: Lowerer, t: IrType, slot: IrType): boolean =>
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

/** Is the module of `chosen` the only one its build can end in, that or none?
 * Only such a one can be compared with a second here. Another is no measure:
 * should it fail anywhere after the lowering, the build goes on to a different
 * one, and most of those failures cannot be seen from here. (The build with
 * written types, GH #1047, is no such one. It starts only once every module of
 * this build is refused, those with a default kept among them, and has its own
 * comparison.)
 *
 *  - With the crossing, the build starts again without it
 *    (driver/ambient-union-build.ts). That lowering is asked here anew.
 *  - With generic functions in `any` slots (GH #870), the build takes the
 *    program without them: an executable's is `withoutGenericValues`, and a
 *    library's is lowered again, and asked here anew.
 *
 * (Shared tuples have no such second module. They are left out because a tuple
 * enters its slot another way there, and tuple-arms.ts refuseLostDefault
 * refuses such a `??`.) */
const onlyModule = (chosen: LowerResult): boolean =>
  chosen.module !== null && chosen.ambientUnions !== true && chosen.withoutGenericValues === undefined && chosen.refusedAs === undefined;

/** The refusal of a build with written types that would drop a default. The
 * diagnostics of the build before it are what is shown. */
const dropsDefault = (entry: ts.SourceFile): ScrDiagnostic =>
  unsupportedDiag("SC1090", { file: entry.fileName, start: 0, end: 0 }, "a variable typed by its writes, in a program where a `??` loses its default,");

/** The lowering `choose` makes, or the same one with its lost defaults kept,
 * where that is as whole. `lower` lowers the program afresh. */
export function chooseKeepingDefaults(
  options: LowerOptions,
  choose: (lower: (settings: LowerSettings) => LowerResult) => LowerResult,
  lower: (settings: KeepingSettings) => LowerResult,
  entry: ts.SourceFile,
): LowerResult {
  const lost = new KeptDefaults(false);
  const chosen = choose((settings) => lower({ ...settings, keptDefaults: lost }));
  if (!lost.found) return chosen;
  const written = options.writtenLets === true;
  // (Coverage only reports what is refused, and nothing is refused here but
  // with written types.)
  const kept = options.keptDefaults === false || (options.coverage === true && !written) ? null : keptBeside(options, chosen, lower);
  if (kept !== null || !written || chosen.module === null) return kept ?? chosen;
  // (With the crossing on the build goes on to the program without it.)
  return { ...chosen, module: null, diagnostics: [dropsDefault(entry)] };
}

/** The lowering of `chosen` with its lost defaults kept, or null where that is
 * not as whole. */
function keptBeside(options: LowerOptions, chosen: LowerResult, lower: (settings: KeepingSettings) => LowerResult): LowerResult | null {
  if (!onlyModule(chosen)) return null;
  // No code but the `??`s may differ, in the lowering or in what the emitter
  // makes of it. (`[]`: no gate is the kept defaults' own.)
  const emitted = options.emittedAlike ?? ((): boolean => true);
  const alike: LowerOptions = { ...options, emitterGrowth: (a, b) => (sameBesideDefaults(a, b) && emitted(a, b, options.libRoots !== undefined) ? [] : null) };
  const kept = keptIfWhole(alike, chosen, () => {
    const again = lower({ ambientUnions: new AmbientUnions(false), tupleArms: new TupleArms(false), keptDefaults: new KeptDefaults(true) });
    return again.keptDefaults === true && onlyModule(again) && passValidBeside(again, chosen) ? again : null;
  });
  if (kept === null || kept.module === null) return null;
  // (No crossing: nothing for the emitter to hold to a baseline.)
  const module = { ...kept.module };
  delete module.crossingOnly;
  return { ...kept, module };
}

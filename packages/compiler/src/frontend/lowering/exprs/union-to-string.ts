/* ToString of a union with an object arm, arm by arm: `String(h)` where
 * `h: H | null | undefined`. Each arm converts with the per-kind rule a
 * lone value of that kind gets (unit arms their texts, a plain record
 * "[object Object]", a joinable array its join, an Error class
 * Error.prototype.toString), and an arm whose kind has no honest text (a
 * tuple, a record with its own `toString`, a class with no answer) keeps
 * that kind's named fence. Arms the checker has narrowed away at the
 * converted read (`if (!h) return String(h)` leaves only the unit arms;
 * maybeNarrow keeps a partial narrowing typed as the whole union) are
 * dead: they get no arm and no fence, the same trust-the-checker contract
 * as maybeNarrow's unchecked unionNarrow. Under narrowing assert mode the
 * dead arms stop with SC9003 instead of being trusted. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrStmt, IrType, NULL_T, STRING, SrcLoc, UNDEFINED_T, isUnitType } from "../../../ir/nodes.js";
import { bindOnce } from "./operands.js";

/** The tags of `unionId` the checker's type at `node` still allows, or
 * null when that type cannot be read arm by arm (every arm is then live). */
function liveTags(L: Lowerer, unionId: string, node: ts.Node): Set<number> | null {
  const t = L.typeOf(node);
  if ((t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return null;
  const parts: readonly ts.Type[] = t.isUnionType() ? t.getTypes() : [t];
  const live = new Set<number>();
  for (const p of parts) {
    let arm: IrType | null;
    if ((p.flags & ts.TypeFlags.Null) !== 0) arm = NULL_T;
    else if ((p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0) arm = UNDEFINED_T;
    else if ((p.flags & ts.TypeFlags.BooleanLiteral) !== 0) arm = BOOL;
    else arm = L.mapTypeOf(p);
    const tag = arm ? L.armTag(unionId, arm) : -1;
    // A part that names no arm (an alias the mapping widens differently,
    // a node that is not the converted value): prune nothing.
    if (tag < 0) return null;
    live.add(tag);
  }
  return live.size > 0 ? live : null;
}

/** `e` (a union-typed value with at least one arm the shared per-union
 * ToString helper cannot convert) as text, arm by arm; null when a live
 * arm is of a kind with no honest text here (`canConvert` false: the
 * caller keeps the union's fence). */
export function unionArmsToString(
  L: Lowerer,
  e: IrExpr,
  node: ts.Node,
  canConvert: (arm: IrType) => boolean,
  armToString: (arm: IrExpr) => IrExpr,
): IrExpr | null {
  if (e.type.kind !== "union") return null;
  const unionId = e.type.unionId;
  const arms = L.unions.get(unionId)?.arms ?? [];
  const live = liveTags(L, unionId, node);
  const tags = arms.flatMap((_, i) => (live === null || live.has(i) ? [i] : []));
  if (tags.length === 0 || tags.some((i) => !isUnitType(arms[i]!) && !canConvert(arms[i]!))) return null;
  const loc = e.loc;
  const assert = L.narrowingAssert !== null && tags.length < arms.length;
  return bindOnce(L, e, loc, (v) => {
    const text = (tag: number): IrExpr => {
      const arm = arms[tag]!;
      if (isUnitType(arm)) {
        return { kind: "strLit", value: arm.kind === "nullT" ? "null" : "undefined", type: STRING, loc };
      }
      return armToString({ kind: "unionNarrow", unionId, tag, value: v, type: arm, loc });
    };
    const isTag = (tag: number): IrExpr => ({ kind: "unionIsTag", unionId, tag, negated: false, value: v, type: BOOL, loc });
    // The last live arm is the untested default, unless assert mode
    // checks that the value holds no dead arm.
    let chain: IrExpr;
    let rest = tags;
    if (assert) {
      chain = { kind: "call", callee: deadArmStop(L, loc), args: [], type: STRING, loc };
    } else {
      chain = text(tags[tags.length - 1]!);
      rest = tags.slice(0, -1);
    }
    for (let k = rest.length - 1; k >= 0; k--) {
      chain = { kind: "ternary", cond: isTag(rest[k]!), then: text(rest[k]!), else_: chain, type: STRING, loc };
    }
    return chain;
  });
}

/** `%ustr.dead()`: narrowing assert mode's stop for a value holding an arm
 * the checker narrowed away (a statement, so a lifted function: an
 * expression holds no control flow). */
function deadArmStop(L: Lowerer, loc: SrcLoc): string {
  const key = "ustr:dead";
  let name = L.retagHelpers.get(key);
  if (name) return name;
  name = `%ustr.dead.${L.retagHelpers.size}`;
  L.retagHelpers.set(key, name);
  const body: IrStmt[] = [
    { kind: "runtimeFence", code: "SC9003", message: "a string conversion read a union arm the checker had narrowed away", loc },
    { kind: "return", value: { kind: "strLit", value: "", type: STRING, loc }, loc },
  ];
  L.liftedFns.push({ name, params: [], returnType: STRING, locals: [], body, loc });
  return name;
}

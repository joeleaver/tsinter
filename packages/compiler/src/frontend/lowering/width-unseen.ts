/* GH #1330 (SEMANTICS.md S125): two uses that change nothing, and the
 * operations that keep them counted as if they did.
 *
 * A merge helper (`%rec.merge.N`) reads its arguments' own fields and writes
 * none, and `v === null` beside the constant asks nothing about identity.
 * Counting neither lets a program build whose copies no write and no
 * identity test the analysis knows can tell apart. But a few operations on
 * a copy are not modelled as the writes and tests they are (a `delete` or a
 * `defineProperty` through a dynamic value, a search of a dynamic list,
 * what `Object.assign` hands on, a getter a width copy leaves behind). In a
 * program with one of them both uses count as before, so it keeps its
 * refusal instead of turning silently wrong. */
import { shapeHasReservedFields, type IrExpr, type IrType } from "../../ir/nodes.js";
import { isComposite, isDynType, PURE_LIB, tkey } from "./width-copy-tables.js";
import type { WidthCx } from "./width-cx.js";
import { pairsOf } from "./width-reach.js";
import { escape, refsOf } from "./width-uses.js";

/** The runtime helpers that take a dynamic value and are modelled, or only
 * read it. `dyn.assign` and `dyn.assignAll` hand their sources' parts on,
 * which is not followed. */
const MODELLED_LIB = /^(dyn\.(?!assign)|assert\.|om\.(forInKeys|getOwn\w+|getPrototypeOf|isIntegrity)$)/;

/** Nodes that write the value under `obj`, `arr` or `receiver`. */
const WRITES_IN_PLACE = new Set(["recordSet", "recordKeySet", "recordKeyDelete", "fieldSet", "fieldIncDec", "arraySet"]);

/** Notes `r` where it is an operation the analysis does not count. */
export function noteUnseen(cx: WidthCx, r: Record<string, unknown>): void {
  switch (r["kind"]) {
    case "libCall": {
      const fn = r["fn"] as string;
      if (!MODELLED_LIB.test(fn) && !PURE_LIB.test(fn) && (r["args"] as IrExpr[]).some((a) => isDynType(a.type))) cx.unseen = true;
      return;
    }
    case "dynCheck":
    case "jsExit":
      // A write into the checked copy itself (`delete (u as T).k`).
      if (cx.stack.some(([n, key]) => WRITES_IN_PLACE.has(n["kind"] as string) && (key === "obj" || key === "arr"))) cx.unseen = true;
      return;
    default:
      return;
  }
}

/** An island `===`: an operand that is a typed composite's view (or
 * marshal) is an identity test on that type, since a copy of it compares
 * unequal where JavaScript's one object compares equal (U1a). */
export function noteDynEquality(cx: WidthCx, args: readonly IrExpr[]): void {
  cx.dynIdentity = true;
  cx.dynIdentityOps.push(null);
  for (const a of args) {
    const viewed = a.kind === "call" && /^%view\.\d+$/.test(a.callee) ? a.args[0] : a.kind === "jsMarshal" ? a.value : undefined;
    if (viewed !== undefined && isComposite(viewed.type)) {
      cx.identity.add(tkey(viewed.type));
      if (viewed.type.kind === "union") for (const arm of cx.L.unions.get(viewed.type.unionId)?.arms ?? []) cx.identity.add(tkey(arm));
    }
  }
}

/** The constant `null` or `undefined` itself, not a value that holds it. */
export const isUnitConstant = (e: IrExpr): boolean => e.kind === "jsOp" && (e.op === "nullLit" || e.op === "undefLit");

/** Does a copy (a width copy, or one into a dynamic value) start from a
 * record with a getter or setter? */
function copiesAccessors(cx: WidthCx): boolean {
  const has = (t: IrType): boolean => {
    const shape = t.kind === "record" ? cx.L.shapes.get(t.shapeId) : undefined;
    return shape !== undefined && shapeHasReservedFields(shape);
  };
  const pairs = new Map<string, { from: IrType; to: IrType }>();
  for (const s of cx.sites) pairsOf(cx, s.callee, pairs);
  return [...pairs.values()].some((p) => has(p.from)) || cx.dynSites.some((s) => refsOf(cx, s.t).refs.some(has));
}

/** After the collection: counts the merges' arguments as written and the
 * null tests as identity tests where the program has an operation the
 * analysis does not count. */
export function settleUnseen(cx: WidthCx): void {
  if (cx.mergeArgs.length === 0 && cx.nullTests.length === 0) return;
  if (!cx.unseen && !copiesAccessors(cx)) return;
  for (const a of cx.mergeArgs) escape(cx, a.t, true, a.view, a.spec);
  for (const args of cx.nullTests) noteDynEquality(cx, args);
}
